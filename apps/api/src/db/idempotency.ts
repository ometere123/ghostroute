import type { BoundStatement, Database } from "./database";

export interface IdempotencyRow {
  key: string;
  route_id: string;
  scope: string;
  request_hash: string;
  status_code: number;
  response_body: string;
  created_at: string;
  author_token_hash: string | null;
}

/**
 * Stored outcomes of retried writes. `key` is the SHA-256 of the client's Idempotency-Key.
 * The response body never contains plaintext tokens (they are not stored anywhere).
 */
export function findIdempotencyKey(db: Database, scope: string, keyHash: string): Promise<IdempotencyRow | null> {
  return db
    .prepare("SELECT * FROM idempotency_keys WHERE scope = ? AND key = ?")
    .bind(scope, keyHash)
    .first<IdempotencyRow>();
}

export interface IdempotencyInput {
  keyHash: string;
  routeId: string;
  scope: string;
  requestHash: string;
  statusCode: number;
  responseBody: string;
  now: string;
  /** SHA-256 hex of a client-held author secret (hash only, never plaintext). */
  authorTokenHash?: string | null;
}

/** Statement form for use inside a `db.batch` that also creates the route. */
export function buildInsertIdempotencyStatement(db: Database, input: IdempotencyInput): BoundStatement {
  return db
    .prepare(
      `INSERT INTO idempotency_keys (key, route_id, scope, request_hash, status_code, response_body, created_at, author_token_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.keyHash,
      input.routeId,
      input.scope,
      input.requestHash,
      input.statusCode,
      input.responseBody,
      input.now,
      input.authorTokenHash ?? null,
    );
}

/**
 * Record for a publish: written only if the version row was inserted, and stores the version
 * number assigned by the database.
 */
export function buildInsertPublishIdempotencyStatement(
  db: Database,
  input: Omit<IdempotencyInput, "responseBody" | "routeId">,
  versionId: string,
): BoundStatement {
  return db
    .prepare(
      `INSERT INTO idempotency_keys (key, route_id, scope, request_hash, status_code, response_body, created_at)
       SELECT ?, route_id, ?, ?, ?, json_object('routeId', route_id, 'version', version_number), ?
         FROM route_versions WHERE id = ?`,
    )
    .bind(input.keyHash, input.scope, input.requestHash, input.statusCode, input.now, versionId);
}
