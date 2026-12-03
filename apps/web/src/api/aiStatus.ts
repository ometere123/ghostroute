// AI availability for the status indicator (task 57.4, Requirement 27.6).
//
//   getAiAvailability(opts?)  -> 'available' | 'unavailable' | 'unknown'
//
// Calls GET /api/ai/status at most once per 5 minutes (the answer is cached, also when it fails). Never
// call it while offline or during navigation: the indicator checks both before asking. An older server
// without the endpoint (404) or any failure gives 'unavailable' for a network answer and 'unknown' when
// the server could not be reached. This module never throws.
import { getAiStatus, isApiError } from './client';

export type AiAvailability = 'available' | 'unavailable' | 'unknown';

export const AI_STATUS_TTL_MS = 5 * 60_000;

export interface AiStatusOptions {
  now?: () => number;
  fetchStatus?: () => Promise<{ available: boolean }>;
  /** Ignore the cache. */
  force?: boolean;
}

let cache: { value: AiAvailability; at: number } | null = null;
let inflight: Promise<AiAvailability> | null = null;

export function __resetAiStatusForTests(): void {
  cache = null;
  inflight = null;
}

export async function getAiAvailability(opts: AiStatusOptions = {}): Promise<AiAvailability> {
  const now = opts.now ?? Date.now;
  if (!opts.force && cache && now() - cache.at < AI_STATUS_TTL_MS) return cache.value;
  if (inflight) return inflight;
  const fetchStatus = opts.fetchStatus ?? (() => getAiStatus());
  const p = (async (): Promise<AiAvailability> => {
    let value: AiAvailability;
    try {
      const res = await fetchStatus();
      value = res.available ? 'available' : 'unavailable';
    } catch (e) {
      value = isApiError(e) ? 'unavailable' : 'unknown';
    }
    cache = { value, at: now() };
    return value;
  })().finally(() => {
    inflight = null;
  });
  inflight = p;
  return p;
}
