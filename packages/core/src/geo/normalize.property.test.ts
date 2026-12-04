import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MAX_GEOMETRY_POINTS, normalizePlaceCandidates, normalizeRoute } from "./provider";

const lonLat = fc.tuple(
  fc.double({ min: -180, max: 180, noNaN: true }),
  fc.double({ min: -90, max: 90, noNaN: true }),
);
const key = (lon: number, lat: number) => `${lat}|${lon}`;

const rawRoute = (line: [number, number][], distance: number, time: number, steps: string[]) => ({
  features: [
    {
      properties: {
        distance,
        time,
        legs: [{ steps: steps.map((text) => ({ instruction: { text } })) }],
      },
      geometry: { type: "LineString", coordinates: line },
    },
  ],
});

describe("provider normalization", () => {
  // Property 43: Provider normalization never invents points or distances
  // **Validates: Requirements 4.3, 4.5, 8.7**
  // Property 43 (steps): every step coordinate is a point of the provider geometry at from_index
  // **Validates: Requirements 4.3, 4.5, 8.7**
  it("step coordinates are provider geometry points at from_index, never interpolated, even when geometry is capped", () => {
    fc.assert(
      fc.property(
        fc.array(lonLat, { minLength: 2, maxLength: 1200 }),
        fc.array(fc.integer({ min: -2, max: 1300 }), { maxLength: 8 }),
        (line, indexes) => {
          const raw = {
            features: [
              {
                properties: {
                  distance: 1,
                  time: 1,
                  legs: [{ steps: indexes.map((from_index) => ({ from_index, instruction: { text: "Go" } })) }],
                },
                geometry: { type: "LineString", coordinates: line },
              },
            ],
          };
          const out = normalizeRoute(raw, "walk");
          if (out === null) return false;
          const steps = out.legs[0]!.steps;
          return (
            steps.length === indexes.length &&
            steps.every((s, k) => {
              const at = indexes[k]!;
              const p = at >= 0 && at < line.length ? line[at]! : undefined;
              return p === undefined ? s.coordinate === undefined : s.coordinate?.lng === p[0] && s.coordinate?.lat === p[1];
            })
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it("route output only contains provider points, distance, time and steps, capped with endpoints kept", () => {
    fc.assert(
      fc.property(
        fc.array(lonLat, { minLength: 2, maxLength: 1200 }),
        fc.double({ min: 0, max: 1e6, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        fc.array(fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0), { maxLength: 5 }),
        (line, distance, time, steps) => {
          const out = normalizeRoute(rawRoute(line, distance, time, steps), "walk");
          if (out === null) return false;
          const input = new Set(line.map(([lo, la]) => key(lo, la)));
          const first = line[0]!;
          const last = line[line.length - 1]!;
          return (
            out.distanceM === distance &&
            out.durationS === time &&
            out.geometry.length <= MAX_GEOMETRY_POINTS &&
            out.geometry.every((c) => input.has(key(c.lng, c.lat))) &&
            out.geometry[0]!.lng === first[0] &&
            out.geometry[0]!.lat === first[1] &&
            out.geometry[out.geometry.length - 1]!.lng === last[0] &&
            out.geometry[out.geometry.length - 1]!.lat === last[1] &&
            out.legs.flatMap((l) => l.steps.map((s) => s.instruction)).every((t) => steps.some((s) => s.trim() === t))
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it("place candidates come only from provided features", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ label: fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0), pos: lonLat }), {
          maxLength: 10,
        }),
        (items) => {
          const raw = {
            features: items.map((i) => ({
              properties: { formatted: i.label },
              geometry: { type: "Point", coordinates: [i.pos[0], i.pos[1]] },
            })),
          };
          const out = normalizePlaceCandidates(raw);
          return (
            out.length === items.length &&
            out.every((c, k) => c.coordinate.lng === items[k]!.pos[0] && c.coordinate.lat === items[k]!.pos[1])
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it("malformed input returns []/null without throwing", () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        expect(Array.isArray(normalizePlaceCandidates(raw))).toBe(true);
        const r = normalizeRoute(raw, "drive");
        return r === null || typeof r.distanceM === "number";
      }),
      { numRuns: 200 },
    );
    expect(normalizeRoute({ features: [{ properties: { distance: 1, time: 1 }, geometry: { type: "LineString", coordinates: [[200, 95], [1, 2]] } }] }, "walk")).toBeNull();
    expect(normalizePlaceCandidates(null)).toEqual([]);
  });
});
