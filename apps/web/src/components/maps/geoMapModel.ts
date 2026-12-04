// Pure helpers for the geographic map. Nothing here invents geography: every
// point comes from an author-set anchor or the device's own position fix.
import { RoutedPathSchema, isRoutedPathStale, type Checkpoint } from '@ghostroute/core';
import type { RouteMapNodeKind } from '../illustrated/RouteMapNode';
import type { LatLng, MapMode, PositionFixView, RouteMapNodeStatus } from './types';

export const CONNECTOR_LEGEND = 'Dashed lines are straight lines between points, not roads or walking paths';

/** Exact provenance wording for a saved provider path. Never "verified" or "official". */
export const ROUTED_PATH_LABEL = 'Route path from Geoapify, saved by the route author';

/** Shown path: stored provider values only. */
export interface ShownRoutedPath {
  /** [lng, lat] pairs. */
  line: Array<[number, number]>;
  distanceM: number;
  durationS: number;
  mode: 'walk' | 'drive';
}

export function formatDistance(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

export function formatDuration(s: number): string {
  const mins = Math.round(s / 60);
  if (mins < 1) return 'under 1 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const r = mins % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/**
 * Returns the routed path to draw, or null when it is missing, corrupted or stale. Null means the
 * dashed straight connectors are shown. Travelers who must not see future checkpoints get null
 * unless every checkpoint is visible, so the line never previews unvisited steps.
 */
export function resolveRoutedPath(
  routedPath: unknown,
  checkpoints: readonly Pick<Checkpoint, 'anchor'>[],
  visible: boolean,
): ShownRoutedPath | null {
  if (!visible || routedPath == null) return null;
  const parsed = RoutedPathSchema.safeParse(routedPath);
  if (!parsed.success) return null;
  const rp = parsed.data;
  if (isRoutedPathStale(rp.computedFor, checkpoints.map((c) => c.anchor))) return null;
  return {
    line: rp.geometry.map((g): [number, number] => [g.lng, g.lat]),
    distanceM: rp.distanceM,
    durationS: rp.durationS,
    mode: rp.mode,
  };
}

export interface GeoModelInput {
  /** Author-saved provider path. Drawn only when valid and not stale. */
  routedPath?: unknown;
  /** A provider route shown as-is (planner preview, before it is saved). Wins over routedPath. */
  routedPreview?: ShownRoutedPath;
  checkpoints: readonly Pick<Checkpoint, 'id' | 'anchor'>[];
  statuses: readonly RouteMapNodeStatus[];
  currentIndex: number;
  hideFuture?: boolean;
  mode?: MapMode;
  selectedIndex?: number;
}

export interface GeoMarker extends LatLng {
  index: number;
  kind: RouteMapNodeKind;
  selected: boolean;
}

export interface GeoModel {
  markers: GeoMarker[];
  /** [lng, lat] pairs for each straight connector between consecutive anchored markers. */
  connectors: Array<[[number, number], [number, number]]>;
  /** Non-null only for a valid, non-stale routed path. Then connectors is empty (one branch). */
  routed: ShownRoutedPath | null;
}

/** Number of checkpoints a viewer may see: travelers with hideFuture see only up to the current one. */
export function visibleCount(input: Pick<GeoModelInput, 'checkpoints' | 'currentIndex' | 'hideFuture' | 'mode'>): number {
  const total = input.checkpoints.length;
  if (input.mode === 'author' || !input.hideFuture) return total;
  return Math.min(total, Math.max(0, input.currentIndex) + 1);
}

export function markerKind(status: RouteMapNodeStatus | undefined, i: number, total: number, isLastVisible: boolean): RouteMapNodeKind {
  switch (status) {
    case 'current':
      return 'current';
    case 'confirmed':
      return 'confirmed';
    case 'uncertain':
    case 'reported':
      return 'uncertain';
    case 'blocked':
      return 'blocked';
    default:
      if (i === 0) return 'start';
      return i === total - 1 && isLastVisible ? 'destination' : 'checkpoint';
  }
}

export function buildGeoModel(input: GeoModelInput): GeoModel {
  const total = input.checkpoints.length;
  const count = visibleCount(input);
  const selected = input.selectedIndex ?? input.currentIndex;
  const markers: GeoMarker[] = [];
  for (let i = 0; i < count; i += 1) {
    const anchor = input.checkpoints[i]?.anchor;
    if (!anchor) continue;
    markers.push({
      index: i,
      lat: anchor.lat,
      lng: anchor.lng,
      kind: markerKind(input.statuses[i], i, total, count === total),
      selected: i === selected,
    });
  }
  const routed = input.routedPreview ?? resolveRoutedPath(input.routedPath, input.checkpoints, count === total);
  const connectors: GeoModel['connectors'] = [];
  for (let k = 1; routed === null && k < markers.length; k += 1) {
    const a = markers[k - 1] as GeoMarker;
    const b = markers[k] as GeoMarker;
    connectors.push([
      [a.lng, a.lat],
      [b.lng, b.lat],
    ]);
  }
  return { markers, connectors, routed };
}

/** [[west, south], [east, north]] around the markers and the fix, or null when there is nothing to show. */
export function boundsOf(points: readonly LatLng[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  let w = Infinity;
  let s = Infinity;
  let e = -Infinity;
  let n = -Infinity;
  for (const p of points) {
    w = Math.min(w, p.lng);
    e = Math.max(e, p.lng);
    s = Math.min(s, p.lat);
    n = Math.max(n, p.lat);
  }
  return [
    [w, s],
    [e, n],
  ];
}

const EARTH_RADIUS_M = 6_371_008.8;

/**
 * Ring of [lng, lat] points approximating the fix's accuracy circle. The
 * radius is the device-reported accuracy, so the circle only visualises
 * uncertainty that already exists.
 */
export function accuracyRing(fix: PositionFixView, steps = 48): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const latR = (fix.lat * Math.PI) / 180;
  const dLat = (fix.accuracyM / EARTH_RADIUS_M) * (180 / Math.PI);
  const dLng = dLat / Math.max(Math.cos(latR), 1e-6);
  for (let i = 0; i <= steps; i += 1) {
    const t = (i / steps) * 2 * Math.PI;
    ring.push([fix.lng + dLng * Math.cos(t), fix.lat + dLat * Math.sin(t)]);
  }
  return ring;
}

/** True when at least one checkpoint the viewer may see has an anchor. */
export function hasRelevantAnchor(input: Pick<GeoModelInput, 'checkpoints' | 'currentIndex' | 'hideFuture' | 'mode'>): boolean {
  const count = visibleCount(input);
  for (let i = 0; i < count; i += 1) if (input.checkpoints[i]?.anchor) return true;
  return false;
}
