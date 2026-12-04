import { beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "../../db/client";
import type { Database } from "../../db/database";
import { createSqliteDatabase } from "../../db/sqliteAdapter";
import { cacheKey, getCached, isCacheable, MAX_GEO_CACHE_TTL_MS, putCached } from "./geoCache";
import { createGeoapifyClient, GeoapifyError } from "./geoapifyClient";
import { hashDeviceId, loadQuotaOptions, reserveIfBelowCap, type QuotaOptions } from "./quota";

let db: Database;
beforeEach(() => {
  db = createSqliteDatabase(createDatabase(":memory:"));
});
const DAY = "2025-03-01";
const opts = (o: Partial<QuotaOptions> = {}): QuotaOptions => ({ dailyCreditCap: 10, perIpCap: 5, perDeviceCap: 3, ...o });
const count = async (table: string): Promise<number> =>
  (await db.prepare(`SELECT COALESCE(SUM(count),0) AS n FROM ${table}`).bind().first<{ n: number }>())?.n ?? 0;
const reserve = (o: QuotaOptions, ipHash: string | null, deviceHash: string | null, cost = 1) =>
  reserveIfBelowCap(db, o, { day: DAY, endpoint: "autocomplete", cost, ipHash, deviceHash });

describe("quota", () => {
  it("defaults and env overrides", () => {
    expect(loadQuotaOptions({})).toEqual({ dailyCreditCap: 2500, perIpCap: 300, perDeviceCap: 150 });
    expect(loadQuotaOptions({ GEO_DAILY_CAP: "7", GEO_DAILY_CAP_PER_IP: "x", GEO_DAILY_CAP_PER_DEVICE: "2" })).toEqual({
      dailyCreditCap: 7,
      perIpCap: 300,
      perDeviceCap: 2,
    });
  });

  it("rejects at the device cap and writes nothing else", async () => {
    for (let i = 0; i < 3; i++) expect(await reserve(opts(), "ip1", "d1")).toEqual({ ok: true });
    expect(await reserve(opts(), "ip1", "d1")).toEqual({ ok: false, scope: "device" });
    expect(await count("geo_usage_ip")).toBe(3);
    expect(await count("geo_usage")).toBe(3);
  });

  it("a second device on the same IP is still bound by the IP cap", async () => {
    const o = opts({ perDeviceCap: 3, perIpCap: 4 });
    for (let i = 0; i < 3; i++) await reserve(o, "ip1", "d1");
    expect(await reserve(o, "ip1", "d2")).toEqual({ ok: true });
    expect(await reserve(o, "ip1", "d2")).toEqual({ ok: false, scope: "ip" });
    // device counter refunded after the IP rejection
    expect(await count("geo_usage_device")).toBe(4);
  });

  it("global rejection refunds device and IP counters", async () => {
    const o = opts({ dailyCreditCap: 2 });
    await reserve(o, "ip1", "d1");
    await reserve(o, "ip2", "d2");
    expect(await reserve(o, "ip3", "d3")).toEqual({ ok: false, scope: "global" });
    expect(await count("geo_usage_ip")).toBe(2);
    expect(await count("geo_usage_device")).toBe(2);
    expect(await count("geo_usage")).toBe(2);
  });

  it("missing ids use the unknown bucket and a cost above the cap on first insert is rejected", async () => {
    expect(await reserve(opts(), null, null)).toEqual({ ok: true });
    const row = await db.prepare(`SELECT device_hash FROM geo_usage_device`).bind().first<{ device_hash: string }>();
    expect(row?.device_hash).toBe("unknown");
    expect(await reserve(opts({ dailyCreditCap: 1 }), "ipX", "dX", 2)).toEqual({ ok: false, scope: "global" });
  });

  it("concurrent reservations never exceed the global cap", async () => {
    const o = opts({ dailyCreditCap: 5, perIpCap: 100, perDeviceCap: 100 });
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(o, `ip${i}`, `d${i}`)));
    expect(rs.filter((r) => r.ok).length).toBe(5);
    expect(await count("geo_usage")).toBe(5);
  });

  it("hashes device ids and buckets invalid ones as unknown", async () => {
    expect(await hashDeviceId(undefined)).toBe("unknown");
    expect(await hashDeviceId("short")).toBe("unknown");
    const h = await hashDeviceId("a".repeat(32));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain("aaaa");
  });
});

describe("geo cache", () => {
  it("skips reverse and consented, caps TTL at 24h, expires", async () => {
    expect(isCacheable("autocomplete")).toBe(true);
    expect(isCacheable("autocomplete", true)).toBe(false);
    expect(isCacheable("reverse")).toBe(false);
    expect(isCacheable("route", true)).toBe(false);
    const now = new Date("2025-03-01T00:00:00Z");
    const key = await cacheKey("autocomplete", { text: "market", bias: { lat: 6.5, lon: 3.3 } });
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("6.5");
    await putCached(db, key, '{"a":1}', now, 10 * MAX_GEO_CACHE_TTL_MS);
    expect(await getCached(db, key, new Date(now.getTime() + MAX_GEO_CACHE_TTL_MS - 1))).toBe('{"a":1}');
    expect(await getCached(db, key, new Date(now.getTime() + MAX_GEO_CACHE_TTL_MS))).toBeNull();
  });
  it("key is independent of property order", async () => {
    expect(await cacheKey("reverse", { lat: 1, lon: 2 })).toBe(await cacheKey("reverse", { lon: 2, lat: 1 }));
  });
});

describe("geoapify client", () => {
  const SECRET = "test-secret-key-123";
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

  it("calls fixed host/path, sends allow-listed params, retries once on 5xx", async () => {
    const urls: string[] = [];
    let n = 0;
    const fetchImpl = (async (u: string) => {
      urls.push(u);
      return n++ === 0 ? json({}, 503) : json({ features: [] });
    }) as unknown as typeof fetch;
    const c = createGeoapifyClient({ apiKey: SECRET, fetchImpl });
    expect(await c.autocomplete({ text: "kiosk", bias: { lat: 6.5, lon: 3.3 } })).toEqual({ features: [] });
    expect(urls).toHaveLength(2);
    const u = new URL(urls[0]!);
    expect(u.origin + u.pathname).toBe("https://api.geoapify.com/v1/geocode/autocomplete");
    expect(u.searchParams.get("bias")).toBe("proximity:3.3,6.5");
  });

  it("does not retry 4xx; error carries endpoint and status only", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      return json({}, 401);
    }) as unknown as typeof fetch;
    const c = createGeoapifyClient({ apiKey: SECRET, fetchImpl });
    const err = (await c.reverse({ lat: 1, lon: 2 }).catch((e: unknown) => e)) as GeoapifyError;
    expect(err).toBeInstanceOf(GeoapifyError);
    expect(err).toMatchObject({ endpoint: "reverse", status: 401 });
    expect(n).toBe(1);
    expect(JSON.stringify({ m: err.message, s: err.stack })).not.toContain(SECRET);
  });

  it("network errors retry once, then throw without leaking the URL", async () => {
    let n = 0;
    const fetchImpl = (async (u: string) => {
      n++;
      throw new Error(`boom ${u}`);
    }) as unknown as typeof fetch;
    const c = createGeoapifyClient({ apiKey: SECRET, fetchImpl });
    const err = (await c.route({ waypoints: [{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }], mode: "walk" }).catch((e: unknown) => e)) as GeoapifyError;
    expect(n).toBe(2);
    expect(err).toMatchObject({ endpoint: "route", status: 0 });
    expect(err.message).not.toContain(SECRET);
    expect(err.cause).toBeUndefined();
  });

  it("times out", async () => {
    const fetchImpl = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal?.addEventListener("abort", () => rej(new Error("abort"))))) as unknown as typeof fetch;
    const c = createGeoapifyClient({ apiKey: SECRET, fetchImpl, timeoutMs: 10 });
    await expect(c.reverse({ lat: 1, lon: 2 })).rejects.toMatchObject({ status: 0 });
  });

  it("rejects non-allow-listed params and a missing key", async () => {
    const fetchImpl = (async () => json({})) as unknown as typeof fetch;
    const c = createGeoapifyClient({ apiKey: SECRET, fetchImpl });
    await expect(c.reverse({ lat: 1, lon: 2, host: "evil" } as never)).rejects.toThrow();
    await expect(c.reverse({ lat: 99, lon: 2 })).rejects.toThrow();
    await expect(createGeoapifyClient({ apiKey: undefined, fetchImpl }).reverse({ lat: 1, lon: 2 })).rejects.toMatchObject({ status: 0 });
  });
});
