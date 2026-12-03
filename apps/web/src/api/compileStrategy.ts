// Compilation strategy: server first, this device as the fallback.
//
// API:
//   compileLocally(text): RouteDraft          Runs core `compile()` in the browser. Throws RangeError when
//                                             `canCompile(text)` is false.
//   compileWithFallback(text, opts?)          Promise<CompileResult>
//     - offline (navigator.onLine === false)             -> local, fallbackReason 'offline'
//     - server answers                                   -> server
//     - network error / timeout                          -> local, fallbackReason 'network'
//     - HTTP 5xx or invalid response body                -> local, fallbackReason 'server-error'
//     - HTTP 429                                         -> local, fallbackReason 'rate-limited'
//     - any other ApiError (for example 422)             -> rethrown, because the input itself is the problem
//   COMPILER_SOURCE_LABELS                    Badge text for each CompilerSource.
//
// A later AI-assisted server compiler slots in behind `compileDirections` in api/client.ts. Both
// compilers return a `RouteDraft`, so nothing here or in the UI changes.
import { canCompile, compile, MIN_DIRECTION_TEXT_LENGTH, type RouteDraft } from '@ghostroute/core';
import { compileDirections, isApiError, isNetworkError, shouldFallBackToLocal } from './client';
import type { RequestOptions } from './client';

export type CompilerSource = 'local' | 'server';
export type FallbackReason = 'offline' | 'network' | 'server-error' | 'rate-limited';

export interface CompileResult {
  draft: RouteDraft;
  source: CompilerSource;
  /** Present only when `source` is 'local' because the server could not be used. */
  fallbackReason?: FallbackReason;
}

export const COMPILER_SOURCE_LABELS: Record<CompilerSource, string> = {
  local: 'Compiled on this device',
  server: 'Compiled by GhostRoute server',
};

export const FALLBACK_REASON_TEXT: Record<FallbackReason, string> = {
  offline: 'You are offline, so your directions were compiled on this device.',
  network: 'The GhostRoute server could not be reached, so your directions were compiled on this device.',
  'server-error': 'The GhostRoute server had a problem, so your directions were compiled on this device.',
  'rate-limited': 'The GhostRoute server is busy, so your directions were compiled on this device.',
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

export async function compileWithFallback(text: string, opts: RequestOptions = {}): Promise<CompileResult> {
  if (!canCompile(text)) {
    throw new RangeError(`Directions must be ${MIN_DIRECTION_TEXT_LENGTH} to 10000 characters long.`);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { draft: compileLocally(text), source: 'local', fallbackReason: 'offline' };
  }
  try {
    const { draft } = await compileDirections(text, opts);
    return { draft, source: 'server' };
  } catch (e) {
    // A caller abort (for example the screen was closed) is not a server failure.
    if (opts.signal?.aborted || !shouldFallBackToLocal(e)) throw e;
    return { draft: compileLocally(text), source: 'local', fallbackReason: reasonFor(e) };
  }
}
