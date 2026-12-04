// Property 44: Neither the global, per-IP nor per-device cap is exceeded under concurrency
// **Validates: Requirements 12.7, 11.8**
import fc from "fast-check";
import { describe, it } from "vitest";
import { createDatabase } from "../../db/client";
import { createSqliteDatabase } from "../../db/sqliteAdapter";
import { reserveIfBelowCap, type QuotaEndpoint, type QuotaOptions } from "./quota";

const DAY = "2025-03-01";
const ENDPOINTS: QuotaEndpoint[] = ["autocomplete", "reverse", "route"];

const opArb = fc.record({
  endpoint: fc.constantFrom(...ENDPOINTS),
  cost: fc.integer({ min: 1, max: 3 }),
  ip: fc.integer({ min: 0, max: 3 }),
  device: fc.integer({ min: 0, max: 3 }),
});
const optsArb = fc.record({
  dailyCreditCap: fc.integer({ min: 1, max: 12 }),
  perIpCap: fc.integer({ min: 1, max: 8 }),
  perDeviceCap: fc.integer({ min: 1, max: 8 }),
});

describe("Property 44: quota counters under concurrency", () => {
  it("no cap is exceeded and refunds leave the earlier counters equal to the accepted cost", async () => {
    await fc.assert(
      fc.asyncProperty(optsArb, fc.array(opArb, { minLength: 1, maxLength: 30 }), async (options: QuotaOptions, ops) => {
        const db = createSqliteDatabase(createDatabase(":memory:"));
        const results = await Promise.all(
          ops.map((o) =>
            reserveIfBelowCap(db, options, {
              day: DAY,
              endpoint: o.endpoint,
              cost: o.cost,
              ipHash: `ip${o.ip}`,
              deviceHash: `dev${o.device}`,
            }),
          ),
        );
        const accepted = ops.filter((_, i) => results[i]?.ok === true);

        const global = (await db.prepare("SELECT COALESCE(SUM(count),0) AS n FROM geo_usage WHERE day = ?").bind(DAY).first<{ n: number }>())?.n ?? 0;
        const ips = (await db.prepare("SELECT ip_hash AS k, count AS n FROM geo_usage_ip WHERE day = ?").bind(DAY).all<{ k: string; n: number }>()).results;
        const devs = (await db.prepare("SELECT device_hash AS k, count AS n FROM geo_usage_device WHERE day = ?").bind(DAY).all<{ k: string; n: number }>()).results;

        const sum = (xs: { cost: number }[]) => xs.reduce((a, x) => a + x.cost, 0);
        if (global > options.dailyCreditCap) return false;
        if (global !== sum(accepted)) return false; // rejected calls left no global trace
        for (const r of ips) {
          if (r.n > options.perIpCap) return false;
          if (r.n !== sum(accepted.filter((o) => `ip${o.ip}` === r.k))) return false; // refunds net to zero
        }
        for (const r of devs) {
          if (r.n > options.perDeviceCap) return false;
          if (r.n !== sum(accepted.filter((o) => `dev${o.device}` === r.k))) return false;
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});
