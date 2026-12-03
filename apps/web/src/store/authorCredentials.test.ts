import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CREDENTIALS_DB_NAME,
  CREDENTIALS_STORE,
  closeCredentialsDb,
  deleteAuthorCredential,
  getAuthorCredential,
  listAuthorCredentials,
  saveAuthorCredential,
  type AuthorCredential,
} from './authorCredentials';
import { openDB } from 'idb';

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'Abc_def-'.repeat(5) + 'xyz';

const cred = (routeId: string, createdAt: string): AuthorCredential => ({
  routeId,
  authorToken: TOKEN,
  shareUrl: `https://example.test/route/${routeId}?token=${TOKEN}`,
  routeName: 'Synthetic route',
  version: 1,
  createdAt,
});

afterEach(async () => {
  for (const c of await listAuthorCredentials()) await deleteAuthorCredential(c.routeId);
  vi.restoreAllMocks();
});

describe('authorCredentials', () => {
  it('saves and reads back a credential by route id', async () => {
    await saveAuthorCredential(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    expect(await getAuthorCredential(ID_1)).toEqual(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    expect(await getAuthorCredential(ID_2)).toBeUndefined();
  });

  it('keeps one record per route: saving twice replaces it', async () => {
    await saveAuthorCredential(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    await saveAuthorCredential({ ...cred(ID_1, '2026-01-02T00:00:00.000Z'), version: 2 });
    const all = await listAuthorCredentials();
    expect(all).toHaveLength(1);
    expect(all[0]?.version).toBe(2);
  });

  it('lists newest first and deletes by route id', async () => {
    await saveAuthorCredential(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    await saveAuthorCredential(cred(ID_2, '2026-02-01T00:00:00.000Z'));
    expect((await listAuthorCredentials()).map((c) => c.routeId)).toEqual([ID_2, ID_1]);
    await deleteAuthorCredential(ID_2);
    expect((await listAuthorCredentials()).map((c) => c.routeId)).toEqual([ID_1]);
  });

  it('refuses an incomplete credential and ignores malformed stored records', async () => {
    await expect(saveAuthorCredential({ ...cred(ID_1, '2026-01-01T00:00:00.000Z'), authorToken: '' })).rejects.toThrow();
    await saveAuthorCredential(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    await closeCredentialsDb();
    const raw = await openDB(CREDENTIALS_DB_NAME);
    await raw.put(CREDENTIALS_STORE, { routeId: ID_2, junk: true });
    raw.close();
    expect((await listAuthorCredentials()).map((c) => c.routeId)).toEqual([ID_1]);
    expect(await getAuthorCredential(ID_2)).toBeUndefined();
    await closeCredentialsDb();
    const cleanup = await openDB(CREDENTIALS_DB_NAME);
    await cleanup.delete(CREDENTIALS_STORE, ID_2);
    cleanup.close();
  });

  it('never logs the token', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m));
    await saveAuthorCredential(cred(ID_1, '2026-01-01T00:00:00.000Z'));
    await getAuthorCredential(ID_1);
    await listAuthorCredentials();
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});
