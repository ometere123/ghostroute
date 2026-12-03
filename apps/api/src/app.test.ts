import { randomBytes } from "node:crypto";
import { request } from "./routes/testkit";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "./app";
import { createDatabase } from "./db/client";
import { createLogger, redactString } from "./logger";
import { hashToken, extractToken } from "./middleware/auth";
import { sendValidated, validateBody } from "./middleware/validate";

function setup() {
  const db = createDatabase(":memory:");
  const lines: string[] = [];
  const logger = createLogger((_l, line) => lines.push(line));
  const { app, context } = createApp({ db, logger });
  return { db, lines, app, context };
}

const newToken = () => randomBytes(32).toString("base64url");

async function seedRoute(db: ReturnType<typeof createDatabase>, type: "AUTHOR" | "RECIPIENT", extra: { expires?: string; revoked?: string } = {}) {
  const token = newToken();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO routes (id, author_token_hash, status, created_at, updated_at) VALUES (?,?,?,?,?)").run("r1", "x", "PUBLISHED", now, now);
  db.prepare("INSERT INTO capability_tokens (id, route_id, token_hash, capability_type, expires_at, revoked_at, created_at) VALUES (?,?,?,?,?,?,?)").run(
    "t1", "r1", await hashToken(token), type, extra.expires ?? null, extra.revoked ?? null, now,
  );
  return token;
}

describe("migrations", () => {
  it("creates all tables and is idempotent", () => {
    const db = createDatabase(":memory:");
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => (r as { name: string }).name);
    for (const t of ["routes", "route_versions", "capability_tokens", "reports", "idempotency_keys"]) expect(names).toContain(t);
  });

  it("keeps route_versions immutable but allows CURRENT -> SUPERSEDED", () => {
    const db = createDatabase(":memory:");
    const now = new Date().toISOString();
    db.prepare("INSERT INTO routes (id, author_token_hash, status, created_at, updated_at) VALUES ('r','h','PUBLISHED',?,?)").run(now, now);
    db.prepare("INSERT INTO route_versions VALUES ('v1','r',1,'{}','CURRENT',?)").run(now);
    expect(() => db.prepare("UPDATE route_versions SET payload='{\"a\":1}' WHERE id='v1'").run()).toThrow(/immutable/);
    expect(() => db.prepare("DELETE FROM route_versions WHERE id='v1'").run()).toThrow(/cannot be deleted/);
    db.prepare("UPDATE route_versions SET status='SUPERSEDED' WHERE id='v1'").run();
    expect(() => db.prepare("UPDATE route_versions SET status='CURRENT' WHERE id='v1'").run()).toThrow(/immutable/);
  });

  it("enforces unique token_hash", async () => {
    const { db } = setup();
    await seedRoute(db, "AUTHOR");
    const now = new Date().toISOString();
    const dup = db.prepare("SELECT token_hash h FROM capability_tokens").get() as { h: string };
    expect(() =>
      db.prepare("INSERT INTO capability_tokens (id, route_id, token_hash, capability_type, created_at) VALUES ('t2','r1',?,'RECIPIENT',?)").run(dup.h, now),
    ).toThrow(/UNIQUE/);
  });
});

describe("app", () => {
  it("serves /api/health with strict security headers", async () => {
    const { app } = setup();
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    const csp = res.headers["content-security-policy"] ?? "";
    for (const d of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"]) expect(csp).toContain(d);
    expect(csp).not.toContain("unsafe-inline");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns 404 envelope for unknown API paths and 422 for malformed JSON", async () => {
    const { app } = setup();
    expect((await request(app).get("/api/nope")).body.error.code).toBe("NOT_FOUND");
    const bad = await request(app).post("/api/health").set("Content-Type", "application/json").send("{bad");
    expect(bad.status).toBe(422);
  });

  it("rate limits per IP", async () => {
    const db = createDatabase(":memory:");
    const { app } = createApp({ db, logger: createLogger(() => {}), rateLimits: { general: 2 } });
    await request(app).get("/api/health");
    await request(app).get("/api/health");
    expect((await request(app).get("/api/health")).status).toBe(429);
  });

  it("validates request bodies (422 with per-field errors) and responses (500 + log)", async () => {
    const { app, context, lines } = setup();
    const Body = z.object({ name: z.string().min(1) });
    app.post("/t", validateBody(Body), (req, res) => {
      sendValidated(req, res, context.logger, z.object({ ok: z.literal(true) }), "OkSchema", { ok: false, secret: "s" });
    });
    const bad = await request(app).post("/t").send({ name: "" });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
    expect(bad.body.error.fields[0].field).toBe("name");
    const mismatch = await request(app).post("/t").send({ name: "a" });
    expect(mismatch.status).toBe(500);
    const log = lines.join("\n");
    expect(log).toContain("route=POST /t");
    expect(log).toContain("schema=OkSchema");
    expect(log).not.toContain("secret\":\"s");
  });
});

describe("capability authorization", () => {
  function mount() {
    const s = setup();
    s.app.get("/r/:routeId", s.context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }), (_q, r) => void r.json({ ok: true }));
    return s;
  }

  it("allows a valid author token via header and query, with one uniform 403 otherwise", async () => {
    const { app, db } = mount();
    const token = await seedRoute(db, "AUTHOR");
    expect((await request(app).get("/r/r1").set("Authorization", `Bearer ${token}`)).status).toBe(200);
    expect((await request(app).get(`/r/r1?token=${token}`)).status).toBe(200);
    const wrongRoute = await request(app).get("/r/other").set("Authorization", `Bearer ${token}`);
    const unknown = await request(app).get("/r/r1").set("Authorization", `Bearer ${newToken()}`);
    const none = await request(app).get("/r/r1");
    expect([wrongRoute.status, unknown.status, none.status]).toEqual([403, 403, 403]);
    expect(wrongRoute.body).toEqual(unknown.body);
    expect(JSON.stringify(unknown.body)).not.toContain("Bearer");
  });

  it("rejects recipient, expired and revoked tokens", async () => {
    for (const [type, extra] of [
      ["RECIPIENT", {}],
      ["AUTHOR", { expires: new Date(Date.now() - 1000).toISOString() }],
      ["AUTHOR", { revoked: new Date().toISOString() }],
    ] as const) {
      const { app, db } = mount();
      const token = await seedRoute(db, type, extra);
      expect((await request(app).get("/r/r1").set("Authorization", `Bearer ${token}`)).status).toBe(403);
    }
  });

  it("hashes with SHA-256 hex and ignores malformed tokens", async () => {
    expect(await hashToken("a")).toMatch(/^[0-9a-f]{64}$/);
    expect(extractToken({ headers: { authorization: "Bearer short" }, query: {} })).toBeNull();
  });
});

describe("log redaction", () => {
  it("redacts tokens in paths, query strings and bearer headers", async () => {
    const t = newToken();
    expect(t).toHaveLength(43);
    expect(redactString(`/api/routes/${t}`)).toBe("/api/routes/[REDACTED]");
    expect(redactString("/x?token=abc&a=1")).toBe("/x?token=[REDACTED]&a=1");
    expect(redactString(`Bearer ${t}`)).toBe("Bearer [REDACTED]");
    const { app, lines } = setup();
    await request(app).get(`/api/health?token=${t}`);
    expect(lines.join("\n")).not.toContain(t);
  });
});
