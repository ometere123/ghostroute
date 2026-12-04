import type { Database } from "../../api/src/db/database";
import {
  defaultRateLimits,
  limiterNames,
  type KeyedRateLimiter,
  type LimiterName,
  type RateLimitConfig,
} from "../../api/src/middleware/rateLimitConfig";
import type { Env } from "./env";

/** Same names as the Express limiters. */
export type WorkerLimiters = Record<LimiterName, KeyedRateLimiter>;

/** Shape of a Cloudflare Rate Limiting binding (`[[ratelimits]]` in wrangler.toml). */
export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

const BINDING_NAMES: Record<LimiterName, keyof Env> = {
  general: "RL_GENERAL",
  tokenBearing: "RL_TOKEN_BEARING",
  reports: "RL_REPORTS",
  compile: "RL_COMPILE",
  createRoute: "RL_CREATE_ROUTE",
  geo: "RL_GEO",
};

/**
 * Cloudflare Rate Limiting binding. Free, no D1 writes. Counts are approximate and per location.
 * The limit and period are fixed in wrangler.toml, so they must match `defaultRateLimits`.
 */
export function createBindingLimiter(binding: RateLimitBinding, periodSeconds: number): KeyedRateLimiter {
  return {
    async check(key) {
      const { success } = await binding.limit({ key });
      return success ? { allowed: true } : { allowed: false, retryAfterSeconds: periodSeconds };
    },
  };
}

/**
 * Fixed-window counter in D1 (table `worker_rate_limits`, migration 0100). Exact across locations,
 * but costs one D1 write per request, so it is the fallback when no binding is configured.
 */
export function createD1Limiter(
  db: Database,
  name: LimiterName,
  limit: number,
  windowMs: number,
  now: () => Date,
): KeyedRateLimiter {
  return {
    async check(key) {
      const nowMs = now().getTime();
      const windowIndex = Math.floor(nowMs / windowMs);
      const windowEnd = (windowIndex + 1) * windowMs;
      const row = await db
        .prepare(
          `INSERT INTO worker_rate_limits (bucket, count, window_end) VALUES (?, 1, ?)
           ON CONFLICT (bucket) DO UPDATE SET count = count + 1
           RETURNING count`,
        )
        .bind(`${name}:${key}:${windowIndex}`, windowEnd)
        .first<{ count: number }>();
      const count = row?.count ?? 1;
      if (count === 1) {
        // First hit of a new bucket: drop expired buckets so the table stays small.
        await db.prepare("DELETE FROM worker_rate_limits WHERE window_end < ?").bind(nowMs).run();
      }
      return count <= limit
        ? { allowed: true }
        : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((windowEnd - nowMs) / 1000)) };
    },
  };
}

/** Per-isolate fixed-window counter. For tests and local runs only: it does not span isolates. */
export function createMemoryLimiter(limit: number, windowMs: number, now: () => Date): KeyedRateLimiter {
  const buckets = new Map<string, { windowIndex: number; count: number }>();
  return {
    async check(key) {
      const nowMs = now().getTime();
      const windowIndex = Math.floor(nowMs / windowMs);
      const prev = buckets.get(key);
      const entry = prev && prev.windowIndex === windowIndex ? prev : { windowIndex, count: 0 };
      entry.count += 1;
      buckets.set(key, entry);
      return entry.count <= limit
        ? { allowed: true }
        : { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(((windowIndex + 1) * windowMs - nowMs) / 1000)) };
    },
  };
}

/** Optional integer override from a Worker var. Unset or invalid keeps the default. */
function envLimit(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Same `RATE_LIMIT_*` names as the Express server. */
export function rateLimitConfigFromEnv(env: Partial<Env>): RateLimitConfig {
  return {
    windowMs: envLimit(env.RATE_LIMIT_WINDOW_MS) ?? defaultRateLimits.windowMs,
    general: envLimit(env.RATE_LIMIT_GENERAL) ?? defaultRateLimits.general,
    tokenBearing: envLimit(env.RATE_LIMIT_TOKEN_BEARING) ?? defaultRateLimits.tokenBearing,
    reports: envLimit(env.RATE_LIMIT_REPORTS) ?? defaultRateLimits.reports,
    compile: envLimit(env.RATE_LIMIT_COMPILE) ?? defaultRateLimits.compile,
    createRoute: envLimit(env.RATE_LIMIT_CREATE_ROUTE) ?? defaultRateLimits.createRoute,
    geo: envLimit(env.RATE_LIMIT_GEO) ?? defaultRateLimits.geo,
  };
}

/**
 * Pick a backend per limiter: the Rate Limiting binding when bound, otherwise the D1 counter.
 * `RATE_LIMIT_BACKEND=d1` forces D1 even when bindings exist.
 */
export function createWorkerLimiters(env: Env, db: Database, now: () => Date): WorkerLimiters {
  const config = rateLimitConfigFromEnv(env);
  const forceD1 = env.RATE_LIMIT_BACKEND === "d1";
  const limiters = {} as WorkerLimiters;
  for (const name of limiterNames) {
    const binding = env[BINDING_NAMES[name]] as RateLimitBinding | undefined;
    limiters[name] =
      binding && !forceD1
        ? createBindingLimiter(binding, 60)
        : createD1Limiter(db, name, config[name], config.windowMs, now);
  }
  return limiters;
}
