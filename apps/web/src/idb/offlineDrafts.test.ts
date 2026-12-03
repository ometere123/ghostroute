// Tasks 57.1 and 57.2: IndexedDB v3 (drafts, publishQueue) and queued publication replay.
// **Validates: Requirements 27.1, 27.2, 27.3, 27.4, 27.5**
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import type { CreateRouteRequest, CreateRouteResponse } from '@ghostroute/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, NetworkError } from '../api/client';
import { getAuthorCredential } from '../store/authorCredentials';
import { initialDraftState, type DraftState } from '../store/draftStore';
import { DB_NAME, DB_VERSION, __resetDbForTests, __wipeDbForTests } from './db';
import { deleteDraft, listDrafts, loadDraft, saveDraft, setDraftStatus } from './drafts';
import { enqueuePublication, getPublication, listPublications } from './publishQueue';
import { getRecipientCredential, saveRecipientCredential } from './recipientCredentials';
import { __resetSyncStateForTests, getSyncStatus, refreshSyncCounts, syncPublications, type SyncApi } from './syncManager';
import { uuid } from './syncManager.testkit';

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
});
afterEach(async () => {
  await __wipeDbForTests();
});

const request = (name: string): CreateRouteRequest => ({
  name,
  checkpoints: [
    { id: uuid(1), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(2), description: 'blue gate' }] },
    { id: uuid(3), instruction: 'Stop at the kiosk', landmarkCues: [{ id: uuid(4), description: 'kiosk' }] },
  ],
});
const stateFor = (name: string): DraftState => ({ ...initialDraftState, text: 'Start at the blue gate.', routeName: name });
const response = (n: number): CreateRouteResponse =>
  ({ routeId: uuid(500 + n), version: 1, token: 'A'.repeat(43), shareUrl: `https://example.test/route/${uuid(500 + n)}?token=${'R'.repeat(43)}` }) as CreateRouteResponse;

function deps(createRoute: NonNullable<SyncApi['createRoute']>, online = () => true) {
  const api: SyncApi = {
    createRoute,
    createReport: async () => ({}),
    getRoute: async () => {
      throw new NetworkError('unreachable', 'x');
    },
  };
  return { api, now: () => new Date('2026-03-05T12:00:00.000Z'), sleep: async () => {}, isOnline: online };
}

describe('IndexedDB v3', () => {
  it('upgrades a v2 database and keeps every existing record', async () => {
    await __resetDbForTests();
    const v2 = await openDB(DB_NAME, 2, {
      upgrade(db) {
        db.createObjectStore('savedRoutes', { keyPath: 'routeId' });
        db.createObjectStore('journeyProgress', { keyPath: 'routeId' });
        db.createObjectStore('pendingReports', { keyPath: 'id' }).createIndex('byRouteId', 'routeId');
        db.createObjectStore('recipientCredentials', { keyPath: 'routeId' });
      },
    });
    await v2.put('recipientCredentials', { routeId: uuid(9), token: 'T'.repeat(43), savedAt: '2026-01-01T00:00:00.000Z' });
    v2.close();

    await saveDraft(uuid(70), stateFor('After upgrade'));
    const db = await openDB(DB_NAME);
    expect(db.version).toBe(DB_VERSION);
    expect([...db.objectStoreNames]).toEqual(expect.arrayContaining(['drafts', 'publishQueue', 'recipientCredentials']));
    db.close();
    await __resetDbForTests();
    expect((await getRecipientCredential(uuid(9)))?.token).toBe('T'.repeat(43));
    expect((await listDrafts()).map((d) => d.id)).toEqual([uuid(70)]);
  });
});

describe('drafts', () => {
  it('saves, lists several newest first, resumes and deletes', async () => {
    await saveDraft(uuid(1), stateFor('First'), () => new Date('2026-03-01T10:00:00.000Z'));
    await saveDraft(uuid(2), stateFor('Second'), () => new Date('2026-03-02T10:00:00.000Z'));
    expect((await listDrafts()).map((d) => d.state.routeName)).toEqual(['Second', 'First']);
    expect((await loadDraft(uuid(1)))?.state.text).toBe('Start at the blue gate.');
    await deleteDraft(uuid(1));
    expect((await listDrafts()).map((d) => d.id)).toEqual([uuid(2)]);
  });

  it('an autosave keeps a queued status, and published drafts are hidden', async () => {
    await saveDraft(uuid(1), stateFor('A'), undefined, 'queued');
    await saveDraft(uuid(1), stateFor('A edited'));
    expect((await loadDraft(uuid(1)))?.status).toBe('queued');
    await setDraftStatus(uuid(1), 'published');
    expect(await listDrafts()).toEqual([]);
  });

  it('skips a record that is not a valid draft', async () => {
    await saveDraft(uuid(1), stateFor('Good'));
    const raw = await openDB(DB_NAME);
    await raw.put('drafts', { id: uuid(2), updatedAt: 'x', status: 'editing', data: { version: 1, text: 5 } });
    raw.close();
    await __resetDbForTests();
    expect((await listDrafts()).map((d) => d.id)).toEqual([uuid(1)]);
  });
});

describe('publish queue replay', () => {
  it('replays in order with the same idempotency key, saves the author token and marks the draft published', async () => {
    await saveDraft(uuid(1), stateFor('One'), undefined, 'queued');
    await saveDraft(uuid(2), stateFor('Two'), undefined, 'queued');
    await enqueuePublication(uuid(1), request('One'), () => new Date('2026-03-01T10:00:00.000Z'), () => 'key-one-0001');
    await enqueuePublication(uuid(2), request('Two'), () => new Date('2026-03-01T10:01:00.000Z'), () => 'key-two-0002');
    const seen: string[] = [];
    let n = 0;
    const res = await syncPublications(
      deps(async (req, key) => {
        seen.push(`${req.name}:${key}`);
        n += 1;
        return response(n);
      }),
    );
    expect(seen).toEqual(['One:key-one-0001', 'Two:key-two-0002']);
    expect(res.published).toBe(2);
    expect((await getAuthorCredential(uuid(501)))?.authorToken).toBe('A'.repeat(43));
    expect((await listDrafts()).length).toBe(0);
    expect((await getPublication(uuid(1)))?.status).toBe('done');
    expect((await getPublication(uuid(1)))?.result?.authorToken).toBe('A'.repeat(43));
  });

  it('a 409 on replay marks it done without a second route and explains it', async () => {
    await saveDraft(uuid(1), stateFor('One'), undefined, 'queued');
    await enqueuePublication(uuid(1), request('One'));
    const res = await syncPublications(
      deps(async () => {
        throw new ApiError(409, 'CONFLICT', `This request was already completed (route ${uuid(777)}, version 1).`);
      }),
    );
    expect(res.alreadyCreated).toBe(1);
    const entry = await getPublication(uuid(1));
    expect(entry?.status).toBe('done');
    expect(entry?.result?.duplicate).toBe(true);
    expect(entry?.result?.routeId).toBe(uuid(777));
    expect(entry?.result?.authorToken).toBeUndefined();
  });

  it('a 422 keeps the draft, stores the server reasons and is never retried', async () => {
    await saveDraft(uuid(1), stateFor('One'), undefined, 'queued');
    await enqueuePublication(uuid(1), request('One'));
    let calls = 0;
    const d = deps(async () => {
      calls += 1;
      throw new ApiError(422, 'VALIDATION_ERROR', 'Request validation failed.', [{ field: 'checkpoints', message: 'Needs at least 2 checkpoints.' }]);
    });
    expect((await syncPublications(d)).blocked).toBe(1);
    await syncPublications(d);
    await syncPublications(d);
    expect(calls).toBe(1);
    const entry = await getPublication(uuid(1));
    expect(entry?.status).toBe('blocked');
    expect(entry?.issues).toEqual(['Needs at least 2 checkpoints.']);
    expect((await loadDraft(uuid(1)))?.status).toBe('editing');
  });

  it('keeps everything queued, in order, after a network error or a 5xx, then succeeds later', async () => {
    await enqueuePublication(uuid(1), request('One'), () => new Date('2026-03-01T10:00:00.000Z'));
    await enqueuePublication(uuid(2), request('Two'), () => new Date('2026-03-01T10:01:00.000Z'));
    const names: string[] = [];
    let fail = true;
    const d = deps(async (req) => {
      names.push(req.name);
      if (fail) throw new ApiError(503, 'INTERNAL_ERROR', 'down');
      return response(names.length);
    });
    expect((await syncPublications(d)).deferred).toBe(2);
    expect(names).toEqual(['One']);
    expect((await listPublications()).every((p) => p.status === 'queued')).toBe(true);
    fail = false;
    expect((await syncPublications(d)).published).toBe(2);
    expect(names).toEqual(['One', 'One', 'Two']);
    await refreshSyncCounts();
    expect(getSyncStatus().queuedPublications).toBe(0);
    expect(getSyncStatus().publicationNotices).toBe(2);
  });

  it('sends nothing while offline', async () => {
    await enqueuePublication(uuid(1), request('One'));
    let calls = 0;
    await syncPublications(deps(async () => { calls += 1; return response(1); }, () => false));
    expect(calls).toBe(0);
  });

  it('queuing the same payload keeps the key; a changed payload gets a new one', async () => {
    let k = 0;
    const key = () => `key-${(k += 1).toString().padStart(8, '0')}`;
    const a = await enqueuePublication(uuid(1), request('One'), undefined, key);
    const same = await enqueuePublication(uuid(1), request('One'), undefined, key);
    const changed = await enqueuePublication(uuid(1), request('One renamed'), undefined, key);
    expect(same.idempotencyKey).toBe(a.idempotencyKey);
    expect(changed.idempotencyKey).not.toBe(a.idempotencyKey);
  });

  it('does not touch recipient credentials', async () => {
    await saveRecipientCredential(uuid(9), 'T'.repeat(43), '2026-01-01T00:00:00.000Z');
    await enqueuePublication(uuid(1), request('One'));
    await syncPublications(deps(async () => response(1)));
    expect((await getRecipientCredential(uuid(9)))?.token).toBe('T'.repeat(43));
  });
});
