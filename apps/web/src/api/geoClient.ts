// Geo_Proxy client (geo-discovery 6.1). Wrappers for /api/geo/{status,autocomplete,reverse,route}.
//
// Every call resolves to a GeoResult. It never throws for expected failures:
//   ok               { state: 'ok', data }
//   no-key           the server has no provider key (200 { available:false, reason:'NO_KEY' }) or status says so
//   quota-exhausted  HTTP 429 with body code QUOTA_EXHAUSTED: "Search and routing are unavailable today". No auto-retry.
//   rate-limited     HTTP 429 with any other body (RATE_LIMITED): "try again shortly". A different state on purpose.
//   consent-required a device position was passed without consent. Nothing was sent.
//   offline          navigator.onLine is false, or fetch rejected
//   error            anything else (validation, 5xx, unreadable body)
//
// Device coordinates are only ever sent with `consent: true`, and then the body carries `consented: true`.
// A map-pin or typed coordinate is not a device position and needs no consent, but is still never stored here.
// Every request carries `X-GhostRoute-Device`: a random per-install id kept in localStorage. It is a non-secret
// client hint for the per-device quota, not an identity, and is never sent in a URL or body.
import {
  ApiErrorSchema,
  GeoAutocompleteResponseSchema,
  GeoReverseResponseSchema,
  GeoRouteResponseSchema,
  GeoStatusResponseSchema,
} from '@ghostroute/core';
import type {
  GeoAutocompleteRequest,
  GeoAutocompleteResponse,
  GeoReverseRequest,
  GeoReverseResponse,
  GeoRouteRequest,
  GeoRouteResponse,
  GeoStatusResponse,
} from '@ghostroute/core';

export const DEVICE_HEADER = 'X-GhostRoute-Device';
export const DEVICE_STORAGE_KEY = 'ghostroute.deviceId';

export const QUOTA_EXHAUSTED_MESSAGE = 'Search and routing are unavailable today';
export const RATE_LIMITED_MESSAGE = 'Too many requests. Please try again shortly.';
export const NO_KEY_MESSAGE = 'Search and routing are not set up on this server.';
export const OFFLINE_GEO_MESSAGE = 'You are offline. Search and routing need a connection.';

export type GeoResult<T> =
  | { state: 'ok'; data: T }
  | { state: 'no-key' }
  | { state: 'quota-exhausted' }
  | { state: 'rate-limited' }
  | { state: 'consent-required' }
  | { state: 'offline' }
  | { state: 'error'; message: string };

export type GeoFailureState = Exclude<GeoResult<never>, { state: 'ok' }>['state'];

/** A bias or lookup point. `device: true` marks a position read from the device, which needs consent. */
export interface GeoPoint {
  lat: number;
  lon: number;
  device?: boolean;
}

interface SafeParser<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false };
}

/** A random per-install id (crypto.randomUUID), created once and kept in localStorage. */
export function getDeviceId(): string {
  try {
    const existing = globalThis.localStorage?.getItem(DEVICE_STORAGE_KEY);
    if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
    const id = globalThis.crypto.randomUUID();
    globalThis.localStorage?.setItem(DEVICE_STORAGE_KEY, id);
    return id;
  } catch {
    // Storage blocked: a per-session id still works as a hint.
    return globalThis.crypto.randomUUID();
  }
}

export interface GeoClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createGeoClient(options: GeoClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? import.meta.env.VITE_API_URL ?? '').replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function call<T>(
    method: 'GET' | 'POST',
    path: string,
    schema: SafeParser<T>,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<GeoResult<T>> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { state: 'offline' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
      let res: Response;
      try {
        res = await doFetch(`${baseUrl}${path}`, {
          method,
          headers: {
            Accept: 'application/json',
            [DEVICE_HEADER]: getDeviceId(),
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: controller.signal,
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
        });
      } catch {
        return { state: 'offline' };
      }
      let payload: unknown;
      try {
        payload = await res.json();
      } catch {
        payload = undefined;
      }
      if (res.status === 429) {
        const env = ApiErrorSchema.safeParse(payload);
        // Decided by the body code, never by the status alone.
        return env.success && env.data.error.code === 'QUOTA_EXHAUSTED' ? { state: 'quota-exhausted' } : { state: 'rate-limited' };
      }
      if (!res.ok) return { state: 'error', message: `The search service returned an error (${res.status}).` };
      const parsed = schema.safeParse(payload);
      if (!parsed.success) return { state: 'error', message: 'The search service sent a response this app does not understand.' };
      return { state: 'ok', data: parsed.data };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Fields to send for a bias point. A device point without consent is dropped entirely. */
  function biasFields(point: GeoPoint | undefined, consent: boolean): { lat?: number; lon?: number; consented?: true } {
    if (!point) return {};
    if (point.device && !consent) return {};
    return { lat: point.lat, lon: point.lon, ...(point.device ? { consented: true as const } : {}) };
  }

  return {
    /** GET /api/geo/status. `{ available:false, reason }` is a normal ok result. */
    status: (signal?: AbortSignal): Promise<GeoResult<GeoStatusResponse>> =>
      call('GET', '/api/geo/status', GeoStatusResponseSchema, undefined, signal),

    /** Text must be at least 3 characters (the debounce helper enforces it too). A device bias is sent only with consent. */
    autocomplete: async (
      input: { text: string; bias?: GeoPoint; countrycode?: string; consent?: boolean },
      signal?: AbortSignal,
    ): Promise<GeoResult<GeoAutocompleteResponse>> => {
      const req: GeoAutocompleteRequest = {
        text: input.text,
        ...biasFields(input.bias, input.consent === true),
        ...(input.countrycode ? { countrycode: input.countrycode.toLowerCase() } : {}),
      };
      return call('POST', '/api/geo/autocomplete', GeoAutocompleteResponseSchema, req, signal);
    },

    /** Reverse lookup of a map pin, typed coordinate or consented device point. A device point without consent is refused locally. */
    reverse: async (point: GeoPoint, consent = false, signal?: AbortSignal): Promise<GeoResult<GeoReverseResponse>> => {
      if (point.device && !consent) return { state: 'consent-required' };
      const req: GeoReverseRequest = { lat: point.lat, lon: point.lon, ...(point.device ? { consented: true } : {}) };
      return call('POST', '/api/geo/reverse', GeoReverseResponseSchema, req, signal);
    },

    /** `includesDevicePosition` marks that a waypoint came from the device: needs consent, and sets `consented: true`. */
    route: async (
      input: { mode: 'walk' | 'drive'; waypoints: Array<{ lat: number; lng: number }>; includesDevicePosition?: boolean; consent?: boolean },
      signal?: AbortSignal,
    ): Promise<GeoResult<GeoRouteResponse>> => {
      if (input.includesDevicePosition && input.consent !== true) return { state: 'consent-required' };
      const req: GeoRouteRequest = {
        mode: input.mode,
        waypoints: input.waypoints,
        ...(input.includesDevicePosition ? { consented: true } : {}),
      };
      return call('POST', '/api/geo/route', GeoRouteResponseSchema, req, signal);
    },
  };
}

export type GeoClient = ReturnType<typeof createGeoClient>;

const defaultClient = createGeoClient();
export const geoStatus = defaultClient.status;
export const geoAutocomplete = defaultClient.autocomplete;
export const geoReverse = defaultClient.reverse;
export const geoRoute = defaultClient.route;

/** Plain-language text for a failure state, for banners. */
export function geoFailureMessage(state: GeoFailureState, detail?: string): string {
  switch (state) {
    case 'quota-exhausted':
      return QUOTA_EXHAUSTED_MESSAGE;
    case 'rate-limited':
      return RATE_LIMITED_MESSAGE;
    case 'no-key':
      return NO_KEY_MESSAGE;
    case 'offline':
      return OFFLINE_GEO_MESSAGE;
    case 'consent-required':
      return 'Using your position needs your permission first.';
    default:
      return detail ?? 'Search is not working right now. Please try again.';
  }
}

/** True when a result is the NO_KEY body (200 `available:false`) from autocomplete/reverse/route. */
export function isUnavailableBody(data: object): boolean {
  return 'available' in data && (data as { available?: unknown }).available === false;
}
