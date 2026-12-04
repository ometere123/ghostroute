import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { hashAnchoredCheckpoints, isRoutedPathStale } from "./routedPath";

const point = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lng: fc.double({ min: -180, max: 180, noNaN: true }),
});
const points = fc.array(point, { minLength: 2, maxLength: 12 });
const r6 = (n: number) => Number(n.toFixed(6));
const same = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
  r6(a.lat) === r6(b.lat) && r6(a.lng) === r6(b.lng);

describe("routed path staleness", () => {
  // Property 45: Routed-path staleness detection
  // **Validates: Requirements 8.4, 8.5**
  it("unchanged anchors are fresh", () => {
    fc.assert(
      fc.property(points, (pts) => {
        const h = hashAnchoredCheckpoints(pts);
        return !isRoutedPathStale(h, pts.map((p) => ({ ...p }))) && h === hashAnchoredCheckpoints(pts);
      }),
      { numRuns: 200 },
    );
  });

  it("changing any single anchor makes it stale", () => {
    fc.assert(
      fc.property(points, fc.nat(), fc.boolean(), (pts, i, onLat) => {
        const idx = i % pts.length;
        const orig = pts[idx]!;
        const moved = { ...orig };
        if (onLat) moved.lat = orig.lat + 0.001 > 90 ? orig.lat - 0.001 : orig.lat + 0.001;
        else moved.lng = orig.lng + 0.001 > 180 ? orig.lng - 0.001 : orig.lng + 0.001;
        const next = pts.map((p, k) => (k === idx ? moved : p));
        return isRoutedPathStale(hashAnchoredCheckpoints(pts), next);
      }),
      { numRuns: 200 },
    );
  });

  it("reordering checkpoints makes it stale", () => {
    fc.assert(
      fc.property(points, (pts) => {
        fc.pre(pts.some((p, k) => !same(p, pts[(k + 1) % pts.length]!)));
        const rotated = [...pts.slice(1), pts[0]!];
        fc.pre(rotated.some((p, k) => !same(p, pts[k]!)));
        return isRoutedPathStale(hashAnchoredCheckpoints(pts), rotated);
      }),
      { numRuns: 200 },
    );
  });

  it("skips unanchored entries", () => {
    const a = { lat: 6.5, lng: 3.3 };
    const b = { lat: 6.6, lng: 3.4 };
    expect(hashAnchoredCheckpoints([a, null, b])).toBe(hashAnchoredCheckpoints([a, b]));
  });
});
