import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GeographicAnchor } from "../types/index";
import { proximityVerdict } from "./proximity";
import type { PositionFix, ProximityOptions } from "./proximity";

const NOW = 1_700_000_000_000;
const lat = fc.double({ min: -89, max: 89, noNaN: true, noDefaultInfinity: true });
const lng = fc.double({ min: -179, max: 179, noNaN: true, noDefaultInfinity: true });

const anchorArb: fc.Arbitrary<GeographicAnchor> = fc.record({
  lat,
  lng,
  accuracyM: fc.double({ min: 1, max: 100, noNaN: true }),
  capturedAt: fc.constant("2024-01-01T00:00:00.000Z"),
  source: fc.constantFrom("device" as const, "manual" as const, "map-pin" as const),
});

/** Fixes within ~2 km of the anchor so near, not-near and borderline all occur. */
const scenario = fc.record({
  anchor: anchorArb,
  dLat: fc.double({ min: -0.02, max: 0.02, noNaN: true }),
  dLng: fc.double({ min: -0.02, max: 0.02, noNaN: true }),
  accuracyM: fc.double({ min: 0, max: 500, noNaN: true }),
  ageMs: fc.integer({ min: 0, max: 100_000 }),
  thresholdM: fc.double({ min: 1, max: 1000, noNaN: true }),
  maxAccuracyM: fc.double({ min: 1, max: 300, noNaN: true }),
  maxFixAgeMs: fc.integer({ min: 1, max: 60_000 }),
});

function build(s: {
  anchor: GeographicAnchor;
  dLat: number;
  dLng: number;
  accuracyM: number;
  ageMs: number;
  thresholdM: number;
  maxAccuracyM: number;
  maxFixAgeMs: number;
}): { fix: PositionFix; options: ProximityOptions } {
  return {
    fix: {
      lat: Math.max(-90, Math.min(90, s.anchor.lat + s.dLat)),
      lng: Math.max(-180, Math.min(180, s.anchor.lng + s.dLng)),
      accuracyM: s.accuracyM,
      timestamp: NOW - s.ageMs,
    },
    options: { thresholdM: s.thresholdM, maxAccuracyM: s.maxAccuracyM, maxFixAgeMs: s.maxFixAgeMs, now: NOW },
  };
}
describe("proximity properties", () => {
  // Property 34: Proximity verdict accounts for accuracy
  // **Validates: Requirements 22.2, 22.3**
  it("Property 34: poor accuracy or a stale fix is never near; no anchor is no-anchor", () => {
    fc.assert(
      fc.property(scenario, (s) => {
        const { fix, options } = build(s);
        const v = proximityVerdict(fix, s.anchor, options);
        if (fix.accuracyM > options.maxAccuracyM || fix.accuracyM > options.thresholdM) {
          expect(v.kind).toBe("uncertain");
        }
        if (s.ageMs > options.maxFixAgeMs) expect(v.kind).not.toBe("near");
        if (v.kind === "near") {
          expect(v.distanceM).not.toBeNull();
          expect((v.distanceM as number) - fix.accuracyM).toBeLessThanOrEqual(options.thresholdM);
        }
        expect(proximityVerdict(fix, undefined, options).kind).toBe("no-anchor");
      }),
      { numRuns: 300 },
    );
  });

  it("Property 34: widening accuracy never turns not-near into near", () => {
    fc.assert(
      fc.property(scenario, fc.double({ min: 0, max: 500, noNaN: true }), (s, extra) => {
        const { fix, options } = build(s);
        const before = proximityVerdict(fix, s.anchor, options);
        const after = proximityVerdict({ ...fix, accuracyM: fix.accuracyM + extra }, s.anchor, options);
        if (before.kind === "not-near") expect(after.kind).not.toBe("near");
        if (before.kind !== "near") expect(after.kind).not.toBe("near");
      }),
      { numRuns: 300 },
    );
  });
});
