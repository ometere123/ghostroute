// Publish queue (task 57.2, Requirements 27.3 to 27.5). The `publishQueue` object store (IndexedDB v3).
//
// One record per draft, keyed by draftId: { payload, idempotencyKey, queuedAt, status, result?, issues? }.
//   queued     waiting to be sent (replayed in queuedAt order by idb/syncManager.ts)
//   done       created (or found already created). Kept until the author has seen the notice.
//   blocked    422 from the server: the draft is kept and `issues` lists what blocks it
//   rejected   another 4xx: not retried automatically
//
// Queuing the same payload again keeps the same idempotency key; a changed payload gets a new one, because
// the API refuses a key reused with a different body.
import { CreateRouteRequestSchema, type CreateRouteRequest } from '@ghostroute/core';
import { newIdempotencyKey } from '../api/client';
import { guardStorage, openGhostRouteDb, type PublicationStatus, type StoredPublication } from './db';

export interface Publication {
  draftId: string;
  payload: CreateRouteRequest;
  idempotencyKey: string;
  queuedAt: string;
  status: PublicationStatus;
  result?: StoredPublication['result'];
  issues?: string[];
}

const STATUSES: readonly string[] = ['queued', 'done', 'blocked', 'rejected'];

function toPublication(raw: unknown): Publication | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['draftId'] !== 'string' || typeof r['idempotencyKey'] !== 'string') return null;
  if (typeof r['queuedAt'] !== 'string') return null;
  if (typeof r['status'] !== 'string' || !STATUSES.includes(r['status'])) return null;
  const payload = CreateRouteRequestSchema.safeParse(r['payload']);
  if (!payload.success) return null;
  return {
    draftId: r['draftId'],
    payload: payload.data,
    idempotencyKey: r['idempotencyKey'],
    queuedAt: r['queuedAt'],
    status: r['status'] as PublicationStatus,
    ...(r['result'] ? { result: r['result'] as NonNullable<StoredPublication['result']> } : {}),
    ...(Array.isArray(r['issues']) ? { issues: (r['issues'] as unknown[]).filter((x): x is string => typeof x === 'string') } : {}),
  };
}

/** Puts a gated draft in the queue. Same payload as an entry still queued: nothing changes (same key). */
export async function enqueuePublication(
  draftId: string,
  payload: CreateRouteRequest,
  now: () => Date = () => new Date(),
  newKey: () => string = newIdempotencyKey,
): Promise<Publication> {
  return guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('publishQueue', 'readwrite');
    const existing = toPublication(await tx.store.get(draftId));
    if (existing && existing.status === 'queued' && JSON.stringify(existing.payload) === JSON.stringify(payload)) {
      await tx.done;
      return existing;
    }
    const entry: Publication = {
      draftId,
      payload,
      idempotencyKey: newKey(),
      queuedAt: now().toISOString(),
      status: 'queued',
    };
    await tx.store.put(entry);
    await tx.done;
    return entry;
  });
}

/** All entries, oldest first (the replay order). Invalid records are skipped. */
export async function listPublications(): Promise<Publication[]> {
  const db = await openGhostRouteDb();
  const all: unknown[] = await db.getAll('publishQueue');
  return all
    .map(toPublication)
    .filter((p): p is Publication => p !== null)
    .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt) || a.draftId.localeCompare(b.draftId));
}

export async function getPublication(draftId: string): Promise<Publication | undefined> {
  const db = await openGhostRouteDb();
  return toPublication(await db.get('publishQueue', draftId)) ?? undefined;
}

/** Replaces an entry's status, result and issues. Does nothing if it was removed meanwhile. */
export async function updatePublication(
  draftId: string,
  patch: { status: PublicationStatus; result?: StoredPublication['result']; issues?: string[] },
): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('publishQueue', 'readwrite');
    const current = toPublication(await tx.store.get(draftId));
    if (current) {
      const { result: _r, issues: _i, ...base } = current;
      await tx.store.put({
        ...base,
        status: patch.status,
        ...(patch.result ? { result: patch.result } : {}),
        ...(patch.issues ? { issues: patch.issues } : {}),
      });
    }
    await tx.done;
  });
}

export async function removePublication(draftId: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.delete('publishQueue', draftId);
  });
}
