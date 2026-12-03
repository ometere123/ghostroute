// Pure helpers for the geographic map. Nothing here invents geography: every
// point comes from an author-set anchor or the device's own position fix.
import type { Checkpoint } from '@ghostroute/core';
import type { RouteMapNodeKind } from '../illustrated/RouteMapNode';
import type { LatLng, MapMode, PositionFixView, RouteMapNodeStatus } from './types';

export const CONNECTOR_LEGEND = 'Dashed lines are straight lines between points, not roads or walking paths';

export interface GeoModelInput {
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
  const connectors: GeoModel['connectors'] = [];
  for (let k = 1; k < markers.length; k += 1) {
    const a = markers[k - 1] as GeoMarker;
    const b = markers[k] as GeoMarker;
    connectors.push([
      [a.lng, a.lat],
      [b.lng, b.lat],
    ]);
  }
  return { markers, connectors };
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
