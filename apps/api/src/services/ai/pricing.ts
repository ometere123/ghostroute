/** Token pricing in US dollars per one million tokens. */
export interface Pricing {
  readonly priceInputPerMTok: number;
  readonly priceOutputPerMTok: number;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * Tokens reserved for the fixed system prompt and JSON schema wrapper sent with every request.
 * Deliberately generous so the reservation stays an upper bound.
 */
export const PROMPT_OVERHEAD_TOKENS = 1_500;

const MICRO = 1_000_000;

/** Round up to whole micro-dollars so estimates never undershoot and sums stay exact enough. */
export const ceilMicroUsd = (usd: number): number => Math.ceil(Number((usd * MICRO).toFixed(6))) / MICRO;

function cost(inputTokens: number, outputTokens: number, p: Pricing): number {
  return ceilMicroUsd((inputTokens * p.priceInputPerMTok + outputTokens * p.priceOutputPerMTok) / MICRO);
}

/**
 * Worst-case cost of one call. Assumes one input token per character (an upper bound for the
 * tokenizers in use, which average well under one token per character for text) plus a fixed
 * prompt overhead, and that the model emits the full `maxOutputTokens`.
 */
export function estimateWorstCaseUsd(
  inputChars: number,
  maxOutputTokens: number,
  pricing: Pricing,
  overheadTokens: number = PROMPT_OVERHEAD_TOKENS,
): number {
  return cost(Math.max(0, inputChars) + overheadTokens, Math.max(0, maxOutputTokens), pricing);
}

/** Actual cost from provider-reported usage tokens. */
export function actualCostUsd(usage: Usage, pricing: Pricing): number {
  return cost(Math.max(0, usage.inputTokens), Math.max(0, usage.outputTokens), pricing);
}
