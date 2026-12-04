import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import { createDatabase } from "../db/client";
import { FAKE_KEY, mockFetch } from "../handlers/geoTestkit";
import { createLogger } from "../logger";
import { request } from "./testkit";

const NOW = new Date("2025-03-01T12:00:00.000Z");

function make(env: Record<string, string | undefined> = { GEOAPIFY_API_KEY: FAKE_KEY }, geoLimit = 1_000_000) {
  const lines: string[] = [];
  const raw = createDatabase(":memory:");
  const f = mockFetch();
  const { app } = createApp({
    db: raw,
    logger: createLogger((_l, line) => void lines.push(line)),
    rateLimits: { general: 1_000_000, tokenBearing: 1_000_000, reports: 1_000_000, compile: 1_000_000, createRoute: 1_000_000, geo: geoLimit },
    now: () => NOW,
    geoEnv: () => env,
    geoFetch: f.fetchImpl,
  });
  return { app, raw, lines, ...f };
}

describe("Express /api/geo", () => {
  it("serves status, autocomplete, reverse and route", async () => {
    const { app } = make();
    expect((await request(app).get("/api/geo/status")).body).toEqual({ available: true });
    const ac = await request(app).get("/api/geo/autocomplete").query({ text: "blue gate" });
    expect(ac.status).toBe(200);
    expect(ac.body.candidates.length).toBeGreaterThan(0);
    const rev = await request(app).get("/api/geo/reverse").query({ lat: 6.5, lon: 3.3 });
    expect(rev.body.candidate.label).toContain("Green Door");
    const route = await request(app).post("/api/geo/route").send({ mode: "walk", waypoints: [{ lat: 6.5, lng: 3.3 }, { lat: 6.6, lng: 3.4 }] });
    expect(route.status).toBe(200);
    expect(route.body.route.provider).toBe("geoapify");
  });

  it("422 on bad query values", async () => {
    const { app } = make();
    expect((await request(app).get("/api/geo/reverse").query({ lat: 91, lon: 0 })).status).toBe(422);
    expect((await request(app).get("/api/geo/autocomplete").query({ text: "x".repeat(201) })).status).toBe(422);
    expect((await request(app).get("/api/geo/autocomplete")).status).toBe(422);
  });

  it("NO_KEY returns 200 for geo endpoints and leaves other endpoints unchanged", async () => {
    const { app } = make({});
    expect((await request(app).get("/api/geo/autocomplete").query({ text: "blue gate" })).body).toEqual({ available: false, reason: "NO_KEY" });
    expect((await request(app).get("/api/geo/status")).body).toEqual({ available: false, reason: "NO_KEY" });
    expect((await request(app).get("/api/health")).status).toBe(200);
    expect((await request(app).post("/api/compile").send({ text: "Turn left at the blue gate then stop at the green door" })).status).toBe(200);
  });

  it("per-IP rate limit is 429 RATE_LIMITED, distinct from QUOTA_EXHAUSTED", async () => {
    const { app } = make({ GEOAPIFY_API_KEY: FAKE_KEY }, 1);
    expect((await request(app).get("/api/geo/autocomplete").query({ text: "one two" })).status).toBe(200);
    const limited = await request(app).get("/api/geo/autocomplete").query({ text: "one two" });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("RATE_LIMITED");
    expect((await request(app).get("/api/geo/status")).status).toBe(200); // status is not geo-limited
  });

  it("quota exhaustion is 429 QUOTA_EXHAUSTED, the IP is stored hashed, and the device header is a separate bucket", async () => {
    const { app, raw } = make({ GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP_PER_DEVICE: "1" });
    const dev = (id: string) => ({ "X-GhostRoute-Device": id.repeat(20) });
    expect((await request(app).get("/api/geo/autocomplete").query({ text: "one two" }).set(dev("a"))).status).toBe(200);
    const blocked = await request(app).get("/api/geo/autocomplete").query({ text: "three four" }).set(dev("a"));
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("QUOTA_EXHAUSTED");
    expect((await request(app).get("/api/geo/autocomplete").query({ text: "three four" }).set(dev("b"))).status).toBe(200);
    const rows = raw.prepare("SELECT ip_hash FROM geo_usage_ip").all() as { ip_hash: string }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("request logs omit the query string, and no key reaches logs or bodies", async () => {
    const { app, lines } = make();
    const res = await request(app).get("/api/geo/reverse").query({ lat: 6.51234, lon: 3.31234 });
    const all = lines.join("\n") + JSON.stringify(res.body);
    expect(all).not.toContain("6.51234");
    expect(all).not.toContain("3.31234");
    expect(all).not.toContain(FAKE_KEY);
    expect(lines.some((l) => l.includes("/api/geo/reverse"))).toBe(true);
  });
});
