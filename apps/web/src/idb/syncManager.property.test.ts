// Property 23: Report sync retry limit
// **Validates: Requirements 12.4**
import 'fake-indexeddb/auto';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import { __wipeDbForTests } from './db';
import { listAllReports, listFailedReports, listPendingReports } from './pendingReports';
import { __resetSyncStateForTests, REPORT_RETRY_DELAYS_MS, syncPendingReports } from './syncManager';
import { fakeDeps, fakeTransport, queue, uuid, withCredential } from './syncManager.testkit';

const ROUTE = uuid(1);

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
});
afterEach(async () => {
  await __wipeDbForTests();
});

/** Failures that a retry can fix: no answer, timeout, 5xx, 429, or any other thrown error. */
const transientError = fc.constantFrom<() => unknown>(
  () => new NetworkError('unreachable', 'x'),
  () => new NetworkError('timeout', 'x'),
  () => new ApiError(500, 'INTERNAL_ERROR', 'x'),
  () => new ApiError(503, 'UNKNOWN', 'x'),
  () => new ApiError(429, 'RATE_LIMITED', 'x'),
  () => new Error('boom'),
);

describe('Property 23: Report sync retry limit', () => {
  it('a transport that always fails gets 1 initial attempt + exactly 3 retries (delays 1 s, 2 s, 4 s), then FAILED and never a 4th retry', async () => {
    await fc.assert(
      fc.asyncProperty(transientError, async (makeError) => {
        await __wipeDbForTests();
        __resetSyncStateForTests();
        await withCredential(ROUTE);
        await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
        const t = fakeTransport(() => {
          throw makeError();
        });
        const deps = fakeDeps(t.api);

        await syncPendingReports(deps);
        expect(t.calls).toHaveLength(4);
        expect(deps.delays).toEqual([...REPORT_RETRY_DELAYS_MS]);
        expect(deps.delays).toEqual([1000, 2000, 4000]);
        expect(await listFailedReports()).toHaveLength(1);
        expect(await listPendingReports()).toHaveLength(0);

        // Later passes (reconnects, repeated online events) must not transmit again.
        await syncPendingReports(deps);
        await syncPendingReports(deps);
        expect(t.calls).toHaveLength(4);
        expect(deps.delays).toHaveLength(3);
        expect((await listFailedReports())[0]?.failureReason).toBe('RETRIES_EXHAUSTED');
      }),
      { numRuns: 100 },
    );
  });

  it('succeeding on any attempt within the limit ends synced, after exactly as many back-offs as failures', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 3 }), transientError, async (failuresBeforeSuccess, makeError) => {
        await __wipeDbForTests();
        __resetSyncStateForTests();
        await withCredential(ROUTE);
        await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
        const t = fakeTransport((n) => {
          if (n <= failuresBeforeSuccess) throw makeError();
          return { reportId: uuid(999) };
        });
        const deps = fakeDeps(t.api);

        await syncPendingReports(deps);
        expect(t.calls).toHaveLength(failuresBeforeSuccess + 1);
        expect(deps.delays).toEqual(REPORT_RETRY_DELAYS_MS.slice(0, failuresBeforeSuccess));
        expect(await listFailedReports()).toHaveLength(0);
        expect(await listPendingReports()).toHaveLength(0);
        expect((await listAllReports(ROUTE))[0]?.syncedAt).toBeDefined();
        // All attempts reuse the one idempotency key.
        expect(new Set(t.calls.map((c) => c.key)).size).toBe(1);
      }),
      { numRuns: 100 },
    );
  });

  it('closing the app mid-run cannot grant extra attempts: the failure count is saved after each attempt', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    const t = fakeTransport(() => {
      throw new NetworkError('unreachable', 'x');
    });
    // First session: aborted during the second back-off.
    const controller = new AbortController();
    let sleeps = 0;
    const first = {
      ...fakeDeps(t.api),
      signal: controller.signal,
      sleep: async () => {
        sleeps += 1;
        if (sleeps === 2) controller.abort();
      },
    };
    await syncPendingReports(first);
    expect(t.calls).toHaveLength(2);
    // Next session resumes: 2 more transmissions, never more than 4 in total.
    await syncPendingReports(fakeDeps(t.api));
    expect(t.calls).toHaveLength(4);
    expect(await listFailedReports()).toHaveLength(1);
  });
});
