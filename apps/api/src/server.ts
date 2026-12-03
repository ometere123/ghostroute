import { resolve } from "node:path";
import { createApp } from "./app";
import { createDatabase } from "./db/client";
import { createLogger } from "./logger";

const logger = createLogger();
const port = Number(process.env["PORT"] ?? 3000);
const db = createDatabase();
const webDist = process.env["WEB_DIST_DIR"];

const { app } = createApp({
  db,
  logger,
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
