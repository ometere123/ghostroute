// Compilation strategy: server first (it picks AI or rules), this device as the fallback.
//
// API:
//   compileLocally(text): RouteDraft          Runs core `compile()` in the browser. Throws RangeError when
//                                             `canCompile(text)` is false.
//   compileWithFallback(text, opts?)          Promise<CompileResult>   opts: RequestOptions + { preferLocal }
//     - offline (navigator.onLine === false)             -> source 'local', fallbackReason 'offline'
//     - server answers, compiler 'ai'                    -> source 'ai'
//     - server answers, compiler 'rules' or absent       -> source 'server' (+ the server's fallbackReason)
//     - network error / timeout                          -> local, fallbackReason 'network'
//     - HTTP 5xx or invalid response body                -> local, fallbackReason 'server-error'
//     - HTTP 429                                         -> local, fallbackReason 'rate-limited'
//     - any other ApiError (for example 422)             -> rethrown, because the input itself is the problem
//   `preferLocal` (the "Use AI assistance" switch is off) is sent to the server, which then skips its AI
//   compiler. The draft still goes through the same clarification questions and publish gate for every source.
//   COMPILER_SOURCE_LABELS                    Badge text for each CompilerSource.
//   FALLBACK_REASON_TEXT                      Plain-language reason for each FallbackReason.
import { canCompile, compile, MIN_DIRECTION_TEXT_LENGTH, type AiFallbackReason, type RouteDraft } from '@ghostroute/core';
import { compileDirections, isApiError, isNetworkError, shouldFallBackToLocal } from './client';
import type { CompileOptions } from './client';

/** 'ai' = AI-assisted on the server, 'server' = the server's rules compiler, 'local' = this device. */
export type CompilerSource = 'local' | 'server' | 'ai';
/** Why this device (offline, network, server-error, rate-limited) or the server's rules compiler (AI codes) was used. */
export type FallbackReason = 'offline' | 'network' | 'server-error' | 'rate-limited' | AiFallbackReason;

export const COMPILER_SOURCES: readonly CompilerSource[] = ['local', 'server', 'ai'];
export const FALLBACK_REASONS: readonly FallbackReason[] = [
  'offline',
  'network',
  'server-error',
  'rate-limited',
  'NO_KEY',
  'BUDGET',
  'DAILY_CAP',
  'RATE_LIMIT',
  'TIMEOUT',
  'INVALID_OUTPUT',
  'UPSTREAM_ERROR',
  'USER_PREFERS_LOCAL',
];

export interface CompileResult {
  draft: RouteDraft;
  source: CompilerSource;
  /** Present when the AI or the server could not be used. */
  fallbackReason?: FallbackReason;
  /** AI items the server discarded (not verbatim, out of order or outside their step). */
  aiDroppedItems?: number;
}

export const COMPILER_SOURCE_LABELS: Record<CompilerSource, string> = {
  local: 'Compiled on this device',
  server: 'Compiled by GhostRoute server (rules)',
  ai: 'AI-assisted',
};

export const FALLBACK_REASON_TEXT: Record<FallbackReason, string> = {
  offline: 'You are offline, so your directions were compiled on this device.',
  network: 'The GhostRoute server could not be reached, so your directions were compiled on this device.',
  'server-error': 'The GhostRoute server had a problem, so your directions were compiled on this device.',
  'rate-limited': 'The GhostRoute server is busy, so your directions were compiled on this device.',
  NO_KEY: 'AI assistance is not set up on the server, so the standard rules were used.',
  BUDGET: 'AI assistance has reached its usage limit for now, so the standard rules were used.',
  DAILY_CAP: 'AI assistance has reached its daily limit, so the standard rules were used.',
  RATE_LIMIT: 'AI assistance is busy right now, so the standard rules were used.',
  TIMEOUT: 'AI assistance took too long, so the standard rules were used.',
  INVALID_OUTPUT: 'The AI answer could not be checked against your words, so the standard rules were used.',
  UPSTREAM_ERROR: 'The AI service had a problem, so the standard rules were used.',
  USER_PREFERS_LOCAL: 'You turned AI assistance off, so the standard rules were used.',
};

export function compileLocally(text: string): RouteDraft {
  if (!canCompile(text)) {
    throw new RangeError(`Directions must be ${MIN_DIRECTION_TEXT_LENGTH} to 10000 characters long.`);
  }
  return compile({ text }).draft;
}

function reasonFor(e: unknown): FallbackReason {
  if (isNetworkError(e)) return e.kind === 'offline' ? 'offline' : 'network';
  if (isApiError(e) && e.status === 429) return 'rate-limited';
  return 'server-error';
}

export async function compileWithFallback(text: string, opts: CompileOptions = {}): Promise<CompileResult> {
  if (!canCompile(text)) {
    throw new RangeError(`Directions must be ${MIN_DIRECTION_TEXT_LENGTH} to 10000 characters long.`);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { draft: compileLocally(text), source: 'local', fallbackReason: 'offline' };
  }
  try {
    const res = await compileDirections(text, opts);
    if (res.compiler === 'ai') {
      return { draft: res.draft, source: 'ai', ...(res.aiDroppedItems ? { aiDroppedItems: res.aiDroppedItems } : {}) };
    }
    return {
      draft: res.draft,
      source: 'server',
      ...(res.fallbackReason ? { fallbackReason: res.fallbackReason } : {}),
    };
  } catch (e) {
    // A caller abort (for example the screen was closed) is not a server failure.
    if (opts.signal?.aborted || !shouldFallBackToLocal(e)) throw e;
    return { draft: compileLocally(text), source: 'local', fallbackReason: reasonFor(e) };
  }
}
