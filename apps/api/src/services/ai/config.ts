import { z } from "zod";

/**
 * AI compiler configuration, read from environment variables with validated, conservative defaults.
 *
 * Default model `gpt-4o-mini` is priced by OpenAI at $0.15 per 1M input tokens and $0.60 per 1M
 * output tokens (https://openai.com/index/gpt-4o-mini-advancing-cost-efficient-intelligence/ and
 * https://platform.openai.com/pricing). Prices change, so they are configurable through
 * AI_PRICE_INPUT_PER_MTOK / AI_PRICE_OUTPUT_PER_MTOK. If you change OPENAI_MODEL, set both prices.
 *
 * The budget only covers this app's own calls, not other usage on the same OpenAI account.
 */
export const DEFAULT_AI_MODEL = "gpt-4o-mini";

/** Empty strings are treated as unset so `.env` lines like `AI_DAILY_CAP_USD=` use the default. */
const num = (def: number, opts: { int?: boolean; min?: number; max?: number } = {}) => {
  let s = z.coerce.number().finite();
  if (opts.int) s = s.int();
  s = s.min(opts.min ?? 0);
  if (opts.max !== undefined) s = s.max(opts.max);
  return z.preprocess((v) => (v === undefined || v === null || v === "" ? undefined : v), s.default(def));
};

const EnvSchema = z.object({
  OPENAI_MODEL: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().min(1).max(100).default(DEFAULT_AI_MODEL)),
  AI_TOTAL_BUDGET_USD: num(4),
  AI_DAILY_CAP_USD: num(0.5),
  AI_PRICE_INPUT_PER_MTOK: num(0.15),
  AI_PRICE_OUTPUT_PER_MTOK: num(0.6),
  AI_MAX_INPUT_CHARS: num(10_000, { int: true, min: 1, max: 100_000 }),
  AI_MAX_OUTPUT_TOKENS: num(2_000, { int: true, min: 1, max: 32_000 }),
  AI_TIMEOUT_MS: num(20_000, { int: true, min: 1_000, max: 120_000 }),
  /** Maximum AI compile requests per IP per rate-limit window. */
  AI_RATE_LIMIT_PER_IP: num(5, { int: true, min: 1, max: 10_000 }),
});

export interface AiConfig {
  /** False (deterministic compiler only) when OPENAI_API_KEY is missing or blank. */
  readonly enabled: boolean;
  readonly model: string;
  readonly totalBudgetUsd: number;
  readonly dailyCapUsd: number;
  readonly priceInputPerMTok: number;
  readonly priceOutputPerMTok: number;
  readonly maxInputChars: number;
  readonly maxOutputTokens: number;
  readonly timeoutMs: number;
  readonly rateLimitPerIp: number;
  /** Secret. Non-enumerable so it never appears in JSON, logs or spreads. Undefined when disabled. */
  readonly apiKey: string | undefined;
}

/**
 * Parse AI configuration. Throws a ZodError naming the invalid variable (never its value) when a
 * setting is out of range. Only the AI_* and OPENAI_MODEL variables are validated, so the key is
 * never part of an error message.
 */
export function loadAiConfig(env: Record<string, string | undefined>): AiConfig {
  const parsed = EnvSchema.parse({
    OPENAI_MODEL: env["OPENAI_MODEL"],
    AI_TOTAL_BUDGET_USD: env["AI_TOTAL_BUDGET_USD"],
    AI_DAILY_CAP_USD: env["AI_DAILY_CAP_USD"],
    AI_PRICE_INPUT_PER_MTOK: env["AI_PRICE_INPUT_PER_MTOK"],
    AI_PRICE_OUTPUT_PER_MTOK: env["AI_PRICE_OUTPUT_PER_MTOK"],
    AI_MAX_INPUT_CHARS: env["AI_MAX_INPUT_CHARS"],
    AI_MAX_OUTPUT_TOKENS: env["AI_MAX_OUTPUT_TOKENS"],
    AI_TIMEOUT_MS: env["AI_TIMEOUT_MS"],
    AI_RATE_LIMIT_PER_IP: env["AI_RATE_LIMIT_PER_IP"],
  });
  const key = env["OPENAI_API_KEY"]?.trim();
  const config = {
    enabled: Boolean(key),
    model: parsed.OPENAI_MODEL,
    totalBudgetUsd: parsed.AI_TOTAL_BUDGET_USD,
    dailyCapUsd: parsed.AI_DAILY_CAP_USD,
    priceInputPerMTok: parsed.AI_PRICE_INPUT_PER_MTOK,
    priceOutputPerMTok: parsed.AI_PRICE_OUTPUT_PER_MTOK,
    maxInputChars: parsed.AI_MAX_INPUT_CHARS,
    maxOutputTokens: parsed.AI_MAX_OUTPUT_TOKENS,
    timeoutMs: parsed.AI_TIMEOUT_MS,
    rateLimitPerIp: parsed.AI_RATE_LIMIT_PER_IP,
  } as { -readonly [K in keyof AiConfig]: AiConfig[K] };
  Object.defineProperty(config, "apiKey", { value: key || undefined, enumerable: false });
  return config;
}
