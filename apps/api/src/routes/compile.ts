import { Router } from "express";
import { handleAiStatus, handleCompile, type CompileContext } from "../handlers/compile";
import type { Logger } from "../logger";
import type { RateLimiters } from "../middleware/rateLimiter";
import { sha256Hex } from "../services/ai/hash";

export interface CompileRouterDeps {
  limiters: RateLimiters;
  logger: Logger;
  /** AI settings. Without them the router serves the deterministic compiler only. */
  ai?: Pick<CompileContext, "db" | "aiConfig" | "fetchImpl" | "now">;
}

export function createCompileRouter(deps: CompileRouterDeps): Router {
  const router = Router();
  router.post("/api/compile", deps.limiters.compile, async (req, res, next) => {
    try {
      const ipHash = await sha256Hex(`ip\u0000${req.ip ?? "unknown"}`);
      const r = await handleCompile(req.body, { ...deps.ai, ipHash });
      if (r.status === 500) {
        deps.logger.error(`Response schema mismatch route=${req.method} ${req.path} schema=CompileResponseSchema`);
      }
      res.status(r.status).json(r.body);
    } catch (e) {
      next(e);
    }
  });
  router.get("/api/ai/status", async (_req, res, next) => {
    try {
      const r = await handleAiStatus({ ...deps.ai });
      res.status(r.status).json(r.body);
    } catch (e) {
      next(e);
    }
  });
  return router;
}
