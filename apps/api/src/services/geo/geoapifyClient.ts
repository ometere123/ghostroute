import { z } from "zod";

/**
 * Geoapify client. Host and paths are hardcoded; client input is only ever used as a validated,
 * allow-listed query parameter value. The API key travels in the URL, so the URL is never logged,
 * thrown or returned: errors carry only the endpoint name and status.
 */

const HOST = "https://api.geoapify.com";
const PATHS = {
  autocomplete: "/v1/geocode/autocomplete",
  reverse: "/v1/geocode/reverse",
  route: "/v1/routing",
} as const;

export type GeoapifyEndpoint = keyof typeof PATHS;

export const GEOAPIFY_TIMEOUT_MS = 5000;

const Lat = z.number().min(-90).max(90);
const Lon = z.number().min(-180).max(180);

export const AutocompleteParamsSchema = z
  .object({
    text: z.string().trim().min(1).max(200),
    bias: z.object({ lat: Lat, lon: Lon }).strict().optional(),
    limit: z.number().int().min(1).max(10).optional(),
    lang: z.string().regex(/^[a-z]{2}$/).optional(),
  })
  .strict();

export const ReverseParamsSchema = z.object({ lat: Lat, lon: Lon }).strict();

export const RouteParamsSchema = z
  .object({
    waypoints: z.array(z.object({ lat: Lat, lon: Lon }).strict()).min(2).max(10),
    mode: z.enum(["walk", "drive"]),
  })
  .strict();

export type AutocompleteParams = z.infer<typeof AutocompleteParamsSchema>;
export type ReverseParams = z.infer<typeof ReverseParamsSchema>;
export type RouteParams = z.infer<typeof RouteParamsSchema>;

/** Carries only the endpoint name and HTTP status (0 = network error, timeout or bad JSON). */
export class GeoapifyError extends Error {
  readonly endpoint: GeoapifyEndpoint;
  readonly status: number;
  constructor(endpoint: GeoapifyEndpoint, status: number) {
    super(`Geoapify ${endpoint} request failed (status ${status})`);
    this.name = "GeoapifyError";
    this.endpoint = endpoint;
    this.status = status;
  }
}

export interface GeoapifyClientOptions {
  /** Defaults to process.env-style lookup by the caller; pass `env.GEOAPIFY_API_KEY`. */
  readonly apiKey: string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface GeoapifyClient {
  autocomplete(params: AutocompleteParams): Promise<unknown>;
  reverse(params: ReverseParams): Promise<unknown>;
  route(params: RouteParams): Promise<unknown>;
}

/** Key from env only. Returns undefined when absent or blank (handlers then report NO_KEY). */
export function readGeoapifyKey(env: Record<string, string | undefined>): string | undefined {
  const k = env.GEOAPIFY_API_KEY;
  return typeof k === "string" && k.trim() !== "" ? k.trim() : undefined;
}

function buildQuery(endpoint: GeoapifyEndpoint, params: unknown): URLSearchParams {
  const q = new URLSearchParams();
  if (endpoint === "autocomplete") {
    const p = AutocompleteParamsSchema.parse(params);
    q.set("text", p.text);
    if (p.bias) q.set("bias", `proximity:${p.bias.lon},${p.bias.lat}`);
    q.set("limit", String(p.limit ?? 5));
    if (p.lang) q.set("lang", p.lang);
    q.set("format", "geojson");
  } else if (endpoint === "reverse") {
    const p = ReverseParamsSchema.parse(params);
    q.set("lat", String(p.lat));
    q.set("lon", String(p.lon));
    q.set("format", "geojson");
  } else {
    const p = RouteParamsSchema.parse(params);
    q.set("waypoints", p.waypoints.map((w) => `${w.lat},${w.lon}`).join("|"));
    q.set("mode", p.mode === "walk" ? "walk" : "drive");
  }
  return q;
}

export function createGeoapifyClient(options: GeoapifyClientOptions): GeoapifyClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? GEOAPIFY_TIMEOUT_MS;

  async function attempt(endpoint: GeoapifyEndpoint, query: URLSearchParams, apiKey: string): Promise<unknown> {
    const url = new URL(PATHS[endpoint], HOST);
    url.search = query.toString();
    url.searchParams.set("apiKey", apiKey);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      let res: Response;
      try {
        res = await fetchImpl(url.toString(), { method: "GET", signal: ctl.signal, redirect: "manual" });
      } catch {
        // Drop the original error: its message may include the URL (and the key).
        throw new GeoapifyError(endpoint, 0);
      }
      // redirect:"manual" (Workers do not support "error"): any redirect is treated as a failure, never followed.
      if (!res.ok || res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) throw new GeoapifyError(endpoint, res.status);
      try {
        return await res.json();
      } catch {
        throw new GeoapifyError(endpoint, 0);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async function call(endpoint: GeoapifyEndpoint, params: unknown): Promise<unknown> {
    const apiKey = options.apiKey;
    if (!apiKey) throw new GeoapifyError(endpoint, 0);
    const query = buildQuery(endpoint, params); // Zod errors here are caller bugs; handlers validate first.
    try {
      return await attempt(endpoint, query, apiKey);
    } catch (err) {
      // One retry on network error/timeout (status 0) or 5xx. Never on 4xx.
      if (err instanceof GeoapifyError && (err.status === 0 || err.status >= 500)) {
        return attempt(endpoint, query, apiKey);
      }
      throw err;
    }
  }

  return {
    autocomplete: (p) => call("autocomplete", p),
    reverse: (p) => call("reverse", p),
    route: (p) => call("route", p),
  };
}
