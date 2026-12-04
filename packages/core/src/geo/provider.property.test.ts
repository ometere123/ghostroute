import { describe, it } from "vitest";
import fc from "fast-check";
import { coordinateToProvider, providerToCoordinate } from "./provider";

const coord = fc.record({
  lat: fc.double({ min: -90, max: 90, noNaN: true }),
  lng: fc.double({ min: -180, max: 180, noNaN: true }),
});

describe("provider coordinate conversion", () => {
  // Property 42: Coordinate conversion round-trip, no axis swap
  // **Validates: Requirements 12.3, 16.3**
  it("round-trips and puts lng first in the provider tuple", () => {
    fc.assert(
      fc.property(coord, (c) => {
        const p = coordinateToProvider(c);
        const back = providerToCoordinate(p);
        return p[0] === c.lng && p[1] === c.lat && back.lat === c.lat && back.lng === c.lng;
      }),
      { numRuns: 200 },
    );
  });
});
