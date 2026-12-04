// Property 49: Position-bound queries are never cached
// **Validates: Requirements 12.11, 13.3, 14.1**
import fc from "fast-check";
import { describe, it } from "vitest";
import { handleGeoAutocomplete, handleGeoReverse, handleGeoRoute } from "./geo";
import { makeGeoDeps, mockFetch, tableCount } from "./geoTestkit";

// Coordinates with 5 decimals that differ from the fixed provider answers (3.3792, 6.5244, ...).
// Long decimal strings only: a short value such as "0" would match any text by chance.
const long = (n: number): boolean => String(n).length >= 7;
const latArb = fc.integer({ min: -8_999_999, max: 8_999_999 }).map((n) => Number((n / 100_000).toFixed(5))).filter(long);
const lonArb = fc.integer({ min: -17_999_999, max: 17_999_999 }).map((n) => Number((n / 100_000).toFixed(5))).filter(long);
const textArb = fc.stringMatching(/^[a-z]{3,12}$/);

const fmt = (n: number): string => String(n);

describe("Property 49: position-bound queries are never cached", () => {
  it("consented requests and every reverse lookup write no cache row, and no query coordinate is cached or logged", async () => {
    const { db, deps, lines } = makeGeoDeps({
      env: { GEOAPIFY_API_KEY: "TESTKEY-property-49", GEO_DAILY_CAP: "100000000", GEO_DAILY_CAP_PER_IP: "100000000", GEO_DAILY_CAP_PER_DEVICE: "100000000" },
    });
    const { fetchImpl, calls } = mockFetch();
    const d = { ...deps, fetchImpl };

    await fc.assert(
      fc.asyncProperty(latArb, lonArb, latArb, lonArb, textArb, fc.boolean(), async (lat, lon, lat2, lon2, text, consentedReverse) => {
        const before = calls.length;
        // Consented autocomplete with a device-position bias, twice (the repeat must still hit the provider).
        await handleGeoAutocomplete({ text, lat, lon, consented: true }, d);
        await handleGeoAutocomplete({ text, lat, lon, consented: true }, d);
        // Reverse lookups, consented or not, twice.
        await handleGeoReverse({ lat, lon, ...(consentedReverse ? { consented: true } : {}) }, d);
        await handleGeoReverse({ lat, lon, ...(consentedReverse ? { consented: true } : {}) }, d);
        // Consented route, twice.
        const route = { mode: "walk", waypoints: [{ lat, lng: lon }, { lat: lat2, lng: lon2 }], consented: true };
        await handleGeoRoute(route, d);
        await handleGeoRoute(route, d);

        if (calls.length - before !== 6) return false; // nothing was served from a cache
        if ((await tableCount(db, "geo_cache")) !== 0) return false;

        const logged = lines.join("\n");
        const urlsAreIrrelevantToLogs = [lat, lon, lat2, lon2].every((n) => !logged.includes(fmt(n)));
        return urlsAreIrrelevantToLogs;
      }),
      { numRuns: 100 },
    );
  });

  it("a cacheable query is keyed by a hash, so no query coordinate is in the key or the row", async () => {
    const { db, deps } = makeGeoDeps({ env: { GEOAPIFY_API_KEY: "TESTKEY-property-49b", GEO_DAILY_CAP: "100000000", GEO_DAILY_CAP_PER_IP: "100000000", GEO_DAILY_CAP_PER_DEVICE: "100000000" } });
    const { fetchImpl } = mockFetch();
    await fc.assert(
      fc.asyncProperty(latArb, lonArb, latArb, lonArb, async (lat, lon, lat2, lon2) => {
        await db.prepare("DELETE FROM geo_cache").bind().run();
        await handleGeoRoute({ mode: "walk", waypoints: [{ lat, lng: lon }, { lat: lat2, lng: lon2 }] }, { ...deps, fetchImpl });
        const rows = (await db.prepare("SELECT key, response_json FROM geo_cache").bind().all<{ key: string; response_json: string }>()).results;
        return rows.every(
          (r) => /^[0-9a-f]{64}$/.test(r.key) && [lat, lon, lat2, lon2].every((n) => !r.key.includes(fmt(n)) && !r.response_json.includes(fmt(n))),
        );
      }),
      { numRuns: 100 },
    );
  });
});
