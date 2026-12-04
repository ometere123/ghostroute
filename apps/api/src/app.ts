import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type ErrorRequestHandler, type Express } from "express";
import type { Db } from "./db/client";
import type { Database } from "./db/database";
import { createSqliteDatabase } from "./db/sqliteAdapter";
import { createLogger, redactString, type Logger } from "./logger";
import type { AiConfig } from "./services/ai/config";
import { createAuthorizer } from "./middleware/auth";
import { createRateLimiters, type RateLimitConfig, type RateLimiters } from "./middleware/rateLimiter";
import { createSecurityMiddleware } from "./middleware/security";
import { errorBody } from "./middleware/validate";
import { createCompileRouter } from "./routes/compile";
import { createGeoRouter } from "./routes/geo";
import { createHealthRouter } from "./routes/health";
import { createReportsRouter } from "./routes/reports";
import { createRoutesRouter } from "./routes/routes";

export interface AppOptions {
  db: Db;
  logger?: Logger;
  rateLimits?: Partial<RateLimitConfig>;
  /** Max JSON body size. Direction text is capped at ~10,000 characters by schemas. */
  bodyLimit?: string;
  webOrigin?: string;
  production?: boolean;
  /** Clock for token expiry and timestamps. Injectable for tests. Defaults to the real clock. */
  now?: () => Date;
  /** Directory of the built web app. Served if it exists. */
  staticDir?: string;
  /** AI compiler settings. Omit to use the deterministic compiler only (the default in tests). */
  aiConfig?: AiConfig;
  /** Injectable fetch for the AI compiler (tests). */
  aiFetch?: typeof fetch;
  /** Env source for the geo key and caps (tests). Defaults to process.env. */
  geoEnv?: () => Record<string, string | undefined>;
  /** Injectable fetch for the Geoapify client (tests). */
  geoFetch?: typeof fetch;
}

/** Dependencies handed to route modules added by later tasks. */
export interface AppContext {
  /** Async D1-shaped database. Handlers and middleware use only this. */
  db: Database;
  logger: Logger;
  limiters: RateLimiters;
  authorize: ReturnType<typeof createAuthorizer>;
}

export function createApp(options: AppOptions): { app: Express; context: AppContext } {
  const logger = options.logger ?? createLogger();
  const limiters = createRateLimiters(options.rateLimits);
  const database = createSqliteDatabase(options.db);
  const context: AppContext = {
    db: database,
    logger,
    limiters,
    authorize: createAuthorizer(database, options.now),
  };

  const app = express();
  app.disable("x-powered-by");
  app.use(...createSecurityMiddleware({ webOrigin: options.webOrigin, production: options.production }));

  // Request log with tokens redacted (path, query and share URLs).
  app.use((req, res, next) => {
    res.on("finish", () => {
      // Geo queries carry search text and coordinates: log the path only.
      const logged = req.path.startsWith("/api/geo/") ? req.path : req.originalUrl;
      logger.info(`${req.method} ${redactString(logged)} ${res.statusCode}`);
    });
    next();
  });

  app.use("/api", limiters.general);
  app.use(express.json({ limit: options.bodyLimit ?? "256kb" }));

  app.use(createHealthRouter());
  app.use(
    createCompileRouter({
      limiters,
      logger,
      ai: {
        db: database,
        ...(options.aiConfig ? { aiConfig: options.aiConfig } : {}),
        ...(options.aiFetch ? { fetchImpl: options.aiFetch } : {}),
        ...(options.now ? { now: options.now } : {}),
      },
    }),
  );

  app.use(createRoutesRouter(context, { webOrigin: options.webOrigin ?? "http://localhost:5173" }, options.now));
  app.use(
    createReportsRouter(context, {
      notifyAuthor: (e) => {
        // No tokens or URLs here. A real channel (email, push) plugs in later.
        logger.info(`Author notification route=${e.routeId} report=${e.reportId} count=${e.occurrenceCount}`);
      },
    }),
  );
  app.use(
    createGeoRouter({
      db: database,
      logger,
      limiters,
      ...(options.geoEnv ? { env: options.geoEnv } : {}),
      ...(options.geoFetch ? { fetchImpl: options.geoFetch } : {}),
      ...(options.now ? { now: options.now } : {}),
    }),
  );
  // Route modules from later tasks are mounted here, before the fallbacks below.

  if (options.staticDir && existsSync(options.staticDir)) {
    app.use(express.static(options.staticDir, { index: false }));
    app.get(/^\/(?!api(\/|$)).*/, (_req, res) => {
      res.sendFile(join(options.staticDir as string, "index.html"));
    });
  }

  app.use("/api", (_req, res) => {
    res.status(404).json(errorBody("NOT_FOUND", "Not found."));
  });

  const onError: ErrorRequestHandler = (err: unknown, req, res, _next) => {
    const e = err as { type?: string; status?: number } | null;
    if (e?.type === "entity.parse.failed") {
      res.status(422).json(errorBody("VALIDATION_ERROR", "Request body is not valid JSON."));
      return;
    }
    if (e?.type === "entity.too.large") {
      res.status(413).json(errorBody("VALIDATION_ERROR", "Request body is too large."));
      return;
    }
    const name = err instanceof Error ? err.name : "unknown";
    logger.error(`Unhandled error route=${req.method} ${req.path} type=${name}`);
    res.status(500).json(errorBody("INTERNAL_ERROR", "Internal server error."));
  };
  app.use(onError);

  return { app, context };
}
