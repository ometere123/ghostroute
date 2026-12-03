// OfflineIndicator against the REAL sync manager (fake-indexeddb for storage, a fake API transport).
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __wipeDbForTests } from '../idb/db';
import { __resetSyncStateForTests, getSyncStatus, refreshSyncCounts, syncPendingReports } from '../idb/syncManager';
import { apiError, fakeDeps, fakeTransport, queue, uuid, withCredential } from '../idb/syncManager.testkit';
import { OfflineIndicator } from './OfflineIndicator';

const ROUTE = uuid(1);

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
});
afterEach(async () => {
  cleanup();
  await __wipeDbForTests();
});

describe('OfflineIndicator with the real sync manager', () => {
  it('the real status has the shape the indicator reads', () => {
    expect(Object.keys(getSyncStatus()).sort()).toEqual(
      ['backendReachable', 'failed', 'lastSyncAt', 'online', 'pending', 'publicationNotices', 'queuedPublications', 'syncing'],
    );
  });

  it('shows the pending count after a report is queued', async () => {
    render(<OfflineIndicator />);
    expect(screen.getByRole('status').getAttribute('data-connectivity')).toBe('online');
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    await queue(ROUTE, 1, '2026-03-01T10:05:00.000Z');
    await act(async () => {
      await refreshSyncCounts();
    });
    expect(screen.getByRole('status').textContent).toContain('2 reports waiting to send');
  });

  it('shows the server-unreachable state and the failed count after repeated 5xx responses', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    render(<OfflineIndicator />);
    const t = fakeTransport(() => {
      throw apiError(503);
    });
    await act(async () => {
      await syncPendingReports(fakeDeps(t.api));
    });
    await waitFor(() => {
      expect(screen.getByRole('status').getAttribute('data-connectivity')).toBe('unreachable');
    });
    expect(screen.getByRole('status').textContent).toContain("Connected, but GhostRoute's server isn't responding");
    expect(screen.getByRole('status').textContent).toContain('1 report failed to send');
    expect(t.calls).toHaveLength(4);
  });

  it('returns to Online with a Last synced line once a later send succeeds', async () => {
    await withCredential(ROUTE);
    await queue(ROUTE, 0, '2026-03-01T10:00:00.000Z');
    render(<OfflineIndicator />);
    let n = 0;
    const t = fakeTransport(() => {
      n += 1;
      if (n === 1) throw apiError(503);
      return { reportId: uuid(999) };
    });
    await act(async () => {
      await syncPendingReports(fakeDeps(t.api));
    });
    await waitFor(() => expect(screen.getByRole('status').getAttribute('data-connectivity')).toBe('online'));
    expect(screen.getByRole('status').textContent).toContain('Last synced:');
  });
});
