import { resolve } from "node:path";
import { createApp } from "./app";
import { createDatabase } from "./db/client";
import { createLogger } from "./logger";

const logger = createLogger();
const port = Number(process.env["PORT"] ?? 3000);
const db = createDatabase();
const webDist = process.env["WEB_DIST_DIR"];

/** Optional env override for a rate limit. Unset or invalid values keep the default. */
function envLimit(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

const rateLimits = Object.fromEntries(
  Object.entries({
    windowMs: envLimit("RATE_LIMIT_WINDOW_MS"),
    general: envLimit("RATE_LIMIT_GENERAL"),
    tokenBearing: envLimit("RATE_LIMIT_TOKEN_BEARING"),
    reports: envLimit("RATE_LIMIT_REPORTS"),
    compile: envLimit("RATE_LIMIT_COMPILE"),
    createRoute: envLimit("RATE_LIMIT_CREATE_ROUTE"),
  }).filter(([, v]) => v !== undefined),
);

const { app } = createApp({
  db,
  logger,
  rateLimits,
  webOrigin: process.env["WEB_ORIGIN"],
  production: process.env["NODE_ENV"] === "production",
  staticDir: webDist ? resolve(webDist) : undefined,
});

const server = app.listen(port, () => {
  logger.info(`GhostRoute API listening on port ${port}`);
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
