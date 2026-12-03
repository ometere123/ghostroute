import { beforeEach, describe, expect, it } from "vitest";
import { createDatabase } from "../../db/client";
import { createSqliteDatabase } from "../../db/sqliteAdapter";
import { loadAiConfig } from "./config";
import { createUsageLedger, type UsageLedger } from "./ledger";
import { actualCostUsd, estimateWorstCaseUsd } from "./pricing";

const NOW = new Date("2025-03-01T12:00:00.000Z");
let ledger: UsageLedger;

beforeEach(() => {
  ledger = createUsageLedger(createSqliteDatabase(createDatabase(":memory:")), {
    totalBudgetUsd: 1,
    dailyCapUsd: 0.5,
    staleReservationMs: 60_000,
  });
});

const reserve = (estimateUsd: number, now = NOW) => ledger.reserve({ estimateUsd, requestHash: "h", model: "m", now });

describe("usage ledger", () => {
  it("reserves, settles at the actual cost and caps actual at the reservation", async () => {
    const r = await reserve(0.3);
    if (!("reservation" in r)) throw new Error("expected reservation");
    expect(await ledger.settle(r.reservation.id, { actualUsd: 0.9, inputTokens: 10, outputTokens: 5 })).toBe(true);
    expect(await ledger.spendSummary(NOW)).toEqual({
      totalCommitted: 0.3,
      totalReserved: 0,
      today: { committedUsd: 0.3, reservedUsd: 0 },
    });
    expect(await ledger.settle(r.reservation.id, { actualUsd: 0, inputTokens: 0, outputTokens: 0 })).toBe(false);
  });

  it("denies DAILY_CAP and TOTAL_BUDGET and allows the next day", async () => {
    const first = await reserve(0.5);
    expect(first).toHaveProperty("reservation");
    expect(await reserve(0.01)).toEqual({ denied: "DAILY_CAP" });
    // Settle so the spend is committed and not released as stale when later days reserve.
    if ("reservation" in first) await ledger.settle(first.reservation.id, { actualUsd: 0.5, inputTokens: 1, outputTokens: 1 });
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    const second = await reserve(0.5, tomorrow);
    expect(second).toHaveProperty("reservation");
    if ("reservation" in second) await ledger.settle(second.reservation.id, { actualUsd: 0.5, inputTokens: 1, outputTokens: 1 });
    const later = new Date(NOW.getTime() + 2 * 86_400_000);
    expect(await reserve(0.1, later)).toEqual({ denied: "TOTAL_BUDGET" });
  });

  it("frees budget on release and ignores a second release", async () => {
    const r = await reserve(0.5);
    if (!("reservation" in r)) throw new Error("expected reservation");
    expect(await ledger.release(r.reservation.id)).toBe(true);
    expect(await ledger.release(r.reservation.id)).toBe(false);
    expect(await reserve(0.5)).toHaveProperty("reservation");
  });

  it("releases stale RESERVED rows on the next reserve", async () => {
    await reserve(0.5);
    expect(await reserve(0.1)).toEqual({ denied: "DAILY_CAP" });
    const later = new Date(NOW.getTime() + 61_000);
    expect(await reserve(0.5, later)).toHaveProperty("reservation");
  });

  it("allows an exact fit and rejects a negative estimate", async () => {
    expect(await reserve(0.5)).toHaveProperty("reservation");
    await expect(reserve(-1)).rejects.toThrow(RangeError);
  });

  it("caches by hash until expiry", async () => {
    await ledger.putCached("abc", '{"a":1}', NOW, 1000);
    expect(await ledger.getCached("abc", new Date(NOW.getTime() + 999))).toBe('{"a":1}');
    expect(await ledger.getCached("abc", new Date(NOW.getTime() + 1000))).toBeNull();
    expect(await ledger.getCached("missing", NOW)).toBeNull();
  });
});

describe("pricing", () => {
  const p = { priceInputPerMTok: 0.15, priceOutputPerMTok: 0.6 };
  it("estimates the worst case and computes actual cost", () => {
    // (0 chars + 1500 overhead) * 0.15/1M + 2000 * 0.6/1M = 0.000225 + 0.0012
    expect(estimateWorstCaseUsd(0, 2000, p)).toBeCloseTo(0.001425, 9);
    expect(actualCostUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, p)).toBeCloseTo(0.75, 9);
    expect(actualCostUsd({ inputTokens: 100, outputTokens: 50 }, p)).toBeLessThanOrEqual(estimateWorstCaseUsd(100, 50, p));
  });
});

describe("loadAiConfig", () => {
  it("uses defaults and is disabled without a key", () => {
    const c = loadAiConfig({});
    expect(c).toMatchObject({ enabled: false, model: "gpt-4o-mini", totalBudgetUsd: 4, dailyCapUsd: 0.5 });
    expect(c.apiKey).toBeUndefined();
  });

  it("enables with a key, never serializes it, and treats blanks as unset", () => {
    const c = loadAiConfig({ OPENAI_API_KEY: "sk-secret", AI_DAILY_CAP_USD: "", AI_TOTAL_BUDGET_USD: "2" });
    expect(c.enabled).toBe(true);
    expect(c.apiKey).toBe("sk-secret");
    expect(JSON.stringify(c)).not.toContain("sk-secret");
    expect({ ...c }).not.toHaveProperty("apiKey");
    expect(c).toMatchObject({ dailyCapUsd: 0.5, totalBudgetUsd: 2 });
  });

  it("rejects invalid values without echoing the key", () => {
    expect(() => loadAiConfig({ OPENAI_API_KEY: "sk-secret", AI_TOTAL_BUDGET_USD: "-1" })).toThrow();
    try {
      loadAiConfig({ OPENAI_API_KEY: "sk-secret", AI_TIMEOUT_MS: "abc" });
    } catch (e) {
      expect(String(e)).not.toContain("sk-secret");
    }
  });
});
