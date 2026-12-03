import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetDbForTests, __wipeDbForTests, openGhostRouteDb } from './db';
import {
  enqueueReport,
  listAllReports,
  listFailedReports,
  listPendingReports,
  markReportFailed,
  markReportSynced,
  recordReportAttempt,
  removeReport,
} from './pendingReports';

const ROUTE_A = '11111111-1111-4111-8111-111111111111';
const ROUTE_B = '33333333-3333-4333-8333-333333333333';

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  await __resetDbForTests();
});

const input = (routeId: string, checkpointIndex: number, now: string) => ({
  routeId,
  routeVersion: 2,
  checkpointIndex,
  type: 'MISSING_LANDMARK' as const,
  now,
});

describe('pendingReports', () => {
  it('stores routeId, version, checkpoint, type, a client id and an idempotency key', async () => {
    const r = await enqueueReport({ ...input(ROUTE_A, 3, '2025-01-01T10:00:00.000Z'), note: '  gate is gone  ' });
    expect(r.id).toBe(r.report.id);
    expect(r.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(r.report).toMatchObject({ routeId: ROUTE_A, routeVersion: 2, checkpointIndex: 3, type: 'MISSING_LANDMARK', note: 'gate is gone', status: 'OPEN' });
    expect(await listPendingReports(ROUTE_A)).toHaveLength(1);
  });

  it('lists per route, oldest first', async () => {
    await enqueueReport(input(ROUTE_A, 1, '2025-01-01T10:00:02.000Z'));
    await enqueueReport(input(ROUTE_A, 0, '2025-01-01T10:00:01.000Z'));
    await enqueueReport(input(ROUTE_B, 0, '2025-01-01T10:00:00.000Z'));
    expect((await listPendingReports(ROUTE_A)).map((r) => r.report.checkpointIndex)).toEqual([0, 1]);
    expect(await listPendingReports()).toHaveLength(3);
  });

  it('synced reports leave the pending list but stay available for the reported-ghost marker', async () => {
    const r = await enqueueReport(input(ROUTE_A, 1, '2025-01-01T10:00:00.000Z'));
    await markReportSynced(r.id, '2025-01-01T10:01:00.000Z');
    expect(await listPendingReports(ROUTE_A)).toHaveLength(0);
    expect(await listAllReports(ROUTE_A)).toHaveLength(1);
  });

  it('counts attempts up to 3, then marks failed', async () => {
    const r = await enqueueReport(input(ROUTE_A, 1, '2025-01-01T10:00:00.000Z'));
    for (let i = 0; i < 5; i += 1) await recordReportAttempt(r.id);
    expect((await listAllReports(ROUTE_A))[0]?.retryCount).toBe(3);
    await markReportFailed(r.id);
    expect(await listPendingReports(ROUTE_A)).toHaveLength(0);
    expect(await listFailedReports(ROUTE_A)).toHaveLength(1);
  });

  it('removes a report and skips invalid records', async () => {
    const r = await enqueueReport(input(ROUTE_A, 1, '2025-01-01T10:00:00.000Z'));
    const db = await openGhostRouteDb();
    await db.put('pendingReports', { id: 'bad', routeId: ROUTE_A } as never);
    expect(await listPendingReports(ROUTE_A)).toHaveLength(1);
    await removeReport(r.id);
    expect(await listPendingReports(ROUTE_A)).toHaveLength(0);
  });
});
