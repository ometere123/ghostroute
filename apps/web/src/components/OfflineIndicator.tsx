// Persistent connectivity status (task 36, Requirements 8.x, 15.4). Mounted in the AppShell statusSlot.
//
// Three distinct states, each with an icon AND text (never colour alone):
//  - online:       "Online"
//  - offline:      "Offline — saved routes still work"      (browser reports no network)
//  - unreachable:  "Connected, but GhostRoute's server isn't responding" (network up, backend down)
// Plus pending / failed report counts and "Last synced: [date-time]" when known.
// Text is always Ink charcoal on Warm cream; status colour is used for the border and icon only.
import { useEffect, useState, type ReactNode } from 'react';
import { useSyncStatus } from '../hooks/useSyncManager';

export interface SyncStatusSnapshot {
  online: boolean;
  backendReachable: boolean | 'unknown';
  lastSyncAt: string | null;
  pending: number;
  failed: number;
}

export interface SyncStatusSource {
  get(): SyncStatusSnapshot;
  /** Returns an unsubscribe function. */
  subscribe(listener: (status: SyncStatusSnapshot) => void): () => void;
}

export type ConnectivityState = 'online' | 'offline' | 'unreachable';

export function deriveConnectivity(browserOnline: boolean, sync: SyncStatusSnapshot | null): ConnectivityState {
  if (!browserOnline || (sync && !sync.online)) return 'offline';
  if (sync && sync.backendReachable === false) return 'unreachable';
  return 'online';
}

export function formatLastSynced(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString();
}

const LABELS: Record<ConnectivityState, string> = {
  online: 'Online',
  offline: 'Offline — saved routes still work',
  unreachable: "Connected, but GhostRoute's server isn't responding",
};

const BORDER: Record<ConnectivityState, string> = {
  online: 'border-leafGreen',
  offline: 'border-sunshine',
  unreachable: 'border-ghostPurple',
};

const ICON_COLOR: Record<ConnectivityState, string> = {
  online: 'text-leafGreen',
  offline: 'text-tangerine',
  unreachable: 'text-ghostPurple',
};

const ICONS: Record<ConnectivityState, ReactNode> = {
  // wifi arcs
  online: <path d="M2 6.5a9 9 0 0112 0M4.5 9a5.5 5.5 0 017 0M8 12.5v.01" />,
  // wifi arcs with a slash
  offline: <path d="M2 6.5a9 9 0 012.5-1.7M11.5 9a5.5 5.5 0 00-1.2-.9M8 12.5v.01M2 2l12 12" />,
  // ghost
  unreachable: <path d="M3 14V7a5 5 0 0110 0v7l-1.7-1.5L9.7 14 8 12.5 6.3 14l-1.6-1.5L3 14z" />,
};

export interface OfflineIndicatorViewProps {
  state: ConnectivityState;
  lastSyncAt?: string | null;
  pending?: number;
  failed?: number;
}

export function OfflineIndicatorView({ state, lastSyncAt = null, pending = 0, failed = 0 }: OfflineIndicatorViewProps) {
  const synced = lastSyncAt ? formatLastSynced(lastSyncAt) : null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-connectivity={state}
      className={`flex max-w-[16rem] min-w-0 items-start gap-2 rounded-lg border-2 bg-warmCream px-2 py-1 text-sm leading-tight text-inkCharcoal ${BORDER[state]}`}
    >
      <svg
        viewBox="0 0 16 16"
        width={18}
        height={18}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        className={`mt-0.5 shrink-0 ${ICON_COLOR[state]}`}
      >
        {ICONS[state]}
      </svg>
      <span className="flex min-w-0 flex-col">
        <span className="font-bold">{LABELS[state]}</span>
        {synced ? <span>Last synced: {synced}</span> : null}
        {pending > 0 ? <span>{pending} {pending === 1 ? 'report' : 'reports'} waiting to send</span> : null}
        {failed > 0 ? <span>{failed} {failed === 1 ? 'report' : 'reports'} failed to send</span> : null}
      </span>
    </div>
  );
}

function readBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export interface OfflineIndicatorProps {
  /** Overrides the status source (tests). Omit to follow the real sync manager. `null` means no sync status. */
  source?: SyncStatusSource | null;
}

export function OfflineIndicator({ source }: OfflineIndicatorProps) {
  const [browserOnline, setBrowserOnline] = useState(readBrowserOnline);
  const [injected, setInjected] = useState<SyncStatusSnapshot | null>(null);
  const live = useSyncStatus();
  const sync = source === undefined ? live : injected;

  useEffect(() => {
    const on = () => setBrowserOnline(true);
    const off = () => setBrowserOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    if (source) {
      setInjected(source.get());
      unsubscribe = source.subscribe((s) => {
        if (!cancelled) setInjected(s);
      });
    } else {
      setInjected(null);
    }
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [source]);

  return (
    <OfflineIndicatorView
      state={deriveConnectivity(browserOnline, sync)}
      lastSyncAt={sync?.lastSyncAt ?? null}
      pending={sync?.pending ?? 0}
      failed={sync?.failed ?? 0}
    />
  );
}
