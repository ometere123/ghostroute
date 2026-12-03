import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetDbForTests, __wipeDbForTests, DB_NAME, DB_VERSION, openGhostRouteDb } from './db';
import { deleteRecipientCredential, getRecipientCredential, saveRecipientCredential } from './recipientCredentials';

const ROUTE_A = '11111111-1111-4111-8111-111111111111';
const ROUTE_B = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'T'.repeat(43);
const T0 = '2026-03-01T10:00:00.000Z';

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  await __wipeDbForTests();
  vi.restoreAllMocks();
});

describe('recipientCredentials', () => {
  it('saves, reads, replaces and deletes one credential per route', async () => {
    await saveRecipientCredential(ROUTE_A, TOKEN, T0);
    expect(await getRecipientCredential(ROUTE_A)).toEqual({ routeId: ROUTE_A, token: TOKEN, savedAt: T0 });
    await saveRecipientCredential(ROUTE_A, 'N'.repeat(43), T0);
    expect((await getRecipientCredential(ROUTE_A))?.token).toBe('N'.repeat(43));
    await deleteRecipientCredential(ROUTE_A);
    expect(await getRecipientCredential(ROUTE_A)).toBeUndefined();
    await expect(deleteRecipientCredential(ROUTE_B)).resolves.toBeUndefined();
  });

  it('persists across a fresh database connection (a reload)', async () => {
    await saveRecipientCredential(ROUTE_A, TOKEN, T0);
    await __resetDbForTests(); // closes the cached connection; the next call opens a new one
    expect(await getRecipientCredential(ROUTE_A)).toEqual({ routeId: ROUTE_A, token: TOKEN, savedAt: T0 });
  });

  it('rejects an empty route id or token and ignores malformed stored records', async () => {
    await expect(saveRecipientCredential('', TOKEN, T0)).rejects.toThrow(TypeError);
    await expect(saveRecipientCredential(ROUTE_A, '', T0)).rejects.toThrow(TypeError);
    const db = await openGhostRouteDb();
    await db.put('recipientCredentials', { routeId: ROUTE_B, junk: true } as never);
    expect(await getRecipientCredential(ROUTE_B)).toBeUndefined();
  });

  it('never logs the token', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await saveRecipientCredential(ROUTE_A, TOKEN, T0);
    await getRecipientCredential(ROUTE_A);
    await deleteRecipientCredential(ROUTE_A);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});

describe('database upgrade v1 -> v2', () => {
  it('adds recipientCredentials and keeps every v1 record', async () => {
    // Build a genuine v1 database by hand.
    const v1 = await openDB(DB_NAME, 1, {
      upgrade(db) {
        db.createObjectStore('savedRoutes', { keyPath: 'routeId' });
        db.createObjectStore('journeyProgress', { keyPath: 'routeId' });
        db.createObjectStore('pendingReports', { keyPath: 'id' }).createIndex('byRouteId', 'routeId');
      },
    });
    await v1.put('savedRoutes', { routeId: ROUTE_A, marker: 'saved' });
    await v1.put('journeyProgress', { routeId: ROUTE_A, marker: 'journey' });
    await v1.put('pendingReports', { id: ROUTE_B, routeId: ROUTE_A, marker: 'report' });
    v1.close();

    expect(DB_VERSION).toBe(3);
    const db = await openGhostRouteDb();
    expect(db.version).toBe(3);
    expect([...db.objectStoreNames].sort()).toEqual(['drafts', 'journeyProgress', 'pendingReports', 'publishQueue', 'recipientCredentials', 'savedRoutes']);
    expect(await db.get('savedRoutes', ROUTE_A)).toMatchObject({ marker: 'saved' });
    expect(await db.get('journeyProgress', ROUTE_A)).toMatchObject({ marker: 'journey' });
    expect(await db.getAllFromIndex('pendingReports', 'byRouteId', ROUTE_A)).toHaveLength(1);
    await saveRecipientCredential(ROUTE_A, TOKEN, T0);
    expect((await getRecipientCredential(ROUTE_A))?.token).toBe(TOKEN);
  });
});
