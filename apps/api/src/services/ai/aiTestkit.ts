// Test helpers for the AI compiler. Synthetic data only. Not imported by production code.
import { createDatabase, type Db } from "../../db/client";
import { createSqliteDatabase } from "../../db/sqliteAdapter";
import type { AiConfig } from "./config";
import { createUsageLedger, type UsageLedger } from "./ledger";

export const SAMPLE_TEXT =
  "Start at the blue gate, turn left at Mr Tunde's kiosk, then go straight to the mango tree. Stop at the white church.";

export const NOW = new Date("2025-03-01T12:00:00.000Z");

export function makeConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    enabled: true,
    model: "gpt-4o-mini",
    totalBudgetUsd: 4,
    dailyCapUsd: 0.5,
    priceInputPerMTok: 0.15,
    priceOutputPerMTok: 0.6,
    maxInputChars: 10_000,
    maxOutputTokens: 2_000,
    timeoutMs: 1_000,
    rateLimitPerIp: 5,
    apiKey: "test-key-not-real",
    ...overrides,
  };
}

export function makeLedger(config: AiConfig = makeConfig()): { db: Db; ledger: UsageLedger } {
  const db = createDatabase(":memory:");
  const ledger = createUsageLedger(createSqliteDatabase(db), {
    totalBudgetUsd: config.totalBudgetUsd,
    dailyCapUsd: config.dailyCapUsd,
  });
  return { db, ledger };
}

export function reservedRows(db: Db): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE status = 'RESERVED'`).get() as { n: number };
  return row.n;
}

/** A Responses API reply carrying `output` (object is stringified) and usage. */
export function openAiReply(output: unknown, usage = { input_tokens: 700, output_tokens: 120 }): Response {
  const text = typeof output === "string" ? output : JSON.stringify(output);
  return new Response(
    JSON.stringify({
      status: "completed",
      output: [{ type: "message", content: [{ type: "output_text", text }] }],
      usage,
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

export const GOOD_OUTPUT = {
  steps: [
    {
      sourceText: "Start at the blue gate",
      landmarks: [{ sourceText: "blue gate", confidence: "High" }],
      recoverySourceText: null,
    },
    {
      sourceText: "turn left at Mr Tunde's kiosk",
      landmarks: [{ sourceText: "Mr Tunde's kiosk", confidence: "High" }],
      recoverySourceText: null,
    },
    {
      sourceText: "go straight to the mango tree",
      landmarks: [{ sourceText: "mango tree", confidence: "Medium" }],
      recoverySourceText: null,
    },
    {
      sourceText: "Stop at the white church",
      landmarks: [{ sourceText: "white church", confidence: "High" }],
      recoverySourceText: null,
    },
  ],
  issues: [],
};

/** fetch stub that never answers until aborted. */
export const hangingFetch: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });
