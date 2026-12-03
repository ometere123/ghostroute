import type { MapCheckpointStatus } from '../illustrated/AdventureMap';

/**
 * Per-checkpoint status shown on every map view. Same values the AdventureMap
 * already uses, so one statuses array drives all views.
 */
export type RouteMapNodeStatus = MapCheckpointStatus;

export type MapView = 'adventure' | 'geographic' | 'hybrid';

export type MapMode = 'author' | 'traveler';

export interface LatLng {
  lat: number;
  lng: number;
}

/** A device position fix as reported by the Geolocation API. */
export interface PositionFixView extends LatLng {
  accuracyM: number;
}

/** Why the geographic map could not be shown. */
export type GeoUnavailableReason = 'offline' | 'load-error' | 'style-error' | 'no-webgl';
