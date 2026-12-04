import { HSTS_VALUE, cspHeaderValue } from "../../api/src/middleware/securityPolicy";

/**
 * Compile an allow-list into a matcher. Entries are comma-separated origins. A `*` inside an entry
 * matches one or more hostname characters (letters, digits, hyphen), for Vercel preview URLs such as
 * `https://ghostroute-*.vercel.app`. A bare `*` entry is rejected: there is no wildcard origin.
 */
export function createOriginMatcher(list: string | undefined): (origin: string) => boolean {
  const entries = (list ?? "")
    .split(",")
    .map((e) => e.trim())
    .filter((e) => e.length > 0 && e !== "*")
    .map((e) => e.replace(/\/+$/, ""));
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  for (const entry of entries) {
    if (entry.includes("*")) {
      const source = entry
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[a-z0-9-]+");
      patterns.push(new RegExp(`^${source}$`, "i"));
    } else {
      exact.add(entry.toLowerCase());
    }
  }
  return (origin) => exact.has(origin.toLowerCase()) || patterns.some((p) => p.test(origin));
}

const ALLOWED_METHODS = "GET, POST, PATCH, DELETE";
const ALLOWED_HEADERS = [
  "Content-Type",
  "Authorization",
  "X-Capability-Token",
  "Idempotency-Key",
  "If-Match",
  "X-Route-Version",
  "X-GhostRoute-Device",
].join(", ");
/** Response headers a cross-origin page may read. */
const EXPOSED_HEADERS = "ETag, Retry-After";

/** CORS headers for an allowed origin, or none. Never `*`. */
export function corsHeaders(origin: string | null, isAllowed: (origin: string) => boolean, preflight: boolean): Headers {
  const h = new Headers();
  h.append("Vary", "Origin");
  if (origin && isAllowed(origin)) {
    h.set("Access-Control-Allow-Origin", origin);
    if (preflight) {
      h.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
      h.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
      h.set("Access-Control-Max-Age", "600");
    } else {
      h.set("Access-Control-Expose-Headers", EXPOSED_HEADERS);
    }
  }
  return h;
}

/** Security headers for every response, matching what helmet sets for the Express API. */
export function securityHeaders(isHttps: boolean): Headers {
  const h = new Headers();
  h.set("Content-Security-Policy", cspHeaderValue());
  h.set("Referrer-Policy", "no-referrer");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "SAMEORIGIN");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set("Origin-Agent-Cluster", "?1");
  h.set("X-DNS-Prefetch-Control", "off");
  h.set("X-Download-Options", "noopen");
  h.set("X-Permitted-Cross-Domain-Policies", "none");
  h.set("X-XSS-Protection", "0");
  if (isHttps) h.set("Strict-Transport-Security", HSTS_VALUE);
  return h;
}
