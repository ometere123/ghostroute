import type { BoundStatement, Database } from "./database";

export type ReportType = "MISSING_LANDMARK" | "CHANGED_LANDMARK" | "BLOCKED_PATH";
export type ReportStatus = "OPEN" | "SUPERSEDED" | "RESOLVED" | "DISMISSED";

export const DEDUP_WINDOW_MS = 48 * 60 * 60 * 1000;

export interface ReportRow {
  id: string;
  route_id: string;
  route_version: number;
  checkpoint_index: number;
  report_type: ReportType;
  note: string | null;
  status: ReportStatus;
  occurrence_count: number;
  /** JSON array of opaque reporter ids. */
  reporter_ids: string;
  author_notified_at: string | null;
  /** Author justification (required when DISMISSED). */
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface InsertReportInput {
  id: string;
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  reportType: ReportType;
  note?: string | null;
  /** Opaque, non-identifying reporter id. */
  reporterId?: string;
  /** Initial status. Defaults to OPEN; SUPERSEDED for a report on a non-current version. */
  status?: "OPEN" | "SUPERSEDED";
  now: string;
}

export async function insertReport(db: Database, input: InsertReportInput): Promise<void> {
  await buildInsertReportStatement(db, input).run();
}

/** Statement form of `insertReport`, for use inside a `db.batch`. */
export function buildInsertReportStatement(db: Database, input: InsertReportInput): BoundStatement {
  const reporters = JSON.stringify(input.reporterId ? [input.reporterId] : []);
  return db
    .prepare(
      `INSERT INTO reports (id, route_id, route_version, checkpoint_index, report_type, note, status,
                            occurrence_count, reporter_ids, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .bind(
      input.id,
      input.routeId,
      input.routeVersion,
      input.checkpointIndex,
      input.reportType,
      input.note ?? null,
      input.status ?? "OPEN",
      reporters,
      input.now,
      input.now,
    );
}

/** Statement form of `incrementOccurrence` (same SQL), for use inside a `db.batch`. */
export function buildIncrementOccurrenceStatement(
  db: Database,
  id: string,
  now: string,
  reporterId?: string,
): BoundStatement {
  if (reporterId) {
    return db
      .prepare(
        `UPDATE reports
            SET occurrence_count = occurrence_count + 1,
                reporter_ids = json_insert(reporter_ids, '$[#]', ?),
                updated_at = ?
          WHERE id = ?`,
      )
      .bind(reporterId, now, id);
  }
  return db
    .prepare("UPDATE reports SET occurrence_count = occurrence_count + 1, updated_at = ? WHERE id = ?")
    .bind(now, id);
}

/**
 * Requirement 13.4: flag the route as having pending reports (count of OPEN reports). Does not bump
 * `routes.revision`, so a report never invalidates the author's If-Match.
 */
export function buildSyncPendingReportsStatement(db: Database, routeId: string): BoundStatement {
  return db
    .prepare(
      `UPDATE routes
          SET pending_reports = (SELECT COUNT(*) FROM reports WHERE route_id = ? AND status = 'OPEN')
        WHERE id = ?`,
    )
    .bind(routeId, routeId);
}

export function getReport(db: Database, id: string): Promise<ReportRow | null> {
  return db.prepare("SELECT * FROM reports WHERE id = ?").bind(id).first<ReportRow>();
}

export async function listReportsForRoute(db: Database, routeId: string): Promise<ReportRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM reports WHERE route_id = ? ORDER BY created_at ASC, id ASC")
    .bind(routeId)
    .all<ReportRow>();
  return results;
}

export interface DedupQuery {
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  reportType: ReportType;
  /** Current time, ISO 8601 UTC. Passed in so the query is deterministic. */
  now: string;
}

/** Live report (OPEN, or SUPERSEDED when filed against an old version) for the same (route, version, checkpoint, type) updated within the last 48 hours. */
export function findDuplicateReport(db: Database, q: DedupQuery): Promise<ReportRow | null> {
  const cutoff = new Date(Date.parse(q.now) - DEDUP_WINDOW_MS).toISOString();
  return db
    .prepare(
      `SELECT * FROM reports
        WHERE route_id = ? AND route_version = ? AND checkpoint_index = ? AND report_type = ?
          AND status IN ('OPEN','SUPERSEDED') AND updated_at >= ?
        ORDER BY updated_at DESC LIMIT 1`,
    )
    .bind(q.routeId, q.routeVersion, q.checkpointIndex, q.reportType, cutoff)
    .first<ReportRow>();
}

/**
 * Atomically add one occurrence and, when given, record the new reporter id. Returns the updated
 * report, or null if it does not exist.
 */
export async function incrementOccurrence(
  db: Database,
  id: string,
  now: string,
  reporterId?: string,
): Promise<ReportRow | null> {
  await buildIncrementOccurrenceStatement(db, id, now, reporterId).run();
  return getReport(db, id);
}

/**
 * Set the status and the author's justification (cleared when omitted) of a report that belongs to
 * the route. Returns false if none matched.
 */
export async function updateReportStatus(
  db: Database,
  routeId: string,
  id: string,
  status: ReportStatus,
  now: string,
  justification: string | null = null,
): Promise<boolean> {
  const res = await db
    .prepare("UPDATE reports SET status = ?, resolution_note = ?, updated_at = ? WHERE id = ? AND route_id = ?")
    .bind(status, justification, now, id, routeId)
    .run();
  return res.meta.changes > 0;
}

/**
 * Record that the author was notified. Applies at most once per report: returns true only for the
 * call that set it, so the caller notifies exactly once.
 */
export async function markAuthorNotified(db: Database, id: string, now: string): Promise<boolean> {
  const res = await db
    .prepare("UPDATE reports SET author_notified_at = ? WHERE id = ? AND author_notified_at IS NULL")
    .bind(now, id)
    .run();
  return res.meta.changes > 0;
}

/** Mark open reports for versions below `belowVersion` as SUPERSEDED. Returns the count changed. */
export async function supersedeOpenReports(
  db: Database,
  routeId: string,
  belowVersion: number,
  now: string,
): Promise<number> {
  const res = await db
    .prepare(
      `UPDATE reports SET status = 'SUPERSEDED', updated_at = ?
        WHERE route_id = ? AND route_version < ? AND status = 'OPEN'`,
    )
    .bind(now, routeId, belowVersion)
    .run();
  return res.meta.changes;
}
