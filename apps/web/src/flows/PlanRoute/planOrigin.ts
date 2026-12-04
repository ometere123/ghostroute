// The origin handed from the home page to /plan through router state (history.state), never the URL query string,
// so coordinates do not reach the address bar or logs. A reload drops it and the origin starts empty.
import type { PlaceSource, PlannerPlace } from '../../components/RoutePlanner';

export interface PlanOriginState {
  origin: { lat: number; lng: number; source: Extract<PlaceSource, 'device' | 'map-pin' | 'manual' | 'search'>; label?: string };
}

const SOURCES = new Set(['device', 'map-pin', 'manual', 'search']);
const coordLabel = (lat: number, lng: number) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/** Validates untrusted router state. Returns null for anything that is not a well-formed origin. */
export function parsePlanOrigin(state: unknown): PlannerPlace | null {
  if (typeof state !== 'object' || state === null) return null;
  const o = (state as { origin?: unknown }).origin;
  if (typeof o !== 'object' || o === null) return null;
  const { lat, lng, source, label } = o as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (typeof source !== 'string' || !SOURCES.has(source)) return null;
  const text = typeof label === 'string' && label.trim() !== '' ? label.slice(0, 120) : source === 'device' ? 'My position' : coordLabel(lat, lng);
  return { lat, lng, source: source as PlaceSource, label: text };
}
