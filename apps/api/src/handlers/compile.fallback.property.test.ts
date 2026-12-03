import { compile } from "@ghostroute/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createSqliteDatabase } from "../db/sqliteAdapter";
import { GOOD_OUTPUT, NOW, hangingFetch, makeConfig, makeLedger, openAiReply, reservedRows } from "../services/ai/aiTestkit";
import { handleCompile } from "./compile";

// Property 37: AI failures fall back to the deterministic draft
// **Validates: Requirements 25.2, 26.4**

type Mode =
  | "NO_KEY"
  | "USER_PREFERS_LOCAL"
  | "BUDGET"
  | "DAILY_CAP"
  | "RATE_LIMIT_IP"
  | "RATE_LIMIT_429"
  | "TIMEOUT"
  | "INVALID_OUTPUT"
  | "INVALID_JSON"
  | "UPSTREAM_ERROR"
  | "UPSTREAM_401"
  | "NETWORK";

const EXPECTED: Record<Mode, string> = {
  NO_KEY: "NO_KEY",
  USER_PREFERS_LOCAL: "USER_PREFERS_LOCAL",
  BUDGET: "BUDGET",
  DAILY_CAP: "DAILY_CAP",
  RATE_LIMIT_IP: "RATE_LIMIT",
  RATE_LIMIT_429: "RATE_LIMIT",
  TIMEOUT: "TIMEOUT",
  INVALID_OUTPUT: "INVALID_OUTPUT",
  INVALID_JSON: "INVALID_OUTPUT",
  UPSTREAM_ERROR: "UPSTREAM_ERROR",
  UPSTREAM_401: "UPSTREAM_ERROR",
  NETWORK: "UPSTREAM_ERROR",
};

const modeArb = fc.constantFrom<Mode>(...(Object.keys(EXPECTED) as Mode[]));
const WORDS = ["Start", "at", "the", "blue", "gate", "turn", "left", "kiosk", "then", "walk", "to", "church", "junction"];
const textArb = fc.array(fc.constantFrom(...WORDS), { minLength: 3, maxLength: 25 }).map((w) => `Go ${w.join(" ")}`);

function fetchFor(mode: Mode): typeof fetch {
  switch (mode) {
    case "RATE_LIMIT_429":
      return async () => new Response("{}", { status: 429 });
    case "TIMEOUT":
      return hangingFetch;
    case "INVALID_OUTPUT":
      return async () => openAiReply({ steps: 42 });
    case "INVALID_JSON":
      return async () => openAiReply("{not json");
    case "UPSTREAM_ERROR":
      return async () => new Response("{}", { status: 502 });
    case "UPSTREAM_401":
      return async () => new Response("{}", { status: 401 });
    case "NETWORK":
      return async () => {
        throw new TypeError("network down");
      };
    default:
      return async () => openAiReply(GOOD_OUTPUT);
  }
}

describe("Property 37: AI failures fall back to the deterministic draft", () => {
  it("every failure mode returns the compile() draft with compiler 'rules', the right reason, and no RESERVED row", async () => {
    await fc.assert(
      fc.asyncProperty(modeArb, textArb, async (mode, text) => {
        const config = makeConfig({
          timeoutMs: 15,
          ...(mode === "NO_KEY" ? { enabled: false, apiKey: undefined } : {}),
          ...(mode === "BUDGET" ? { totalBudgetUsd: 0 } : {}),
          ...(mode === "DAILY_CAP" ? { dailyCapUsd: 0 } : {}),
          ...(mode === "RATE_LIMIT_IP" ? { rateLimitPerIp: 1 } : {}),
        });
        const { db, ledger } = makeLedger(config);
        if (mode === "RATE_LIMIT_IP") {
          const r = await ledger.reserve({ estimateUsd: 0.001, requestHash: "seed", model: "m", now: NOW, ipHash: "ip" });
          if ("reservation" in r) await ledger.settle(r.reservation.id, { actualUsd: 0.001, inputTokens: 1, outputTokens: 1 });
        }
        const res = await handleCompile(
          { text, ...(mode === "USER_PREFERS_LOCAL" ? { preferLocal: true } : {}) },
          { db: createSqliteDatabase(db), aiConfig: config, fetchImpl: fetchFor(mode), now: NOW, ipHash: "ip" },
        );
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          draft: compile({ text }).draft,
          compiler: "rules",
          fallbackReason: EXPECTED[mode],
        });
        expect(reservedRows(db)).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
