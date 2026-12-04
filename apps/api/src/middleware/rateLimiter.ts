import rateLimit, { type RateLimitRequestHandler } from "express-rate-limit";
import { defaultRateLimits, type RateLimitConfig } from "./rateLimitConfig";
import { errorBody } from "./validate";

// Names and limits live in rateLimitConfig.ts so Workers can share them without express-rate-limit.
export { defaultRateLimits, type RateLimitConfig };

export interface RateLimiters {
  general: RateLimitRequestHandler;
  tokenBearing: RateLimitRequestHandler;
  reports: RateLimitRequestHandler;
  compile: RateLimitRequestHandler;
  createRoute: RateLimitRequestHandler;
  geo: RateLimitRequestHandler;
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
    geo: make(c.windowMs, c.geo),
  };
}
