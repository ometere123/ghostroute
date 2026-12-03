// Geolocation service (Requirements 21, 22). A thin wrapper over navigator.geolocation.
//
// Coordinates stay on the device: nothing here, or in anything that consumes it, sends a position over the
// network (Requirement 22.7). A fix only ever feeds display hints and anchor authoring. It never confirms a
// checkpoint. Position is requested only after an explicit user action; callers decide when to start.

export type GeoState = 'idle' | 'prompting' | 'granted' | 'denied' | 'unavailable' | 'poor-accuracy' | 'error';

export interface GeoFix {
  lat: number;
  lng: number;
  /** Horizontal accuracy radius in metres. */
  accuracyM: number;
  /** Epoch milliseconds. */
  timestamp: number;
}

/** A fix with a radius above this is flagged as poor accuracy in the UI. */
export const POOR_ACCURACY_M = 100;
/** Proximity thresholds for the traveler hint (display only). */
export const PROXIMITY_THRESHOLD_M = 30;
export const PROXIMITY_MAX_ACCURACY_M = 50;
export const PROXIMITY_MAX_FIX_AGE_MS = 30_000;
export const GEO_TIMEOUT_MS = 15_000;
export const GEO_MAX_AGE_MS = 5_000;

export type GeoFailure = 'denied' | 'unavailable' | 'error';

export type PermissionReading = 'granted' | 'denied' | 'prompt' | 'unsupported';

const OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: GEO_MAX_AGE_MS };

export function isGeolocationSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.geolocation;
}

/** Permissions API reading when the browser offers it. Never prompts. */
export async function readPermission(): Promise<PermissionReading> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) return 'unsupported';
    const status = await navigator.permissions.query({ name: 'geolocation' });
    return status.state;
  } catch {
    return 'unsupported';
  }
}

export function failureFromError(err: { code?: number } | null | undefined): GeoFailure {
  if (err?.code === 1) return 'denied';
  if (err?.code === 2) return 'unavailable';
  return 'error';
}

function toFix(p: GeolocationPosition): GeoFix {
  return {
    lat: p.coords.latitude,
    lng: p.coords.longitude,
    accuracyM: p.coords.accuracy,
    timestamp: p.timestamp,
  };
}

/** State to show for a successful fix. */
export function stateForFix(fix: GeoFix): GeoState {
  return fix.accuracyM > POOR_ACCURACY_M ? 'poor-accuracy' : 'granted';
}

/** One position reading. Rejects with a GeoFailure string. */
export function getCurrentFix(): Promise<GeoFix> {
  return new Promise((resolve, reject) => {
    if (!isGeolocationSupported()) return reject('unavailable' satisfies GeoFailure);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(toFix(p)),
      (e) => reject(failureFromError(e)),
      OPTIONS,
    );
  });
}

/** Starts watching. Returns a function that stops the watch (safe to call twice). */
export function watchFix(onFix: (fix: GeoFix) => void, onFailure: (failure: GeoFailure) => void): () => void {
  if (!isGeolocationSupported()) {
    onFailure('unavailable');
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix(toFix(p)),
    (e) => onFailure(failureFromError(e)),
    OPTIONS,
  );
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    navigator.geolocation.clearWatch(id);
  };
}
