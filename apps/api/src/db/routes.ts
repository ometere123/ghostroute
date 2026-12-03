import type { BoundStatement, Database } from "./database";

export type RouteStatus = "DRAFT" | "PUBLISHED" | "REVOKED";
export type VersionStatus = "CURRENT" | "SUPERSEDED";

export interface RouteRow {
  id: string;
  author_token_hash: string;
  current_version: number;
  status: RouteStatus;
  pending_reports: number;
  revision: number;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface RouteVersionRow {
  id: string;
  route_id: string;
  version_number: number;
  /** JSON-serialized route snapshot. Immutable once inserted. */
  payload: string;
  status: VersionStatus;
  published_at: string;
}

export interface CreateRouteInput {
  id: string;
  authorTokenHash: string;
  status?: RouteStatus;
  now: string;
}

export async function createRoute(db: Database, input: CreateRouteInput): Promise<void> {
  await db
    .prepare(
      `INSERT INTO routes (id, author_token_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(input.id, input.authorTokenHash, input.status ?? "DRAFT", input.now, input.now)
    .run();
}

export function getRoute(db: Database, id: string): Promise<RouteRow | null> {
  return db.prepare("SELECT * FROM routes WHERE id = ?").bind(id).first<RouteRow>();
}

export interface UpdateRouteInput {
  status?: RouteStatus;
  pendingReports?: number;
  revokedAt?: string | null;
  now: string;
  /** When set, the update applies only if the route is still at this revision. */
  expectedRevision?: number;
}

/** Update mutable route fields and bump `revision`. Returns false if no row matched. */
export async function updateRoute(db: Database, id: string, input: UpdateRouteInput): Promise<boolean> {
  const sets: string[] = ["revision = revision + 1", "updated_at = ?"];
  const values: (string | number | null)[] = [input.now];
  if (input.status !== undefined) {
    sets.push("status = ?");
    values.push(input.status);
  }
  if (input.pendingReports !== undefined) {
    sets.push("pending_reports = ?");
    values.push(input.pendingReports);
  }
  if (input.revokedAt !== undefined) {
    sets.push("revoked_at = ?");
    values.push(input.revokedAt);
  }
  let where = "id = ?";
  values.push(id);
  if (input.expectedRevision !== undefined) {
    where += " AND revision = ?";
    values.push(input.expectedRevision);
  }
  const res = await db.prepare(`UPDATE routes SET ${sets.join(", ")} WHERE ${where}`).bind(...values).run();
  return res.meta.changes > 0;
}

export function getRouteVersion(db: Database, routeId: string, versionNumber: number): Promise<RouteVersionRow | null> {
  return db
    .prepare("SELECT * FROM route_versions WHERE route_id = ? AND version_number = ?")
    .bind(routeId, versionNumber)
    .first<RouteVersionRow>();
}

export function getCurrentRouteVersion(db: Database, routeId: string): Promise<RouteVersionRow | null> {
  return db
    .prepare("SELECT * FROM route_versions WHERE route_id = ? AND status = 'CURRENT'")
    .bind(routeId)
    .first<RouteVersionRow>();
}

export async function listRouteVersions(db: Database, routeId: string): Promise<RouteVersionRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM route_versions WHERE route_id = ? ORDER BY version_number ASC")
    .bind(routeId)
    .all<RouteVersionRow>();
  return results;
}

/** Highest version number for the route, or 0 when none exists. */
export async function getLatestVersionNumber(db: Database, routeId: string): Promise<number> {
  const row = await db
    .prepare("SELECT COALESCE(MAX(version_number), 0) AS n FROM route_versions WHERE route_id = ?")
    .bind(routeId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface PublishVersionInput {
  routeId: string;
  versionId: string;
  payload: string;
  now: string;
  /** When set, the publish applies only if the route is still at this revision. */
  expectedRevision?: number;
  /**
   * Extra statements appended to the same atomic batch (tokens, idempotency record). They run
   * after the version insert, so they may reference `versionId` and must guard on its existence.
   */
  extraStatements?: BoundStatement[];
}

/** Thrown when `expectedRevision` no longer matches the route. Nothing was written. */
export class RevisionConflictError extends Error {
  constructor() {
    super("Route revision conflict");
    this.name = "RevisionConflictError";
  }
}

/**
 * Atomically publish a new immutable version: supersede the current version, insert the next
 * version (previous highest + 1, or 1), and point the route at it. Insert-only: existing version
 * rows change only their status, CURRENT -> SUPERSEDED. A DRAFT route becomes PUBLISHED.
 * With `expectedRevision`, every statement is guarded on the revision, so a conflict writes
 * nothing and throws RevisionConflictError. Returns the inserted version.
 */
export async function publishRouteVersion(db: Database, input: PublishVersionInput): Promise<RouteVersionRow> {
  const guarded = input.expectedRevision !== undefined;
  const guardSql = "EXISTS (SELECT 1 FROM routes WHERE id = ? AND revision = ?)";
  const guardArgs: (string | number)[] = guarded ? [input.routeId, input.expectedRevision as number] : [];
  const supersede = db
    .prepare(
      `UPDATE route_versions SET status = 'SUPERSEDED'
        WHERE route_id = ? AND status = 'CURRENT'${guarded ? ` AND ${guardSql}` : ""}`,
    )
    .bind(input.routeId, ...guardArgs);
  const insert = db
    .prepare(
      `INSERT INTO route_versions (id, route_id, version_number, payload, status, published_at)
       SELECT ?, ?, n, ?, 'CURRENT', ?
         FROM (SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM route_versions WHERE route_id = ?) AS next
        WHERE ${guarded ? guardSql : "1 = 1"}`,
    )
    .bind(input.versionId, input.routeId, input.payload, input.now, input.routeId, ...guardArgs);
  const point = db
    .prepare(
      `UPDATE routes
          SET current_version = (SELECT MAX(version_number) FROM route_versions WHERE route_id = ?),
              status = CASE WHEN status = 'DRAFT' THEN 'PUBLISHED' ELSE status END,
              revision = revision + 1,
              updated_at = ?
        WHERE id = ?${guarded ? " AND revision = ?" : ""}`,
    )
    .bind(input.routeId, input.now, input.routeId, ...(guarded ? [input.expectedRevision as number] : []));
  await db.batch([supersede, insert, point, ...(input.extraStatements ?? [])]);
  const row = await db
    .prepare("SELECT * FROM route_versions WHERE id = ?")
    .bind(input.versionId)
    .first<RouteVersionRow>();
  if (!row) {
    if (guarded) throw new RevisionConflictError();
    throw new Error("publishRouteVersion: inserted version not found");
  }
  return row;
}

export interface CreatePublishedRouteInput {
  routeId: string;
  versionId: string;
  authorTokenHash: string;
  payload: string;
  now: string;
  /** Appended to the same atomic batch, after the route and version rows exist. */
  extraStatements?: BoundStatement[];
}

/** Atomically create a PUBLISHED route with its version 1 (plus any extra statements). */
export async function createPublishedRoute(db: Database, input: CreatePublishedRouteInput): Promise<void> {
  await db.batch([
    db
      .prepare(
        `INSERT INTO routes (id, author_token_hash, current_version, status, created_at, updated_at)
         VALUES (?, ?, 1, 'PUBLISHED', ?, ?)`,
      )
      .bind(input.routeId, input.authorTokenHash, input.now, input.now),
    db
      .prepare(
        `INSERT INTO route_versions (id, route_id, version_number, payload, status, published_at)
         VALUES (?, ?, 1, ?, 'CURRENT', ?)`,
      )
      .bind(input.versionId, input.routeId, input.payload, input.now),
    ...(input.extraStatements ?? []),
  ]);
}
/** Statement form: mark the route REVOKED and bump its revision. For use inside `db.batch`. */
export function buildRevokeRouteStatement(db: Database, routeId: string, now: string): BoundStatement {
  return db
    .prepare(
      `UPDATE routes SET status = 'REVOKED', revoked_at = ?, revision = revision + 1, updated_at = ?
        WHERE id = ? AND status <> 'REVOKED'`,
    )
    .bind(now, now, routeId);
}
