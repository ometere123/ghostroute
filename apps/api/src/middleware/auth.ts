import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Db } from "../db/client";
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

export function hashToken(plaintext: string): string {
  return createHash("sha256").update(plaintext, "utf8").digest("hex");
}

/** Constant-time comparison of two strings of any length. */
export function constantTimeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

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

interface TokenRow {
  id: string;
  route_id: string;
  token_hash: string;
  capability_type: CapabilityType;
  expires_at: string | null;
  revoked_at: string | null;
  route_status: "DRAFT" | "PUBLISHED" | "REVOKED";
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
export function createAuthorizer(db: Db) {
  const lookup = db.prepare(
    `SELECT t.id, t.route_id, t.token_hash, t.capability_type, t.expires_at, t.revoked_at,
            r.status AS route_status
       FROM capability_tokens t JOIN routes r ON r.id = t.route_id
      WHERE t.token_hash = ?`,
  );

  return function authorize(options: AuthOptions): RequestHandler {
    const now = options.now ?? (() => new Date());
    return (req: Request, res: Response, next: NextFunction) => {
      const deny = () => {
        res.status(403).json(errorBody("FORBIDDEN", FORBIDDEN_MESSAGE));
      };
      const presented = extractToken(req);
      if (!presented) return deny();
      const hash = hashToken(presented);
      const row = lookup.get(hash) as TokenRow | undefined;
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
  };
}
