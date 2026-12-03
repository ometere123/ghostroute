import { Router } from "express";
import { handleHealth } from "../handlers/health";

export function createHealthRouter(): Router {
  const router = Router();
  router.get("/api/health", (_req, res) => {
    const r = handleHealth();
    res.status(r.status).json(r.body);
  });
  return router;
}
