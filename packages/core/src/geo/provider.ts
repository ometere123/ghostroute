// Provider boundary helpers (geo-discovery task 1.1). Pure: no I/O, no clock, no randomness.
// Every point, distance and instruction returned here comes from the raw provider response.
// Nothing is invented (invention boundary 1). Malformed input yields [] or null, never a throw.
import type { Coordinate } from "../types/index";

/** Provider coordinate order is [lon, lat]. GhostRoute order is { lat, lng }. */
export type ProviderCoordinate = readonly [lon: number, lat: number];

/** Cap on stored route geometry points. Longer geometry is decimated evenly. */
export const MAX_GEOMETRY_POINTS = 500;

/** The only place GhostRoute converts a {lat,lng} into provider [lon,lat]. */
export function coordinateToProvider(c: Coordinate): ProviderCoordinate {
  return [c.lng, c.lat];
}

/** The only place GhostRoute converts a provider [lon,lat] into {lat,lng}. */
export function providerToCoordinate(p: ProviderCoordinate): Coordinate {
  const [lon, lat] = p;
  return { lat, lng: lon };
}

export interface PlaceCandidate {
  label: string;
  placeType: string;
  coordinate: Coordinate;
}

/**
 * One provider maneuver. `coordinate` is the provider geometry point at the step's `from_index`,
 * copied as is (never interpolated). Absent when the provider gave no valid index.
 */
export interface NormalizedStep {
  instruction: string;
  provenance: "provider";
  coordinate?: Coordinate;
}

export interface NormalizedRoute {
  distanceM: number;
  durationS: number;
  /** At most MAX_GEOMETRY_POINTS points, always including the first and last provider point. */
  geometry: Coordinate[];
  legs: Array<{ steps: NormalizedStep[] }>;
}

// ---------------------------------------------------------------------------
// Defensive readers
// ---------------------------------------------------------------------------
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isValidCoordinate(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function readProviderPoint(p: unknown): Coordinate | null {
  if (!Array.isArray(p) || p.length < 2) return null;
  const lon: unknown = p[0];
  const lat: unknown = p[1];
  if (!isValidCoordinate(lat, lon)) return null;
  return providerToCoordinate([lon as number, lat]);
}

function nonEmptyString(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

// ---------------------------------------------------------------------------
// Place candidates
// ---------------------------------------------------------------------------
/**
 * Normalizes a raw Geoapify autocomplete/geocode GeoJSON feature collection. A feature without a
 * label or a valid position is skipped. Never invents a candidate.
 */
export function normalizePlaceCandidates(raw: unknown): PlaceCandidate[] {
  if (!isRecord(raw) || !Array.isArray(raw.features)) return [];
  const out: PlaceCandidate[] = [];
  for (const feature of raw.features as unknown[]) {
    if (!isRecord(feature)) continue;
    const props = isRecord(feature.properties) ? feature.properties : {};
    const label = nonEmptyString(props.formatted) ?? nonEmptyString(props.name);
    if (label === null) continue;

    let coordinate: Coordinate | null = null;
    if (isRecord(feature.geometry)) coordinate = readProviderPoint(feature.geometry.coordinates);
    if (coordinate === null && isValidCoordinate(props.lat, props.lon)) {
      coordinate = { lat: props.lat, lng: props.lon as number };
    }
    if (coordinate === null) continue;

    const placeType = nonEmptyString(props.result_type) ?? nonEmptyString(props.category) ?? "place";
    out.push({ label, placeType, coordinate });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------
/** Keeps exactly `max` points, evenly spaced by index, always including both endpoints. */
function decimate(points: Coordinate[], max: number): Coordinate[] {
  const n = points.length;
  if (n <= max) return points;
  const out: Coordinate[] = [];
  for (let i = 0; i < max; i += 1) {
    out.push(points[Math.round((i * (n - 1)) / (max - 1))] as Coordinate);
  }
  return out;
}

function readLine(coords: unknown): Coordinate[] | null {
  if (!Array.isArray(coords)) return null;
  const line: Coordinate[] = [];
  for (const p of coords as unknown[]) {
    const c = readProviderPoint(p);
    if (c === null) return null;
    line.push(c);
  }
  return line;
}

function readLines(geometry: unknown): Coordinate[][] | null {
  if (!isRecord(geometry)) return null;
  let lines: Coordinate[][];
  if (geometry.type === "LineString") {
    const line = readLine(geometry.coordinates);
    if (line === null) return null;
    lines = [line];
  } else if (geometry.type === "MultiLineString" && Array.isArray(geometry.coordinates)) {
    lines = [];
    for (const part of geometry.coordinates as unknown[]) {
      const line = readLine(part);
      if (line === null) return null;
      lines.push(line);
    }
  } else {
    return null;
  }
  return lines;
}

function joinLines(lines: Coordinate[][]): Coordinate[] {
  // Join legs. The shared point where one leg ends and the next begins is kept once.
  const joined: Coordinate[] = [];
  for (const line of lines) {
    for (const c of line) {
      const last = joined[joined.length - 1];
      if (last !== undefined && last.lat === c.lat && last.lng === c.lng) continue;
      joined.push(c);
    }
  }
  return joined;
}

function readLegs(legs: unknown, lines: Coordinate[][]): NormalizedRoute["legs"] {
  if (!Array.isArray(legs)) return [];
  return (legs as unknown[]).map((leg, legIndex) => {
    const steps: NormalizedStep[] = [];
    // MultiLineString: one line per leg. LineString: one line shared by all legs.
    const line = lines.length === 1 ? lines[0] : lines[legIndex];
    if (isRecord(leg) && Array.isArray(leg.steps)) {
      for (const step of leg.steps as unknown[]) {
        if (!isRecord(step)) continue;
        const instruction = isRecord(step.instruction) ? nonEmptyString(step.instruction.text) : null;
        if (instruction === null) continue;
        const from = step.from_index;
        const coordinate =
          line !== undefined && typeof from === "number" && Number.isInteger(from) && from >= 0 ? line[from] : undefined;
        steps.push(coordinate ? { instruction, provenance: "provider", coordinate } : { instruction, provenance: "provider" });
      }
    }
    return { steps };
  });
}

/**
 * Normalizes a raw Geoapify routing GeoJSON response. Distance, duration, geometry and step text
 * all come from `raw`. Geometry above MAX_GEOMETRY_POINTS is decimated evenly (both endpoints kept).
 * Returns null for anything malformed. `_mode` is the mode the caller requested; the provider
 * response is not reinterpreted by it.
 */
export function normalizeRoute(raw: unknown, _mode: "walk" | "drive"): NormalizedRoute | null {
  if (!isRecord(raw) || !Array.isArray(raw.features)) return null;
  const feature: unknown = raw.features[0];
  if (!isRecord(feature) || !isRecord(feature.properties)) return null;

  const { distance, time } = feature.properties;
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance < 0) return null;
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0) return null;

  const lines = readLines(feature.geometry);
  if (lines === null) return null;
  const geometry = joinLines(lines);
  if (geometry.length < 2) return null;

  return {
    distanceM: distance,
    durationS: time,
    geometry: decimate(geometry, MAX_GEOMETRY_POINTS),
    // Step coordinates are read from the full provider lines, before the geometry is decimated.
    legs: readLegs(feature.properties.legs, lines),
  };
}
