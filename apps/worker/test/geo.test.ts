// Worker /api/geo/* on a local D1 (Miniflare), with a mocked Geoapify fetch. Synthetic data only.
// **Validates: Requirements 12.4, 12.5, 12.6, 12.9, 14.1, 15.3**
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../api/src/app";
import { createDatabase } from "../../api/src/db/client";
import { FAKE_KEY, mockFetch } from "../../api/src/handlers/geoTestkit";
import { createLogger } from "../../api/src/logger";
import { request as expressRequest } from "../../api/src/routes/testkit";
import { createWorkerApp, type WorkerApp } from "../src/app";
import { createD1Database } from "../src/d1Adapter";
import type { Env } from "../src/env";
import { createMemoryLimiter, createWorkerLimiters, type WorkerLimiters } from "../src/rateLimit";
import { createLocalD1, type LocalD1 } from "./d1Testkit";

const API = "https://api.example.test";
const NOW = new Date("2025-03-01T12:00:00.000Z");
const ROUTE = { mode: "walk", waypoints: [{ lat: 6.5, lng: 3.3 }, { lat: 6.6, lng: 3.4 }] };

let local: LocalD1;
let lines: string[];
beforeAll(async () => {
  local = await createLocalD1();
});
afterAll(async () => {
  await local.dispose();
});
beforeEach(async () => {
  for (const t of ["geo_usage", "geo_usage_ip", "geo_usage_device", "geo_cache", "worker_rate_limits"]) {
    await local.d1.prepare(`DELETE FROM ${t}`).run();
  }
});

function memoryLimiters(geo = 1_000_000): WorkerLimiters {
  const mk = (n = 1_000_000) => createMemoryLimiter(n, 60_000, () => NOW);
  return { general: mk(), tokenBearing: mk(), reports: mk(), compile: mk(), createRoute: mk(), geo: mk(geo) };
}

function makeWorker(env: Record<string, string | undefined>, limiters = memoryLimiters()) {
  lines = [];
  const f = mockFetch();
  const app: WorkerApp = createWorkerApp({
    db: createD1Database(local.d1),
    limiters,
    webOrigin: "https://app.example.test",
    logger: createLogger((_l, line) => void lines.push(line)),
    now: () => NOW,
    geoEnv: env,
    geoFetch: f.fetchImpl,
  });
  return { app, ...f };
}

async function call(app: WorkerApp, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.fetch(
    new Request(`${API}${path}`, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  );
  const raw = await res.text();
  return { status: res.status, body: raw ? (JSON.parse(raw) as any) : null, raw }; // eslint-disable-line @typescript-eslint/no-explicit-any -- JSON under test
}

describe("Worker /api/geo", () => {
  it("serves all four endpoints", async () => {
    const { app } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY });
    expect((await call(app, "GET", "/api/geo/status")).body).toEqual({ available: true });
    const ac = await call(app, "GET", "/api/geo/autocomplete?text=blue%20gate");
    expect(ac.status).toBe(200);
    expect(ac.body.candidates.length).toBeGreaterThan(0);
    expect((await call(app, "GET", "/api/geo/reverse?lat=6.5&lon=3.3")).body.candidate.label).toContain("Green Door");
    expect((await call(app, "POST", "/api/geo/route", ROUTE)).body.route.provider).toBe("geoapify");
  });

  it("NO_KEY is 200 for geo endpoints and other endpoints are unchanged", async () => {
    const { app } = makeWorker({});
    expect((await call(app, "GET", "/api/geo/autocomplete?text=blue%20gate")).body).toEqual({ available: false, reason: "NO_KEY" });
    expect((await call(app, "GET", "/api/health")).status).toBe(200);
  });

  it("422 on bad input, and unknown query params and user URLs never reach the provider", async () => {
    const { app, calls } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY });
    expect((await call(app, "GET", "/api/geo/reverse?lat=91&lon=0")).status).toBe(422);
    expect((await call(app, "GET", `/api/geo/autocomplete?text=${"x".repeat(201)}`)).status).toBe(422);
    expect(calls).toHaveLength(0);
    await call(app, "GET", "/api/geo/autocomplete?text=blue%20gate&url=https%3A%2F%2Fevil.example.test&host=evil.example.test");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.host).toBe("api.geoapify.com");
    expect(Object.keys(calls[0]?.params ?? {}).sort()).toEqual(["apiKey", "format", "limit", "text"]);
  });

  it("quota exhaustion is 429 QUOTA_EXHAUSTED in D1, a cache hit still returns 200", async () => {
    const { app } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP: "1" });
    expect((await call(app, "GET", "/api/geo/autocomplete?text=one%20two")).status).toBe(200);
    const blocked = await call(app, "GET", "/api/geo/autocomplete?text=three%20four");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("QUOTA_EXHAUSTED");
    expect((await call(app, "GET", "/api/geo/autocomplete?text=one%20two")).status).toBe(200);
    expect((await call(app, "GET", "/api/geo/status")).body).toEqual({ available: false, reason: "QUOTA_EXHAUSTED" });
  });

  it("per-device cap and hashed IP storage", async () => {
    const { app } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP_PER_DEVICE: "1" });
    const h = (c: string) => ({ "x-ghostroute-device": c.repeat(20), "cf-connecting-ip": "203.0.113.9" });
    expect((await call(app, "GET", "/api/geo/autocomplete?text=one%20two", undefined, h("a"))).status).toBe(200);
    expect((await call(app, "GET", "/api/geo/autocomplete?text=three%20four", undefined, h("a"))).body.error.code).toBe("QUOTA_EXHAUSTED");
    const rows = (await local.d1.prepare("SELECT ip_hash FROM geo_usage_ip").all<{ ip_hash: string }>()).results;
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.ip_hash).not.toContain("203.0.113.9");
    }
  });

  it("the per-IP limiter returns 429 RATE_LIMITED (memory and D1 backends)", async () => {
    const { app } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY }, memoryLimiters(1));
    expect((await call(app, "GET", "/api/geo/autocomplete?text=one%20two")).status).toBe(200);
    const limited = await call(app, "GET", "/api/geo/autocomplete?text=one%20two");
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");

    const env = { RATE_LIMIT_BACKEND: "d1", RATE_LIMIT_GEO: "1" } as unknown as Env;
    const d1 = createD1Database(local.d1);
    const d1Limiters = createWorkerLimiters(env, d1, () => NOW);
    const { app: app2 } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY }, d1Limiters);
    expect((await call(app2, "GET", "/api/geo/reverse?lat=1&lon=2")).status).toBe(200);
    expect((await call(app2, "GET", "/api/geo/reverse?lat=1&lon=2")).body.error.code).toBe("RATE_LIMITED");
  });

  it("no key, coordinates or search text in logs or bodies", async () => {
    const { app } = makeWorker({ GEOAPIFY_API_KEY: FAKE_KEY });
    const r = await call(app, "GET", "/api/geo/reverse?lat=6.51234&lon=3.31234");
    const all = lines.join("\n") + r.raw;
    expect(all).not.toContain(FAKE_KEY);
    expect(all).not.toContain("6.51234");
    expect(all).not.toContain("3.31234");
  });
});

describe("parity with Express for /api/geo", () => {
  it("returns the same status and body for the same requests", async () => {
    const env = { GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP: "3" };
    const w = makeWorker(env);
    const ef = mockFetch();
    const express = createApp({
      db: createDatabase(":memory:"),
      logger: createLogger(() => {}),
      now: () => NOW,
      rateLimits: { general: 1_000_000, tokenBearing: 1_000_000, reports: 1_000_000, compile: 1_000_000, createRoute: 1_000_000, geo: 1_000_000 },
      geoEnv: () => env,
      geoFetch: ef.fetchImpl,
    }).app;
    const ex = async (method: "get" | "post", path: string, body?: unknown) => {
      const agent = expressRequest(express) as unknown as Record<string, (u: string) => any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- supertest chain
      const req = agent[method]!(path);
      const res = await (body !== undefined ? req.send(body) : req);
      return { status: res.status as number, body: res.body as unknown };
    };
    const steps: [("get" | "post"), string, unknown?][] = [
      ["get", "/api/geo/status"],
      ["get", "/api/geo/autocomplete?text=blue%20gate"],
      ["get", "/api/geo/autocomplete?text=ab"],
      ["get", "/api/geo/reverse?lat=6.5&lon=3.3"],
      ["get", "/api/geo/reverse?lat=95&lon=3.3"],
      ["post", "/api/geo/route", ROUTE],
      ["post", "/api/geo/route", { mode: "walk", waypoints: [] }],
      ["get", "/api/geo/autocomplete?text=other%20place"], // global cap of 3 spent by now: 429
      ["get", "/api/geo/autocomplete?text=blue%20gate"], // cache hit
      ["get", "/api/geo/status"],
    ];
    for (const [method, path, body] of steps) {
      const a = await call(w.app, method.toUpperCase(), path, body);
      const b = await ex(method, path, body);
      expect({ path, status: a.status, body: a.body }).toEqual({ path, status: b.status, body: b.body });
    }
  });
});
