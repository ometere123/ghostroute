import type { Checkpoint } from "@ghostroute/core";
import * as fc from "fast-check";
import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { getCurrentRouteVersion, getRoute, listRouteVersions } from "../db/routes";
import { buildRouteSnapshot } from "../handlers/routes";
import { createLogger } from "../logger";
import { hashToken } from "../services/token.service";

function setup() {
  const raw = createDatabase(":memory:");
  const { app, context } = createApp({
    db: raw,
    logger: createLogger(() => {}),
    rateLimits: { general: 1_000_000, createRoute: 1_000_000 },
    webOrigin: "https://app.example.test",
  });
  return { raw, app, context };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

function makeCheckpoints(shapes: { instruction: string; cues: string[]; recovery?: string }[], base = 0): Checkpoint[] {
  let next = base;
  return shapes.map((s) => ({
    id: uuid(next++),
    instruction: s.instruction,
    landmarkCues: s.cues.map((description) => ({ id: uuid(next++), description })),
    ...(s.recovery !== undefined ? { recoveryInstructions: s.recovery } : {}),
  }));
}

const text = fc.stringMatching(/^[a-zA-Z0-9][a-zA-Z0-9 ,.'-]{0,39}$/);
const shapeArb = fc.record(
  {
    instruction: text,
    cues: fc.array(text, { minLength: 1, maxLength: 3 }),
    recovery: text,
  },
  { requiredKeys: ["instruction", "cues"] },
);
const checkpointsArb = fc
  .array(shapeArb, { minLength: 2, maxLength: 6 })
  .map((shapes) => makeCheckpoints(shapes));

const sample = makeCheckpoints([
  { instruction: "Start at the blue gate", cues: ["Blue gate"] },
  { instruction: "Turn left at the kiosk", cues: ["Kiosk"], recovery: "Ask at the shop" },
]);

const tokenFromShareUrl = (shareUrl: string) => new URL(shareUrl).searchParams.get("token") as string;

describe("server-side clarification question gate", () => {
  const q = (status: "UNRESOLVED" | "RESOLVED", answer?: string) => ({
    id: uuid(900),
    text: "Which gate?",
    targetType: "CHECKPOINT" as const,
    targetId: sample[0]?.id,
    status,
    ...(answer !== undefined ? { answer } : {}),
  });

  it("rejects create and publish with an unresolved question (422) and accepts resolved ones", async () => {
    const { app } = setup();
    const bad = await request(app).post("/api/routes").send({ name: "R", checkpoints: sample, clarificationQuestions: [q("UNRESOLVED")] });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain("UNRESOLVED_QUESTIONS");
    const short = await request(app).post("/api/routes").send({ name: "R", checkpoints: sample, clarificationQuestions: [q("RESOLVED", "ab")] });
    expect(short.status).toBe(422);
    const ok = await request(app).post("/api/routes").send({ name: "R", checkpoints: sample, clarificationQuestions: [q("RESOLVED", "The blue one")] });
    expect(ok.status).toBe(201);
    const pub = await request(app)
      .post(`/api/routes/${ok.body.routeId}/versions`)
      .set("Authorization", `Bearer ${ok.body.token}`)
      .send({ checkpoints: sample, clarificationQuestions: [q("UNRESOLVED")] });
    expect(pub.status).toBe(422);
    expect(JSON.stringify(pub.body)).toContain("UNRESOLVED_QUESTIONS");
  });
});

describe("POST /api/routes", () => {
  it("creates a published route, returns tokens once and stores only hashes", async () => {
    const { app, raw } = setup();
    const res = await request(app).post("/api/routes").send({ name: "Market road", checkpoints: sample });
    expect(res.status).toBe(201);
    expect(res.body.version).toBe(1);
    expect(res.body.token).toHaveLength(43);
    const recipient = tokenFromShareUrl(res.body.shareUrl);
    expect(recipient).toHaveLength(43);
    expect(res.body.shareUrl.startsWith(`https://app.example.test/route/${res.body.routeId}?token=`)).toBe(true);
    const rows = raw.prepare("SELECT token_hash, capability_type FROM capability_tokens").all() as {
      token_hash: string;
      capability_type: string;
    }[];
    expect(rows.map((r) => r.capability_type).sort()).toEqual(["AUTHOR", "RECIPIENT"]);
    expect(rows.map((r) => r.token_hash)).toContain(await hashToken(res.body.token));
    const dump = JSON.stringify(raw.prepare("SELECT * FROM routes").all()) + JSON.stringify(rows);
    expect(dump).not.toContain(res.body.token);
    expect(dump).not.toContain(recipient);
  });

  it("returns 422 with per-field errors for an invalid body", async () => {
    const { app, raw } = setup();
    const res = await request(app).post("/api/routes").send({ name: "", checkpoints: [] });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(res.body.error.fields.map((f: { field: string }) => f.field)).toEqual(expect.arrayContaining(["name", "checkpoints"]));
    expect((raw.prepare("SELECT COUNT(*) c FROM routes").get() as { c: number }).c).toBe(0);
  });

  it("re-checks the publish gate server-side and lists blocking categories", async () => {
    const { app, raw } = setup();
    const bad = makeCheckpoints([
      { instruction: "   ", cues: ["Gate"] },
      { instruction: "Go on", cues: ["Kiosk"] },
    ]);
    const res = await request(app).post("/api/routes").send({ name: "Bad", checkpoints: bad });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain("MISSING_INSTRUCTIONS");
    expect((raw.prepare("SELECT COUNT(*) c FROM routes").get() as { c: number }).c).toBe(0);
  });

  it("does not create a second route for a retried Idempotency-Key and returns no tokens", async () => {
    const { app, raw } = setup();
    const body = { name: "Market road", checkpoints: sample };
    const first = await request(app).post("/api/routes").set("Idempotency-Key", "key-12345678").send(body);
    const retry = await request(app).post("/api/routes").set("Idempotency-Key", "key-12345678").send(body);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(409);
    expect(retry.body.error.fields[0]).toEqual({ field: "routeId", message: first.body.routeId });
    expect(JSON.stringify(retry.body)).not.toContain(first.body.token);
    expect((raw.prepare("SELECT COUNT(*) c FROM routes").get() as { c: number }).c).toBe(1);
    const other = await request(app)
      .post("/api/routes")
      .set("Idempotency-Key", "key-12345678")
      .send({ name: "Different", checkpoints: sample });
    expect(other.status).toBe(422);
    const badKey = await request(app).post("/api/routes").set("Idempotency-Key", "short").send(body);
    expect(badKey.status).toBe(422);
  });
});

describe("POST /api/routes/:routeId/publish", () => {
  async function created(app: ReturnType<typeof setup>["app"]) {
    const res = await request(app).post("/api/routes").send({ name: "Market road", checkpoints: sample });
    return { routeId: res.body.routeId as string, author: res.body.token as string, recipient: tokenFromShareUrl(res.body.shareUrl) };
  }
  const publish = (app: ReturnType<typeof setup>["app"], routeId: string, token: string | null) => {
    const r = request(app).post(`/api/routes/${routeId}/publish`);
    return (token ? r.set("Authorization", `Bearer ${token}`) : r);
  };

  it("publishes version 2, supersedes version 1 and returns a fresh share URL", async () => {
    const { app, context } = setup();
    const { routeId, author, recipient } = await created(app);
    const next = makeCheckpoints([
      { instruction: "Start at the blue gate", cues: ["Blue gate"] },
      { instruction: "Turn right at the tailor", cues: ["Tailor"] },
    ], 100);
    const res = await publish(app, routeId, author).send({ checkpoints: next });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(2);
    expect(res.body.token).toBe(author);
    expect(tokenFromShareUrl(res.body.shareUrl)).not.toBe(recipient);
    const versions = await listRouteVersions(context.db, routeId);
    expect(versions.map((v) => [v.version_number, v.status])).toEqual([[1, "SUPERSEDED"], [2, "CURRENT"]]);
    expect((await getRoute(context.db, routeId))?.current_version).toBe(2);
  });

  it("returns the same 403 for missing, recipient, other-route and unknown tokens", async () => {
    const { app } = setup();
    const a = await created(app);
    const b = await created(app);
    const results = await Promise.all([
      publish(app, a.routeId, null).send({ checkpoints: sample }),
      publish(app, a.routeId, a.recipient).send({ checkpoints: sample }),
      publish(app, a.routeId, b.author).send({ checkpoints: sample }),
      publish(app, a.routeId, "A".repeat(43)).send({ checkpoints: sample }),
      publish(app, "00000000-0000-4000-8000-0000000000ff", a.author).send({ checkpoints: sample }),
    ]);
    for (const r of results) expect(r.status).toBe(403);
    for (const r of results) expect(r.body).toEqual(results[0]?.body);
  });

  it("rejects a stale If-Match with 409 and writes nothing; accepts the current revision", async () => {
    const { app, context } = setup();
    const { routeId, author } = await created(app);
    const stale = await publish(app, routeId, author).set("If-Match", '"99"').send({ checkpoints: sample });
    expect(stale.status).toBe(409);
    expect((await listRouteVersions(context.db, routeId)).length).toBe(1);
    const ok = await publish(app, routeId, author).set("If-Match", '"1"').send({ checkpoints: sample });
    expect(ok.status).toBe(200);
    expect(ok.headers["etag"]).toBe('"2"');
    const again = await publish(app, routeId, author).set("If-Match", '"1"').send({ checkpoints: sample });
    expect(again.status).toBe(409);
    expect((await listRouteVersions(context.db, routeId)).length).toBe(2);
    const malformed = await publish(app, routeId, author).set("If-Match", "abc").send({ checkpoints: sample });
    expect(malformed.status).toBe(422);
  });

  it("does not publish twice for a retried Idempotency-Key", async () => {
    const { app, context } = setup();
    const { routeId, author } = await created(app);
    const first = await publish(app, routeId, author).set("Idempotency-Key", "pub-key-1234").send({ checkpoints: sample });
    const retry = await publish(app, routeId, author).set("Idempotency-Key", "pub-key-1234").send({ checkpoints: sample });
    expect(first.status).toBe(200);
    expect(retry.status).toBe(409);
    expect(retry.body.error.message).toContain("version 2");
    expect((await listRouteVersions(context.db, routeId)).length).toBe(2);
  });

  it("returns 422 for a non-publishable body before any authorization lookup", async () => {
    const { app } = setup();
    const { routeId, author } = await created(app);
    const res = await publish(app, routeId, author).send({ checkpoints: [] });
    expect(res.status).toBe(422);
  });
});

describe("Property tests", () => {
  // Property 11: Route snapshot round-trip
  // **Validates: Requirements 5.6, 7.2**
  it("Property 11: a published route read back has identical checkpoints, cues and recovery instructions", async () => {
    const { app, context } = setup();
    await fc.assert(
      fc.asyncProperty(fc.stringMatching(/^[a-zA-Z][a-zA-Z0-9 ]{0,30}$/), checkpointsArb, checkpointsArb, async (name, first, second) => {
        const created = await request(app).post("/api/routes").send({ name, checkpoints: first });
        if (created.status !== 201) return false;
        const routeId = created.body.routeId as string;
        const read = async () => {
          const route = await getRoute(context.db, routeId);
          const version = await getCurrentRouteVersion(context.db, routeId);
          return route && version ? buildRouteSnapshot(route, version) : null;
        };
        const snap1 = await read();
        if (!snap1 || snap1.version !== 1 || snap1.name !== name) return false;
        if (JSON.stringify(snap1.checkpoints) !== JSON.stringify(first)) return false;
        const pub = await request(app)
          .post(`/api/routes/${routeId}/publish`)
          .set("Authorization", `Bearer ${created.body.token as string}`)
          .send({ checkpoints: second });
        if (pub.status !== 200) return false;
        const snap2 = await read();
        return !!snap2 && snap2.version === 2 && snap2.name === name && JSON.stringify(snap2.checkpoints) === JSON.stringify(second);
      }),
      { numRuns: 100 },
    );
  });

  // Property 10: Version monotonicity (API layer)
  // **Validates: Requirements 5.5, 14.2**
  it("Property 10: each publish through the API increments the version by exactly 1", async () => {
    const { app, context } = setup();
    await fc.assert(
      fc.asyncProperty(checkpointsArb, fc.array(checkpointsArb, { minLength: 1, maxLength: 4 }), async (first, later) => {
        const created = await request(app).post("/api/routes").send({ name: "Route", checkpoints: first });
        if (created.status !== 201 || created.body.version !== 1) return false;
        const routeId = created.body.routeId as string;
        let previous = 1;
        for (const checkpoints of later) {
          const res = await request(app)
            .post(`/api/routes/${routeId}/publish`)
            .set("Authorization", `Bearer ${created.body.token as string}`)
            .send({ checkpoints });
          if (res.status !== 200 || res.body.version !== previous + 1) return false;
          previous = res.body.version as number;
        }
        const numbers = (await listRouteVersions(context.db, routeId)).map((v) => v.version_number);
        return numbers.every((n, i) => n === i + 1) && numbers.length === later.length + 1;
      }),
      { numRuns: 100 },
    );
  });
});
