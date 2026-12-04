import { describe, expect, it } from "vitest";
import {
  ApiErrorCodeSchema,
  ApiErrorSchema,
  CheckpointSchema,
  CreateRouteRequestSchema,
  CreateRouteResponseSchema,
  GeoRouteResponseSchema,
  GeoUnavailableResponseSchema,
  MAX_GEOMETRY_POINTS,
  RouteSchema,
  RoutedPathSchema,
} from "../index";
import { coordinateToProvider, normalizePlaceCandidates, normalizeRoute, providerToCoordinate } from "../geo/provider";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const now = "2026-01-01T00:00:00.000Z";
const cp = (n: number) => ({
  id: id(n),
  instruction: "Walk to the blue gate",
  landmarkCues: [{ id: id(n + 100), description: "blue gate" }],
});
const oldRoute = {
  id: id(1),
  name: "Synthetic route",
  checkpoints: [cp(2), cp(3)],
  version: 1,
  status: "PUBLISHED" as const,
  createdAt: now,
  updatedAt: now,
};
const path = {
  mode: "walk" as const,
  distanceM: 120,
  durationS: 90,
  geometry: [
    { lat: 6.5, lng: 3.3 },
    { lat: 6.51, lng: 3.31 },
  ],
  computedFor: "abc",
  provider: "geoapify" as const,
  savedBy: "author" as const,
  attribution: "Powered by Geoapify",
  computedAt: now,
};

describe("geo-discovery schema extensions", () => {
  it("accepts QUOTA_EXHAUSTED and keeps the existing codes", () => {
    expect(ApiErrorCodeSchema.safeParse("QUOTA_EXHAUSTED").success).toBe(true);
    expect(ApiErrorSchema.safeParse({ error: { code: "QUOTA_EXHAUSTED", message: "x" } }).success).toBe(true);
    for (const c of ["VALIDATION_ERROR", "FORBIDDEN", "NOT_FOUND", "CONFLICT", "RATE_LIMITED", "INTERNAL_ERROR"]) {
      expect(ApiErrorCodeSchema.safeParse(c).success).toBe(true);
    }
  });

  it("still parses routes, checkpoints and requests saved before the new fields", () => {
    expect(RouteSchema.safeParse(oldRoute).success).toBe(true);
    expect(CheckpointSchema.safeParse(cp(5)).success).toBe(true);
    expect(CreateRouteRequestSchema.safeParse({ name: "n", checkpoints: [cp(2), cp(3)] }).success).toBe(true);
    const token = "A".repeat(43);
    expect(
      CreateRouteResponseSchema.safeParse({ routeId: id(1), version: 1, token, shareUrl: `https://x.test/r?token=${token}` })
        .success,
    ).toBe(true);
  });

  it("allows a create response without token and shareUrl, with an author hash echo", () => {
    const hash = "a".repeat(64);
    expect(CreateRouteResponseSchema.safeParse({ routeId: id(1), version: 1, authorTokenHash: hash }).success).toBe(true);
    expect(CreateRouteResponseSchema.safeParse({ routeId: id(1), version: 1, authorTokenHash: "nothex" }).success).toBe(false);
  });

  it("models a routed path as geoapify data saved by the author, never as verified", () => {
    expect(RoutedPathSchema.safeParse(path).success).toBe(true);
    expect(RouteSchema.safeParse({ ...oldRoute, routedPath: path }).success).toBe(true);
    expect(RoutedPathSchema.safeParse({ ...path, savedBy: "server" }).success).toBe(false);
    expect(RoutedPathSchema.safeParse({ ...path, savedBy: undefined }).success).toBe(false);
    expect(RoutedPathSchema.safeParse({ ...path, provider: "other" }).success).toBe(false);
    expect(Object.keys(RoutedPathSchema.shape)).not.toContain("verified");
    const tooMany = Array.from({ length: MAX_GEOMETRY_POINTS + 1 }, () => ({ lat: 1, lng: 1 }));
    expect(RoutedPathSchema.safeParse({ ...path, geometry: tooMany }).success).toBe(false);
  });

  it("accepts provenance on anchors and cues, and rejects unknown values", () => {
    const withProv = {
      ...cp(7),
      landmarkCues: [{ id: id(8), description: "kiosk", provenance: "unresolved" }],
      anchor: { lat: 6.5, lng: 3.3, accuracyM: 5, capturedAt: now, source: "map-pin", provenance: "provider" },
    };
    expect(CheckpointSchema.safeParse(withProv).success).toBe(true);
    expect(
      CheckpointSchema.safeParse({ ...withProv, landmarkCues: [{ id: id(8), description: "k", provenance: "verified" }] }).success,
    ).toBe(false);
  });

  it("geo route and unavailable responses validate as a union", () => {
    const { computedFor: _c, savedBy: _s, ...bare } = path;
    expect(GeoRouteResponseSchema.safeParse({ route: { ...bare, legs: [] } }).success).toBe(true);
    expect(
      GeoRouteResponseSchema.safeParse({
        route: { ...bare, legs: [{ steps: [{ instruction: "Head north", provenance: "provider", coordinate: { lat: 6.5, lng: 3.3 } }] }] },
      }).success,
    ).toBe(true);
    expect(GeoRouteResponseSchema.safeParse({ route: bare }).success).toBe(false);
    expect(GeoRouteResponseSchema.safeParse({ route: null }).success).toBe(true);
    expect(GeoRouteResponseSchema.safeParse({ available: false, reason: "NO_KEY" }).success).toBe(true);
    expect(GeoUnavailableResponseSchema.safeParse({ available: false, reason: "QUOTA_EXHAUSTED" }).success).toBe(false);
  });
});

describe("geo/provider", () => {
  it("converts coordinates without swapping axes", () => {
    expect(coordinateToProvider({ lat: 6.5, lng: 3.3 })).toEqual([3.3, 6.5]);
    expect(providerToCoordinate([3.3, 6.5])).toEqual({ lat: 6.5, lng: 3.3 });
  });

  it("normalizes candidates, skipping features with no label or position", () => {
    const raw = {
      features: [
        { properties: { formatted: "Place A", result_type: "amenity" }, geometry: { coordinates: [3.3, 6.5] } },
        { properties: { name: "Place B", lat: 7, lon: 4 } },
        { properties: { formatted: "No position" } },
        { properties: {}, geometry: { coordinates: [3, 6] } },
      ],
    };
    expect(normalizePlaceCandidates(raw)).toEqual([
      { label: "Place A", placeType: "amenity", coordinate: { lat: 6.5, lng: 3.3 } },
      { label: "Place B", placeType: "place", coordinate: { lat: 7, lng: 4 } },
    ]);
    expect(normalizePlaceCandidates(null)).toEqual([]);
    expect(normalizePlaceCandidates({ features: "x" })).toEqual([]);
  });

  it("normalizes a route, joins legs, and decimates long geometry keeping both endpoints", () => {
    const line = Array.from({ length: 1200 }, (_, i) => [3 + i / 10000, 6 + i / 10000]);
    const raw = {
      features: [
        {
          properties: { distance: 900, time: 700, legs: [{ steps: [{ instruction: { text: "Head north" } }, {}] }] },
          geometry: { type: "MultiLineString", coordinates: [line.slice(0, 600), line.slice(599)] },
        },
      ],
    };
    const r = normalizeRoute(raw, "walk");
    expect(r).not.toBeNull();
    expect(r!.geometry).toHaveLength(MAX_GEOMETRY_POINTS);
    expect(r!.geometry[0]).toEqual({ lat: 6, lng: 3 });
    expect(r!.geometry[MAX_GEOMETRY_POINTS - 1]).toEqual({ lat: 6 + 1199 / 10000, lng: 3 + 1199 / 10000 });
    expect(r!.distanceM).toBe(900);
    expect(r!.legs).toEqual([{ steps: [{ instruction: "Head north", provenance: "provider" }] }]);
  });

  it("returns null for malformed routes without throwing", () => {
    expect(normalizeRoute(undefined, "walk")).toBeNull();
    expect(normalizeRoute({ features: [] }, "drive")).toBeNull();
    expect(normalizeRoute({ features: [{ properties: { distance: 1, time: 1 }, geometry: { type: "LineString", coordinates: [[1, 1]] } }] }, "walk")).toBeNull();
    expect(
      normalizeRoute({ features: [{ properties: { distance: 1, time: 1 }, geometry: { type: "LineString", coordinates: [[1, 1], [999, 1]] } }] }, "walk"),
    ).toBeNull();
  });
});
