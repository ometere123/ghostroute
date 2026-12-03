import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type ErrorRequestHandler, type Express } from "express";
import { z } from "zod";
import type { Db } from "./db/client";
import { createLogger, redactString, type Logger } from "./logger";
import { createAuthorizer } from "./middleware/auth";
import { createRateLimiters, type RateLimitConfig, type RateLimiters } from "./middleware/rateLimiter";
import { createSecurityMiddleware } from "./middleware/security";
import { errorBody, sendValidated } from "./middleware/validate";

export interface AppOptions {
  db: Db;
  logger?: Logger;
  rateLimits?: Partial<RateLimitConfig>;
  /** Max JSON body size. Direction text is capped at ~10,000 characters by schemas. */
  bodyLimit?: string;
  webOrigin?: string;
  production?: boolean;
  /** Directory of the built web app. Served if it exists. */
  staticDir?: string;
}

/** Dependencies handed to route modules added by later tasks. */
export interface AppContext {
  db: Db;
  logger: Logger;
  limiters: RateLimiters;
  authorize: ReturnType<typeof createAuthorizer>;
}

const HealthResponseSchema = z.object({ status: z.literal("ok") });

export function createApp(options: AppOptions): { app: Express; context: AppContext } {
  const logger = options.logger ?? createLogger();
  const limiters = createRateLimiters(options.rateLimits);
  const context: AppContext = {
    db: options.db,
    logger,
    limiters,
    authorize: createAuthorizer(options.db),
  };

  const app = express();
  app.disable("x-powered-by");
  app.use(...createSecurityMiddleware({ webOrigin: options.webOrigin, production: options.production }));

  // Request log with tokens redacted (path, query and share URLs).
  app.use((req, res, next) => {
    res.on("finish", () => {
      logger.info(`${req.method} ${redactString(req.originalUrl)} ${res.statusCode}`);
    });
    next();
  });

  app.use("/api", limiters.general);
  app.use(express.json({ limit: options.bodyLimit ?? "256kb" }));

  app.get("/api/health", (req, res) => {
    sendValidated(req, res, logger, HealthResponseSchema, "HealthResponseSchema", { status: "ok" });
  });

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
