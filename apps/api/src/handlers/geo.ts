import {
  GeoAutocompleteRequestSchema,
  GeoAutocompleteResponseSchema,
  GeoReverseRequestSchema,
  GeoReverseResponseSchema,
  GeoRouteRequestSchema,
  GeoRouteResponseSchema,
  GeoStatusResponseSchema,
  normalizePlaceCandidates,
  normalizeRoute,
} from "@ghostroute/core";
import type { ZodTypeAny } from "zod";
import type { Database } from "../db/database";
import type { Logger } from "../logger";
import { cacheKey, getCached, isCacheable, putCached, type GeoCacheEndpoint } from "../services/geo/geoCache";
import { createGeoapifyClient, GeoapifyError, readGeoapifyKey, type GeoapifyClient } from "../services/geo/geoapifyClient";
import {
  CREDIT_COST,
  hashDeviceId,
  isGlobalExhausted,
  loadQuotaOptions,
  reserveIfBelowCap,
  type QuotaScope,
} from "../services/geo/quota";
import { errorResult, toFieldErrors, type HandlerResult } from "./http";

/** Shown with every provider result (Requirement 12.3: provenance and attribution). */
export const GEO_ATTRIBUTION = "Powered by Geoapify. Map data from OpenStreetMap contributors.";

export const DEVICE_QUOTA_MESSAGE = "You have reached this device's daily limit for search and routing. Try again tomorrow.";
export const GLOBAL_QUOTA_MESSAGE = "Search and routing are unavailable today. Try again tomorrow.";

export interface GeoDeps {
  readonly db: Database;
  /** Only `GEOAPIFY_API_KEY` and `GEO_DAILY_CAP*` are read. */
  readonly env: Record<string, string | undefined>;
  readonly fetchImpl?: typeof fetch;
  readonly now: Date;
  /** SHA-256 hash of the client IP. Never the raw address. */
  readonly ipHash?: string | null;
  /** Raw `X-GhostRoute-Device` header value. Hashed here; a client hint, not an identity. */
  readonly deviceId?: string | null;
  /** Receives only endpoint names and outcomes. Never coordinates, text, URLs or the key. */
  readonly logger?: Logger;
}

type Unavailable = { available: false; reason: "NO_KEY" };
const NO_KEY: Unavailable = { available: false, reason: "NO_KEY" };

function day(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Query-string values to the typed request shape. Only the fields the schemas know are read,
 * anything else is dropped. A non-numeric lat/lon stays a string so Zod rejects it (422).
 */
export function geoQueryToBody(query: Record<string, string | string[] | undefined>): Record<string, unknown> {
  const one = (k: string): unknown => {
    const v = query[k];
    if (v === undefined) return undefined;
    if (Array.isArray(v)) return v; // arrays fail validation
    return v;
  };
  const num = (k: string): unknown => {
    const v = one(k);
    return typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v;
  };
  const out: Record<string, unknown> = {};
  for (const k of ["text", "countrycode"]) if (query[k] !== undefined) out[k] = one(k);
  for (const k of ["lat", "lon"]) if (query[k] !== undefined) out[k] = num(k);
  if (query.consented !== undefined) {
    const c = one("consented");
    out.consented = c === "true" ? true : c === "false" ? false : c;
  }
  return out;
}

function validate<S extends ZodTypeAny>(schema: S, body: unknown): { data: S["_output"] } | { result: HandlerResult } {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return { result: errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error)) };
  }
  return { data: parsed.data as S["_output"] };
}

function quotaError(scope: QuotaScope): HandlerResult {
  return errorResult(429, "QUOTA_EXHAUSTED", scope === "global" ? GLOBAL_QUOTA_MESSAGE : DEVICE_QUOTA_MESSAGE);
}

function sendValidated(schema: ZodTypeAny, body: unknown): HandlerResult {
  const out = schema.safeParse(body);
  return out.success ? { status: 200, body: out.data as unknown } : errorResult(500, "INTERNAL_ERROR", "Internal server error.");
}

interface Pipeline {
  readonly endpoint: GeoCacheEndpoint;
  readonly cost: number;
  /** Position-bound requests skip the cache entirely. */
  readonly consented: boolean;
  /** Fields that identify the query. Hashed into the key, never stored as-is. */
  readonly keyParams: unknown;
  readonly responseSchema: ZodTypeAny;
  /** Calls the provider and returns a normalized body (the fallback body when the provider fails). */
  readonly fetchFresh: (client: GeoapifyClient) => Promise<{ body: unknown; cacheable: boolean }>;
}

async function run(p: Pipeline, deps: GeoDeps): Promise<HandlerResult> {
  const apiKey = readGeoapifyKey(deps.env);
  if (!apiKey) return { status: 200, body: NO_KEY };

  const useCache = isCacheable(p.endpoint, p.consented);
  const key = useCache ? await cacheKey(p.endpoint, p.keyParams) : null;
  if (key) {
    const hit = await getCached(deps.db, key, deps.now);
    if (hit !== null) {
      try {
        const parsed = p.responseSchema.safeParse(JSON.parse(hit));
        if (parsed.success) {
          deps.logger?.info(`geo ${p.endpoint} cache=hit`);
          return { status: 200, body: parsed.data as unknown };
        }
      } catch {
        // Corrupt row: fall through and refetch.
      }
    }
  }

  const reserved = await reserveIfBelowCap(deps.db, loadQuotaOptions(deps.env), {
    day: day(deps.now),
    endpoint: p.endpoint,
    cost: p.cost,
    ipHash: deps.ipHash ?? null,
    deviceHash: await hashDeviceId(deps.deviceId),
  });
  if (!reserved.ok) {
    deps.logger?.info(`geo ${p.endpoint} quota=exhausted scope=${reserved.scope}`);
    return quotaError(reserved.scope);
  }

  const client = createGeoapifyClient({ apiKey, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) });
  let fresh: { body: unknown; cacheable: boolean };
  try {
    fresh = await p.fetchFresh(client);
  } catch (e) {
    // Endpoint name and status only. Never the URL, the key, the text or coordinates.
    const status = e instanceof GeoapifyError ? e.status : -1;
    deps.logger?.warn(`geo ${p.endpoint} provider=failed status=${status}`);
    fresh = { body: emptyBody(p), cacheable: false };
  }
  const result = sendValidated(p.responseSchema, fresh.body);
  if (result.status === 200 && key && fresh.cacheable) {
    await putCached(deps.db, key, JSON.stringify(result.body), deps.now);
  }
  deps.logger?.info(`geo ${p.endpoint} cache=${key ? "miss" : "skip"} status=${result.status}`);
  return result;
}

/** The typed "nothing found" body per endpoint, used when the provider fails after its retry. */
function emptyBody(p: Pipeline): unknown {
  if (p.endpoint === "autocomplete") return { candidates: [], attribution: GEO_ATTRIBUTION };
  if (p.endpoint === "reverse") return { candidate: null, attribution: GEO_ATTRIBUTION };
  return { route: null };
}

/** GET /api/geo/status. A local read: no provider call and no quota spend. */
export async function handleGeoStatus(deps: GeoDeps): Promise<HandlerResult> {
  let body: { available: boolean; reason?: "NO_KEY" | "QUOTA_EXHAUSTED" };
  if (!readGeoapifyKey(deps.env)) body = { available: false, reason: "NO_KEY" };
  else {
    try {
      body = (await isGlobalExhausted(deps.db, loadQuotaOptions(deps.env), day(deps.now)))
        ? { available: false, reason: "QUOTA_EXHAUSTED" }
        : { available: true };
    } catch {
      return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
    }
  }
  return sendValidated(GeoStatusResponseSchema, body);
}

export async function handleGeoAutocomplete(body: unknown, deps: GeoDeps): Promise<HandlerResult> {
  const v = validate(GeoAutocompleteRequestSchema, body);
  if ("result" in v) return v.result;
  const req = v.data as { text: string; lat?: number; lon?: number; consented?: boolean };
  const text = req.text.trim();
  if (text.length < 3) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [
      { field: "text", message: "Text must be at least 3 characters." },
    ]);
  }
  const bias = req.lat !== undefined && req.lon !== undefined ? { lat: req.lat, lon: req.lon } : undefined;
  return run(
    {
      endpoint: "autocomplete",
      cost: CREDIT_COST.autocomplete(),
      consented: req.consented === true,
      keyParams: { text: text.toLowerCase(), ...(bias ? { bias } : {}) },
      responseSchema: GeoAutocompleteResponseSchema,
      fetchFresh: async (client) => {
        const raw = await client.autocomplete({ text, ...(bias ? { bias } : {}) });
        const candidates = normalizePlaceCandidates(raw)
          .slice(0, 20)
          .map((c) => ({ label: c.label, placeType: c.placeType, lat: c.coordinate.lat, lng: c.coordinate.lng }));
        return { body: { candidates, attribution: GEO_ATTRIBUTION }, cacheable: true };
      },
    },
    deps,
  );
}

export async function handleGeoReverse(body: unknown, deps: GeoDeps): Promise<HandlerResult> {
  const v = validate(GeoReverseRequestSchema, body);
  if ("result" in v) return v.result;
  const req = v.data as { lat: number; lon: number; consented?: boolean };
  return run(
    {
      endpoint: "reverse",
      cost: CREDIT_COST.reverse(),
      consented: req.consented === true,
      keyParams: null, // reverse is never cached, so no key is derived from the point
      responseSchema: GeoReverseResponseSchema,
      fetchFresh: async (client) => {
        const raw = await client.reverse({ lat: req.lat, lon: req.lon });
        const first = normalizePlaceCandidates(raw)[0];
        const candidate = first
          ? { label: first.label, placeType: first.placeType, lat: first.coordinate.lat, lng: first.coordinate.lng }
          : null;
        return { body: { candidate, attribution: GEO_ATTRIBUTION }, cacheable: false };
      },
    },
    deps,
  );
}

export async function handleGeoRoute(body: unknown, deps: GeoDeps): Promise<HandlerResult> {
  const v = validate(GeoRouteRequestSchema, body);
  if ("result" in v) return v.result;
  const req = v.data as { mode: "walk" | "drive"; waypoints: { lat: number; lng: number }[]; consented?: boolean };
  return run(
    {
      endpoint: "route",
      cost: CREDIT_COST.route(req.waypoints.length),
      consented: req.consented === true,
      keyParams: { mode: req.mode, waypoints: req.waypoints },
      responseSchema: GeoRouteResponseSchema,
      fetchFresh: async (client) => {
        const raw = await client.route({
          mode: req.mode,
          waypoints: req.waypoints.map((w) => ({ lat: w.lat, lon: w.lng })),
        });
        const n = normalizeRoute(raw, req.mode);
        if (!n) return { body: { route: null }, cacheable: false };
        return {
          body: {
            route: {
              mode: req.mode,
              distanceM: n.distanceM,
              durationS: n.durationS,
              geometry: n.geometry,
              // Provider maneuvers with their provider-geometry coordinates. Capped to the response schema.
              legs: n.legs.slice(0, 10).map((leg) => ({
                steps: leg.steps.slice(0, 500).map((s) => ({ ...s, instruction: s.instruction.slice(0, 500) })),
              })),
              provider: "geoapify",
              attribution: GEO_ATTRIBUTION,
              computedAt: deps.now.toISOString(),
            },
          },
          cacheable: true,
        };
      },
    },
    deps,
  );
}
