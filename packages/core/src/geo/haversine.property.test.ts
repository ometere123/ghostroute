import fc from "fast-check";
import { describe, it } from "vitest";
import { MAX_GREAT_CIRCLE_M, haversineMeters } from "./haversine";

const point = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true, noDefaultInfinity: true }),
  lng: fc.double({ min: -180, max: 180, noNaN: true, noDefaultInfinity: true }),
});

describe("geo properties", () => {
  // Property 33: Haversine distance metric laws
  // **Validates: Requirements 22.2, 22.4**
  it("Property 33: Haversine distance metric laws", () => {
    fc.assert(
      fc.property(point, point, point, (a, b, c) => {
        const ab = haversineMeters(a, b);
        const ba = haversineMeters(b, a);
        const ac = haversineMeters(a, c);
        const bc = haversineMeters(b, c);
        const tol = 1e-9 * Math.max(ac, ab + bc) + 1e-6;
        return (
          ab >= 0 &&
          Number.isFinite(ab) &&
          Math.abs(ab - ba) <= 1e-6 &&
          haversineMeters(a, a) === 0 &&
          ab <= MAX_GREAT_CIRCLE_M + 1e-6 &&
          ac <= ab + bc + tol
        );
      }),
      { numRuns: 200 },
    );
  });
});
