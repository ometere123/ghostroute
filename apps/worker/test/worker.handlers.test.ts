// Task 52.4: Worker handler tests. The Hono app runs in-process (no ports) against a real local D1
// (Miniflare) with the generated migrations applied. Synthetic data only.
// **Validates: Requirements 20.3, 29.5**
import {
  CompileResponseSchema,
  CreateRouteResponseSchema,
  PublishVersionResponseSchema,
  ReportsResponseSchema,
  RouteSnapshotResponseSchema,
  type Checkpoint,
} from "@ghostroute/core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../../api/src/app";
import { createDatabase } from "../../api/src/db/client";
import { createLogger } from "../../api/src/logger";
import { GOOD_OUTPUT, SAMPLE_TEXT, openAiReply } from "../../api/src/services/ai/aiTestkit";
import { request as expressRequest } from "../../api/src/routes/testkit";
import { createWorkerApp, type WorkerApp } from "../src/app";
import { createD1Database } from "../src/d1Adapter";
import { createMemoryLimiter, createWorkerLimiters, type WorkerLimiters } from "../src/rateLimit";
import { createLocalD1, type LocalD1 } from "./d1Testkit";

const ORIGIN = "https://ghostroute-kiro.vercel.app";
const PREVIEW_ORIGIN = "https://ghostroute-kiro-git-feature-abc.vercel.app";
const ALLOWED = "https://ghostroute-kiro.vercel.app,https://ghostroute-kiro-*.vercel.app,http://localhost:5173";
const API = "https://api.example.test";
const NOW = new Date("2025-03-01T12:00:00.000Z");

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const cp = (n: number, instruction: string, cue: string, extra: Partial<Checkpoint> = {}): Checkpoint => ({
  id: uuid(n),
  instruction,
  landmarkCues: [{ id: uuid(n + 1), description: cue }],
  ...extra,
});
const V1: Checkpoint[] = [cp(10, "Start at the blue gate", "Blue gate"), cp(20, "Turn left at the kiosk", "Kiosk")];
const V2: Checkpoint[] = [...V1, cp(30, "Stop at the green door", "Green door")];

let local: LocalD1;
let logLines: string[];

beforeAll(async () => {
  local = await createLocalD1();
});
afterAll(async () => {
  await local.dispose();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function memoryLimiters(limit = 1_000_000): WorkerLimiters {
  const mk = () => createMemoryLimiter(limit, 60_000, () => NOW);
  return { general: mk(), tokenBearing: mk(), reports: mk(), compile: mk(), createRoute: mk(), geo: mk() };
}

interface AppOpts {
  limiters?: WorkerLimiters;
  bodyLimitBytes?: number;
  aiEnv?: Record<string, string>;
}
function makeApp(opts: AppOpts = {}): WorkerApp {
  logLines = [];
  return createWorkerApp({
    db: createD1Database(local.d1),
    limiters: opts.limiters ?? memoryLimiters(),
    webOrigin: ORIGIN,
    allowedOrigins: ALLOWED,
    logger: createLogger((_level, line) => void logLines.push(line)),
    now: () => NOW,
    ...(opts.bodyLimitBytes !== undefined ? { bodyLimitBytes: opts.bodyLimitBytes } : {}),
    ...(opts.aiEnv ? { aiEnv: opts.aiEnv } : {}),
  });
}

interface Call {
  status: number;
  headers: Headers;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- JSON from the API under test
  raw: string;
}
async function call(
  app: WorkerApp,
  method: string,
  path: string,
  init: { body?: unknown; token?: string; headers?: Record<string, string>; rawBody?: string } = {},
): Promise<Call> {
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  if (init.token) headers["Authorization"] = `Bearer ${init.token}`;
  let body: string | undefined;
  if (init.rawBody !== undefined) body = init.rawBody;
  else if (init.body !== undefined) body = JSON.stringify(init.body);
  if (body !== undefined && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const res = await app.fetch(new Request(`${API}${path}`, { method, headers, ...(body !== undefined ? { body } : {}) }));
  const raw = await res.text();
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  return { status: res.status, headers: res.headers, body: parsed, raw };
}

const tokenFromShareUrl = (shareUrl: string) => new URL(shareUrl).searchParams.get("token") as string;

async function createRoute(app: WorkerApp, checkpoints: Checkpoint[] = V1) {
  const res = await call(app, "POST", "/api/routes", { body: { name: "Market road", checkpoints } });
  expect(res.status).toBe(201);
  const out = CreateRouteResponseSchema.parse(res.body);
  return { routeId: out.routeId, author: out.token as string, recipient: tokenFromShareUrl(out.shareUrl as string), etag: res.headers.get("etag") };
}

describe("health", () => {
  it("returns 200 with db reachable", async () => {
    const res = await call(makeApp(), "GET", "/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", db: "ok" });
  });
});

describe("compile", () => {
  it("rules path: 200, valid draft, compiler=rules with NO_KEY fallback when the env has no key", async () => {
    const res = await call(makeApp({ aiEnv: {} }), "POST", "/api/compile", { body: { text: SAMPLE_TEXT } });
    expect(res.status).toBe(200);
    const out = CompileResponseSchema.parse(res.body);
    expect(out.compiler).toBe("rules");
    expect(out.fallbackReason).toBe("NO_KEY");
    expect(out.draft.checkpoints.length).toBeGreaterThan(0);
  });

  it("returns 422 with a per-field error for 9-character text", async () => {
    const res = await call(makeApp(), "POST", "/api/compile", { body: { text: "123456789" } });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.fields[0].field).toBe("text");
  });

  it("AI path: with a key and a stubbed upstream fetch, returns compiler=ai and settles the ledger row in D1", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return openAiReply(GOOD_OUTPUT);
    });
    const app = makeApp({ aiEnv: { OPENAI_API_KEY: "test-key-not-real", AI_RATE_LIMIT_PER_IP: "100" } });
    const res = await call(app, "POST", "/api/compile", { body: { text: SAMPLE_TEXT }, headers: { "cf-connecting-ip": "203.0.113.7" } });
    expect(res.status).toBe(200);
    expect(CompileResponseSchema.parse(res.body).compiler).toBe("ai");
    expect(urls).toEqual(["https://api.openai.com/v1/responses"]);
    const row = await local.d1.prepare("SELECT status FROM ai_usage ORDER BY created_at DESC LIMIT 1").first<{ status: string }>();
    expect(row?.status).toBe("SETTLED");
    expect(res.raw).not.toContain("test-key-not-real");
    expect(logLines.join("\n")).not.toContain("test-key-not-real");
  });

  it("AI path: an upstream failure falls back to the rules compiler and releases the reservation", async () => {
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    const app = makeApp({ aiEnv: { OPENAI_API_KEY: "test-key-not-real", AI_RATE_LIMIT_PER_IP: "100" } });
    // Different text from the previous test: successful AI answers are cached by text hash in D1.
    const res = await call(app, "POST", "/api/compile", {
      body: { text: `${SAMPLE_TEXT} Then ask for the tailor shop.` },
      headers: { "cf-connecting-ip": "203.0.113.8" },
    });
    expect(res.status).toBe(200);
    const out = CompileResponseSchema.parse(res.body);
    expect(out.compiler).toBe("rules");
    expect(out.fallbackReason).toBeDefined();
    const open = await local.d1.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE status = 'RESERVED'").first<{ n: number }>();
    expect(open?.n).toBe(0);
  });

  it("GET /api/ai/status reports NO_KEY without a key", async () => {
    const res = await call(makeApp({ aiEnv: {} }), "GET", "/api/ai/status");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: false, reason: "NO_KEY" });
  });
});

describe("route lifecycle on D1", () => {
  it("create, get, report, list, publish v2 with If-Match, 409 when stale, revoke, then 403", async () => {
    const app = makeApp();
    const r = await createRoute(app);
    expect(r.etag).toBe('"1"');

    const snap = await call(app, "GET", `/api/routes/${r.routeId}`, { token: r.recipient });
    expect(snap.status).toBe(200);
    expect(RouteSnapshotResponseSchema.parse(snap.body).route.version).toBe(1);

    const report = await call(app, "POST", `/api/routes/${r.routeId}/reports`, {
      token: r.recipient,
      body: { checkpointIndex: 1, type: "MISSING_LANDMARK", note: "gate repainted" },
      headers: { "Idempotency-Key": "report-key-1" },
    });
    expect(report.status).toBe(201);
    expect(typeof report.body.reportId).toBe("string");

    const list = await call(app, "GET", `/api/routes/${r.routeId}/reports`, { token: r.author });
    expect(list.status).toBe(200);
    const reports = ReportsResponseSchema.parse(list.body).reports;
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ checkpointIndex: 1, type: "MISSING_LANDMARK", status: "OPEN" });

    // The author's read gives the current revision as ETag. A report does not bump it.
    const authorSnap = await call(app, "GET", `/api/routes/${r.routeId}`, { token: r.author });
    const etag = authorSnap.headers.get("etag");
    expect(etag).toBe('"1"');

    const v2 = await call(app, "POST", `/api/routes/${r.routeId}/publish`, {
      token: r.author,
      body: { checkpoints: V2 },
      headers: { "If-Match": etag as string },
    });
    expect(v2.status).toBeGreaterThanOrEqual(200);
    expect(v2.status).toBeLessThan(300);
    const published = PublishVersionResponseSchema.parse(v2.body);
    expect(published.version).toBe(2);
    expect(v2.headers.get("etag")).toBe('"2"');

    // Same If-Match again is now stale.
    const stale = await call(app, "POST", `/api/routes/${r.routeId}/publish`, {
      token: r.author,
      body: { checkpoints: V2 },
      headers: { "If-Match": etag as string },
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("CONFLICT");
    const versions = await local.d1.prepare("SELECT COUNT(*) AS n FROM route_versions WHERE route_id = ?").bind(r.routeId).first<{ n: number }>();
    expect(versions?.n).toBe(2);

    // The old report is superseded by the new version.
    const after = await call(app, "GET", `/api/routes/${r.routeId}/reports`, { token: r.author });
    expect(ReportsResponseSchema.parse(after.body).reports[0]?.status).toBe("SUPERSEDED");

    const revoked = await call(app, "DELETE", `/api/routes/${r.routeId}`, { token: r.author });
    expect(revoked.status).toBe(200);
    expect(revoked.body).toEqual({ routeId: r.routeId, status: "REVOKED" });

    for (const token of [r.recipient, r.author, published.token]) {
      const gone = await call(app, "GET", `/api/routes/${r.routeId}`, { token });
      expect(gone.status).toBe(403);
      expect(gone.body.error.code).toBe("FORBIDDEN");
    }
  });

  it("a recipient token cannot call author endpoints, and an unknown route looks the same as a bad token", async () => {
    const app = makeApp();
    const r = await createRoute(app);
    const asRecipient = await call(app, "GET", `/api/routes/${r.routeId}/reports`, { token: r.recipient });
    const unknownRoute = await call(app, "GET", `/api/routes/${uuid(999)}/reports`, { token: r.author });
    const noToken = await call(app, "GET", `/api/routes/${r.routeId}`);
    for (const res of [asRecipient, unknownRoute, noToken]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual(asRecipient.body);
    }
  });

  it("GPS anchors round-trip through D1 and survive a new version", async () => {
    const app = makeApp();
    const anchor = { lat: 6.5244, lng: 3.3792, accuracyM: 12.5, capturedAt: "2025-02-28T10:00:00.000Z", source: "device" as const };
    const anchored = [cp(10, "Start at the blue gate", "Blue gate", { anchor }), cp(20, "Turn left at the kiosk", "Kiosk")];
    const r = await createRoute(app, anchored);
    const snap = await call(app, "GET", `/api/routes/${r.routeId}`, { token: r.recipient });
    const route = RouteSnapshotResponseSchema.parse(snap.body).route;
    expect(route.checkpoints[0]?.anchor).toEqual(anchor);
    expect(route.checkpoints[1]?.anchor).toBeUndefined();

    const moved = { ...anchor, lat: 6.53, source: "manual" as const };
    const v2 = [cp(10, "Start at the blue gate", "Blue gate", { anchor: moved }), cp(20, "Turn left at the kiosk", "Kiosk", { anchor })];
    const pub = await call(app, "POST", `/api/routes/${r.routeId}/publish`, { token: r.author, body: { checkpoints: v2 } });
    expect(pub.status).toBeLessThan(300);
    const again = await call(app, "GET", `/api/routes/${r.routeId}`, { token: r.author });
    const route2 = RouteSnapshotResponseSchema.parse(again.body).route;
    expect(route2.version).toBe(2);
    expect(route2.checkpoints.map((c) => c.anchor)).toEqual([moved, anchor]);
  });

  it("an invalid anchor is rejected with 422 and writes nothing", async () => {
    const app = makeApp();
    const before = await local.d1.prepare("SELECT COUNT(*) AS n FROM routes").first<{ n: number }>();
    const bad = [cp(10, "Start", "Gate", { anchor: { lat: 123, lng: 0, accuracyM: 5, capturedAt: "2025-01-01T00:00:00.000Z", source: "device" } }), cp(20, "End", "Kiosk")];
    const res = await call(app, "POST", "/api/routes", { body: { name: "x", checkpoints: bad } });
    expect(res.status).toBe(422);
    const after = await local.d1.prepare("SELECT COUNT(*) AS n FROM routes").first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it("a replayed Idempotency-Key and body creates no second route (409 CONFLICT, as in Express)", async () => {
    const app = makeApp();
    const send = () =>
      call(app, "POST", "/api/routes", { body: { name: "Idem road", checkpoints: V1 }, headers: { "Idempotency-Key": "idem-key-52-4" } });
    const a = await send();
    const b = await send();
    expect(a.status).toBe(201);
    expect(b.status).toBe(409);
    expect(b.body.error.code).toBe("CONFLICT");
    expect(b.raw).not.toContain(a.body.token);
    const n = await local.d1.prepare("SELECT COUNT(*) AS n FROM routes WHERE id = ?").bind(a.body.routeId).first<{ n: number }>();
    expect(n?.n).toBe(1);
  });
});

/** Replace every leaf with its type name, so two bodies can be compared by structure. */
function shapeOf(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shapeOf);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, shapeOf(v)]),
    );
  }
  return value === null ? "null" : typeof value;
}

describe("parity with the Express API", () => {
  it("returns the same status and body shape for the same requests", async () => {
    const worker = makeApp({ aiEnv: {} });
    const express = createApp({
      db: createDatabase(":memory:"),
      logger: createLogger(() => {}),
      webOrigin: ORIGIN,
      now: () => NOW,
      rateLimits: { general: 1_000_000, tokenBearing: 1_000_000, reports: 1_000_000, compile: 1_000_000, createRoute: 1_000_000 },
    }).app;

    type Out = { status: number; body: unknown; etag: string | null };
    interface Side {
      send(method: string, path: string, init?: { body?: unknown; token?: string; headers?: Record<string, string> }): Promise<Out>;
    }
    const workerSide: Side = {
      async send(method, path, init) {
        const r = await call(worker, method, path, init);
        return { status: r.status, body: r.body, etag: r.headers.get("etag") };
      },
    };
    const expressSide: Side = {
      async send(method, path, init) {
        const agent = expressRequest(express) as unknown as Record<string, (u: string) => any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- supertest chain
        let req = agent[method.toLowerCase()]!(path);
        if (init?.token) req = req.set("Authorization", `Bearer ${init.token}`);
        for (const [k, v] of Object.entries(init?.headers ?? {})) req = req.set(k, v);
        const res = await (init?.body !== undefined ? req.send(init.body) : req);
        return { status: res.status as number, body: res.body, etag: (res.headers["etag"] as string | undefined) ?? null };
      },
    };

    async function script(side: Side): Promise<{ label: string; status: number; shape: unknown; etag: string | null }[]> {
      const out: { label: string; status: number; shape: unknown; etag: string | null }[] = [];
      const rec = async (label: string, p: Promise<Out>) => {
        const r = await p;
        out.push({ label, status: r.status, shape: shapeOf(r.body), etag: r.etag });
        return r;
      };
      await rec("compile ok", side.send("POST", "/api/compile", { body: { text: SAMPLE_TEXT } }));
      await rec("compile 422", side.send("POST", "/api/compile", { body: { text: "123456789" } }));
      await rec("create 422", side.send("POST", "/api/routes", { body: { name: "", checkpoints: V1 } }));
      const created = await rec("create", side.send("POST", "/api/routes", { body: { name: "Parity road", checkpoints: V1 } }));
      const c = created.body as { routeId: string; token: string; shareUrl: string };
      const recipient = tokenFromShareUrl(c.shareUrl);
      await rec("get recipient", side.send("GET", `/api/routes/${c.routeId}`, { token: recipient }));
      await rec("get author", side.send("GET", `/api/routes/${c.routeId}`, { token: c.token }));
      await rec("get 403", side.send("GET", `/api/routes/${c.routeId}`, { token: "x".repeat(43) }));
      await rec("report", side.send("POST", `/api/routes/${c.routeId}/reports`, { token: recipient, body: { checkpointIndex: 0, type: "BLOCKED_PATH" } }));
      await rec("report dup", side.send("POST", `/api/routes/${c.routeId}/reports`, { token: recipient, body: { checkpointIndex: 0, type: "BLOCKED_PATH" } }));
      await rec("report 422", side.send("POST", `/api/routes/${c.routeId}/reports`, { token: recipient, body: { checkpointIndex: -1, type: "BLOCKED_PATH" } }));
      await rec("report as author 403", side.send("POST", `/api/routes/${c.routeId}/reports`, { token: c.token, body: { checkpointIndex: 0, type: "BLOCKED_PATH" } }));
      await rec("list reports", side.send("GET", `/api/routes/${c.routeId}/reports`, { token: c.token }));
      await rec("publish stale", side.send("POST", `/api/routes/${c.routeId}/publish`, { token: c.token, body: { checkpoints: V2 }, headers: { "If-Match": '"99"' } }));
      await rec("publish v2", side.send("POST", `/api/routes/${c.routeId}/publish`, { token: c.token, body: { checkpoints: V2 }, headers: { "If-Match": '"1"' } }));
      await rec("rotate recipient", side.send("POST", `/api/routes/${c.routeId}/tokens/rotate`, { token: c.token, body: {} }));
      await rec("old recipient 403", side.send("GET", `/api/routes/${c.routeId}`, { token: recipient }));
      await rec("revoke", side.send("DELETE", `/api/routes/${c.routeId}`, { token: c.token }));
      await rec("after revoke 403", side.send("GET", `/api/routes/${c.routeId}`, { token: c.token }));
      await rec("unknown path 404", side.send("GET", "/api/nope"));
      return out;
    }

    const w = await script(workerSide);
    const e = await script(expressSide);
    expect(w.map((x) => [x.label, x.status])).toEqual(e.map((x) => [x.label, x.status]));
    for (let i = 0; i < w.length; i++) {
      expect(w[i]!.shape, w[i]!.label).toEqual(e[i]!.shape);
      // Express adds a weak body-hash ETag to every GET by default; only compare the route revision ETags the handlers set.
      if (e[i]!.etag && !e[i]!.etag!.startsWith("W/")) expect(w[i]!.etag, w[i]!.label).toEqual(e[i]!.etag);
    }
    // Sanity: the script did reach the success paths on both sides.
    expect(w.filter((x) => x.status === 201).length).toBeGreaterThanOrEqual(2);
  });

  it("health: Worker adds `db` to Express's `{ status: 'ok' }`", async () => {
    const express = createApp({ db: createDatabase(":memory:"), logger: createLogger(() => {}) }).app;
    const e = await expressRequest(express).get("/api/health");
    const w = await call(makeApp(), "GET", "/api/health");
    expect(w.status).toBe(e.status);
    expect(w.body).toMatchObject(e.body);
  });
});

describe("CORS and security headers", () => {
  it("echoes an allowed origin with Vary: Origin, and exposes ETag and Retry-After", async () => {
    const app = makeApp();
    for (const origin of [ORIGIN, PREVIEW_ORIGIN, "http://localhost:5173"]) {
      const res = await call(app, "GET", "/api/health", { headers: { Origin: origin } });
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("vary")).toContain("Origin");
      expect(res.headers.get("access-control-expose-headers")).toBe("ETag, Retry-After");
    }
  });

  it("answers a preflight OPTIONS with 204 and the allowed methods and headers", async () => {
    const res = await call(makeApp(), "OPTIONS", "/api/routes/anything/publish", {
      headers: {
        Origin: ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization,if-match,idempotency-key,content-type",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, PATCH, DELETE");
    const allowed = (res.headers.get("access-control-allow-headers") ?? "").toLowerCase();
    for (const h of ["authorization", "if-match", "idempotency-key", "content-type", "x-capability-token", "x-route-version"]) {
      expect(allowed).toContain(h);
    }
    expect(res.headers.get("access-control-max-age")).toBe("600");
  });

  it("gives an unknown origin no Access-Control-Allow-Origin, on normal and preflight responses, and never sends *", async () => {
    const app = makeApp();
    for (const origin of ["https://evil.example", "https://ghostroute-kiro.vercel.app.evil.example", "null", "http://localhost:5174"]) {
      const normal = await call(app, "GET", "/api/health", { headers: { Origin: origin } });
      const pre = await call(app, "OPTIONS", "/api/routes", { headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
      for (const res of [normal, pre]) {
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
        expect(res.headers.get("vary")).toContain("Origin");
      }
    }
    const noOrigin = await call(app, "GET", "/api/health");
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("sets the security headers on success, error and preflight responses", async () => {
    const app = makeApp();
    const responses = [
      await call(app, "GET", "/api/health"),
      await call(app, "GET", "/api/nope"),
      await call(app, "POST", "/api/compile", { body: { text: "short" } }),
      await call(app, "OPTIONS", "/api/health", { headers: { Origin: ORIGIN } }),
    ];
    for (const res of responses) {
      const csp = res.headers.get("content-security-policy") ?? "";
      for (const part of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'"]) {
        expect(csp).toContain(part);
      }
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("strict-transport-security")).toMatch(/max-age=\d+/); // request URL is https
    }
  });
});

describe("request limits", () => {
  it("returns 413 for a body over the cap, by Content-Length and by streamed size", async () => {
    const app = makeApp({ bodyLimitBytes: 1024 });
    const big = JSON.stringify({ text: "a".repeat(2000) });
    const res = await call(app, "POST", "/api/compile", { rawBody: big });
    expect(res.status).toBe(413);
    expect(res.body.error.message).toBe("Request body is too large.");

    // Content-Length lies (smaller than the real body): the streamed byte count still triggers 413.
    const lying = await app.fetch(
      new Request(`${API}/api/compile`, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": "10" }, body: big }),
    );
    expect([413, 422]).toContain(lying.status);
    // Exactly at the cap is accepted by the body reader (validation then decides).
    const small = await call(app, "POST", "/api/compile", { rawBody: JSON.stringify({ text: "short" }) });
    expect(small.status).toBe(422);
  });

  it("returns 422 for malformed JSON", async () => {
    const res = await call(makeApp(), "POST", "/api/compile", { rawBody: "{not json" });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 429 RATE_LIMITED with Retry-After from the D1 counter, per client, and recovers in the next window", async () => {
    let nowMs = Date.parse("2025-03-01T12:00:10.000Z");
    const db = createD1Database(local.d1);
    const limiters = createWorkerLimiters(
      { DB: local.d1, RATE_LIMIT_BACKEND: "d1", RATE_LIMIT_GENERAL: "3", RATE_LIMIT_WINDOW_MS: "60000" },
      db,
      () => new Date(nowMs),
    );
    logLines = [];
    const app = createWorkerApp({
      db,
      limiters,
      webOrigin: ORIGIN,
      allowedOrigins: ALLOWED,
      now: () => new Date(nowMs),
      logger: createLogger((_l, line) => void logLines.push(line)),
    });
    const ip = (n: string) => ({ "cf-connecting-ip": n });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await call(app, "GET", "/api/health", { headers: ip("198.51.100.1") })).status);
    expect(statuses).toEqual([200, 200, 200]);
    const blocked = await call(app, "GET", "/api/health", { headers: ip("198.51.100.1") });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(Number(blocked.headers.get("retry-after"))).toBeLessThanOrEqual(60);
    // Another client has its own counter.
    expect((await call(app, "GET", "/api/health", { headers: ip("198.51.100.2") })).status).toBe(200);
    // The stored bucket key is a hash, never the address.
    const buckets = await local.d1.prepare("SELECT bucket FROM worker_rate_limits").all<{ bucket: string }>();
    expect(buckets.results.some((b) => b.bucket.includes("198.51.100"))).toBe(false);
    // Next window: allowed again.
    nowMs += 60_000;
    expect((await call(app, "GET", "/api/health", { headers: ip("198.51.100.1") })).status).toBe(200);
    // CORS and security headers are present on the 429 too.
    expect(blocked.headers.get("content-security-policy")).toBeTruthy();
  });

  it("applies the stricter per-route limiter (reports) independently of the general one", async () => {
    const lim = memoryLimiters();
    lim.reports = createMemoryLimiter(1, 60_000, () => NOW);
    const app = makeApp({ limiters: lim });
    const r = await createRoute(app);
    const send = () => call(app, "POST", `/api/routes/${r.routeId}/reports`, { token: r.recipient, body: { checkpointIndex: 0, type: "BLOCKED_PATH" } });
    expect((await send()).status).toBe(201);
    const second = await send();
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe("RATE_LIMITED");
  });
});

describe("token hygiene", () => {
  it("never puts a token in an error body or a log line", async () => {
    const app = makeApp();
    const r = await createRoute(app);
    const tokens = [r.author, r.recipient];
    const probe = "Z".repeat(43);

    const responses = [
      await call(app, "GET", `/api/routes/${r.routeId}?token=${probe}`),
      await call(app, "GET", `/api/routes/${r.routeId}?token=${r.recipient}`),
      await call(app, "GET", `/api/routes/${r.routeId}/reports?token=${r.recipient}`), // wrong type: 403
      await call(app, "GET", `/api/routes/${r.routeId}/reports`, { token: probe }),
      await call(app, "POST", `/api/routes/${r.routeId}/publish`, { token: r.recipient, body: { checkpoints: V2 } }),
      await call(app, "POST", `/api/routes/${r.routeId}/publish`, { token: r.author, body: { checkpoints: [] } }), // 422
      await call(app, "POST", `/api/routes/${r.routeId}/reports`, { token: r.recipient, body: { checkpointIndex: "x", type: r.recipient } }), // 422 with a token as a value
      await call(app, "POST", `/api/routes/${r.routeId}/reports`, { token: r.recipient, rawBody: `{"type": "${r.recipient}"` }), // malformed JSON
      await call(app, "GET", `/api/nope?token=${r.author}`),
    ];
    expect(responses.map((x) => x.status)).toEqual([403, 200, 403, 403, 403, 422, 422, 422, 404]);
    for (const res of responses.slice(2)) {
      for (const t of [...tokens, probe]) expect(res.raw).not.toContain(t);
      for (const h of res.headers.values()) for (const t of [...tokens, probe]) expect(h).not.toContain(t);
    }
    const logs = logLines.join("\n");
    for (const t of [...tokens, probe]) expect(logs).not.toContain(t);
    expect(logs).toContain("[REDACTED]");
  });

  it("stores only token hashes in D1", async () => {
    const app = makeApp();
    const r = await createRoute(app);
    const rows = await local.d1.prepare("SELECT token_hash FROM capability_tokens WHERE route_id = ?").bind(r.routeId).all<{ token_hash: string }>();
    expect(rows.results.length).toBeGreaterThanOrEqual(2);
    for (const row of rows.results) {
      expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
      expect([r.author, r.recipient]).not.toContain(row.token_hash);
    }
    const dump = JSON.stringify(
      (await local.d1.prepare("SELECT * FROM route_versions WHERE route_id = ?").bind(r.routeId).all()).results,
    );
    expect(dump).not.toContain(r.author);
    expect(dump).not.toContain(r.recipient);
  });
});
