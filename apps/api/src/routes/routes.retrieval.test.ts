import type { Checkpoint } from "@ghostroute/core";
import * as fc from "fast-check";
import { request } from "./testkit";
import { describe, expect, it } from "vitest";
import { createApp, type AppOptions } from "../app";
import { createDatabase } from "../db/client";
import { insertReport, listReportsForRoute, updateReportStatus } from "../db/reports";
import { getRoute, listRouteVersions } from "../db/routes";
import { insertToken } from "../db/tokens";
import { createLogger } from "../logger";
import { generateCapabilityToken, hashToken } from "../services/token.service";

const BASE = Date.parse("2030-01-01T00:00:00.000Z");

function setup(extra: Partial<AppOptions> = {}) {
  const clock = { t: BASE };
  const raw = createDatabase(":memory:");
  const { app, context } = createApp({
    db: raw,
    logger: createLogger(() => {}),
    rateLimits: { general: 1_000_000, tokenBearing: 1_000_000, createRoute: 1_000_000 },
    webOrigin: "https://app.example.test",
    now: () => new Date(clock.t),
    ...extra,
  });
  return { app, context, clock };
}

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const sample: Checkpoint[] = [
  { id: uuid(1), instruction: "Start at the blue gate", landmarkCues: [{ id: uuid(2), description: "Blue gate" }] },
  { id: uuid(3), instruction: "Turn left at the kiosk", landmarkCues: [{ id: uuid(4), description: "Kiosk" }] },
];

const tokenOf = (shareUrl: string) => new URL(shareUrl).searchParams.get("token") as string;

type App = ReturnType<typeof setup>["app"];

async function create(app: App) {
  const res = await request(app).post("/api/routes").send({ name: "Market road", checkpoints: sample });
  expect(res.status).toBe(201);
  return { routeId: res.body.routeId as string, author: res.body.token as string, recipient: tokenOf(res.body.shareUrl) };
}

const get = (app: App, routeId: string, token: string) =>
  request(app).get(`/api/routes/${routeId}`).set("Authorization", `Bearer ${token}`);

async function rotate(app: App, routeId: string, author: string, body: object = {}) {
  const res = await request(app)
    .post(`/api/routes/${routeId}/tokens/rotate`)
    .set("Authorization", `Bearer ${author}`)
    .send(body);
  return res;
}

describe("GET /api/routes/:routeId", () => {
  it("returns the validated current snapshot with version, status and revision for either token", async () => {
    const { app } = setup();
    const { routeId, author, recipient } = await create(app);
    for (const token of [recipient, author]) {
      const res = await get(app, routeId, token);
      expect(res.status).toBe(200);
      expect(res.body.route).toMatchObject({ id: routeId, version: 1, status: "PUBLISHED", name: "Market road" });
      expect(res.body.revision).toBe(1);
      expect(res.headers["etag"]).toBe('"1"');
    }
    const viaQuery = await request(app).get(`/api/routes/${routeId}?token=${recipient}`);
    expect(viaQuery.status).toBe(200);
  });

  it("serves the newest version through an old share link after a new version is published", async () => {
    const { app } = setup();
    const { routeId, author, recipient } = await create(app);
    const pub = await request(app)
      .post(`/api/routes/${routeId}/versions`)
      .set("Authorization", `Bearer ${author}`)
      .send({ checkpoints: sample });
    expect(pub.status).toBe(200);
    expect(pub.body.version).toBe(2);
    const res = await get(app, routeId, recipient);
    expect(res.body.route.version).toBe(2);
    expect(res.body.revision).toBe(2);
  });

  it("gives the identical 403 for unknown, wrong-route, malformed and missing tokens", async () => {
    const { app } = setup();
    const a = await create(app);
    const b = await create(app);
    const bodies = [
      (await get(app, a.routeId, generateCapabilityToken())).body,
      (await get(app, a.routeId, b.recipient)).body,
      (await get(app, a.routeId, "short")).body,
      (await request(app).get(`/api/routes/${a.routeId}`)).body,
    ];
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(bodies[0].error.code).toBe("FORBIDDEN");
  });
});

describe("DELETE /api/routes/:routeId", () => {
  it("revokes the route and every token; all later reads are 403 with the same message", async () => {
    const { app, context } = setup();
    const { routeId, author, recipient } = await create(app);
    const before = await get(app, routeId, "x".repeat(43));
    const denied = await request(app).delete(`/api/routes/${routeId}`).set("Authorization", `Bearer ${recipient}`);
    expect(denied.status).toBe(403);
    const res = await request(app).delete(`/api/routes/${routeId}`).set("Authorization", `Bearer ${author}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ routeId, status: "REVOKED" });
    expect((await getRoute(context.db, routeId))?.status).toBe("REVOKED");
    for (const token of [author, recipient]) {
      const r = await get(app, routeId, token);
      expect(r.status).toBe(403);
      expect(r.body).toEqual(before.body);
    }
    const again = await request(app).delete(`/api/routes/${routeId}`).set("Authorization", `Bearer ${author}`);
    expect(again.status).toBe(403);
  });
});

describe("POST /api/routes/:routeId/tokens/rotate", () => {
  it("is author-only, keeps the author token and rejects a past expiry", async () => {
    const { app } = setup();
    const { routeId, author, recipient } = await create(app);
    const byRecipient = await request(app)
      .post(`/api/routes/${routeId}/tokens/rotate`)
      .set("Authorization", `Bearer ${recipient}`)
      .send({});
    expect(byRecipient.status).toBe(403);
    const past = await rotate(app, routeId, author, { expiresAt: new Date(BASE - 1000).toISOString() });
    expect(past.status).toBe(422);
    const ok = await rotate(app, routeId, author);
    expect(ok.status).toBe(200);
    expect((await get(app, routeId, author)).status).toBe(200);
    expect((await get(app, routeId, recipient)).status).toBe(403);
  });
});

describe("error codes and limiters", () => {
  it("uses CONFLICT for 409 and RATE_LIMITED for 429; POST /api/routes has its own stricter limit", async () => {
    const { app, context } = setup({ rateLimits: { general: 1_000_000, createRoute: 1 } });
    void context;
    const body = { name: "Market road", checkpoints: sample };
    const first = await request(app).post("/api/routes").set("Idempotency-Key", "key-12345678").send(body);
    expect(first.status).toBe(201);
    const second = await request(app).post("/api/routes").set("Idempotency-Key", "key-12345678").send(body);
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe("RATE_LIMITED");

    const s = setup();
    const c = await create(s.app);
    const stale = await request(s.app)
      .post(`/api/routes/${c.routeId}/versions`)
      .set("Authorization", `Bearer ${c.author}`)
      .set("If-Match", '"99"')
      .send({ checkpoints: sample });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe("CONFLICT");
  });

  it("applies the token-bearing limiter to GET /api/routes/:routeId", async () => {
    const { app } = setup({ rateLimits: { general: 1_000_000, tokenBearing: 1, createRoute: 1_000_000 } });
    const { routeId, recipient } = await create(app);
    expect((await get(app, routeId, recipient)).status).toBe(200);
    expect((await get(app, routeId, recipient)).status).toBe(429);
  });
});

describe("Property tests", () => {
  // Property 13: Token rotation invalidates prior tokens
  // **Validates: Requirements 6.3**
  it("Property 13: only the most recent recipient token is accepted after rotations", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 5 }), async (rotations) => {
        const { app } = setup();
        const { routeId, author, recipient } = await create(app);
        const issued = [recipient];
        for (let i = 0; i < rotations; i++) {
          const res = await rotate(app, routeId, author);
          expect(res.status).toBe(200);
          issued.push(tokenOf(res.body.shareUrl));
        }
        expect(new Set(issued).size).toBe(issued.length);
        const latest = issued[issued.length - 1] as string;
        expect((await get(app, routeId, latest)).status).toBe(200);
        for (const prior of issued.slice(0, -1)) expect((await get(app, routeId, prior)).status).toBe(403);
      }),
      { numRuns: 100 },
    );
  }, 60_000);

  // Property 14: Expired token rejection
  // **Validates: Requirements 6.5, 6.6**
  it("Property 14: any token whose expires_at is not in the future is rejected with 403", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 1_000_000_000 }), // lifetime of the rotated token, ms
        fc.integer({ min: 0, max: 2_000_000_000 }), // time elapsed on the injected clock, ms
        fc.integer({ min: 1, max: 1_000_000_000 }), // how long ago a directly seeded token expired, ms
        fc.constantFrom<"AUTHOR" | "RECIPIENT">("AUTHOR", "RECIPIENT"),
        async (lifetime, elapsed, ago, type) => {
          const { app, context, clock } = setup();
          const { routeId, author } = await create(app);

          const rotated = await rotate(app, routeId, author, { expiresAt: new Date(BASE + lifetime).toISOString() });
          expect(rotated.status).toBe(200);
          const rotatedToken = tokenOf(rotated.body.shareUrl);

          const seeded = generateCapabilityToken();
          await insertToken(context.db, {
            id: crypto.randomUUID(),
            routeId,
            tokenHash: await hashToken(seeded),
            capabilityType: type,
            expiresAt: new Date(BASE - ago).toISOString(),
            now: new Date(BASE - ago - 1).toISOString(),
          });

          clock.t = BASE + elapsed;
          const expired = elapsed >= lifetime;
          expect((await get(app, routeId, rotatedToken)).status).toBe(expired ? 403 : 200);
          expect((await get(app, routeId, seeded)).status).toBe(403);
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);

  // Property 26: Version supersession
  // **Validates: Requirements 14.3, 14.4**
  it("Property 26: publishing supersedes all prior versions and their open reports", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }), // reports seeded per version
        fc.boolean(), // whether one seeded report was already RESOLVED
        async (reportsPerVersion, resolveOne) => {
          const { app, context } = setup();
          const { routeId, author } = await create(app);
          let n = 0;
          let resolvedId: string | null = null;
          for (let v = 1; v <= reportsPerVersion.length; v++) {
            for (let i = 0; i < (reportsPerVersion[v - 1] as number); i++) {
              const id = crypto.randomUUID();
              await insertReport(context.db, {
                id,
                routeId,
                routeVersion: v,
                checkpointIndex: n++ % 2,
                reportType: "MISSING_LANDMARK",
                now: new Date(BASE).toISOString(),
              });
              if (resolveOne && resolvedId === null) {
                resolvedId = id;
                await updateReportStatus(context.db, routeId, id, "RESOLVED", new Date(BASE).toISOString());
              }
            }
            const pub = await request(app)
              .post(`/api/routes/${routeId}/versions`)
              .set("Authorization", `Bearer ${author}`)
              .send({ checkpoints: sample });
            expect(pub.status).toBe(200);
            expect(pub.body.version).toBe(v + 1);
          }
          const latest = reportsPerVersion.length + 1;
          const versions = await listRouteVersions(context.db, routeId);
          expect(versions.map((x) => x.version_number)).toEqual(Array.from({ length: latest }, (_, i) => i + 1));
          for (const row of versions) expect(row.status).toBe(row.version_number === latest ? "CURRENT" : "SUPERSEDED");
          expect((await getRoute(context.db, routeId))?.current_version).toBe(latest);
          for (const r of await listReportsForRoute(context.db, routeId)) {
            expect(r.route_version).toBeLessThan(latest);
            expect(r.status).toBe(r.id === resolvedId ? "RESOLVED" : "SUPERSEDED");
          }
        },
      ),
      { numRuns: 100 },
    );
  }, 60_000);
});
