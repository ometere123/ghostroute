// Pure view model for the saved routes list (Requirements 15.1 to 15.3, 16.1). No I/O, no clock: the time
// and connectivity come in as arguments.
import type { StoredJourney } from '../../idb/db';
import type { SavedRouteRecord } from '../../idb/routes';

/** A saved route counts as "not checked recently" when its last server check is older than this. */
export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export type SyncLabel = 'Synced' | 'Pending Sync' | 'Offline';
export type JourneyLabel = 'Not Started' | 'In Progress' | 'Completed';

export interface SavedRouteEntry {
  routeId: string;
  name: string;
  /** Version saved on this device (the one a journey follows). */
  localVersion: number;
  /** Newest version the server reported, when known. */
  serverVersion: number | undefined;
  /** The server reported a newer version than the saved one. */
  updateAvailable: boolean;
  /** The author revoked this route. Navigation actions are disabled. */
  revoked: boolean;
  syncLabel: SyncLabel;
  journeyLabel: JourneyLabel;
  /** ISO 8601 time the saved copy was last checked against the server (or saved, if never re-checked). */
  lastSyncedAt: string;
  /** Last check is older than STALE_AFTER_MS, or its time cannot be read. */
  notCheckedRecently: boolean;
  pendingReportCount: number;
}

export interface BuildEntryInput {
  record: SavedRouteRecord;
  journey: StoredJourney | undefined;
  /** Reports queued on this device that the server has not accepted yet. */
  pendingReportCount: number;
  online: boolean;
  now: Date;
  staleAfterMs?: number;
}

export function isRevoked(record: SavedRouteRecord): boolean {
  return record.serverRevoked === true || record.snapshot.status === 'REVOKED';
}

export function journeyLabelOf(journey: StoredJourney | undefined): JourneyLabel {
  if (!journey) return 'Not Started';
  return journey.status === 'COMPLETED' ? 'Completed' : 'In Progress';
}

export function syncLabelOf(pendingReportCount: number, online: boolean): SyncLabel {
  if (pendingReportCount > 0) return 'Pending Sync';
  return online ? 'Synced' : 'Offline';
}

export function buildSavedRouteEntry(input: BuildEntryInput): SavedRouteEntry {
  const { record, journey, pendingReportCount, online, now } = input;
  const localVersion = record.snapshot.version;
  const lastSyncedAt = record.serverCheckedAt ?? record.savedAt;
  const checkedMs = Date.parse(lastSyncedAt);
  return {
    routeId: record.snapshot.id,
    name: record.snapshot.name,
    localVersion,
    serverVersion: record.serverVersion,
    updateAvailable: record.serverVersion !== undefined && record.serverVersion > localVersion,
    revoked: isRevoked(record),
    syncLabel: syncLabelOf(pendingReportCount, online),
    journeyLabel: journeyLabelOf(journey),
    lastSyncedAt,
    notCheckedRecently:
      Number.isNaN(checkedMs) || now.getTime() - checkedMs > (input.staleAfterMs ?? STALE_AFTER_MS),
    pendingReportCount,
  };
}
