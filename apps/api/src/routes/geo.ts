import { Router, type Request } from "express";
import {
  geoQueryToBody,
  handleGeoAutocomplete,
  handleGeoReverse,
  handleGeoRoute,
  handleGeoStatus,
  type GeoDeps,
} from "../handlers/geo";
import type { HandlerResult } from "../handlers/http";
import type { Logger } from "../logger";
import type { RateLimiters } from "../middleware/rateLimiter";
import { sha256Hex } from "../services/ai/hash";
import type { Database } from "../db/database";

export interface GeoRouterDeps {
  db: Database;
  logger: Logger;
  limiters: RateLimiters;
  /** Env for the key and caps. Defaults to process.env. Read per request so tests can change it. */
  env?: () => Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export function createGeoRouter(deps: GeoRouterDeps): Router {
  const router = Router();
  const geoDeps = async (req: Request): Promise<GeoDeps> => {
    const device = req.get("x-ghostroute-device");
    return {
      db: deps.db,
      env: deps.env ? deps.env() : process.env,
      now: deps.now ? deps.now() : new Date(),
      ipHash: await sha256Hex(`ip\u0000${req.ip ?? "unknown"}`),
      deviceId: device ?? null,
      logger: deps.logger,
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
    };
  };
  const send = (r: HandlerResult, res: import("express").Response): void => {
    res.status(r.status).json(r.body);
  };

  router.get("/api/geo/status", async (req, res, next) => {
    try {
      send(await handleGeoStatus(await geoDeps(req)), res);
    } catch (e) {
      next(e);
    }
  });
  router.get("/api/geo/autocomplete", deps.limiters.geo, async (req, res, next) => {
    try {
      const q = req.query as Record<string, string | string[] | undefined>;
      send(await handleGeoAutocomplete(geoQueryToBody(q), await geoDeps(req)), res);
    } catch (e) {
      next(e);
    }
  });
  router.get("/api/geo/reverse", deps.limiters.geo, async (req, res, next) => {
    try {
      const q = req.query as Record<string, string | string[] | undefined>;
      send(await handleGeoReverse(geoQueryToBody(q), await geoDeps(req)), res);
    } catch (e) {
      next(e);
    }
  });
  router.post("/api/geo/autocomplete", deps.limiters.geo, async (req, res, next) => {
    try {
      send(await handleGeoAutocomplete(req.body, await geoDeps(req)), res);
    } catch (err) {
      next(err);
    }
  });
  router.post("/api/geo/reverse", deps.limiters.geo, async (req, res, next) => {
    try {
      send(await handleGeoReverse(req.body, await geoDeps(req)), res);
    } catch (err) {
      next(err);
    }
  });
  router.post("/api/geo/route", deps.limiters.geo, async (req, res, next) => {
    try {
      send(await handleGeoRoute(req.body, await geoDeps(req)), res);
    } catch (e) {
      next(e);
    }
  });
  return router;
}
