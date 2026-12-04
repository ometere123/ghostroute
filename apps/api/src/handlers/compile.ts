import {
  AiStatusResponseSchema,
  CompileRequestSchema,
  CompileResponseSchema,
  RouteDraftSchema,
  compile,
  type CompileResponse,
  type RouteDraft,
} from "@ghostroute/core";
import type { Database } from "../db/database";
import { loadAiConfig, type AiConfig } from "../services/ai/config";
import { createUsageLedger, type UsageLedger } from "../services/ai/ledger";
import { AiFailure, compileWithAi, type AiFailureReason } from "../services/ai/openaiCompiler";
import { errorResult, toFieldErrors, type HandlerResult } from "./http";

/**
 * Framework-agnostic context (Express and Workers). Every field is optional: with no context the
 * handler behaves as the deterministic compiler (reason NO_KEY), so existing callers keep working.
 */
export interface CompileContext {
  readonly db?: Database;
  /** Either a parsed config, or raw env to parse (Workers `env`). */
  readonly aiConfig?: AiConfig;
  readonly env?: Record<string, string | undefined>;
  readonly ledger?: UsageLedger;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Date | (() => Date);
  /** Hash of the client IP, never the raw address. */
  readonly ipHash?: string;
}

/** Window for the per-IP AI limit. */
export const AI_RATE_WINDOW_MS = 3_600_000;

interface Resolved {
  readonly config: AiConfig | undefined;
  readonly ledger: UsageLedger | undefined;
  readonly now: Date;
}

function resolve(ctx: CompileContext): Resolved {
  let config = ctx.aiConfig;
  if (!config && ctx.env) {
    try {
      config = loadAiConfig(ctx.env);
    } catch {
      config = undefined; // invalid AI settings must not break compile
    }
  }
  const ledger =
    ctx.ledger ??
    (ctx.db && config
      ? createUsageLedger(ctx.db, { totalBudgetUsd: config.totalBudgetUsd, dailyCapUsd: config.dailyCapUsd })
      : undefined);
  const now = typeof ctx.now === "function" ? ctx.now() : (ctx.now ?? new Date());
  return { config, ledger, now };
}

/**
 * Post-check on an AI draft: no anchors, every question UNRESOLVED, and every question the
 * deterministic compiler raises is still present. Any violation means the AI draft is not used.
 */
export function aiDraftIsSafe(text: string, draft: RouteDraft): boolean {
  if (draft.checkpoints.some((c) => c.anchor !== undefined)) return false;
  if (draft.clarificationQuestions.some((q) => q.status !== "UNRESOLVED")) return false;
  const have = new Set(draft.clarificationQuestions.map((q) => q.id));
  return compile({ text }).draft.clarificationQuestions.every((q) => have.has(q.id));
}

/**
 * POST /api/compile. Pipeline: validate request, choose compiler, validate response.
 * No authorization (Requirement 18: compile is the one open endpoint).
 * AI is used only when configured, within budget and within the per-IP AI limit; any AI failure
 * returns the deterministic draft (Requirements 25.2, 26.4). The request never fails because of AI.
 */
export async function handleCompile(body: unknown, ctx: CompileContext = {}): Promise<HandlerResult> {
  const parsed = CompileRequestSchema.safeParse(body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  const { text, preferLocal } = parsed.data;
  const { config, ledger, now } = resolve(ctx);

  let result: CompileResponse | undefined;
  let reason: AiFailureReason | undefined;
  if (preferLocal) reason = "USER_PREFERS_LOCAL";
  else if (!config || !config.enabled || !ledger) reason = "NO_KEY";
  else if (text.length > config.maxInputChars) reason = "BUDGET";
  else {
    try {
      if (
        ctx.ipHash &&
        (await ledger.countRecentByIp(ctx.ipHash, new Date(now.getTime() - AI_RATE_WINDOW_MS))) >= config.rateLimitPerIp
      ) {
        throw new AiFailure("RATE_LIMIT");
      }
      const ai = await compileWithAi({
        text,
        config,
        ledger,
        now,
        ipHash: ctx.ipHash ?? null,
        ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
      });
      if (RouteDraftSchema.safeParse(ai.draft).success && aiDraftIsSafe(text, ai.draft)) {
        result = { draft: ai.draft, compiler: "ai", aiDroppedItems: ai.dropped };
      } else reason = "INVALID_OUTPUT";
    } catch (e) {
      reason = e instanceof AiFailure ? e.reason : "UPSTREAM_ERROR";
    }
  }
  if (!result) result = { draft: compile({ text }).draft, compiler: "rules", fallbackReason: reason ?? "NO_KEY" };

  const out = CompileResponseSchema.safeParse(result);
  if (!out.success) {
    return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  }
  return { status: 200, body: out.data };
}

/** GET /api/ai/status. Read-only. Exposes availability only, never spend figures or the key. */
export async function handleAiStatus(ctx: CompileContext = {}): Promise<HandlerResult> {
  const { config, ledger, now } = resolve(ctx);
  const model = config?.model ?? "";
  let body: { available: boolean; reason?: AiFailureReason; model: string };
  if (!config || !config.enabled || !ledger) body = { available: false, reason: "NO_KEY", model };
  else {
    try {
      const s = await ledger.spendSummary(now);
      if (s.totalCommitted + s.totalReserved >= config.totalBudgetUsd) body = { available: false, reason: "BUDGET", model };
      else if (s.today.committedUsd + s.today.reservedUsd >= config.dailyCapUsd)
        body = { available: false, reason: "DAILY_CAP", model };
      else body = { available: true, model };
    } catch {
      body = { available: false, reason: "UPSTREAM_ERROR", model };
    }
  }
  const out = AiStatusResponseSchema.safeParse(body);
  return out.success ? { status: 200, body: out.data } : errorResult(500, "INTERNAL_ERROR", "Internal server error.");
}
