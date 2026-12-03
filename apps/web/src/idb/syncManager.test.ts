import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __wipeDbForTests } from './db';
import { listAllReports, listFailedReports, listPendingReports } from './pendingReports';
import { saveRecipientCredential } from './recipientCredentials';
import { getRoute, saveRoute } from './routes';
import {
  __resetSyncStateForTests,
  getSyncStatus,
  refreshSavedRouteStatus,
  retryFailedReports,
  startSyncManager,
  subscribeSyncStatus,
  syncPendingReports,
} from './syncManager';
import {
  T0,
  TOKEN,
  apiError,
  fakeDeps,
  fakeTransport,
  networkError,
  queue,
  snapshot,
  uuid,
  withCredential,
} from './syncManager.testkit';

const ROUTE = uuid(1);
const OTHER = uuid(2);

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
});
afterEach(async () => {
  await __wipeDbForTests();
});

describe('syncPendingReports', () => {
  it('sends oldest first with the stored idempotency key and the device token, then marks synced', async () => {
    await withCredential(ROUTE);
    const second = await queue(ROUTE, 1, '2026-03-01T10:05:00.000Z');
    const first = await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    const t = fakeTransport();
    const result = await syncPendingReports(fakeDeps(t.api));
    expect(result).toEqual({ synced: 2, failed: 0, deferred: 0 });
    expect(t.calls.map((c) => c.key)).toEqual([first.idempotencyKey, second.idempotencyKey]);
    expect(t.calls.every((c) => c.token === TOKEN)).toBe(true);
    expect(await listPendingReports()).toHaveLength(0);
    expect(await listAllReports(ROUTE)).toHaveLength(2);
    expect(getSyncStatus()).toMatchObject({ pending: 0, failed: 0, backendReachable: true, syncing: false });
    expect(getSyncStatus().lastSyncAt).not.toBeNull();
  });

  it('never sends an already-synced report again', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    const t = fakeTransport();
    await syncPendingReports(fakeDeps(t.api));
    await syncPendingReports(fakeDeps(t.api));
    expect(t.calls).toHaveLength(1);
  });

  it('keeps a report queued (not failed) when the route has no stored credential', async () => {
    await queue(ROUTE, 0, T0);
    const t = fakeTransport();
    const result = await syncPendingReports(fakeDeps(t.api));
    expect(result.deferred).toBe(1);
    expect(t.calls).toHaveLength(0);
    expect(await listPendingReports()).toHaveLength(1);
    expect(await listFailedReports()).toHaveLength(0);
  });

  it('sends nothing and counts no attempt while offline', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    const t = fakeTransport();
    const deps = { ...fakeDeps(t.api), isOnline: () => false };
    await syncPendingReports(deps);
    expect(t.calls).toHaveLength(0);
    const [rec] = await listPendingReports();
    expect(rec?.retryCount).toBe(0);
    expect(getSyncStatus()).toMatchObject({ online: false, backendReachable: 'unknown', pending: 1 });
  });

  it('403: marks FAILED without retrying, records the route as revoked, and stops sending for that route', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T0 });
    await withCredential(ROUTE);
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    await queue(ROUTE, 1, '2026-03-01T10:01:00.000Z');
    const t = fakeTransport(() => {
      throw apiError(403);
    });
    const deps = fakeDeps(t.api);
    const result = await syncPendingReports(deps);
    expect(result).toMatchObject({ synced: 0, failed: 2 });
    expect(t.calls).toHaveLength(1); // the second report is not transmitted
    expect(deps.delays).toEqual([]);
    const failed = await listFailedReports();
    expect(failed.map((f) => f.failureReason)).toEqual(['FORBIDDEN', 'FORBIDDEN']);
    expect(await listPendingReports()).toHaveLength(0);
    expect((await getRoute(ROUTE))?.serverRevoked).toBe(true);
    expect(getSyncStatus()).toMatchObject({ failed: 2, pending: 0 });
  });

  it('422: marks FAILED immediately with no retry', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    const t = fakeTransport(() => {
      throw apiError(422);
    });
    const deps = fakeDeps(t.api);
    await syncPendingReports(deps);
    expect(t.calls).toHaveLength(1);
    expect(deps.delays).toEqual([]);
    expect((await listFailedReports())[0]?.failureReason).toBe('REJECTED');
  });

  it('single-flight: two concurrent runs (two online events) transmit each report once', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const t = fakeTransport(async () => {
      await gate;
      return { reportId: uuid(999) };
    });
    const deps = fakeDeps(t.api);
    const a = syncPendingReports(deps);
    const b = syncPendingReports(deps);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    release();
    await Promise.all([a, b]);
    expect(t.calls).toHaveLength(1);
    expect(await listPendingReports()).toHaveLength(0);
  });

  it('a call made mid-run picks up a report queued meanwhile', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const t = fakeTransport(async (n) => {
      if (n === 1) await gate;
      return { reportId: uuid(999) };
    });
    const deps = fakeDeps(t.api);
    const run = syncPendingReports(deps);
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    await queue(ROUTE, 1, '2026-03-01T10:09:00.000Z');
    void syncPendingReports(deps);
    release();
    await run;
    expect(t.calls.map((c) => c.checkpointIndex)).toEqual([0, 1]);
  });

  it('reports the backend as unreachable while the device is online', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    const seen: unknown[] = [];
    const unsubscribe = subscribeSyncStatus((s) => seen.push(s.backendReachable));
    await syncPendingReports(fakeDeps(fakeTransport(() => { throw networkError(); }).api));
    unsubscribe();
    expect(seen).toContain(false);
    expect(getSyncStatus()).toMatchObject({ online: true, backendReachable: false, failed: 1 });
  });
});

describe('retryFailedReports', () => {
  it('gives FAILED reports a fresh retry budget when the traveler asks', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    await syncPendingReports(fakeDeps(fakeTransport(() => { throw networkError(); }).api));
    expect(await listFailedReports()).toHaveLength(1);
    const t = fakeTransport();
    const result = await retryFailedReports(fakeDeps(t.api));
    expect(result.synced).toBe(1);
    expect(t.calls).toHaveLength(1);
    expect(await listFailedReports()).toHaveLength(0);
  });
});

describe('refreshSavedRouteStatus', () => {
  it('records a newer server version without replacing the saved snapshot', async () => {
    await saveRoute(snapshot(1, 1), { serverCheckedAt: T0 });
    await withCredential(ROUTE);
    const t = fakeTransport(undefined, async () => ({ route: snapshot(1, 2), revision: 3 }));
    const result = await refreshSavedRouteStatus(fakeDeps(t.api));
    expect(result).toMatchObject({ checked: 1, updated: 1, revoked: 0 });
    const saved = await getRoute(ROUTE);
    expect(saved?.snapshot.version).toBe(1);
    expect(saved?.serverVersion).toBe(2);
    expect(saved?.serverCheckedAt).toBe('2026-03-05T12:00:00.000Z');
  });

  it('403 marks the saved route revoked; routes without a credential are skipped', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T0 });
    await saveRoute(snapshot(2), { serverCheckedAt: T0 });
    await saveRecipientCredential(ROUTE, TOKEN, T0);
    const t = fakeTransport(undefined, async () => {
      throw apiError(403);
    });
    const result = await refreshSavedRouteStatus(fakeDeps(t.api));
    expect(result).toMatchObject({ checked: 1, revoked: 1, skipped: 1 });
    expect((await getRoute(ROUTE))?.serverRevoked).toBe(true);
    expect((await getRoute(OTHER))?.serverRevoked).toBe(false);
    expect(t.getRouteCalls).toEqual([ROUTE]);
  });

  it('leaves the saved record alone when the backend cannot be reached', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T0 });
    await withCredential(ROUTE);
    const before = await getRoute(ROUTE);
    await refreshSavedRouteStatus(fakeDeps(fakeTransport().api));
    expect(await getRoute(ROUTE)).toEqual(before);
    expect(getSyncStatus().backendReachable).toBe(false);
  });
});

describe('startSyncManager', () => {
  it('syncs at start and on each online event, and stop() removes the listeners', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, T0);
    const t = fakeTransport();
    const target = new EventTarget();
    const stop = startSyncManager({ ...fakeDeps(t.api), target });
    await vi.waitFor(() => expect(t.calls).toHaveLength(1));
    await queue(ROUTE, 1, '2026-03-01T11:00:00.000Z');
    target.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(t.calls).toHaveLength(2));
    stop();
    await queue(ROUTE, 2, '2026-03-01T12:00:00.000Z');
    target.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 30));
    expect(t.calls).toHaveLength(2);
  });
});
