import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Database } from "../db/database";
import { constantTimeEqual, hashToken } from "../services/token.service";
import {
  FORBIDDEN_MESSAGE,
  authorizeCapability,
  extractTokenFromSources,
  type AuthOptions,
  type Capability,
  type CapabilityType,
} from "./capability";
import { errorBody } from "./validate";

export type { AuthOptions, Capability, CapabilityType };

declare module "express-serve-static-core" {
  interface Request {
    capability?: Capability;
  }
}

export { hashToken, constantTimeEqual };

/**
 * Read a presented token from `Authorization: Bearer`, `X-Capability-Token`, or the `token`
 * query parameter (share URLs). Returns null if absent or malformed.
 */
export function extractToken(req: Pick<Request, "headers" | "query">): string | null {
  const header = req.headers["x-capability-token"];
  const q = req.query["token"];
  return extractTokenFromSources({
    authorization: typeof req.headers["authorization"] === "string" ? req.headers["authorization"] : undefined,
    capabilityHeader: typeof header === "string" ? header : undefined,
    queryToken: typeof q === "string" ? q : undefined,
  });
}

/**
 * Express wrapper around the runtime-agnostic `authorizeCapability`. Step 2 of the handler
 * pipeline. Every failure is the same 403 so the cause is not revealed.
 */
export function createAuthorizer(db: Database, defaultNow: () => Date = () => new Date()) {
  return function authorize(options: AuthOptions): RequestHandler {
    const now = options.now ?? defaultNow;
    const handle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const capability = await authorizeCapability(db, extractToken(req), {
        allow: options.allow,
        routeIdRequired: options.routeIdParam !== undefined,
        expectedRouteId: options.routeIdParam ? req.params[options.routeIdParam] : undefined,
        now: now(),
      });
      if (!capability) {
        res.status(403).json(errorBody("FORBIDDEN", FORBIDDEN_MESSAGE));
        return;
      }
      req.capability = capability;
      next();
    };
    return (req: Request, res: Response, next: NextFunction) => {
      handle(req, res, next).catch(next);
    };
  };
}
