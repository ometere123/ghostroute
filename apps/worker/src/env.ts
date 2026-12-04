import type { RateLimitBinding } from "./rateLimit";

/** Bindings, vars and secrets of the Worker. See wrangler.toml. */
export interface Env {
  /** D1 database (binding `DB`). */
  DB: D1Database;
  /** Origin of the web app. Used to build share URLs. */
  WEB_ORIGIN?: string;
  /** Comma-separated CORS allow-list. `*` inside an entry matches one host label run (preview URLs). */
  ALLOWED_ORIGINS?: string;
  /** Max JSON body size in bytes. Default 262144 (256 KiB), as in Express. */
  BODY_LIMIT_BYTES?: string;
  /** Secret (`wrangler secret put OPENAI_API_KEY`). Not used by the routes in this task. */
  OPENAI_API_KEY?: string;

  /** Optional Cloudflare Rate Limiting bindings. When absent, the D1 counter is used. */
  RL_GENERAL?: RateLimitBinding;
  RL_TOKEN_BEARING?: RateLimitBinding;
  RL_REPORTS?: RateLimitBinding;
  RL_COMPILE?: RateLimitBinding;
  RL_CREATE_ROUTE?: RateLimitBinding;
  RL_GEO?: RateLimitBinding;
  /** `d1` forces the D1 counter even when bindings exist. */
  RATE_LIMIT_BACKEND?: string;
  RATE_LIMIT_WINDOW_MS?: string;
  RATE_LIMIT_GENERAL?: string;
  RATE_LIMIT_TOKEN_BEARING?: string;
  RATE_LIMIT_REPORTS?: string;
  RATE_LIMIT_COMPILE?: string;
  RATE_LIMIT_CREATE_ROUTE?: string;
  RATE_LIMIT_GEO?: string;
  /** Secret (wrangler secret put GEOAPIFY_API_KEY). Backend only. Never logged or returned. */
  GEOAPIFY_API_KEY?: string;
  GEO_DAILY_CAP?: string;
  GEO_DAILY_CAP_PER_IP?: string;
  GEO_DAILY_CAP_PER_DEVICE?: string;
}
