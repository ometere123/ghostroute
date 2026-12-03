// IndexedDB access layer (the `idb` library). Shared contract for idb/routes.ts, idb/journeys.ts and
// idb/pendingReports.ts.
//
//   DB_NAME = 'ghostroute', DB_VERSION = 3
//   (v2 added `recipientCredentials`; v3 added `drafts` and `publishQueue`; upgrades keep every older record)
//   drafts           keyPath 'id'        value: StoredDraft (see idb/drafts.ts)
//   publishQueue     keyPath 'draftId'   value: StoredPublication (see idb/publishQueue.ts)
//   recipientCredentials keyPath 'routeId' value: {routeId, token, savedAt}, see idb/recipientCredentials.ts
//   savedRoutes      keyPath 'routeId'   value: SavedRoute (core SavedRouteSchema) plus the top-level `routeId` key
//   journeyProgress  keyPath 'routeId'   value: StoredJourney (core JourneySchema plus optional `navStatus`)
//   pendingReports   keyPath 'id'        value: StoredPendingReport (core PendingReportSchema plus id, routeId,
//                                        idempotencyKey, syncedAt); index 'byRouteId' on 'routeId'
//
// Reads are always validated with the Zod schema. Records that fail validation are skipped, never thrown.
// Write failures (quota, storage unavailable) are wrapped in StorageError so callers can show a message
// without blocking navigation.
import {
  JourneySchema,
  NavigationStateSchema,
  PendingReportSchema,
  ReportSchema,
} from '@ghostroute/core';
import type { Journey, NavigationState, PendingReport, SavedRoute } from '@ghostroute/core';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export const DB_NAME = 'ghostroute';
export const DB_VERSION = 3;

/** The RECIPIENT capability for one saved route, kept on this device so queued reports can sync after a reload. */
export interface StoredRecipientCredential {
  routeId: string;
  /** Plaintext RECIPIENT token. Never log it, put it in a URL, or copy it to localStorage. */
  token: string;
  /** ISO 8601 time the credential was stored. */
  savedAt: string;
}

/** A saved snapshot as stored: SavedRoute plus its top-level key. */
export type StoredSavedRoute = SavedRoute & { routeId: string };

/**
 * A Journey plus the navigation status. Journey.status only has IN_PROGRESS and COMPLETED, so the finer
 * state machine status (ACTIVE, CHECKPOINT_CONFIRMED, UNCERTAIN) is kept in `navStatus` for exact resume.
 */
export const StoredJourneySchema = JourneySchema.extend({
  navStatus: NavigationStateSchema.shape.status.optional(),
});
export type StoredJourney = Journey & { navStatus?: NavigationState['status'] | undefined };

/** A queued report. `id` equals `report.id`; `idempotencyKey` is reused for every send attempt. */
export const StoredPendingReportSchema = PendingReportSchema.extend({
  id: ReportSchema.shape.id,
  routeId: ReportSchema.shape.routeId,
  idempotencyKey: ReportSchema.shape.id,
  /** Set once the API accepted the report. The record is kept so the checkpoint still shows as reported. */
  syncedAt: ReportSchema.shape.createdAt.optional(),
  /** Why a FAILED report was given up on (set by the sync manager). Never contains a token. */
  // Reuses the core optional-string schema (web has no direct zod dependency). Values are FailureReason codes.
  failureReason: ReportSchema.shape.note,
});
export type StoredPendingReport = PendingReport & {
  id: string;
  routeId: string;
  idempotencyKey: string;
  syncedAt?: string | undefined;
  /** 'RETRIES_EXHAUSTED' | 'FORBIDDEN' | 'REJECTED' */
  failureReason?: string | undefined;
};

/** An authoring draft kept on this device. data is a SerializedDraft (store/draftStore.ts). */
export interface StoredDraft {
  id: string;
  /** ISO 8601 time of the last autosave. */
  updatedAt: string;
  /** 'editing' while being worked on, 'queued' while waiting to publish, 'published' once done (kept, hidden). */
  status: 'editing' | 'queued' | 'published';
  data: unknown;
}

/** Why a queued publication needs the author's attention, or that it is waiting / finished. */
export type PublicationStatus = 'queued' | 'done' | 'blocked' | 'rejected';

/** A gated draft waiting to be published. The same idempotencyKey is sent on every replay. */
export interface StoredPublication {
  draftId: string;
  /** The exact POST /api/routes body, validated with CreateRouteRequestSchema on read. */
  payload: unknown;
  idempotencyKey: string;
  queuedAt: string;
  status: PublicationStatus;
  /** done: the created route. authorToken is present until the author has seen it once. */
  result?: { routeId: string; version: number; shareUrl: string; routeName: string; createdAt: string; authorToken?: string; duplicate?: boolean };
  /** blocked / rejected: the server's reasons (never contains a token). */
  issues?: string[];
}

export interface GhostRouteDB extends DBSchema {
  savedRoutes: { key: string; value: StoredSavedRoute };
  journeyProgress: { key: string; value: StoredJourney };
  pendingReports: { key: string; value: StoredPendingReport; indexes: { byRouteId: string } };
  recipientCredentials: { key: string; value: StoredRecipientCredential };
  drafts: { key: string; value: StoredDraft };
  publishQueue: { key: string; value: StoredPublication };
}

export type StorageErrorKind = 'quota' | 'unavailable' | 'unknown';

/** A write (or open) failed. `kind` is 'quota' when the browser says storage is full. */
export class StorageError extends Error {
  readonly kind: StorageErrorKind;
  override readonly cause: unknown;

  constructor(kind: StorageErrorKind, message: string, cause?: unknown) {
    super(message);
    this.name = 'StorageError';
    this.kind = kind;
    this.cause = cause;
  }
}

export const isStorageError = (e: unknown): e is StorageError => e instanceof StorageError;

export function toStorageError(e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  if (name === 'QuotaExceededError') {
    return new StorageError('quota', 'This device is out of storage space.', e);
  }
  if (name === 'InvalidStateError' || name === 'SecurityError' || name === 'NotFoundError' || name === 'UnknownError') {
    return new StorageError('unavailable', 'Storage on this device is not available.', e);
  }
  return new StorageError('unknown', 'Could not save to this device.', e);
}

/** Runs a write and converts any failure into a StorageError. */
export async function guardStorage<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw toStorageError(e);
  }
}

let dbPromise: Promise<IDBPDatabase<GhostRouteDB>> | null = null;

/** Opens (once) the ghostroute database. The promise is cached; a failed open is not cached. */
export function openGhostRouteDb(): Promise<IDBPDatabase<GhostRouteDB>> {
  if (dbPromise) return dbPromise;
  const opening = openDB<GhostRouteDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('savedRoutes')) {
        db.createObjectStore('savedRoutes', { keyPath: 'routeId' });
      }
      if (!db.objectStoreNames.contains('journeyProgress')) {
        db.createObjectStore('journeyProgress', { keyPath: 'routeId' });
      }
      if (!db.objectStoreNames.contains('pendingReports')) {
        const store = db.createObjectStore('pendingReports', { keyPath: 'id' });
        store.createIndex('byRouteId', 'routeId');
      }
      // v2: device-local recipient credentials. Created only if missing, so v1 data is never touched.
      if (!db.objectStoreNames.contains('recipientCredentials')) {
        db.createObjectStore('recipientCredentials', { keyPath: 'routeId' });
      }
      // v3: offline drafts and the publish queue. Created only if missing, so older data is never touched.
      if (!db.objectStoreNames.contains('drafts')) {
        db.createObjectStore('drafts', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('publishQueue')) {
        db.createObjectStore('publishQueue', { keyPath: 'draftId' });
      }
    },
    terminated() {
      dbPromise = null;
    },
  }).then(
    (db) => {
      // Another tab upgrading or the browser evicting the DB closes this handle; reopen on next use.
      db.addEventListener('close', () => {
        if (dbPromise === opening) dbPromise = null;
      });
      return db;
    },
    (e: unknown) => {
      if (dbPromise === opening) dbPromise = null;
      throw new StorageError('unavailable', 'Storage on this device is not available.', e);
    },
  );
  dbPromise = opening;
  return opening;
}

/**
 * Tests only. Closes the cached connection and forgets it, so the next openGhostRouteDb() makes a fresh
 * connection. Data is kept (use __wipeDbForTests to delete it).
 */
export async function __resetDbForTests(): Promise<void> {
  const current = dbPromise;
  dbPromise = null;
  if (!current) return;
  try {
    (await current).close();
  } catch {
    /* the open had failed; nothing to close */
  }
}

/** Tests only. Closes the connection and deletes the whole database. */
export async function __wipeDbForTests(): Promise<void> {
  await __resetDbForTests();
  const { deleteDB } = await import('idb');
  await deleteDB(DB_NAME);
}

/** Validated read helper: keeps records that pass `parse`, skips the rest. */
export function keepValid<T>(records: readonly unknown[], parse: (r: unknown) => T | null): T[] {
  const out: T[] = [];
  for (const r of records) {
    const parsed = parse(r);
    if (parsed !== null) out.push(parsed);
  }
  return out;
}
