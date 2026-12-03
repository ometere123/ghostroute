import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Database } from "../db/database";
import { findTokenByHash } from "../db/tokens";
import { constantTimeEqual, hashToken } from "../services/token.service";
import { errorBody } from "./validate";

export type CapabilityType = "AUTHOR" | "RECIPIENT";

export interface Capability {
  tokenId: string;
  routeId: string;
  type: CapabilityType;
}

declare module "express-serve-static-core" {
  interface Request {
    capability?: Capability;
  }
}

/** 32 random bytes as base64url is exactly 43 characters. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export { hashToken, constantTimeEqual };

/**
 * Read a presented token from `Authorization: Bearer`, `X-Capability-Token`, or the `token`
 * query parameter (share URLs). Returns null if absent or malformed.
 */
export function extractToken(req: Pick<Request, "headers" | "query">): string | null {
  const auth = req.headers["authorization"];
  let candidate: string | undefined;
  if (typeof auth === "string") {
    const m = /^Bearer\s+(\S+)$/i.exec(auth);
    candidate = m?.[1];
  }
  const header = req.headers["x-capability-token"];
  if (!candidate && typeof header === "string") candidate = header;
  const q = req.query["token"];
  if (!candidate && typeof q === "string") candidate = q;
  return candidate && TOKEN_FORMAT.test(candidate) ? candidate : null;
}

export interface AuthOptions {
  /** Capability types allowed for this endpoint. */
  allow: readonly CapabilityType[];
  /** Name of the route param that holds the routeId; the token must belong to it. */
  routeIdParam?: string;
  now?: () => Date;
}

const FORBIDDEN_MESSAGE = "This link or token is not valid.";

/**
 * Step 2 of the handler pipeline. Looks up by SHA-256 hash, then checks route ownership, type,
 * expiry and revocation. Every failure is the same 403 so the cause is not revealed.
 */
export function createAuthorizer(db: Database, defaultNow: () => Date = () => new Date()) {
  return function authorize(options: AuthOptions): RequestHandler {
    const now = options.now ?? defaultNow;
    const handle = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const deny = () => {
        res.status(403).json(errorBody("FORBIDDEN", FORBIDDEN_MESSAGE));
      };
      const presented = extractToken(req);
      if (!presented) return deny();
      const hash = await hashToken(presented);
      const row = await findTokenByHash(db, hash);
      if (!row || !constantTimeEqual(row.token_hash, hash)) return deny();
      if (row.revoked_at !== null || row.route_status === "REVOKED") return deny();
      if (row.expires_at !== null && Date.parse(row.expires_at) <= now().getTime()) return deny();
      if (!options.allow.includes(row.capability_type)) return deny();
      if (options.routeIdParam) {
        const expected = req.params[options.routeIdParam];
        if (typeof expected !== "string" || !constantTimeEqual(expected, row.route_id)) return deny();
      }
      req.capability = { tokenId: row.id, routeId: row.route_id, type: row.capability_type };
      next();
    };
    return (req: Request, res: Response, next: NextFunction) => {
      handle(req, res, next).catch(next);
    };
  };
}
