// Presentational list of saved routes (Requirements 15.1 to 15.3, 16.1 to 16.3). The page loads the data and
// owns the confirm dialogs; this component only renders entries and reports button presses.
import { AdventureCard } from '../../components/illustrated/AdventureCard';
import { CompassRose } from '../../components/illustrated/CompassRose';
import { GhostCheckpoint } from '../../components/illustrated/GhostCheckpoint';
import { Badge, Button, Skeleton } from '../../components/ui';
import type { BadgeStatus } from '../../components/ui';
import type { SavedRouteEntry, SyncLabel } from './savedRouteModel';

export const REVOKED_MESSAGE = 'The author has revoked this route. You can no longer open, resume or restart it.';
export const NOT_CHECKED_MESSAGE = 'Not checked recently. This copy may be out of date.';
export const OFFLINE_NOTICE =
  'You are offline. These routes are the copies saved on this device. They have not been checked with the server just now.';
export const EMPTY_TITLE = 'No saved routes yet';
export const EMPTY_TEXT = 'When you open a route someone shared with you, it is saved here so you can follow it without a connection.';

const SYNC_BADGE: Record<SyncLabel, BadgeStatus> = {
  Synced: 'confirmed',
  'Pending Sync': 'info',
  Offline: 'uncertain',
};

/** "12 Mar 2026, 14:05" in the reader's locale. Falls back to the stored text if it cannot be read. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

export interface SavedRoutesViewProps {
  entries: readonly SavedRouteEntry[];
  online: boolean;
  onOpen(routeId: string): void;
  onResume(routeId: string): void;
  onRestart(routeId: string): void;
  /** Download the newest version and start it fresh. Shown only when the server reported a newer version. */
  onRestartWithUpdate?(routeId: string): void;
  onDelete(routeId: string): void;
  /** Reports that gave up sending. The retry button shows only when this is above 0. */
  failedCount?: number;
  onRetryFailed?(): void;
  /** A retry is running now. */
  retrying?: boolean;
}

export function SavedRoutesLoading() {
  return (
    <div role="status" aria-busy="true" data-testid="saved-routes-loading" className="flex flex-col gap-4">
      <span className="sr-only">Loading saved routes…</span>
      {[0, 1, 2].map((n) => (
        <div key={n} className="rounded-2xl border-[3px] border-inkCharcoal bg-paper p-4">
          <Skeleton className="mb-3 h-6 w-2/3" />
          <Skeleton className="mb-2 h-4 w-1/2" />
          <Skeleton className="h-11 w-full" />
        </div>
      ))}
    </div>
  );
}

export function SavedRoutesEmpty() {
  return (
    <div data-testid="saved-routes-empty" className="flex flex-col items-center gap-3 py-8 text-center">
      <CompassRose size={96} />
      <h2 className="text-2xl font-extrabold text-inkCharcoal">{EMPTY_TITLE}</h2>
      <p className="max-w-md text-lg text-inkCharcoal">{EMPTY_TEXT}</p>
    </div>
  );
}

function SavedRouteCard({
  entry,
  onOpen,
  onResume,
  onRestart,
  onDelete,
  onRestartWithUpdate,
}: { entry: SavedRouteEntry } & Pick<SavedRoutesViewProps, 'onOpen' | 'onResume' | 'onRestart' | 'onDelete' | 'onRestartWithUpdate'>) {
  const { routeId, name, revoked } = entry;
  const base = `saved-${routeId}`;
  const revokedId = `${base}-revoked`;
  const describedBy = revoked ? revokedId : undefined;
  const canResume = entry.journeyLabel === 'In Progress';
  const canRestart = entry.journeyLabel !== 'Not Started';
  const canOpen = !canResume;

  return (
    <li data-testid="saved-route" data-route-id={routeId}>
      <AdventureCard
        title={name}
        headingLevel={2}
        badges={
          <>
            {entry.updateAvailable ? <Badge status="stale">Route Updated</Badge> : null}
            {revoked ? <Badge status="blocked">Route Revoked</Badge> : null}
          </>
        }
        footer={
          <>
            {canResume ? (
              <Button
                aria-label={`Resume ${name}`}
                disabled={revoked}
                aria-describedby={describedBy}
                onClick={() => onResume(routeId)}
              >
                Resume
              </Button>
            ) : null}
            {canOpen ? (
              <Button
                variant={canResume ? 'secondary' : 'primary'}
                aria-label={`Open ${name}`}
                disabled={revoked}
                aria-describedby={describedBy}
                onClick={() => onOpen(routeId)}
              >
                Open
              </Button>
            ) : null}
            {canRestart ? (
              <Button
                variant="secondary"
                aria-label={`Restart ${name}`}
                disabled={revoked}
                aria-describedby={describedBy}
                onClick={() => onRestart(routeId)}
              >
                Restart
              </Button>
            ) : null}
            {entry.updateAvailable && !revoked && onRestartWithUpdate ? (
              <Button
                variant="secondary"
                aria-label={`Restart ${name} with the new version`}
                onClick={() => onRestartWithUpdate(routeId)}
              >
                Restart with new version
              </Button>
            ) : null}
            <Button variant="danger" aria-label={`Delete ${name}`} onClick={() => onDelete(routeId)}>
              Delete
            </Button>
          </>
        }
      >
        <dl className="m-0 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-base">
          <dt className="font-semibold">Version</dt>
          <dd data-testid="local-version" className="m-0">
            {entry.localVersion}
          </dd>
          <dt className="font-semibold">Sync</dt>
          <dd className="m-0" data-testid="sync-status">
            <Badge status={SYNC_BADGE[entry.syncLabel]}>{entry.syncLabel}</Badge>
          </dd>
          <dt className="font-semibold">Journey</dt>
          <dd className="m-0" data-testid="journey-status">
            {entry.journeyLabel}
          </dd>
        </dl>
        <p className="mt-2 text-base" data-testid="last-synced">
          Last synced: <time dateTime={entry.lastSyncedAt}>{formatDateTime(entry.lastSyncedAt)}</time>
        </p>
        {entry.notCheckedRecently ? (
          <p className="mt-2" data-testid="not-checked-recently">
            <GhostCheckpoint variant="stale" label="Not checked recently" size={40} />
            <span className="block text-base font-semibold">{NOT_CHECKED_MESSAGE}</span>
          </p>
        ) : null}
        {entry.pendingReportCount > 0 ? (
          <p className="mt-2 text-base">
            {entry.pendingReportCount} report{entry.pendingReportCount === 1 ? '' : 's'} waiting to be sent.
          </p>
        ) : null}
        {revoked ? (
          <p id={revokedId} className="mt-2 text-base font-semibold" data-testid="revoked-message">
            {REVOKED_MESSAGE}
          </p>
        ) : null}
      </AdventureCard>
    </li>
  );
}

export function SavedRoutesView({
  entries,
  online,
  failedCount = 0,
  onRetryFailed,
  retrying = false,
  ...actions
}: SavedRoutesViewProps) {
  if (entries.length === 0) return <SavedRoutesEmpty />;
  return (
    <div className="flex flex-col gap-4">
      {failedCount > 0 && onRetryFailed ? (
        <div data-testid="failed-reports" className="flex flex-col items-start gap-2 rounded-lg border-2 border-inkCharcoal bg-warmCream p-3">
          <p id="failed-reports-text" className="text-base font-semibold text-inkCharcoal">
            {failedCount} {failedCount === 1 ? 'report' : 'reports'} could not be sent.
          </p>
          <Button
            variant="secondary"
            loading={retrying}
            aria-describedby="failed-reports-text"
            onClick={onRetryFailed}
          >
            Retry failed reports
          </Button>
        </div>
      ) : null}
      {!online ? (
        <p role="status" data-testid="offline-notice" className="rounded-lg border-2 border-inkCharcoal bg-ghostPurple-tint p-3 text-base font-semibold">
          {OFFLINE_NOTICE}
        </p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-5 p-0" aria-label="Saved routes">
        {entries.map((entry) => (
          <SavedRouteCard key={entry.routeId} entry={entry} {...actions} />
        ))}
      </ul>
    </div>
  );
}
