// Runtime-agnostic rate limit names, limits and limiter interface. No Express imports.
// Express implements it with express-rate-limit (rateLimiter.ts); Workers implement `KeyedRateLimiter`
// with a Cloudflare binding or D1 (apps/worker).

export interface RateLimitConfig {
  windowMs: number;
  /** Default limit for all /api routes, per IP. */
  general: number;
  /** Token-bearing routes (GET /api/routes/:shareToken): stricter, slows token guessing. */
  tokenBearing: number;
  /** POST /api/routes/:routeId/reports */
  reports: number;
  /** POST /api/compile */
  compile: number;
  /** POST /api/routes (unauthenticated, creates rows and tokens) */
  createRoute: number;
  /** GET/POST /api/geo/* provider calls (autocomplete, reverse, route). Status is not limited here. */
  geo: number;
}

export const defaultRateLimits: RateLimitConfig = {
  windowMs: 60_000,
  general: 300,
  tokenBearing: 30,
  reports: 20,
  compile: 20,
  createRoute: 10,
  geo: 30,
};

/** Names of the independent limiters. Every host uses these names and the limits above. */
export type LimiterName = Exclude<keyof RateLimitConfig, "windowMs">;

export const limiterNames: readonly LimiterName[] = ["general", "tokenBearing", "reports", "compile", "createRoute", "geo"];

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the client may retry. Set when `allowed` is false. */
  retryAfterSeconds?: number;
}

/** Counts requests per opaque key (a hashed client address) and says whether one more is allowed. */
export interface KeyedRateLimiter {
  check(key: string): Promise<RateLimitDecision>;
}
