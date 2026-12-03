import rateLimit, { type RateLimitRequestHandler } from "express-rate-limit";
import { errorBody } from "./validate";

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
}

export const defaultRateLimits: RateLimitConfig = {
  windowMs: 60_000,
  general: 300,
  tokenBearing: 30,
  reports: 20,
  compile: 20,
  createRoute: 10,
};

export interface RateLimiters {
  general: RateLimitRequestHandler;
  tokenBearing: RateLimitRequestHandler;
  reports: RateLimitRequestHandler;
  compile: RateLimitRequestHandler;
  createRoute: RateLimitRequestHandler;
}

function make(windowMs: number, limit: number): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json(errorBody("RATE_LIMITED", "Too many requests. Please wait and try again."));
    },
  });
}

/** Each call creates independent per-IP counters. */
export function createRateLimiters(config: Partial<RateLimitConfig> = {}): RateLimiters {
  const c = { ...defaultRateLimits, ...config };
  return {
    general: make(c.windowMs, c.general),
    tokenBearing: make(c.windowMs, c.tokenBearing),
    reports: make(c.windowMs, c.reports),
    compile: make(c.windowMs, c.compile),
    createRoute: make(c.windowMs, c.createRoute),
  };
}
