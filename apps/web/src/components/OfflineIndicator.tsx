// Persistent status (tasks 36 and 57.4, Requirements 8.x, 15.4, 27.6). Mounted in the AppShell statusSlot.
//
// Three separate rows, each with an icon AND text (never colour alone):
//  - Network:  "Online" / "Offline — saved routes still work"        (what the browser reports)
//  - Server:   "responding" / "Connected, but GhostRoute's server isn't responding" / "not checked"
//  - AI:       "available" / "not available" / "not checked"           (GET /api/ai/status, see api/aiStatus.ts)
// Plus queued publication, pending and failed report counts and "Last synced: [date-time]" when known.
// The AI status is asked only while online, at most once per 5 minutes (cached), and never on a /route/ page
// (navigation), so it cannot cost a journey any bandwidth. Text is Ink charcoal on Warm cream; the status
// colour is used for the border and icon only.
import { useEffect, useState, type ReactNode } from 'react';
import { AI_STATUS_TTL_MS, getAiAvailability, type AiAvailability } from '../api/aiStatus';
import { useSyncStatus } from '../hooks/useSyncManager';
export interface SyncStatusSnapshot {
  online: boolean;
  backendReachable: boolean | 'unknown';
  lastSyncAt: string | null;
  pending: number;
  failed: number;
  /** Drafts waiting to publish. Optional so older sources still fit. */
  queuedPublications?: number;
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

export type { AiAvailability };

const NETWORK_LABELS: Record<'online' | 'offline', string> = {
  online: 'Online',
  offline: 'Offline — saved routes still work',
};

/** The backend row. Separate from the network row: a device can be online while the server is down. */
export function backendLabel(state: ConnectivityState, reachable: boolean | 'unknown'): string {
  if (state === 'offline') return 'GhostRoute server: not checked while offline';
  if (state === 'unreachable' || reachable === false) return "Connected, but GhostRoute's server isn't responding";
  return reachable === true ? 'GhostRoute server: responding' : 'GhostRoute server: not checked yet';
}

export function aiLabel(ai: AiAvailability): string {
  if (ai === 'available') return 'AI assistance: available';
  if (ai === 'unavailable') return 'AI assistance: not available';
  return 'AI assistance: not checked';
}

type Tone = 'good' | 'warn' | 'ghost';
// Ink border and Ink icon on a tinted disc: contrast never depends on the palette hue, and the icon shape plus the
// text label carry the status.
const BORDER: Record<Tone, string> = { good: 'border-inkCharcoal', warn: 'border-inkCharcoal', ghost: 'border-inkCharcoal' };
const DISC: Record<Tone, string> = { good: 'bg-leafGreen-tint', warn: 'bg-sunshine', ghost: 'bg-ghostPurple-tint' };

const ICON_PATHS = {
  wifi: <path d="M2 6.5a9 9 0 0112 0M4.5 9a5.5 5.5 0 017 0M8 12.5v.01" />,
  wifiOff: <path d="M2 6.5a9 9 0 012.5-1.7M11.5 9a5.5 5.5 0 00-1.2-.9M8 12.5v.01M2 2l12 12" />,
  server: <path d="M2.5 3.5h11v3.5h-11zM2.5 9h11v3.5h-11zM5 5.2v.01M5 10.7v.01" />,
  ghost: <path d="M3 14V7a5 5 0 0110 0v7l-1.7-1.5L9.7 14 8 12.5 6.3 14l-1.6-1.5L3 14z" />,
  spark: <path d="M8 2l1.4 4.1L13.5 7.5 9.4 8.9 8 13 6.6 8.9 2.5 7.5l4.1-1.4z" />,
  dash: <path d="M4 8h8" />,
} as const;

function Row({ icon, tone, testId, children }: { icon: keyof typeof ICON_PATHS; tone: Tone; testId: string; children: ReactNode }) {
  return (
    <span className="flex items-start gap-2" data-testid={testId}>
      <span className={`mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-inkCharcoal ${DISC[tone]}`}>
        <svg
          viewBox="0 0 16 16"
          width={14}
          height={14}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
          className="text-inkCharcoal"
        >
          {ICON_PATHS[icon]}
        </svg>
      </span>
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}
export interface OfflineIndicatorViewProps {
  state: ConnectivityState;
  /** What the last backend request showed. Defaults from `state`. */
  backendReachable?: boolean | 'unknown';
  ai?: AiAvailability;
  lastSyncAt?: string | null;
  pending?: number;
  failed?: number;
  /** Drafts waiting to be published. */
  queuedPublications?: number;
}

export function OfflineIndicatorView({
  state,
  backendReachable = state === 'unreachable' ? false : 'unknown',
  ai = 'unknown',
  lastSyncAt = null,
  pending = 0,
  failed = 0,
  queuedPublications = 0,
}: OfflineIndicatorViewProps) {
  const synced = lastSyncAt ? formatLastSynced(lastSyncAt) : null;
  const netTone: Tone = state === 'offline' ? 'warn' : 'good';
  const backendTone: Tone = state === 'online' && backendReachable === true ? 'good' : state === 'offline' ? 'warn' : 'ghost';
  return (
    <div
      role="status"
      aria-live="polite"
      data-connectivity={state}
      data-ai={ai}
      className={`flex max-w-[20rem] min-w-0 flex-col gap-1.5 rounded-lg border-2 bg-paper px-2.5 py-1.5 text-sm leading-tight text-inkCharcoal shadow-sticker-sm ${BORDER[netTone === 'warn' ? 'warn' : backendTone === 'ghost' ? 'ghost' : 'good']}`}
    >
      <Row icon={state === 'offline' ? 'wifiOff' : 'wifi'} tone={netTone} testId="status-network">
        <span className="font-bold">{NETWORK_LABELS[state === 'offline' ? 'offline' : 'online']}</span>
      </Row>
      <Row icon={state === 'unreachable' ? 'ghost' : 'server'} tone={backendTone} testId="status-backend">
        {backendLabel(state, backendReachable)}
      </Row>
      <Row icon={ai === 'available' ? 'spark' : 'dash'} tone={ai === 'available' ? 'good' : 'ghost'} testId="status-ai">
        {aiLabel(ai)}
      </Row>
      {synced || pending > 0 || failed > 0 || queuedPublications > 0 ? (
        <span className="flex flex-col border-t-2 border-dashed border-inkCharcoal-muted pt-1">
          {synced ? <span>Last synced: {synced}</span> : null}
          {queuedPublications > 0 ? (
            <span>
              {queuedPublications} {queuedPublications === 1 ? 'route' : 'routes'} waiting to publish
            </span>
          ) : null}
          {pending > 0 ? <span>{pending} {pending === 1 ? 'report' : 'reports'} waiting to send</span> : null}
          {failed > 0 ? <span>{failed} {failed === 1 ? 'report' : 'reports'} failed to send</span> : null}
        </span>
      ) : null}
    </div>
  );
}
function readBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export interface OfflineIndicatorProps {
  /** Overrides the status source (tests). Omit to follow the real sync manager. `null` means no sync status. */
  source?: SyncStatusSource | null;
  /** Overrides the AI status check (tests). Defaults to the cached GET /api/ai/status. */
  checkAi?: () => Promise<AiAvailability>;
}

export function OfflineIndicator({ source, checkAi = getAiAvailability }: OfflineIndicatorProps) {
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

  const state = deriveConnectivity(browserOnline, sync);
  const [ai, setAi] = useState<AiAvailability>('unknown');

  useEffect(() => {
    if (state !== 'online') {
      setAi('unknown');
      return undefined;
    }
    let cancelled = false;
    const ask = () => {
      // Never during navigation: a journey must not spend bandwidth on anything but itself.
      if (typeof window !== 'undefined' && window.location.pathname.startsWith('/route/')) return;
      void checkAi().then((v) => {
        if (!cancelled) setAi(v);
      });
    };
    ask();
    const timer = setInterval(ask, AI_STATUS_TTL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [state, checkAi]);

  return (
    <OfflineIndicatorView
      state={state}
      backendReachable={sync?.backendReachable ?? 'unknown'}
      ai={ai}
      queuedPublications={sync?.queuedPublications ?? 0}
      lastSyncAt={sync?.lastSyncAt ?? null}
      pending={sync?.pending ?? 0}
      failed={sync?.failed ?? 0}
    />
  );
}
