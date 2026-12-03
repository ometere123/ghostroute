// Accuracy-aware proximity verdict. Display-only: a verdict is a hint and
// never confirms a checkpoint (Requirements 22.2, 22.5).
import type { GeographicAnchor } from "../types/index";
import { haversineMeters } from "./haversine";

export interface PositionFix {
  lat: number;
  lng: number;
  /** Horizontal accuracy radius in metres, as reported by the device. */
  accuracyM: number;
  /** Epoch milliseconds when the fix was taken. */
  timestamp: number;
}

export interface ProximityOptions {
  /** Distance in metres that counts as "near". */
  thresholdM: number;
  /** Fixes with a worse (larger) accuracy radius are `uncertain`. */
  maxAccuracyM: number;
  /** Fixes older than this are `uncertain`. */
  maxFixAgeMs: number;
  /** Current time in epoch milliseconds, supplied by the caller. */
  now: number;
}

export type ProximityKind = "near" | "not-near" | "uncertain" | "no-anchor";

export type ProximityReason =
  | "NO_ANCHOR"
  | "INVALID_FIX"
  | "POOR_ACCURACY"
  | "STALE_FIX"
  | "WITHIN_THRESHOLD"
  | "BEYOND_THRESHOLD"
  | "BORDERLINE";

export interface ProximityVerdict {
  kind: ProximityKind;
  /** Straight-line distance in metres, or null when it cannot be trusted or computed. */
  distanceM: number | null;
  reason: ProximityReason;
}

const finite = (n: number): boolean => Number.isFinite(n);

/**
 * Rule (d = straight-line distance, a = fix accuracy, T = thresholdM):
 *  1. No anchor                              -> `no-anchor`.
 *  2. Non-finite or out-of-range fix values  -> `uncertain`.
 *  3. a > maxAccuracyM or a > T              -> `uncertain` (Requirement 22.3).
 *  4. Fix older than maxFixAgeMs, or dated in the future -> `uncertain`.
 *  5. d + a <= T  (the whole accuracy circle is inside T) -> `near`.
 *  6. d - a >  T  (the whole accuracy circle is outside T) -> `not-near`.
 *  7. Otherwise (circle straddles the threshold)           -> `uncertain`.
 * `near` therefore always implies d - a <= T, and widening `a` can only move a
 * verdict toward `uncertain`, never toward `near`.
 */
export function proximityVerdict(
  fix: PositionFix,
  anchor: GeographicAnchor | undefined | null,
  options: ProximityOptions,
): ProximityVerdict {
  if (anchor === undefined || anchor === null) {
    return { kind: "no-anchor", distanceM: null, reason: "NO_ANCHOR" };
  }
  const { thresholdM, maxAccuracyM, maxFixAgeMs, now } = options;
  const valid =
    finite(fix.lat) &&
    finite(fix.lng) &&
    Math.abs(fix.lat) <= 90 &&
    Math.abs(fix.lng) <= 180 &&
    finite(fix.accuracyM) &&
    fix.accuracyM >= 0 &&
    finite(fix.timestamp) &&
    finite(now) &&
    finite(thresholdM) &&
    thresholdM >= 0;
  if (!valid) return { kind: "uncertain", distanceM: null, reason: "INVALID_FIX" };

  const distanceM = haversineMeters(fix, anchor);
  if (fix.accuracyM > maxAccuracyM || fix.accuracyM > thresholdM) {
    return { kind: "uncertain", distanceM, reason: "POOR_ACCURACY" };
  }
  const age = now - fix.timestamp;
  if (age < 0 || age > maxFixAgeMs) {
    return { kind: "uncertain", distanceM, reason: "STALE_FIX" };
  }
  if (distanceM + fix.accuracyM <= thresholdM) {
    return { kind: "near", distanceM, reason: "WITHIN_THRESHOLD" };
  }
  if (distanceM - fix.accuracyM > thresholdM) {
    return { kind: "not-near", distanceM, reason: "BEYOND_THRESHOLD" };
  }
  return { kind: "uncertain", distanceM, reason: "BORDERLINE" };
}

export const STRAIGHT_LINE_NOTE = "straight-line, not walking distance";

/** Distance label that always carries the straight-line note (Requirement 22.4). */
export function formatStraightLineDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return `distance unknown (${STRAIGHT_LINE_NOTE})`;
  const value =
    meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
  return `about ${value} (${STRAIGHT_LINE_NOTE})`;
}
