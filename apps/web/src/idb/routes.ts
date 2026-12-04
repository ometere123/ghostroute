// Saved route snapshots (IndexedDB `savedRoutes`, one record per route, keyed by routeId).
//
//   saveRoute(snapshot, { serverCheckedAt })   idempotent: the same route version saved twice is one entry
//   getRoute(routeId)                          one record or undefined (invalid records read as absent)
//   getAllRoutes()                             every valid record, newest save first
//   deleteRoute(routeId)                       removes the route, its journey and its queued reports in ONE transaction
//   updateServerStatus(routeId, status)        records what the server last said, without touching the snapshot
//
// What the server last said is stored next to the snapshot, never inside it:
//   serverVersion     the newest version number seen on the server
//   serverRevoked     true once the server reported the route revoked
//   serverCheckedAt   when the server was last asked (ISO 8601)
// The saved snapshot (and so the version an active journey follows) only changes when saveRoute is called
// with a new snapshot. Seeing a newer server version just sets `serverVersion`, so the page can show a
// "Route Updated" badge while the traveler finishes the version they started.
//
// Reads validate with the core SavedRouteSchema, then read the extra fields by hand. Records that fail
// validation are skipped. Write failures are thrown as StorageError.
import { ReportSchema, RouteSnapshotSchema, SavedRouteSchema } from '@ghostroute/core';
import type { RouteSnapshot, SavedRoute } from '@ghostroute/core';
import { guardStorage, keepValid, openGhostRouteDb, type StoredSavedRoute } from './db';

/** A saved route as stored: the core SavedRoute, its key, and what the server last said. */
export interface SavedRouteRecord extends StoredSavedRoute {
  /** Newest version number the server reported. Never rewrites `snapshot`. */
  serverVersion?: number | undefined;
  /** True once the server reported the route revoked. */
  serverRevoked?: boolean | undefined;
  /** ISO 8601 time of the last successful check with the server. */
  serverCheckedAt?: string | undefined;
}

export interface SaveRouteOptions {
  /** When the snapshot was fetched from the server (ISO 8601). Passed in, never read from the clock here. */
  serverCheckedAt: string;
}

export interface ServerStatus {
  serverVersion: number;
  revoked: boolean;
  /** ISO 8601 time of this check. */
  checkedAt: string;
}

const isoDate = ReportSchema.shape.createdAt;

/**
 * Parses a stored record. If only the optional `routedPath` is corrupted, the geometry is dropped and the
 * route still loads (the map falls back to connectors). Any other failure reads as absent.
 */
function parseSaved(raw: unknown): SavedRoute | null {
  const first = SavedRouteSchema.safeParse(raw);
  if (first.success) return first.data;
  if (typeof raw !== 'object' || raw === null) return null;
  const snap = (raw as Record<string, unknown>)['snapshot'];
  if (typeof snap !== 'object' || snap === null || !('routedPath' in snap)) return null;
  const { routedPath: _dropped, ...rest } = snap as Record<string, unknown>;
  const retry = SavedRouteSchema.safeParse({ ...(raw as Record<string, unknown>), snapshot: rest });
  return retry.success ? retry.data : null;
}

function parseRecord(raw: unknown): SavedRouteRecord | null {
  const base = { success: true as const, data: parseSaved(raw) };
  if (base.data === null) return null;
  const extra = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const serverVersion = extra['serverVersion'];
  const serverRevoked = extra['serverRevoked'];
  const serverCheckedAt = isoDate.safeParse(extra['serverCheckedAt']);
  const data = base.data;
  return {
    ...data,
    routeId: data.snapshot.id,
    ...(typeof serverVersion === 'number' && Number.isInteger(serverVersion) && serverVersion >= 1
      ? { serverVersion }
      : {}),
    ...(typeof serverRevoked === 'boolean' ? { serverRevoked } : {}),
    ...(serverCheckedAt.success ? { serverCheckedAt: serverCheckedAt.data } : {}),
  };
}

/**
 * Saves a route snapshot for offline use. Idempotent: the key is the routeId, so saving the same version
 * again keeps one entry and the original `savedAt`. Saving a different version replaces the snapshot.
 * Throws if `snapshot` is not a valid route snapshot, or StorageError if the write fails.
 */
export async function saveRoute(snapshot: RouteSnapshot, options: SaveRouteOptions): Promise<SavedRouteRecord> {
  const valid = RouteSnapshotSchema.parse(snapshot);
  const checkedAt = isoDate.parse(options.serverCheckedAt);
  return guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('savedRoutes', 'readwrite');
    const existing = parseRecord(await tx.store.get(valid.id));
    const saved: SavedRoute = {
      snapshot: valid,
      savedAt: existing !== null && existing.snapshot.version === valid.version ? existing.savedAt : checkedAt,
      syncStatus: 'SYNCED',
    };
    const record: SavedRouteRecord = {
      ...saved,
      routeId: valid.id,
      serverVersion: valid.version,
      serverRevoked: valid.status === 'REVOKED',
      serverCheckedAt: checkedAt,
    };
    await tx.store.put(record);
    await tx.done;
    return record;
  });
}

/** The saved route, or undefined when it is absent or the stored record is invalid. */
export async function getRoute(routeId: string): Promise<SavedRouteRecord | undefined> {
  const db = await openGhostRouteDb();
  const raw: unknown = await db.get('savedRoutes', routeId);
  if (raw === undefined) return undefined;
  return parseRecord(raw) ?? undefined;
}

/** Every valid saved route, most recently saved first. */
export async function getAllRoutes(): Promise<SavedRouteRecord[]> {
  const db = await openGhostRouteDb();
  const raw: unknown[] = await db.getAll('savedRoutes');
  return keepValid(raw, parseRecord).sort((a, b) =>
    a.savedAt !== b.savedAt ? (a.savedAt < b.savedAt ? 1 : -1) : a.snapshot.name.localeCompare(b.snapshot.name),
  );
}

/**
 * Deletes a route together with its journey, its recipient credential and every queued report for it. All four stores change in
 * one transaction, so a failure leaves all of it in place. Deleting an absent route is not an error.
 */
export async function deleteRoute(routeId: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction(['savedRoutes', 'journeyProgress', 'pendingReports', 'recipientCredentials'], 'readwrite');
    const reportKeys = await tx.objectStore('pendingReports').index('byRouteId').getAllKeys(routeId);
    await Promise.all([
      tx.objectStore('savedRoutes').delete(routeId),
      tx.objectStore('journeyProgress').delete(routeId),
      tx.objectStore('recipientCredentials').delete(routeId),
      ...reportKeys.map((key) => tx.objectStore('pendingReports').delete(key)),
    ]);
    await tx.done;
  });
}

/**
 * Records what the server said about a saved route. Only `serverVersion`, `serverRevoked` and
 * `serverCheckedAt` change; the saved snapshot, and so the version an active journey follows, stays as it
 * is. Returns the updated record, or undefined when the route is not saved on this device.
 */
export async function updateServerStatus(routeId: string, status: ServerStatus): Promise<SavedRouteRecord | undefined> {
  const checkedAt = isoDate.parse(status.checkedAt);
  if (!Number.isInteger(status.serverVersion) || status.serverVersion < 1) {
    throw new RangeError('serverVersion must be a positive integer.');
  }
  return guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('savedRoutes', 'readwrite');
    const existing = parseRecord(await tx.store.get(routeId));
    if (!existing) {
      await tx.done;
      return undefined;
    }
    const next: SavedRouteRecord = {
      ...existing,
      serverVersion: status.serverVersion,
      serverRevoked: status.revoked,
      serverCheckedAt: checkedAt,
    };
    await tx.store.put(next);
    await tx.done;
    return next;
  });
}
