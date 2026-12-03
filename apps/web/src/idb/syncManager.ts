// Sync manager (task 34, Requirements 9.5, 12.4). Sends queued reports and checks saved routes when the
// device is online. Navigation never waits for it: a journey reads and writes only IndexedDB.
//
// Public API
//   startSyncManager({ api?, now?, sleep?, isOnline?, target? }) -> stop()
//       Runs once now, again on every window `online` event, and tracks `offline`. stop() removes the
//       listeners and abandons any in-progress back-off wait (the report stays queued).
//   syncNow(deps?)                  reports, then saved-route status (the manual "Sync now").
//   syncPendingReports(deps?)       send queued reports (see rules below).
//   refreshSavedRouteStatus(deps?)  ask the server about each saved route that has a credential.
//   retryFailedReports(deps?)       traveler-initiated: reset FAILED reports to queued and sync again.
//   refreshSyncCounts()             recount pending / failed reports (call after queueing a report).
//   getSyncStatus() / subscribeSyncStatus(listener)   observable status, shape below.
//
// Report rules
//   * Order: oldest queued report first. Reports already synced are never sent (dedup); the stored
//     idempotency key is sent on every attempt so a lost response cannot create a duplicate.
//   * The token is the device-stored RECIPIENT credential (idb/recipientCredentials). No credential: the
//     report stays queued (not failed) until the route is opened from its share link again.
//   * Transient failure (network error, timeout, 5xx, 429, or a 2xx body that does not parse): back off
//     and retry. Delays 1 s, 2 s, 4 s. That is 1 initial attempt + 3 retries = 4 transmissions at most,
//     then the report is marked FAILED and never retried automatically. The failure count is saved after
//     each failed attempt, so closing the app mid-run cannot grant extra attempts.
//   * Permanent failure (other 4xx): no retry. FAILED immediately. 403 (revoked, expired or rotated; the
//     API deliberately does not say which) also records the route as revoked via updateServerStatus.
//   * Being offline is not a failure: nothing is sent and no attempt is counted.
//   * Single-flight: while a pass runs, another call joins it. A call made mid-pass makes the pass run
//     once more, so a report queued meanwhile is not missed. Two `online` events cannot double-send.
//
// Saved-route status rules
//   * Only serverVersion / revoked / checkedAt are written (updateServerStatus). The saved snapshot, and so
//     the version an active journey follows, is never replaced; a newer serverVersion shows "Route Updated".
//
// Journey progress is NOT synchronized. The API has no journey endpoint, and sending where a traveler is
// or how far they have gone would expose location-like data for no benefit. Progress stays on the device
// by design. Only reports (which the traveler chooses to send) leave it.
//
// This module never logs, and tokens are only passed to the API client.
import type { CreateReportRequest, RouteSnapshotResponse } from '@ghostroute/core';
import {
  createReport as apiCreateReport,
  getRoute as apiGetRoute,
  isApiError,
  isNetworkError,
} from '../api/client';
import { guardStorage, openGhostRouteDb, StoredPendingReportSchema, type StoredPendingReport } from './db';
import {
  listFailedReports,
  listPendingReports,
  markReportFailed,
  markReportSynced,
  recordReportAttempt,
} from './pendingReports';
import { getRecipientCredential } from './recipientCredentials';
import { getAllRoutes, updateServerStatus } from './routes';

/** Back-off before retry 1, 2 and 3. */
export const REPORT_RETRY_DELAYS_MS = [1000, 2000, 4000] as const;
export const MAX_SYNC_RETRIES = REPORT_RETRY_DELAYS_MS.length;

export type FailureReason = 'RETRIES_EXHAUSTED' | 'FORBIDDEN' | 'REJECTED';

/**
 * What the OfflineIndicator (or any UI) can read. Fields are never removed or renamed.
 *   online            the device reports a connection (navigator.onLine / online and offline events).
 *   backendReachable  true: the last request got an answer below 500. false: the last request got no answer or a
 *                     5xx. 'unknown': no request made yet, or the device is offline. A device can be
 *                     online while the backend is not reachable.
 *   lastSyncAt        ISO 8601 time a sync pass last completed after reaching the backend, or null.
 *   pending           reports waiting to be sent.
 *   failed            reports that gave up and need the traveler's attention.
 *   syncing           a sync pass is running now.
 */
export interface SyncStatus {
  readonly online: boolean;
  readonly backendReachable: boolean | 'unknown';
  readonly lastSyncAt: string | null;
  readonly pending: number;
  readonly failed: number;
  readonly syncing: boolean;
}

/** The two API calls the manager uses. Tests pass a fake transport here. */
export interface SyncApi {
  createReport(
    routeId: string,
    recipientToken: string,
    req: CreateReportRequest,
    idempotencyKey: string,
  ): Promise<unknown>;
  getRoute(routeId: string, recipientToken: string): Promise<RouteSnapshotResponse>;
}

export interface SyncDeps {
  api?: SyncApi;
  now?: () => Date;
  /** Waits `ms`. Inject a fake in tests so back-off does not take real time. */
  sleep?: (ms: number) => Promise<void>;
  isOnline?: () => boolean;
  /** Aborting stops the pass before the next transmission. */
  signal?: AbortSignal;
}

interface ResolvedDeps {
  api: SyncApi;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  isOnline: () => boolean;
  signal: AbortSignal | undefined;
}

function resolve(deps: SyncDeps): ResolvedDeps {
  return {
    api: deps.api ?? { createReport: apiCreateReport, getRoute: apiGetRoute },
    now: deps.now ?? (() => new Date()),
    sleep: deps.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))),
    isOnline: deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false),
    signal: deps.signal,
  };
}

// ---------------------------------------------------------------------------------------------------
// Observable status

let status: SyncStatus = {
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  backendReachable: 'unknown',
  lastSyncAt: null,
  pending: 0,
  failed: 0,
  syncing: false,
};
const listeners = new Set<(s: SyncStatus) => void>();

/** The current status. The same object is returned until something changes (safe for useSyncExternalStore). */
export function getSyncStatus(): SyncStatus {
  return status;
}

/** Calls `listener` after every change. Returns the unsubscribe function. */
export function subscribeSyncStatus(listener: (s: SyncStatus) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setStatus(patch: Partial<SyncStatus>): void {
  const next = { ...status, ...patch };
  if ((Object.keys(next) as (keyof SyncStatus)[]).every((k) => next[k] === status[k])) return;
  status = next;
  for (const l of [...listeners]) l(status);
}

/** Recounts queued and failed reports from IndexedDB. Never throws. */
export async function refreshSyncCounts(): Promise<void> {
  try {
    const [pending, failed] = await Promise.all([listPendingReports(), listFailedReports()]);
    setStatus({ pending: pending.length, failed: failed.length });
  } catch {
    /* storage unavailable: keep the previous counts */
  }
}

/** Tests only. */
export function __resetSyncStateForTests(): void {
  status = {
    online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    backendReachable: 'unknown',
    lastSyncAt: null,
    pending: 0,
    failed: 0,
    syncing: false,
  };
  listeners.clear();
  reportFlight = null;
  routeFlight = null;
}

// ---------------------------------------------------------------------------------------------------
// Failure classification

type Failure = 'offline' | 'transient' | 'forbidden' | 'permanent';

function classify(e: unknown): Failure {
  if (isNetworkError(e)) return e.kind === 'offline' ? 'offline' : 'transient';
  if (isApiError(e)) {
    if (e.status === 403) return 'forbidden';
    if (e.status >= 500 || e.status === 429 || e.status < 400) return 'transient';
    return 'permanent';
  }
  return 'transient';
}

/** Records what a failed request says about the backend. */
function noteBackend(e: unknown): void {
  if (isNetworkError(e)) {
    if (e.kind !== 'offline') setStatus({ backendReachable: false });
  } else if (isApiError(e)) {
    setStatus({ backendReachable: e.status < 500 });
  } else {
    setStatus({ backendReachable: false });
  }
}

// ---------------------------------------------------------------------------------------------------
// Reports

export interface ReportSyncResult {
  synced: number;
  failed: number;
  /** Left queued: no credential, or the device went offline. */
  deferred: number;
}

async function failReport(id: string, now: string, reason: FailureReason): Promise<void> {
  await markReportFailed(id, now);
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('pendingReports', 'readwrite');
    const raw: unknown = await tx.store.get(id);
    const parsed = StoredPendingReportSchema.safeParse(raw);
    if (parsed.success) await tx.store.put({ ...parsed.data, failureReason: reason });
    await tx.done;
  });
}

async function markRouteAccessLost(routeId: string, deps: ResolvedDeps): Promise<void> {
  try {
    const records = await getAllRoutes();
    const rec = records.find((r) => r.snapshot.id === routeId);
    if (!rec) return;
    await updateServerStatus(routeId, {
      serverVersion: Math.max(rec.serverVersion ?? 1, rec.snapshot.version),
      revoked: true,
      checkedAt: deps.now().toISOString(),
    });
  } catch {
    /* storage problem: the report is already marked FAILED */
  }
}

type SendOutcome = 'synced' | 'failed' | 'forbidden' | 'deferred';

async function sendOne(rec: StoredPendingReport, token: string, deps: ResolvedDeps): Promise<SendOutcome> {
  const body: CreateReportRequest = {
    routeVersion: rec.report.routeVersion,
    checkpointIndex: rec.report.checkpointIndex,
    type: rec.report.type,
    ...(rec.report.note ? { note: rec.report.note } : {}),
  };
  // retryCount = failed attempts so far (saved after each one), so a resumed report continues the sequence.
  let failures = rec.retryCount;
  for (;;) {
    if (failures > 0) await deps.sleep(REPORT_RETRY_DELAYS_MS[Math.min(failures, MAX_SYNC_RETRIES) - 1] as number);
    if (deps.signal?.aborted || !deps.isOnline()) return 'deferred';
    try {
      await deps.api.createReport(rec.routeId, token, body, rec.idempotencyKey);
    } catch (e) {
      const kind = classify(e);
      if (kind === 'offline') return 'deferred';
      noteBackend(e);
      const nowIso = deps.now().toISOString();
      if (kind === 'forbidden') {
        await failReport(rec.id, nowIso, 'FORBIDDEN');
        return 'forbidden';
      }
      if (kind === 'permanent') {
        await failReport(rec.id, nowIso, 'REJECTED');
        return 'failed';
      }
      if (failures >= MAX_SYNC_RETRIES) {
        await failReport(rec.id, nowIso, 'RETRIES_EXHAUSTED');
        return 'failed';
      }
      await recordReportAttempt(rec.id, nowIso);
      failures += 1;
      continue;
    }
    setStatus({ backendReachable: true });
    await markReportSynced(rec.id, deps.now().toISOString());
    return 'synced';
  }
}

async function reportPass(deps: ResolvedDeps): Promise<ReportSyncResult> {
  const result: ReportSyncResult = { synced: 0, failed: 0, deferred: 0 };
  setStatus({ online: deps.isOnline() });
  if (!deps.isOnline()) {
    setStatus({ backendReachable: 'unknown' });
    await refreshSyncCounts();
    return result;
  }
  const forbidden = new Set<string>();
  const queue = await listPendingReports();
  for (const rec of queue) {
    if (deps.signal?.aborted || !deps.isOnline()) {
      result.deferred += 1;
      continue;
    }
    try {
      if (forbidden.has(rec.routeId)) {
        // Same route already answered 403 this pass: do not send more requests that will be refused.
        await failReport(rec.id, deps.now().toISOString(), 'FORBIDDEN');
        result.failed += 1;
        continue;
      }
      const credential = await getRecipientCredential(rec.routeId);
      if (!credential) {
        result.deferred += 1;
        continue;
      }
      const outcome = await sendOne(rec, credential.token, deps);
      if (outcome === 'synced') result.synced += 1;
      else if (outcome === 'deferred') result.deferred += 1;
      else {
        result.failed += 1;
        if (outcome === 'forbidden') {
          forbidden.add(rec.routeId);
          await markRouteAccessLost(rec.routeId, deps);
        }
      }
    } catch {
      // A storage error on one report must not stop the others.
      result.deferred += 1;
    }
  }
  if (result.synced > 0) setStatus({ lastSyncAt: deps.now().toISOString() });
  await refreshSyncCounts();
  return result;
}

let reportFlight: { promise: Promise<ReportSyncResult>; rerun: boolean } | null = null;

/** Sends queued reports. Single-flight: concurrent calls share one run. Never throws. */
export function syncPendingReports(deps: SyncDeps = {}): Promise<ReportSyncResult> {
  if (reportFlight) {
    reportFlight.rerun = true;
    return reportFlight.promise;
  }
  const resolved = resolve(deps);
  const flight: { promise: Promise<ReportSyncResult>; rerun: boolean } = {
    rerun: false,
    promise: Promise.resolve({ synced: 0, failed: 0, deferred: 0 }),
  };
  flight.promise = (async () => {
    const total: ReportSyncResult = { synced: 0, failed: 0, deferred: 0 };
    setStatus({ syncing: true });
    try {
      do {
        flight.rerun = false;
        try {
          const r = await reportPass(resolved);
          total.synced += r.synced;
          total.failed += r.failed;
          total.deferred += r.deferred;
        } catch {
          total.deferred += 1;
          break;
        }
      } while (flight.rerun && !resolved.signal?.aborted);
    } finally {
      reportFlight = null;
      setStatus({ syncing: false });
    }
    return total;
  })();
  reportFlight = flight;
  return flight.promise;
}

/** Traveler-initiated. Resets FAILED reports (all, or one route's) to queued with a fresh retry budget, then syncs. */
export async function retryFailedReports(deps: SyncDeps & { routeId?: string } = {}): Promise<ReportSyncResult> {
  try {
    await guardStorage(async () => {
      const db = await openGhostRouteDb();
      const tx = db.transaction('pendingReports', 'readwrite');
      for (const raw of (await tx.store.getAll()) as unknown[]) {
        const parsed = StoredPendingReportSchema.safeParse(raw);
        if (!parsed.success || parsed.data.failed !== true) continue;
        if (deps.routeId !== undefined && parsed.data.routeId !== deps.routeId) continue;
        const { failed: _failed, failureReason: _reason, ...rest } = parsed.data;
        await tx.store.put({ ...rest, retryCount: 0 });
      }
      await tx.done;
    });
  } catch {
    return { synced: 0, failed: 0, deferred: 0 };
  }
  await refreshSyncCounts();
  return syncPendingReports(deps);
}

// ---------------------------------------------------------------------------------------------------
// Saved route status

export interface RouteRefreshResult {
  checked: number;
  /** Routes whose server version is newer than the saved snapshot. */
  updated: number;
  revoked: number;
  skipped: number;
}

async function routePass(deps: ResolvedDeps): Promise<RouteRefreshResult> {
  const result: RouteRefreshResult = { checked: 0, updated: 0, revoked: 0, skipped: 0 };
  if (!deps.isOnline()) return result;
  for (const rec of await getAllRoutes()) {
    if (deps.signal?.aborted || !deps.isOnline()) break;
    const routeId = rec.snapshot.id;
    try {
      const credential = await getRecipientCredential(routeId);
      if (!credential) {
        result.skipped += 1;
        continue;
      }
      try {
        const res = await deps.api.getRoute(routeId, credential.token);
        setStatus({ backendReachable: true });
        const serverVersion = Math.max(res.route.version, 1);
        const revoked = res.route.status === 'REVOKED';
        await updateServerStatus(routeId, { serverVersion, revoked, checkedAt: deps.now().toISOString() });
        result.checked += 1;
        if (serverVersion > rec.snapshot.version) result.updated += 1;
        if (revoked) result.revoked += 1;
      } catch (e) {
        const kind = classify(e);
        if (kind === 'offline') break;
        noteBackend(e);
        if (kind === 'forbidden') {
          await markRouteAccessLost(routeId, deps);
          result.checked += 1;
          result.revoked += 1;
        } else {
          result.skipped += 1;
        }
      }
    } catch {
      result.skipped += 1;
    }
  }
  if (result.checked > 0) setStatus({ lastSyncAt: deps.now().toISOString() });
  return result;
}

let routeFlight: Promise<RouteRefreshResult> | null = null;

/** Asks the server about each saved route that has a credential. Single-flight. Never throws. */
export function refreshSavedRouteStatus(deps: SyncDeps = {}): Promise<RouteRefreshResult> {
  if (routeFlight) return routeFlight;
  const resolved = resolve(deps);
  const flight = routePass(resolved)
    .catch((): RouteRefreshResult => ({ checked: 0, updated: 0, revoked: 0, skipped: 0 }))
    .finally(() => {
      routeFlight = null;
    });
  routeFlight = flight;
  return flight;
}

/** The manual "Sync now": reports first, then saved-route status. */
export async function syncNow(deps: SyncDeps = {}): Promise<void> {
  await syncPendingReports(deps);
  await refreshSavedRouteStatus(deps);
}

// ---------------------------------------------------------------------------------------------------
// Lifecycle

export interface StartSyncOptions extends SyncDeps {
  /** Where `online` / `offline` events come from. Defaults to `window`. */
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

/** Starts syncing: now, and on every `online` event. Returns stop(). */
export function startSyncManager(options: StartSyncOptions = {}): () => void {
  const target = options.target ?? (typeof window === 'undefined' ? undefined : window);
  const controller = new AbortController();
  const deps: SyncDeps = { ...options, signal: controller.signal };
  const isOnline = resolve(deps).isOnline;
  const run = () => {
    void syncNow(deps);
  };
  const onOnline = () => {
    setStatus({ online: true });
    run();
  };
  const onOffline = () => setStatus({ online: false, backendReachable: 'unknown' });
  target?.addEventListener('online', onOnline);
  target?.addEventListener('offline', onOffline);
  setStatus({ online: isOnline() });
  void refreshSyncCounts();
  if (isOnline()) run();
  return () => {
    controller.abort();
    target?.removeEventListener('online', onOnline);
    target?.removeEventListener('offline', onOffline);
  };
}
