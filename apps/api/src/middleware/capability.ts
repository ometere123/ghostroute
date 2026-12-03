// Runtime-agnostic capability authorization. No Express or Node imports, so the same logic runs
// behind Express (middleware/auth.ts) and on Cloudflare Workers (apps/worker).
import type { Database } from "../db/database";
import { findTokenByHash } from "../db/tokens";
import { constantTimeEqual, hashToken } from "../services/token.service";

export type CapabilityType = "AUTHOR" | "RECIPIENT";

export interface Capability {
  tokenId: string;
  routeId: string;
  type: CapabilityType;
}

/** 32 random bytes as base64url is exactly 43 characters. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export const FORBIDDEN_MESSAGE = "This link or token is not valid.";

/** The three places a token may arrive. Each is the raw value or undefined when absent. */
export interface TokenSources {
  /** `Authorization` header value. */
  authorization?: string | undefined;
  /** `X-Capability-Token` header value. */
  capabilityHeader?: string | undefined;
  /** `token` query parameter (share URLs). */
  queryToken?: string | undefined;
}

/**
 * Pick a presented token: `Authorization: Bearer`, then `X-Capability-Token`, then the `token`
 * query parameter. Returns null if absent or malformed.
 */
export function extractTokenFromSources(sources: TokenSources): string | null {
  let candidate: string | undefined;
  if (typeof sources.authorization === "string") {
    candidate = /^Bearer\s+(\S+)$/i.exec(sources.authorization)?.[1];
  }
  if (!candidate && typeof sources.capabilityHeader === "string") candidate = sources.capabilityHeader;
  if (!candidate && typeof sources.queryToken === "string") candidate = sources.queryToken;
  return candidate && TOKEN_FORMAT.test(candidate) ? candidate : null;
}

export interface AuthOptions {
  /** Capability types allowed for this endpoint. */
  allow: readonly CapabilityType[];
  /** Name of the route param that holds the routeId; the token must belong to it. */
  routeIdParam?: string;
  now?: () => Date;
}

/**
 * Look up by SHA-256 hash, then check route ownership, type, expiry and revocation. Returns the
 * capability, or null for every failure so the cause is not revealed.
 *
 * @param expectedRouteId the route id from the request path, or undefined when the endpoint has none.
 */
export async function authorizeCapability(
  db: Database,
  presented: string | null,
  options: { allow: readonly CapabilityType[]; expectedRouteId?: string | undefined; routeIdRequired?: boolean; now: Date },
): Promise<Capability | null> {
  if (!presented) return null;
  const hash = await hashToken(presented);
  const row = await findTokenByHash(db, hash);
  if (!row || !constantTimeEqual(row.token_hash, hash)) return null;
  if (row.revoked_at !== null || row.route_status === "REVOKED") return null;
  if (row.expires_at !== null && Date.parse(row.expires_at) <= options.now.getTime()) return null;
  if (!options.allow.includes(row.capability_type)) return null;
  if (options.routeIdRequired) {
    const expected = options.expectedRouteId;
    if (typeof expected !== "string" || !constantTimeEqual(expected, row.route_id)) return null;
  }
  return { tokenId: row.id, routeId: row.route_id, type: row.capability_type };
}
