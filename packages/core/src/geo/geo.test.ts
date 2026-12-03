import { describe, expect, it } from "vitest";
import { compile } from "../compiler/index";
import { CheckpointSchema, GeographicAnchorSchema } from "../schemas/index";
import { MAX_GREAT_CIRCLE_M, haversineMeters } from "./haversine";
import { formatStraightLineDistance, proximityVerdict } from "./proximity";
import type { PositionFix, ProximityOptions } from "./proximity";

const anchor = {
  lat: 6.5244,
  lng: 3.3792,
  accuracyM: 10,
  capturedAt: "2024-01-01T00:00:00.000Z",
  source: "manual" as const,
};
const NOW = 1_700_000_000_000;
const opts: ProximityOptions = { thresholdM: 50, maxAccuracyM: 30, maxFixAgeMs: 10_000, now: NOW };
const fixAt = (over: Partial<PositionFix> = {}): PositionFix => ({
  lat: anchor.lat,
  lng: anchor.lng,
  accuracyM: 5,
  timestamp: NOW,
  ...over,
});

describe("haversineMeters", () => {
  it("is zero for identical points and tiny for 1e-9 degree offsets", () => {
    expect(haversineMeters(anchor, anchor)).toBe(0);
    const d = haversineMeters({ lat: 10, lng: 10 }, { lat: 10, lng: 10 + 1e-9 });
    expect(d).toBeGreaterThan(0);
    expect(d).toBeLessThan(1e-3);
  });
  it("antipodal points give half the circumference and never NaN", () => {
    const d = haversineMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
    expect(Number.isNaN(d)).toBe(false);
    expect(d).toBeCloseTo(MAX_GREAT_CIRCLE_M, 3);
    expect(haversineMeters({ lat: 90, lng: 0 }, { lat: -90, lng: 0 })).toBeCloseTo(MAX_GREAT_CIRCLE_M, 3);
  });
  it("matches a known distance (one degree of latitude is about 111.2 km)", () => {
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111_195, -1);
  });
});

describe("proximityVerdict", () => {
  it("returns no-anchor without an anchor", () => {
    expect(proximityVerdict(fixAt(), undefined, opts)).toEqual({
      kind: "no-anchor",
      distanceM: null,
      reason: "NO_ANCHOR",
    });
  });
  it("is near when the whole accuracy circle is inside the threshold", () => {
    expect(proximityVerdict(fixAt(), anchor, opts).kind).toBe("near");
  });
  it("is uncertain, never near, when accuracy exceeds maxAccuracyM", () => {
    expect(proximityVerdict(fixAt({ accuracyM: 31 }), anchor, opts).kind).toBe("uncertain");
  });
  it("is uncertain when accuracy exceeds the threshold (Requirement 22.3)", () => {
    const o = { ...opts, thresholdM: 10, maxAccuracyM: 100 };
    expect(proximityVerdict(fixAt({ accuracyM: 11 }), anchor, o).kind).toBe("uncertain");
  });
  it("is uncertain for a stale fix at the age boundary + 1 ms, near at the boundary", () => {
    expect(proximityVerdict(fixAt({ timestamp: NOW - 10_000 }), anchor, opts).kind).toBe("near");
    expect(proximityVerdict(fixAt({ timestamp: NOW - 10_001 }), anchor, opts).kind).toBe("uncertain");
  });
  it("is not-near when clearly far away", () => {
    expect(proximityVerdict(fixAt({ lat: anchor.lat + 0.01 }), anchor, opts).kind).toBe("not-near");
  });
  it("is uncertain for NaN input", () => {
    expect(proximityVerdict(fixAt({ lat: Number.NaN }), anchor, opts).kind).toBe("uncertain");
  });
});

describe("formatStraightLineDistance", () => {
  it.each([0, 12.4, 999, 1500, 25_000, Number.NaN])("always carries the straight-line note (%s)", (m) => {
    expect(formatStraightLineDistance(m)).toContain("straight-line, not walking distance");
  });
});

describe("anchors in the schema", () => {
  const cp = {
    id: "11111111-1111-4111-8111-111111111111",
    instruction: "Turn left",
    landmarkCues: [{ id: "22222222-2222-4222-8222-222222222222", description: "blue gate" }],
  };
  it("parses checkpoints without anchors unchanged", () => {
    expect(CheckpointSchema.parse(cp)).toEqual(cp);
  });
  it("accepts a valid anchor and rejects out-of-range coordinates", () => {
    expect(CheckpointSchema.parse({ ...cp, anchor }).anchor).toEqual(anchor);
    expect(GeographicAnchorSchema.safeParse({ ...anchor, lat: 90.1 }).success).toBe(false);
    expect(GeographicAnchorSchema.safeParse({ ...anchor, lng: -180.1 }).success).toBe(false);
    expect(GeographicAnchorSchema.safeParse({ ...anchor, accuracyM: 0 }).success).toBe(false);
  });
  it("compile() never sets an anchor", () => {
    const { draft } = compile({
      text: "Start at the blue gate. Turn left at Mr Tunde's kiosk. Stop at the green church.",
    });
    expect(draft.checkpoints.length).toBeGreaterThan(0);
    for (const c of draft.checkpoints) expect(c).not.toHaveProperty("anchor");
  });
});
