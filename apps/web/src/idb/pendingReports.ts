// Offline report queue (IndexedDB `pendingReports`, index `byRouteId`).
//
// A report is always written here first, then sent if the device is online. Each record keeps the
// Idempotency-Key it will be sent with, so a retry after a lost response never creates a duplicate.
//
// Shape for the sync manager (task 34): listPendingReports(routeId?) returns unsent, non-failed records in
// queue order (oldest first). Per attempt: recordReportAttempt(id, now) bumps retryCount, then
// markReportSynced(id, now) on success or markReportFailed(id, now) after the 3rd failed attempt.
import type { Report, ReportType } from '@ghostroute/core';
import { MAX_NOTE_LENGTH } from '@ghostroute/core';
import {
  guardStorage,
  keepValid,
  openGhostRouteDb,
  StoredPendingReportSchema,
  type StoredPendingReport,
} from './db';

export const MAX_REPORT_RETRIES = 3;

export interface EnqueueReportInput {
  routeId: string;
  routeVersion: number;
  checkpointIndex: number;
  type: ReportType;
  note?: string | undefined;
  /** Defaults to a new uuid. */
  id?: string;
  /** Defaults to a new uuid. */
  idempotencyKey?: string;
  /** Defaults to the current time. */
  now?: string;
}

function parseRecord(raw: unknown): StoredPendingReport | null {
  const parsed = StoredPendingReportSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Queue order: oldest report first, id as a stable tie-breaker. */
function byQueueOrder(a: StoredPendingReport, b: StoredPendingReport): number {
  if (a.report.createdAt !== b.report.createdAt) return a.report.createdAt < b.report.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Builds and writes a new queued report. Throws StorageError if the write fails. */
export async function enqueueReport(input: EnqueueReportInput): Promise<StoredPendingReport> {
  const id = input.id ?? globalThis.crypto.randomUUID();
  const now = input.now ?? new Date().toISOString();
  const note = input.note?.trim();
  const report: Report = {
    id,
    routeId: input.routeId,
    routeVersion: input.routeVersion,
    checkpointIndex: input.checkpointIndex,
    type: input.type,
    ...(note ? { note: note.slice(0, MAX_NOTE_LENGTH) } : {}),
    status: 'OPEN',
    occurrenceCount: 1,
    createdAt: now,
  };
  const record = StoredPendingReportSchema.parse({
    id,
    routeId: input.routeId,
    idempotencyKey: input.idempotencyKey ?? globalThis.crypto.randomUUID(),
    report,
    retryCount: 0,
  });
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.put('pendingReports', record);
  });
  return record;
}

async function readAll(routeId: string | undefined): Promise<StoredPendingReport[]> {
  const db = await openGhostRouteDb();
  const raw: unknown[] =
    routeId === undefined
      ? await db.getAll('pendingReports')
      : await db.getAllFromIndex('pendingReports', 'byRouteId', routeId);
  return keepValid(raw, parseRecord).sort(byQueueOrder);
}

/**
 * Reports still waiting to be sent (not synced, not failed), oldest first. Pass a routeId to limit to one
 * route, or omit it for every route.
 */
export async function listPendingReports(routeId?: string): Promise<StoredPendingReport[]> {
  const all = await readAll(routeId);
  return all.filter((r) => r.syncedAt === undefined && r.failed !== true);
}

/** Every stored report for a route, including synced and failed ones. Used to mark reported checkpoints. */
export async function listAllReports(routeId: string): Promise<StoredPendingReport[]> {
  return readAll(routeId);
}

/** Reports that used up their retries and need the traveler's attention. */
export async function listFailedReports(routeId?: string): Promise<StoredPendingReport[]> {
  const all = await readAll(routeId);
  return all.filter((r) => r.failed === true);
}

async function update(
  id: string,
  change: (r: StoredPendingReport) => StoredPendingReport,
): Promise<StoredPendingReport | undefined> {
  return guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('pendingReports', 'readwrite');
    const existing = parseRecord(await tx.store.get(id));
    if (!existing) {
      await tx.done;
      return undefined;
    }
    const next = StoredPendingReportSchema.parse(change(existing));
    await tx.store.put(next);
    await tx.done;
    return next;
  });
}

/** The API accepted the report. The record stays so the checkpoint keeps showing as reported. */
export function markReportSynced(id: string, now: string = new Date().toISOString()) {
  return update(id, (r) => ({ ...r, syncedAt: now, lastAttemptAt: now }));
}

/** Retries are used up. Shown in the UI as failed. Never retried again. */
export function markReportFailed(id: string, now: string = new Date().toISOString()) {
  return update(id, (r) => ({ ...r, failed: true, retryCount: MAX_REPORT_RETRIES, lastAttemptAt: now }));
}

/** Counts one failed send attempt (capped at the retry limit). */
export function recordReportAttempt(id: string, now: string = new Date().toISOString()) {
  return update(id, (r) => ({
    ...r,
    retryCount: Math.min(MAX_REPORT_RETRIES, r.retryCount + 1),
    lastAttemptAt: now,
  }));
}

export async function removeReport(id: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.delete('pendingReports', id);
  });
}

// ---------------------------------------------------------------------------
// Task 33 name mapping. The spec names reports.ts / queueReport / getPendingReports / deletePendingReport /
// markFailed; this module (pendingReports.ts) provides them under other names. Thin aliases only:
//   queueReport         = enqueueReport
//   getPendingReports   = listPendingReports
//   deletePendingReport = removeReport
//   markFailed          = markReportFailed
// ---------------------------------------------------------------------------
export const queueReport = enqueueReport;
export const getPendingReports = listPendingReports;
export const deletePendingReport = removeReport;
export const markFailed = markReportFailed;
