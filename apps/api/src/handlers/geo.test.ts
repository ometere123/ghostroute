import { describe, expect, it } from "vitest";
import {
  DEVICE_QUOTA_MESSAGE,
  geoQueryToBody,
  handleGeoAutocomplete,
  handleGeoReverse,
  handleGeoRoute,
  handleGeoStatus,
} from "./geo";
import { FAKE_KEY, json, makeGeoDeps, mockFetch, tableCount } from "./geoTestkit";

const AC = { text: "blue gate" };
const ROUTE = { mode: "walk", waypoints: [{ lat: 6.5, lng: 3.3 }, { lat: 6.6, lng: 3.4 }] };
const usage = async (db: ReturnType<typeof makeGeoDeps>["db"]) =>
  (await db.prepare("SELECT COALESCE(SUM(count),0) AS n FROM geo_usage").bind().first<{ n: number }>())?.n ?? 0;

describe("geo handlers", () => {
  it("returns the NO_KEY state with 200 and never calls the provider", async () => {
    const { deps } = makeGeoDeps({ env: {} });
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    for (const r of [await handleGeoAutocomplete(AC, d), await handleGeoReverse({ lat: 1, lon: 2 }, d), await handleGeoRoute(ROUTE, d), await handleGeoStatus(d)]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ available: false, reason: "NO_KEY" });
    }
    expect(calls).toHaveLength(0);
  });

  it("autocomplete normalizes provider results and carries attribution", async () => {
    const { deps } = makeGeoDeps();
    const { fetchImpl } = mockFetch();
    const r = await handleGeoAutocomplete(AC, { ...deps, fetchImpl });
    expect(r.status).toBe(200);
    const b = r.body as { candidates: { label: string; lat: number; lng: number }[]; attribution: string };
    expect(b.candidates[0]).toMatchObject({ label: "Blue Gate Junction, Sampletown", lat: 6.5244, lng: 3.3792 });
    expect(b.attribution).toMatch(/Geoapify/);
  });

  it("route returns a provider path with provenance, and reverse returns one candidate", async () => {
    const { deps } = makeGeoDeps();
    const { fetchImpl } = mockFetch();
    const route = (await handleGeoRoute(ROUTE, { ...deps, fetchImpl })).body as { route: { provider: string; geometry: unknown[]; legs: unknown[] } };
    expect(route.route.provider).toBe("geoapify");
    expect(route.route.geometry).toHaveLength(3);
    expect(route.route.legs).toEqual([
      { steps: [{ instruction: "Head north", provenance: "provider", coordinate: { lat: 6.53, lng: 3.38 } }] },
    ]);
    const rev = (await handleGeoReverse({ lat: 6.5, lon: 3.3 }, { ...deps, fetchImpl })).body as { candidate: { label: string } };
    expect(rev.candidate.label).toContain("Green Door");
  });

  it("a cache hit does not spend quota or call the provider; reverse is never cached", async () => {
    const { deps, db } = makeGeoDeps();
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    await handleGeoAutocomplete(AC, d);
    await handleGeoAutocomplete({ text: "  BLUE gate " }, d);
    expect(calls).toHaveLength(1);
    expect(await usage(db)).toBe(1);
    await handleGeoReverse({ lat: 6.5, lon: 3.3 }, d);
    await handleGeoReverse({ lat: 6.5, lon: 3.3 }, d);
    expect(calls).toHaveLength(3);
    expect(await tableCount(db, "geo_cache")).toBe(1);
  });

  it("global exhaustion returns 429 QUOTA_EXHAUSTED, cache hits still return 200, status reports it", async () => {
    const { deps } = makeGeoDeps({ env: { GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP: "1" } });
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    expect((await handleGeoAutocomplete(AC, d)).status).toBe(200);
    const blocked = await handleGeoAutocomplete({ text: "other place" }, d);
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ error: { code: "QUOTA_EXHAUSTED" } });
    expect(JSON.stringify(blocked.body)).not.toContain("device");
    expect((await handleGeoAutocomplete(AC, d)).status).toBe(200); // cache hit
    expect(calls).toHaveLength(1);
    expect((await handleGeoStatus(d)).body).toEqual({ available: false, reason: "QUOTA_EXHAUSTED" });
  });

  it("status reports available when the key is set and quota remains", async () => {
    const { deps } = makeGeoDeps();
    expect((await handleGeoStatus(deps)).body).toEqual({ available: true });
  });

  it("per-IP sub-cap returns 429 with the device message, other IPs are unaffected, env overrides the cap, raw IP never stored", async () => {
    const { deps, db } = makeGeoDeps({ env: { GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP_PER_IP: "1" }, ipHash: "b".repeat(64) });
    const { fetchImpl } = mockFetch();
    expect((await handleGeoAutocomplete({ text: "first one" }, { ...deps, fetchImpl })).status).toBe(200);
    const blocked = await handleGeoAutocomplete({ text: "second one" }, { ...deps, fetchImpl });
    expect(blocked.status).toBe(429);
    expect(blocked.body).toMatchObject({ error: { code: "QUOTA_EXHAUSTED", message: DEVICE_QUOTA_MESSAGE } });
    expect(DEVICE_QUOTA_MESSAGE).toContain("this device's daily limit");
    const other = await handleGeoAutocomplete({ text: "second one" }, { ...deps, ipHash: "c".repeat(64), fetchImpl });
    expect(other.status).toBe(200);
    const ips = (await db.prepare("SELECT ip_hash FROM geo_usage_ip").bind().all<{ ip_hash: string }>()).results;
    expect(ips.every((r) => /^[0-9a-f]{64}$/.test(r.ip_hash))).toBe(true);
  });

  it("per-device cap applies per X-GhostRoute-Device id", async () => {
    const { deps } = makeGeoDeps({ env: { GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP_PER_DEVICE: "1" }, deviceId: "d".repeat(20) });
    const { fetchImpl } = mockFetch();
    expect((await handleGeoAutocomplete({ text: "one two" }, { ...deps, fetchImpl })).status).toBe(200);
    expect((await handleGeoAutocomplete({ text: "three four" }, { ...deps, fetchImpl })).status).toBe(429);
    expect((await handleGeoAutocomplete({ text: "three four" }, { ...deps, deviceId: "e".repeat(20), fetchImpl })).status).toBe(200);
  });

  it("422 on out-of-range lat/lon, short or over-long text, and too few waypoints", async () => {
    const { deps } = makeGeoDeps();
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    for (const r of [
      await handleGeoReverse({ lat: 91, lon: 0 }, d),
      await handleGeoReverse({ lat: 0, lon: 181 }, d),
      await handleGeoAutocomplete({ text: "ab" }, d),
      await handleGeoAutocomplete({ text: "   " }, d),
      await handleGeoAutocomplete({ text: "x".repeat(201) }, d),
      await handleGeoAutocomplete({ text: "abc", lat: 95, lon: 0 }, d),
      await handleGeoRoute({ mode: "walk", waypoints: [{ lat: 1, lng: 1 }] }, d),
      await handleGeoRoute({ mode: "fly", waypoints: ROUTE.waypoints }, d),
    ]) {
      expect(r.status).toBe(422);
      expect(r.body).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    }
    expect(calls).toHaveLength(0);
  });

  it("timeout or network error is retried once, then a typed empty result is returned and not cached", async () => {
    const { deps, db } = makeGeoDeps();
    let n = 0;
    const flaky = mockFetch((_c, i) => (++n, i === 1 ? new Error("network down") : json({ features: [] })));
    expect((await handleGeoAutocomplete(AC, { ...deps, fetchImpl: flaky.fetchImpl })).status).toBe(200);
    expect(flaky.calls).toHaveLength(2);

    const down = mockFetch(() => json({}, 503));
    const r = await handleGeoRoute(ROUTE, { ...deps, fetchImpl: down.fetchImpl });
    expect(down.calls).toHaveLength(2);
    expect(r).toMatchObject({ status: 200, body: { route: null } });
    const ac = await handleGeoAutocomplete({ text: "nothing here" }, { ...deps, fetchImpl: down.fetchImpl });
    expect(ac.body).toMatchObject({ candidates: [] });
    expect(await tableCount(db, "geo_cache")).toBe(1); // only the earlier successful (empty) autocomplete
  });

  it("a provider 4xx is not retried", async () => {
    const { deps } = makeGeoDeps();
    const bad = mockFetch(() => json({}, 400));
    const r = await handleGeoReverse({ lat: 1, lon: 2 }, { ...deps, fetchImpl: bad.fetchImpl });
    expect(bad.calls).toHaveLength(1);
    expect(r.body).toMatchObject({ candidate: null });
  });

  it("SSRF: only the fixed Geoapify host and the three fixed paths are called, user text is never a URL", async () => {
    const { deps } = makeGeoDeps();
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    await handleGeoAutocomplete({ text: "https://evil.example.test/steal?x=1", countrycode: "ng" }, d);
    await handleGeoAutocomplete({ text: "//evil.example.test", ...{ url: "https://evil.example.test", host: "evil.example.test", path: "/x" } }, d);
    await handleGeoReverse({ lat: 1, lon: 2, ...{ url: "https://evil.example.test" } }, d);
    await handleGeoRoute({ ...ROUTE, ...{ url: "https://evil.example.test", endpoint: "/admin" } }, d);
    expect(calls).toHaveLength(4);
    for (const c of calls) {
      expect(c.host).toBe("api.geoapify.com");
      expect(["/v1/geocode/autocomplete", "/v1/geocode/reverse", "/v1/routing"]).toContain(c.path);
      expect(c.url.startsWith("https://api.geoapify.com/v1/")).toBe(true);
      expect(c.url).not.toContain("evil.example.test/");
    }
  });

  it("param allow-list: only known query params reach the provider", async () => {
    const { deps } = makeGeoDeps();
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };
    await handleGeoAutocomplete({ text: "blue gate", lat: 6.5, lon: 3.3, countrycode: "ng", consented: true, extra: "1", filter: "x" }, d);
    await handleGeoReverse({ lat: 6.5, lon: 3.3, extra: "1" }, d);
    await handleGeoRoute({ ...ROUTE, extra: "1", apiKey: "attacker" }, d);
    const allowed = new Set(["text", "bias", "limit", "lang", "format", "lat", "lon", "waypoints", "mode", "apiKey"]);
    for (const c of calls) {
      for (const k of Object.keys(c.params)) expect(allowed.has(k)).toBe(true);
      expect(c.params.apiKey).toBe(FAKE_KEY); // the server key, never a client-supplied one
    }
  });

  it("geoQueryToBody keeps only known fields and leaves bad numbers for Zod to reject", async () => {
    expect(geoQueryToBody({ text: "abc", lat: "6.5", lon: "3.3", consented: "true", url: "x" })).toEqual({ text: "abc", lat: 6.5, lon: 3.3, consented: true });
    const { deps } = makeGeoDeps();
    expect((await handleGeoReverse(geoQueryToBody({ lat: "abc", lon: "1" }), deps)).status).toBe(422);
    expect((await handleGeoReverse(geoQueryToBody({ lat: ["1", "2"], lon: "1" }), deps)).status).toBe(422);
  });

  it("the key never appears in results, error bodies or log lines, including on provider failure", async () => {
    const { deps, lines } = makeGeoDeps({ env: { GEOAPIFY_API_KEY: FAKE_KEY, GEO_DAILY_CAP: "2" } });
    // A fetch error that leaks the URL, as a hostile runtime might.
    const leaky = mockFetch((c) => new Error(`failed to fetch ${c.url}`));
    const out = [
      await handleGeoAutocomplete(AC, { ...deps, fetchImpl: leaky.fetchImpl }),
      await handleGeoRoute(ROUTE, { ...deps, fetchImpl: leaky.fetchImpl }),
      await handleGeoAutocomplete({ text: "third try" }, { ...deps, fetchImpl: leaky.fetchImpl }), // 429
      await handleGeoAutocomplete({ text: "x" }, deps), // 422
    ];
    expect(out.map((o) => o.status)).toEqual([200, 200, 429, 422]);
    expect(JSON.stringify(out)).not.toContain(FAKE_KEY);
    expect(lines.join("\n")).not.toContain(FAKE_KEY);
    expect(lines.join("\n")).not.toContain("api.geoapify.com");
    expect(lines.join("\n")).not.toContain("blue gate");
  });
});
