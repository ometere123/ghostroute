import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createDatabase } from "../../db/client";
import { createSqliteDatabase } from "../../db/sqliteAdapter";
import { createUsageLedger, type Reservation } from "./ledger";

// Property 36: Budget ledger never overspends
// **Validates: Requirements 26.2, 26.3, 26.4**

const EPS = 1e-9;
const BASE = Date.parse("2025-03-01T12:00:00.000Z");
const nowOnDay = (dayIndex: number) => new Date(BASE + dayIndex * 86_400_000);
const usd = (cents: number) => cents / 100;

type Op =
  | { kind: "reserve"; cents: number; day: number }
  | { kind: "settle"; target: number; cents: number }
  | { kind: "release"; target: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant("reserve" as const), cents: fc.integer({ min: 0, max: 150 }), day: fc.integer({ min: 0, max: 2 }) }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("settle" as const), target: fc.nat(1000), cents: fc.integer({ min: 0, max: 300 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("release" as const), target: fc.nat(1000) }) },
);

describe("Property 36: Budget ledger never overspends", () => {
  it("never exceeds the total budget or daily cap under concurrent reserve/settle/release", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 400 }), // total budget, cents
        fc.integer({ min: 0, max: 200 }), // daily cap, cents
        fc.array(fc.array(opArb, { minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 6 }), // concurrent waves
        async (budgetCents, dailyCents, waves) => {
          const raw = createDatabase(":memory:");
          const db = createSqliteDatabase(raw);
          const ledger = createUsageLedger(db, {
            totalBudgetUsd: usd(budgetCents),
            dailyCapUsd: usd(dailyCents),
            staleReservationMs: 10 * 365 * 86_400_000, // keep stale release out of this property
          });
          const granted: Reservation[] = [];

          const checkInvariants = async () => {
            const rows = raw
              .prepare(
                `SELECT day,
                        COALESCE(SUM(CASE status WHEN 'RESERVED' THEN reserved_usd WHEN 'SETTLED' THEN actual_usd ELSE 0 END), 0) AS spend
                 FROM ai_usage GROUP BY day`,
              )
              .all() as { day: string; spend: number }[];
            const totalSpend = rows.reduce((a, r) => a + r.spend, 0);
            expect(totalSpend).toBeLessThanOrEqual(usd(budgetCents) + EPS);
            for (const r of rows) expect(r.spend).toBeLessThanOrEqual(usd(dailyCents) + EPS);
            const over = raw
              .prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE status = 'SETTLED' AND actual_usd > reserved_usd`)
              .get() as { n: number };
            expect(over.n).toBe(0);
            const s = await ledger.spendSummary(nowOnDay(0));
            expect(s.totalCommitted + s.totalReserved).toBeLessThanOrEqual(usd(budgetCents) + EPS);
          };

          for (const wave of waves) {
            const known = [...granted]; // settle/release only target reservations from earlier waves
            const results = await Promise.all(
              wave.map(async (op) => {
                if (op.kind === "reserve") {
                  const r = await ledger.reserve({
                    estimateUsd: usd(op.cents),
                    requestHash: "h",
                    model: "m",
                    now: nowOnDay(op.day),
                  });
                  return "reservation" in r ? r.reservation : null;
                }
                const t = known[op.target % Math.max(known.length, 1)];
                if (t) {
                  if (op.kind === "settle") await ledger.settle(t.id, { actualUsd: usd(op.cents), inputTokens: 1, outputTokens: 1 });
                  else await ledger.release(t.id);
                }
                return null;
              }),
            );
            for (const r of results) if (r) granted.push(r);
            await checkInvariants();
          }

          // Released reservations free their budget: releasing every still-reserved row leaves only settled spend.
          for (const r of granted) await ledger.release(r.id);
          const after = await ledger.spendSummary(nowOnDay(0));
          expect(after.totalReserved).toBe(0);
          const settledSum = (
            raw.prepare(`SELECT COALESCE(SUM(actual_usd), 0) AS s FROM ai_usage WHERE status = 'SETTLED'`).get() as { s: number }
          ).s;
          expect(after.totalCommitted).toBeCloseTo(settledSum, 6);
          raw.close();
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
