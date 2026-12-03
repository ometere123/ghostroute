import { CreateRouteRequestSchema, PublishVersionRequestSchema } from "@ghostroute/core";
import { Router, type Request, type Response } from "express";
import {
  handleCreateRoute,
  handleGetRoute,
  handlePublishRoute,
  handleRevokeRoute,
  handleRotateRecipientToken,
  type HandlerConfig,
} from "../handlers/routes";
import type { HandlerResult } from "../handlers/http";
import type { AppContext } from "../app";
import { extractToken } from "../middleware/auth";
import { validateBody } from "../middleware/validate";

function header(req: Request, name: string): string | null {
  const v = req.headers[name];
  return typeof v === "string" ? v : null;
}

/** Thin Express adapter: pipeline order is validate, authorize, handler. */
export function createRoutesRouter(context: AppContext, config: HandlerConfig, now: () => Date = () => new Date()): Router {
  const router = Router();

  const send = (req: Request, res: Response, r: HandlerResult, schemaName: string): void => {
    if (r.status === 500) {
      context.logger.error(`Response schema mismatch route=${req.method} ${req.path} schema=${schemaName}`);
    }
    if (r.headers) for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    res.status(r.status).json(r.body);
  };

  router.post(
    "/api/routes",
    context.limiters.createRoute,
    validateBody(CreateRouteRequestSchema),
    (req, res, next) => {
      handleCreateRoute(
        context.db,
        { body: req.body, idempotencyKey: header(req, "idempotency-key") },
        null,
        now(),
        config,
      )
        .then((r) => send(req, res, r, "CreateRouteResponseSchema"))
        .catch(next);
    },
  );

  router.post(
    ["/api/routes/:routeId/publish", "/api/routes/:routeId/versions"],
    validateBody(PublishVersionRequestSchema),
    context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handlePublishRoute(
        context.db,
        {
          routeId: String(req.params["routeId"]),
          body: req.body,
          authorToken: extractToken(req),
          idempotencyKey: header(req, "idempotency-key"),
          ifMatch: header(req, "if-match"),
        },
        req.capability ?? null,
        now(),
        config,
      )
        .then((r) => send(req, res, r, "PublishVersionResponseSchema"))
        .catch(next);
    },
  );

  // Token-bearing read: stricter per-IP limit, then authorize (AUTHOR or RECIPIENT of this route).
  router.get(
    "/api/routes/:routeId",
    context.limiters.tokenBearing,
    context.authorize({ allow: ["AUTHOR", "RECIPIENT"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handleGetRoute(context.db, { routeId: String(req.params["routeId"]) }, req.capability ?? null, now())
        .then((r) => send(req, res, r, "RouteSnapshotResponseSchema"))
        .catch(next);
    },
  );

  router.delete(
    "/api/routes/:routeId",
    context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handleRevokeRoute(context.db, { routeId: String(req.params["routeId"]) }, req.capability ?? null, now())
        .then((r) => send(req, res, r, "RevokeRouteResponseSchema"))
        .catch(next);
    },
  );

  router.post(
    "/api/routes/:routeId/tokens/rotate",
    context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handleRotateRecipientToken(
        context.db,
        { routeId: String(req.params["routeId"]), body: req.body },
        req.capability ?? null,
        now(),
        config,
      )
        .then((r) => send(req, res, r, "RotateTokenResponseSchema"))
        .catch(next);
    },
  );

  return router;
}
