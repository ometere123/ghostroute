// Great-circle distance. Pure and deterministic.

/** WGS84 mean Earth radius in metres (IUGG). */
export const EARTH_RADIUS_M = 6_371_008.8;

export interface LatLng {
  lat: number;
  lng: number;
}

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * Haversine distance in metres on a sphere of mean radius.
 * Uses the atan2 form with `a` clamped to [0, 1]: stable for tiny distances
 * (no acos cancellation) and for antipodal points (1 - a can round below 0).
 * The result never exceeds half the Earth's circumference.
 */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const phi1 = toRad(a.lat);
  const phi2 = toRad(b.lat);
  const dPhi = phi2 - phi1;
  const dLambda = toRad(b.lng - a.lng);
  const sinPhi = Math.sin(dPhi / 2);
  const sinLambda = Math.sin(dLambda / 2);
  const h = sinPhi * sinPhi + Math.cos(phi1) * Math.cos(phi2) * sinLambda * sinLambda;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));
}

/** Half the Earth's circumference: the largest possible great-circle distance. */
export const MAX_GREAT_CIRCLE_M = Math.PI * EARTH_RADIUS_M;
