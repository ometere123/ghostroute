import { hashAnchoredCheckpoints, type Checkpoint, type RoutedPath } from "@ghostroute/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createTestApp, request, rowCounts, uuid } from "./testkit";

// Property 46: Server rejects a stale routed path on publish
// **Validates: Requirements 8.4, 8.6, 12.1**

const coord = fc.record({
  lat: fc.integer({ min: -89_000_000, max: 89_000_000 }).map((n) => n / 1_000_000),
  lng: fc.integer({ min: -179_000_000, max: 179_000_000 }).map((n) => n / 1_000_000),
});

const anchored = fc.array(coord, { minLength: 2, maxLength: 6 });

function build(points: { lat: number; lng: number }[]): Checkpoint[] {
  return points.map((p, i) => ({
    id: uuid(i * 10 + 1),
    instruction: `Step ${i + 1}`,
    landmarkCues: [{ id: uuid(i * 10 + 2), description: `Landmark ${i + 1}` }],
    anchor: { ...p, accuracyM: 10, capturedAt: "2025-01-01T00:00:00.000Z", source: "manual" as const },
  }));
}

function path(computedFor: string): RoutedPath {
  return {
    mode: "walk",
    distanceM: 120,
    durationS: 90,
    geometry: [
      { lat: 1, lng: 1 },
      { lat: 1.001, lng: 1.001 },
    ],
    computedFor,
    provider: "geoapify",
    savedBy: "author",
    attribution: "Powered by Geoapify",
    computedAt: "2025-01-01T00:00:00.000Z",
  };
}

describe("Property 46: stale routed path gate", () => {
  it("accepts a fresh routedPath on create and publish", async () => {
    const t = createTestApp();
    await fc.assert(
      fc.asyncProperty(anchored, async (points) => {
        const cps = build(points);
        const rp = path(hashAnchoredCheckpoints(cps.map((c) => c.anchor)));
        const created = await request(t.app).post("/api/routes").send({ name: "Road", checkpoints: cps, routedPath: rp });
        expect(created.status).toBe(201);
        const pub = await request(t.app)
          .post(`/api/routes/${created.body.routeId as string}/publish`)
          .set({ Authorization: `Bearer ${created.body.token as string}` })
          .send({ checkpoints: cps, routedPath: rp });
        expect(pub.status).toBe(200);
      }),
      { numRuns: 100 },
    );
  });

  it("rejects every stale routedPath with STALE_ROUTED_PATH and writes nothing", async () => {
    const t = createTestApp();
    await fc.assert(
      fc.asyncProperty(anchored, coord, async (points, other) => {
        const cps = build(points);
        const fresh = hashAnchoredCheckpoints(cps.map((c) => c.anchor));
        const stale = hashAnchoredCheckpoints([...points, other]);
        fc.pre(stale !== fresh);
        const before = rowCounts(t.raw);
        const res = await request(t.app)
          .post("/api/routes")
          .send({ name: "Road", checkpoints: cps, routedPath: path(stale) });
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
        const f = (res.body.error.fields as { field: string; message: string }[]).find((x) => x.field === "routedPath");
        expect(f?.message.startsWith("STALE_ROUTED_PATH")).toBe(true);
        expect(rowCounts(t.raw)).toEqual(before);
      }),
      { numRuns: 100 },
    );
  });
});
