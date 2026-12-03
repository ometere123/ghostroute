import type { BoundStatement, Database } from "./database";
import type { RouteStatus } from "./routes";

export type CapabilityType = "AUTHOR" | "RECIPIENT";

export interface TokenRow {
  id: string;
  route_id: string;
  token_hash: string;
  capability_type: CapabilityType;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface TokenLookupRow extends TokenRow {
  route_status: RouteStatus;
}

export interface InsertTokenInput {
  id: string;
  routeId: string;
  /** SHA-256 hex of the token. The plaintext is never passed to the database layer. */
  tokenHash: string;
  capabilityType: CapabilityType;
  expiresAt?: string | null;
  now: string;
}

function insertStatement(db: Database, input: InsertTokenInput) {
  return db
    .prepare(
      `INSERT INTO capability_tokens (id, route_id, token_hash, capability_type, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(input.id, input.routeId, input.tokenHash, input.capabilityType, input.expiresAt ?? null, input.now);
}

/** Statement form of insertToken, for use inside `db.batch`. */
export function buildInsertTokenStatement(db: Database, input: InsertTokenInput): BoundStatement {
  return insertStatement(db, input);
}

/**
 * Insert a token only if the given route version row exists. Used inside a publish batch so a
 * publish that did not insert its version (revision conflict) leaves no orphan token.
 */
export function buildInsertTokenForVersionStatement(
  db: Database,
  input: InsertTokenInput,
  versionId: string,
): BoundStatement {
  return db
    .prepare(
      `INSERT INTO capability_tokens (id, route_id, token_hash, capability_type, expires_at, created_at)
       SELECT ?, ?, ?, ?, ?, ? FROM route_versions WHERE id = ?`,
    )
    .bind(
      input.id,
      input.routeId,
      input.tokenHash,
      input.capabilityType,
      input.expiresAt ?? null,
      input.now,
      versionId,
    );
}

export async function insertToken(db: Database, input: InsertTokenInput): Promise<void> {
  await insertStatement(db, input).run();
}

/** Look up a token by its SHA-256 hash, together with the owning route's status. */
export function findTokenByHash(db: Database, tokenHash: string): Promise<TokenLookupRow | null> {
  return db
    .prepare(
      `SELECT t.*, r.status AS route_status
         FROM capability_tokens t JOIN routes r ON r.id = t.route_id
        WHERE t.token_hash = ?`,
    )
    .bind(tokenHash)
    .first<TokenLookupRow>();
}

/** Mark every not-yet-revoked token of the route as revoked. Returns the number revoked. */
export async function revokeAllTokensForRoute(db: Database, routeId: string, now: string): Promise<number> {
  const res = await db
    .prepare("UPDATE capability_tokens SET revoked_at = ? WHERE route_id = ? AND revoked_at IS NULL")
    .bind(now, routeId)
    .run();
  return res.meta.changes;
}

/**
 * Rotate: atomically revoke all earlier active tokens of the same capability type for the route
 * and insert the new one. Other capability types are untouched, so rotating the RECIPIENT token
 * does not lock the author out.
 */
export async function rotateToken(db: Database, input: InsertTokenInput): Promise<void> {
  await db.batch([
    db
      .prepare(
        `UPDATE capability_tokens SET revoked_at = ?
          WHERE route_id = ? AND capability_type = ? AND revoked_at IS NULL`,
      )
      .bind(input.now, input.routeId, input.capabilityType),
    insertStatement(db, input),
  ]);
}

/** Statement form of revokeAllTokensForRoute, for use inside `db.batch`. */
export function buildRevokeAllTokensStatement(db: Database, routeId: string, now: string): BoundStatement {
  return db
    .prepare("UPDATE capability_tokens SET revoked_at = ? WHERE route_id = ? AND revoked_at IS NULL")
    .bind(now, routeId);
}
