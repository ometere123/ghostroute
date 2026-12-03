import { CreateReportRequestSchema, UpdateReportRequestSchema } from "@ghostroute/core";
import { Router, type Request, type Response } from "express";
import type { AppContext } from "../app";
import type { HandlerResult } from "../handlers/http";
import {
  handleCreateReport,
  handleListReports,
  handleUpdateReport,
  type ReportDeps,
} from "../handlers/reports";
import { validateBody } from "../middleware/validate";

function header(req: Request, name: string): string | null {
  const v = req.headers[name];
  return typeof v === "string" ? v : null;
}

/** Thin Express adapter: pipeline order is validate, authorize, handler. */
export function createReportsRouter(
  context: AppContext,
  deps: ReportDeps = {},
  now: () => Date = () => new Date(),
): Router {
  const router = Router();

  const send = (req: Request, res: Response, r: HandlerResult, schemaName: string): void => {
    if (r.status === 500) {
      context.logger.error(`Response schema mismatch route=${req.method} ${req.path} schema=${schemaName}`);
    }
    res.status(r.status).json(r.body);
  };

  router.post(
    "/api/routes/:routeId/reports",
    context.limiters.reports,
    validateBody(CreateReportRequestSchema),
    context.authorize({ allow: ["RECIPIENT"], routeIdParam: "routeId" }),
    (req, res, next) => {
      const versionHeader = header(req, "x-route-version");
      handleCreateReport(
        context.db,
        {
          routeId: String(req.params["routeId"]),
          body: req.body,
          idempotencyKey: header(req, "idempotency-key"),
          routeVersion: versionHeader === null ? null : /^\d{1,9}$/.test(versionHeader) ? Number(versionHeader) : 0,
        },
        req.capability ?? null,
        now(),
        deps,
      )
        .then((r) => send(req, res, r, "CreateReportResponseSchema"))
        .catch(next);
    },
  );

  router.get(
    "/api/routes/:routeId/reports",
    context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handleListReports(context.db, { routeId: String(req.params["routeId"]) }, req.capability ?? null)
        .then((r) => send(req, res, r, "ReportsResponseSchema"))
        .catch(next);
    },
  );

  router.patch(
    "/api/routes/:routeId/reports/:reportId",
    validateBody(UpdateReportRequestSchema),
    context.authorize({ allow: ["AUTHOR"], routeIdParam: "routeId" }),
    (req, res, next) => {
      handleUpdateReport(
        context.db,
        { routeId: String(req.params["routeId"]), reportId: String(req.params["reportId"]), body: req.body },
        req.capability ?? null,
        now(),
      )
        .then((r) => send(req, res, r, "UpdateReportResponseSchema"))
        .catch(next);
    },
  );

  return router;
}
