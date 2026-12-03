import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import {
  OfflineIndicator,
  formatLastSynced,
  type SyncStatusSnapshot,
  type SyncStatusSource,
} from './OfflineIndicator';

afterEach(cleanup);

function setOnline(value: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { value, configurable: true });
}

function fakeSource(initial: SyncStatusSnapshot) {
  let current = initial;
  const listeners = new Set<(s: SyncStatusSnapshot) => void>();
  const source: SyncStatusSource = {
    get: () => current,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {
    source,
    push(next: SyncStatusSnapshot) {
      current = next;
      listeners.forEach((l) => l(next));
    },
  };
}

const noAi = async (): Promise<'unknown'> => 'unknown';
const base: SyncStatusSnapshot = { online: true, backendReachable: true, lastSyncAt: null, pending: 0, failed: 0 };

describe('OfflineIndicator', () => {
  it('reacts to browser offline and online events', () => {
    setOnline(true);
    render(<OfflineIndicator source={null} checkAi={noAi} />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('Online');

    act(() => {
      setOnline(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status').textContent).toContain('Offline — saved routes still work');

    act(() => {
      setOnline(true);
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByTestId('status-network').textContent).toBe('Online');
  });

  it('shows backend-unreachable as distinct from offline', () => {
    setOnline(true);
    const { source } = fakeSource({ ...base, backendReachable: false });
    render(<OfflineIndicator source={source} checkAi={noAi} />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain("Connected, but GhostRoute's server isn't responding");
    expect(status.textContent).not.toContain('Offline');
    expect(screen.getByTestId('status-network').textContent).toBe('Online');
    expect(status.getAttribute('data-connectivity')).toBe('unreachable');
  });

  it('shows last synced time and pending/failed counts, updating on change', () => {
    setOnline(true);
    const iso = '2024-05-01T10:30:00.000Z';
    const fake = fakeSource({ ...base, lastSyncAt: iso, pending: 2 });
    render(<OfflineIndicator source={fake.source} checkAi={noAi} />);
    expect(screen.getByRole('status').textContent).toContain(`Last synced: ${formatLastSynced(iso)}`);
    expect(screen.getByRole('status').textContent).toContain('2 reports waiting to send');

    act(() => fake.push({ ...base, lastSyncAt: iso, pending: 0, failed: 1 }));
    expect(screen.getByRole('status').textContent).toContain('1 report failed to send');
    expect(screen.getByRole('status').textContent).not.toContain('waiting');
  });

  it('treats a sync-manager offline status as offline even if the browser says online', () => {
    setOnline(true);
    const { source } = fakeSource({ ...base, online: false });
    render(<OfflineIndicator source={source} checkAi={noAi} />);
    expect(screen.getByRole('status').getAttribute('data-connectivity')).toBe('offline');
  });

  it('shows network, server and AI as three separate rows with icons', async () => {
    setOnline(true);
    const { source } = fakeSource({ ...base, queuedPublications: 1 });
    render(<OfflineIndicator source={source} checkAi={async () => 'available'} />);
    expect(await screen.findByText('AI assistance: available')).toBeTruthy();
    expect(screen.getByTestId('status-network').textContent).toBe('Online');
    expect(screen.getByTestId('status-backend').textContent).toBe('GhostRoute server: responding');
    for (const id of ['status-network', 'status-backend', 'status-ai']) {
      expect(screen.getByTestId(id).querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(screen.getByRole('status').textContent).toContain('1 route waiting to publish');
  });

  it('does not ask for AI status while offline or on a journey page', async () => {
    let calls = 0;
    const spy = async () => {
      calls += 1;
      return 'available' as const;
    };
    setOnline(false);
    const { unmount } = render(<OfflineIndicator source={null} checkAi={spy} />);
    expect(screen.getByTestId('status-ai').textContent).toBe('AI assistance: not checked');
    unmount();
    setOnline(true);
    window.history.pushState({}, '', '/route/abc');
    render(<OfflineIndicator source={null} checkAi={spy} />);
    expect(calls).toBe(0);
    window.history.pushState({}, '', '/');
  });

  it('ignores an unparseable last-synced value', () => {
    expect(formatLastSynced('not a date')).toBeNull();
  });
});
