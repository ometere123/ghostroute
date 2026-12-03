// Framework-agnostic report handlers: (db, input, auth, now, deps) -> { status, body }.
// No Express imports, so they port to Cloudflare Workers + D1 unchanged.
//
// Decisions:
// - Version: body `routeVersion`, then the `X-Route-Version` header, then the current version. A
//   report for a version that is not CURRENT is stored with status SUPERSEDED (not OPEN) and never
//   notifies the author. Dedup also matches SUPERSEDED rows, so repeats do not pile up.
// - Dismissing a report (PATCH status DISMISSED) requires a justification (3 to 500 chars), stored
//   in `reports.resolution_note` and returned as `justification`.
// - Idempotency: a client-generated `Idempotency-Key` (the queued report's id works) makes a
//   replayed sync return the original `reportId` without touching any count. The key hash is also
//   stored as the opaque reporter id (Requirement 13.2), so no identifying data is collected.
// - Author notification is an injected callback. It runs only for the call that wins
//   `markAuthorNotified`, so it fires at most once per report. A failing notifier is swallowed:
//   the report is already saved and the mark is not undone, so the notification is not retried.
import {
  CreateReportRequestSchema,
  CreateReportResponseSchema,
  ReportsResponseSchema,
  UpdateReportRequestSchema,
  UpdateReportResponseSchema,
  type Report,
} from "@ghostroute/core";
import type { Database } from "../db/database";
import { buildInsertIdempotencyStatement, findIdempotencyKey } from "../db/idempotency";
import {
  buildIncrementOccurrenceStatement,
  buildInsertReportStatement,
  buildSyncPendingReportsStatement,
  findDuplicateReport,
  getReport,
  listReportsForRoute,
  markAuthorNotified,
  updateReportStatus,
  type ReportRow,
} from "../db/reports";
import { getCurrentRouteVersion, getRouteVersion } from "../db/routes";
import { hashToken } from "../services/token.service";
import { errorResult, toFieldErrors, type HandlerResult } from "./http";
import type { HandlerAuth } from "./routes";

/** Occurrence count at which the author is notified (Requirement 13.3). */
export const NOTIFY_THRESHOLD = 3;

const FORBIDDEN_MESSAGE = "This link or token is not valid.";
const IDEMPOTENCY_KEY_FORMAT = /^[A-Za-z0-9._~-]{8,128}$/;

export interface AuthorNotification {
  routeId: string;
  reportId: string;
  occurrenceCount: number;
}

export interface ReportDeps {
  /** Called once when a report's occurrence count reaches the threshold. */
  notifyAuthor?: (event: AuthorNotification) => Promise<void> | void;
  /** Id factory, injected for deterministic tests. Defaults to `crypto.randomUUID`. */
  newId?: () => string;
}

function forbidden(): HandlerResult {
  return errorResult(403, "FORBIDDEN", FORBIDDEN_MESSAGE);
}

function validationError(field: string, message: string): HandlerResult {
  return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", [{ field, message }]);
}

export function toReport(row: ReportRow): Report {
  return {
    id: row.id,
    routeId: row.route_id,
    routeVersion: row.route_version,
    checkpointIndex: row.checkpoint_index,
    type: row.report_type,
    ...(row.note !== null ? { note: row.note } : {}),
    status: row.status,
    occurrenceCount: row.occurrence_count,
    ...(row.author_notified_at !== null ? { authorNotifiedAt: row.author_notified_at } : {}),
    ...(row.resolution_note !== null ? { justification: row.resolution_note } : {}),
    createdAt: row.created_at,
  };
}

function authorized(auth: HandlerAuth | null, routeId: string, type: HandlerAuth["type"]): boolean {
  return auth !== null && auth.type === type && auth.routeId === routeId;
}

export interface CreateReportInput {
  routeId: string;
  body: unknown;
  /** Client-generated key; replays of the same key never change counts. */
  idempotencyKey?: string | null;
  /** Version the traveler was following. Defaults to the route's current version. */
  routeVersion?: number | null;
}

/**
 * POST /api/routes/:routeId/reports. Pipeline: validate request, authorize (RECIPIENT token for
 * this route), resolve version and checkpoint, dedup or insert, notify at the threshold, validate
 * response.
 */
export async function handleCreateReport(
  db: Database,
  input: CreateReportInput,
  auth: HandlerAuth | null,
  now: Date,
  deps: ReportDeps = {},
): Promise<HandlerResult> {
  const parsed = CreateReportRequestSchema.safeParse(input.body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  const key = input.idempotencyKey ?? null;
  if (key !== null && !IDEMPOTENCY_KEY_FORMAT.test(key)) {
    return validationError("Idempotency-Key", "Must be 8 to 128 characters: letters, digits, '.', '_', '~' or '-'.");
  }
  if (input.routeVersion !== undefined && input.routeVersion !== null) {
    if (!Number.isInteger(input.routeVersion) || input.routeVersion < 1) {
      return validationError("routeVersion", "Must be a positive whole number.");
    }
  }
  if (!authorized(auth, input.routeId, "RECIPIENT")) return forbidden();

  const nowIso = now.toISOString();
  const scope = `REPORT:${input.routeId}`;
  const keyHash = key !== null ? await hashToken(key) : null;
  // Body version wins, then the X-Route-Version header, then the current version (null).
  const requestedVersion = parsed.data.routeVersion ?? input.routeVersion ?? null;
  const requestHash = await hashToken(JSON.stringify({ ...parsed.data, routeVersion: requestedVersion }));
  if (keyHash) {
    const replay = await replayResult(db, scope, keyHash, requestHash);
    if (replay) return replay;
  }

  const version = requestedVersion
    ? await getRouteVersion(db, input.routeId, requestedVersion)
    : await getCurrentRouteVersion(db, input.routeId);
  if (!version) return validationError("routeVersion", "This route version does not exist.");
  const checkpoints = (JSON.parse(version.payload) as { checkpoints?: unknown[] }).checkpoints ?? [];
  if (parsed.data.checkpointIndex >= checkpoints.length) {
    return validationError("checkpointIndex", "This checkpoint does not exist in that route version.");
  }

  // A report for a version that is no longer CURRENT is stored (so the author can see it) but is
  // born SUPERSEDED, never OPEN: it cannot block or flag the route, and it does not notify.
  const isCurrent = version.status === "CURRENT";

  const duplicate = await findDuplicateReport(db, {
    routeId: input.routeId,
    routeVersion: version.version_number,
    checkpointIndex: parsed.data.checkpointIndex,
    reportType: parsed.data.type,
    now: nowIso,
  });
  const reportId = duplicate?.id ?? (deps.newId ?? (() => globalThis.crypto.randomUUID()))();
  const reporterId = keyHash ? keyHash.slice(0, 32) : undefined;

  const statements = [
    duplicate
      ? buildIncrementOccurrenceStatement(db, reportId, nowIso, reporterId)
      : buildInsertReportStatement(db, {
          id: reportId,
          routeId: input.routeId,
          routeVersion: version.version_number,
          checkpointIndex: parsed.data.checkpointIndex,
          reportType: parsed.data.type,
          note: parsed.data.note ?? null,
          status: isCurrent ? "OPEN" : "SUPERSEDED",
          ...(reporterId ? { reporterId } : {}),
          now: nowIso,
        }),
    buildSyncPendingReportsStatement(db, input.routeId),
  ];
  if (keyHash) {
    statements.push(
      buildInsertIdempotencyStatement(db, {
        keyHash,
        routeId: input.routeId,
        scope,
        requestHash,
        statusCode: duplicate ? 200 : 201,
        responseBody: JSON.stringify({ reportId }),
        now: nowIso,
      }),
    );
  }
  try {
    await db.batch(statements);
  } catch (err) {
    // A concurrent request with the same key can win the unique (scope, key) index. The batch is
    // atomic, so nothing of this attempt was applied.
    if (keyHash) {
      const replay = await replayResult(db, scope, keyHash, requestHash);
      if (replay) return replay;
    }
    throw err;
  }

  const row = await getReport(db, reportId);
  if (!row) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  if (row.status === "OPEN" && row.occurrence_count >= NOTIFY_THRESHOLD && (await markAuthorNotified(db, reportId, nowIso))) {
    try {
      await deps.notifyAuthor?.({ routeId: input.routeId, reportId, occurrenceCount: row.occurrence_count });
    } catch {
      // Already marked as notified; see the header comment.
    }
  }

  const out = CreateReportResponseSchema.safeParse({ reportId });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: duplicate ? 200 : 201, body: out.data };
}

async function replayResult(
  db: Database,
  scope: string,
  keyHash: string,
  requestHash: string,
): Promise<HandlerResult | null> {
  const row = await findIdempotencyKey(db, scope, keyHash);
  if (!row) return null;
  if (row.request_hash !== requestHash) {
    return validationError("Idempotency-Key", "This key was already used with a different request.");
  }
  const out = CreateReportResponseSchema.safeParse(JSON.parse(row.response_body));
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data };
}

/** GET /api/routes/:routeId/reports. AUTHOR only. */
export async function handleListReports(
  db: Database,
  input: { routeId: string },
  auth: HandlerAuth | null,
): Promise<HandlerResult> {
  if (!authorized(auth, input.routeId, "AUTHOR")) return forbidden();
  const rows = await listReportsForRoute(db, input.routeId);
  const out = ReportsResponseSchema.safeParse({ reports: rows.map(toReport) });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data };
}

/** PATCH /api/routes/:routeId/reports/:reportId. AUTHOR only. */
export async function handleUpdateReport(
  db: Database,
  input: { routeId: string; reportId: string; body: unknown },
  auth: HandlerAuth | null,
  now: Date,
): Promise<HandlerResult> {
  const parsed = UpdateReportRequestSchema.safeParse(input.body);
  if (!parsed.success) {
    return errorResult(422, "VALIDATION_ERROR", "Request validation failed.", toFieldErrors(parsed.error));
  }
  if (!authorized(auth, input.routeId, "AUTHOR")) return forbidden();

  const nowIso = now.toISOString();
  // Scoped by route id: a report of a different route is a 404, never updated.
  const changed = await updateReportStatus(db, input.routeId, input.reportId, parsed.data.status, nowIso, parsed.data.justification ?? null);
  if (!changed) return errorResult(404, "NOT_FOUND", "Report not found.");
  await buildSyncPendingReportsStatement(db, input.routeId).run();

  const row = await getReport(db, input.reportId);
  if (!row || row.route_id !== input.routeId) return errorResult(404, "NOT_FOUND", "Report not found.");
  const out = UpdateReportResponseSchema.safeParse({ report: toReport(row) });
  if (!out.success) return errorResult(500, "INTERNAL_ERROR", "Internal server error.");
  return { status: 200, body: out.data };
}
