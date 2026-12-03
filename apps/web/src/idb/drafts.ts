// Offline authoring drafts (task 57.1, Requirement 27.1, 27.2). Stored in the `drafts` object store (IndexedDB v3).
//
//   saveDraft(id, state, now?)      write the serialized draft (store/draftStore.ts serializeDraftState)
//   listDrafts()                    drafts that are not published, newest first. Invalid records are skipped.
//   loadDraft(id)                   { id, updatedAt, status, state } or undefined
//   deleteDraft(id)
//   setDraftStatus(id, status)      'editing' | 'queued' | 'published'
//
// Everything works with no network. Reads re-validate the draft with core RouteDraftSchema (hydrateDraftState).
import type { DraftState } from '../store/draftStore';
import { hydrateDraftState, serializeDraftState } from '../store/draftStore';
import { guardStorage, openGhostRouteDb, type StoredDraft } from './db';

export interface DraftRecord {
  id: string;
  updatedAt: string;
  status: StoredDraft['status'];
  state: DraftState;
}

const STATUSES: readonly string[] = ['editing', 'queued', 'published'];

function toRecord(raw: unknown): DraftRecord | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r['id'] !== 'string' || typeof r['updatedAt'] !== 'string') return null;
  if (typeof r['status'] !== 'string' || !STATUSES.includes(r['status'])) return null;
  const state = hydrateDraftState(r['data']);
  if (!state) return null;
  return { id: r['id'], updatedAt: r['updatedAt'], status: r['status'] as StoredDraft['status'], state };
}

export async function saveDraft(
  id: string,
  state: DraftState,
  now: () => Date = () => new Date(),
  status?: StoredDraft['status'],
): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('drafts', 'readwrite');
    // Keep the existing status unless one is given, so an autosave cannot turn a queued draft back into "editing".
    const existing = toRecord(await tx.store.get(id));
    await tx.store.put({
      id,
      updatedAt: now().toISOString(),
      status: status ?? existing?.status ?? 'editing',
      data: serializeDraftState(state),
    });
    await tx.done;
  });
}

export async function loadDraft(id: string): Promise<DraftRecord | undefined> {
  const db = await openGhostRouteDb();
  return toRecord(await db.get('drafts', id)) ?? undefined;
}

/** Drafts the author can still work on or is waiting on, newest first. Published drafts are hidden. */
export async function listDrafts(): Promise<DraftRecord[]> {
  const db = await openGhostRouteDb();
  const all: unknown[] = await db.getAll('drafts');
  return all
    .map(toRecord)
    .filter((r): r is DraftRecord => r !== null && r.status !== 'published')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function deleteDraft(id: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.delete('drafts', id);
  });
}

/** Changes only the status. Does nothing if the draft is gone. */
export async function setDraftStatus(id: string, status: StoredDraft['status']): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    const tx = db.transaction('drafts', 'readwrite');
    const raw = (await tx.store.get(id)) as StoredDraft | undefined;
    if (raw) await tx.store.put({ ...raw, status });
    await tx.done;
  });
}
