// Author-secret publish recovery (geo-discovery task 3.2, Requirement 11). Real API, real web code, fake IndexedDB.
// **Validates: Requirements 11.1, 11.5, 11.6**
//
//  1. The first response is lost after the server committed. A retry with the same key and hash recovers the same
//     route, and the Author_Secret works as the author token.
//  2. Browser reload: the stores are reopened with fresh module state and a fresh connection. The pending credential
//     and its queue entry resume, the route is recovered and confirmed, and exactly one route exists.
import type { CreateRouteRequest } from '@ghostroute/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '../../apps/web/src/api/client';
import { publishWithAuthorSecret } from '../../apps/web/src/flows/publish/publishRoute';
import { __resetDbForTests, __wipeDbForTests } from '../../apps/web/src/idb/db';
import { getAuthorCredential, getPendingAuthorSecret, closeCredentialsDb } from '../../apps/web/src/store/authorCredentials';
import { makeClient, rowCounts, routeBaseUrlFetch, startTestApi, type TestApi } from './harness';

let api: TestApi;
let restoreFetch: () => void;

beforeAll(async () => {
  api = await startTestApi();
  restoreFetch = routeBaseUrlFetch(api.baseUrl);
  await __wipeDbForTests();
});
let freshDb: (() => Promise<void>) | undefined;
afterAll(async () => {
  restoreFetch();
  await api.close();
  await freshDb?.(); // the connection opened by the reloaded module instance
  await closeCredentialsDb();
  await __wipeDbForTests();
});

const uuid = () => globalThis.crypto.randomUUID();
const payload = (name: string): CreateRouteRequest => ({
  name,
  checkpoints: [
    { id: uuid(), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(), description: 'blue gate' }] },
    { id: uuid(), instruction: 'Stop at the kiosk', landmarkCues: [{ id: uuid(), description: 'kiosk' }] },
  ],
});

describe('Author_Secret publish recovery against the real API', () => {
  it('recovers the same route after a lost response, and the secret is the author token', async () => {
    const client = makeClient(api.baseUrl);
    const before = rowCounts(api.raw);
    const req = payload('Lost response route');
    const key = `key-lost-${uuid()}`;
    let sends = 0;
    const lossy = async (r: CreateRouteRequest, k: string) => {
      sends += 1;
      const res = await client.createRoute(r, k); // the server commits
      if (sends === 1) throw new NetworkError('unreachable', 'response lost'); // the client never sees it
      return res;
    };
    const deps = { createRoute: lossy, getRoute: (id: string, t: string) => client.getRoute(id, t) };

    await expect(publishWithAuthorSecret(req, key, deps)).rejects.toBeInstanceOf(NetworkError);
    expect((await getPendingAuthorSecret(key))?.status).toBe('pending');
    expect(rowCounts(api.raw)['routes']! - before['routes']!).toBe(1);

    const result = await publishWithAuthorSecret(req, key, deps);
    expect(result.kind).toBe('confirmed');
    if (result.kind !== 'confirmed') return;
    expect(result.serverToken).toBe(false);
    expect(result.authorToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rowCounts(api.raw)['routes']! - before['routes']!).toBe(1);
    expect(rowCounts(api.raw)['route_versions']! - before['route_versions']!).toBe(1);

    // The secret works as the author token on the server, and was stored on this device.
    const snapshot = await client.getRoute(result.routeId, result.authorToken);
    expect(snapshot.route.id).toBe(result.routeId);
    expect((await getAuthorCredential(result.routeId))?.authorToken).toBe(result.authorToken);
    expect((await getPendingAuthorSecret(key))?.status).toBe('confirmed');
  });

  it('resumes the pending credential and its queue entry after a reload: one route, confirmed', async () => {
    const client = makeClient(api.baseUrl);
    const before = rowCounts(api.raw);
    const draftId = uuid();

    // Before the reload: queue the draft, the server commits, the response is lost.
    {
      const { enqueuePublication } = await import('../../apps/web/src/idb/publishQueue');
      const { syncPublications, __resetSyncStateForTests } = await import('../../apps/web/src/idb/syncManager');
      __resetSyncStateForTests();
      await enqueuePublication(draftId, payload('Reload route'));
      const lossy = {
        createReport: async () => ({}),
        getRoute: (id: string, t: string) => client.getRoute(id, t),
        async createRoute(r: CreateRouteRequest, k: string) {
          await client.createRoute(r, k);
          throw new NetworkError('unreachable', 'response lost');
        },
      };
      const first = await syncPublications({ api: lossy, sleep: async () => {} });
      expect(first.published).toBe(0);
      expect(first.deferred).toBe(1);
    }
    expect(rowCounts(api.raw)['routes']! - before['routes']!).toBe(1);

    // The reload: close every connection and drop all module state. Only IndexedDB contents survive.
    await closeCredentialsDb();
    await __resetDbForTests();
    vi.resetModules();

    const queue = await import('../../apps/web/src/idb/publishQueue');
    const sync = await import('../../apps/web/src/idb/syncManager');
    const credentials = await import('../../apps/web/src/store/authorCredentials');
    const freshDbModule = await import('../../apps/web/src/idb/db');
    freshDb = () => freshDbModule.__resetDbForTests();
    sync.__resetSyncStateForTests();

    const entry = await queue.getPublication(draftId);
    expect(entry?.status).toBe('queued');
    const pending = await credentials.getPendingAuthorSecret(entry!.idempotencyKey);
    expect(pending?.status).toBe('pending');

    const result = await sync.syncPublications({
      api: { createReport: async () => ({}), createRoute: client.createRoute, getRoute: client.getRoute },
      sleep: async () => {},
    });
    expect(result.published).toBe(1);

    const done = await queue.getPublication(draftId);
    expect(done?.status).toBe('done');
    expect(done?.result?.authorToken).toBe(pending?.authorSecret);
    const routeId = done!.result!.routeId;
    expect((await client.getRoute(routeId, pending!.authorSecret)).route.id).toBe(routeId);
    expect((await credentials.getAuthorCredential(routeId))?.authorToken).toBe(pending?.authorSecret);
    expect((await credentials.getPendingAuthorSecret(entry!.idempotencyKey))?.status).toBe('confirmed');
    expect(rowCounts(api.raw)['routes']! - before['routes']!).toBe(1);
    expect(rowCounts(api.raw)['route_versions']! - before['route_versions']!).toBe(1);
  });
});
