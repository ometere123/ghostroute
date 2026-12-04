import { createWorkerApp, type WorkerApp } from "./app";
import { createD1Database } from "./d1Adapter";
import type { Env } from "./env";
import { DEFAULT_BODY_LIMIT_BYTES } from "./body";
import { createWorkerLimiters } from "./rateLimit";

export type { Env } from "./env";
export { createWorkerApp } from "./app";

/** Build the app once per env object. Workers usually reuse `env` across requests in an isolate. */
const cache = new WeakMap<object, WorkerApp>();

function buildApp(env: Env): WorkerApp {
  const db = createD1Database(env.DB);
  const now = () => new Date();
  const bodyLimit = Number(env.BODY_LIMIT_BYTES);
  return createWorkerApp({
    db,
    limiters: createWorkerLimiters(env, db, now),
    webOrigin: env.WEB_ORIGIN,
    allowedOrigins: env.ALLOWED_ORIGINS,
    bodyLimitBytes: Number.isInteger(bodyLimit) && bodyLimit > 0 ? bodyLimit : DEFAULT_BODY_LIMIT_BYTES,
    now,
    aiEnv: Object.fromEntries(Object.entries(env).filter(([, v]) => typeof v === "string")) as Record<string, string>,
    geoEnv: {
      GEOAPIFY_API_KEY: env.GEOAPIFY_API_KEY,
      GEO_DAILY_CAP: env.GEO_DAILY_CAP,
      GEO_DAILY_CAP_PER_IP: env.GEO_DAILY_CAP_PER_IP,
      GEO_DAILY_CAP_PER_DEVICE: env.GEO_DAILY_CAP_PER_DEVICE,
    },
  });
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    let app = cache.get(env);
    if (!app) {
      app = buildApp(env);
      cache.set(env, app);
    }
    return app.fetch(request);
  },
} satisfies ExportedHandler<Env>;

