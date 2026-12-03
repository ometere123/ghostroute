import { Router } from "express";
import { handleCompile } from "../handlers/compile";
import type { Logger } from "../logger";
import type { RateLimiters } from "../middleware/rateLimiter";

export function createCompileRouter(deps: { limiters: RateLimiters; logger: Logger }): Router {
  const router = Router();
  router.post("/api/compile", deps.limiters.compile, (req, res) => {
    const r = handleCompile(req.body);
    if (r.status === 500) {
      deps.logger.error(`Response schema mismatch route=${req.method} ${req.path} schema=CompileResponseSchema`);
    }
    res.status(r.status).json(r.body);
  });
  return router;
}
