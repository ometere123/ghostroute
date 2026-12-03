// Property 40: Queued publication is idempotent
// **Validates: Requirements 27.3, 27.4**
//
// Against the REAL API (one server for every run). Queued drafts are replayed through the real sync manager
// with generated sequences of: plain replays, duplicate `online` events (two concurrent passes), a crash before
// the request leaves the device, and a crash after the server created the route (the response is lost). However
// the sequence goes, each queued draft must end with exactly one route and one route version on the server.
import type { CreateRouteRequest } from '@ghostroute/core';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NetworkError } from '../../apps/web/src/api/client';
import { __wipeDbForTests } from '../../apps/web/src/idb/db';
import { enqueuePublication, listPublications, removePublication } from '../../apps/web/src/idb/publishQueue';
import { __resetSyncStateForTests, syncPublications, type SyncApi } from '../../apps/web/src/idb/syncManager';
import { makeClient, rowCounts, routeBaseUrlFetch, startTestApi, type TestApi } from './harness';

let api: TestApi;
let restoreFetch: () => void;

beforeAll(async () => {
  api = await startTestApi();
  restoreFetch = routeBaseUrlFetch(api.baseUrl);
  await __wipeDbForTests();
  __resetSyncStateForTests();
});
afterAll(async () => {
  restoreFetch();
  await api.close();
  await __wipeDbForTests();
});

type Step = 'replay' | 'duplicate-online' | 'crash-before-request' | 'crash-after-server';

const uuid = () => globalThis.crypto.randomUUID();
const payload = (name: string): CreateRouteRequest => ({
  name,
  checkpoints: [
    { id: uuid(), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(), description: 'blue gate' }] },
    { id: uuid(), instruction: 'Stop at the kiosk', landmarkCues: [{ id: uuid(), description: 'kiosk' }] },
  ],
});

describe('Property 40: Queued publication is idempotent', () => {
  it('creates exactly one route per queued draft for any sequence of replays, duplicate online events and crashes', async () => {
    const client = makeClient(api.baseUrl);
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.array(fc.constantFrom<Step>('replay', 'duplicate-online', 'crash-before-request', 'crash-after-server'), {
          minLength: 0,
          maxLength: 6,
        }),
        fc.uuid(),
        async (drafts, steps, runId) => {
          const before = rowCounts(api.raw);
          const draftIds = Array.from({ length: drafts }, () => uuid());
          let t = 0;
          for (const [i, id] of draftIds.entries()) {
            await enqueuePublication(id, payload(`Route ${runId} #${i}`), () => new Date(Date.UTC(2026, 2, 1, 10, 0, (t += 1))));
          }

          let mode: 'ok' | 'crash-before' | 'crash-after' = 'ok';
          const flaky: SyncApi = {
            createReport: async () => ({}),
            getRoute: async () => {
              throw new NetworkError('unreachable', 'x');
            },
            async createRoute(req, key) {
              if (mode === 'crash-before') throw new NetworkError('unreachable', 'lost before sending');
              const res = await client.createRoute(req, key);
              if (mode === 'crash-after') throw new NetworkError('unreachable', 'response lost');
              return res;
            },
          };
          const deps = { api: flaky, now: () => new Date('2026-03-05T12:00:00.000Z'), sleep: async () => {} };

          for (const step of steps) {
            mode = step === 'crash-before-request' ? 'crash-before' : step === 'crash-after-server' ? 'crash-after' : 'ok';
            if (step === 'duplicate-online') await Promise.all([syncPublications(deps), syncPublications(deps)]);
            else await syncPublications(deps);
          }
          // The connection comes back for good: replay until nothing is left to send.
          mode = 'ok';
          for (let i = 0; i < 3; i += 1) await syncPublications(deps);
          await syncPublications(deps);

          const after = rowCounts(api.raw);
          const mine = (await listPublications()).filter((p) => draftIds.includes(p.draftId));
          expect(mine).toHaveLength(drafts);
          expect(mine.every((p) => p.status === 'done')).toBe(true);
          expect(after['routes']! - before['routes']!).toBe(drafts);
          expect(after['route_versions']! - before['route_versions']!).toBe(drafts);
          // A replay that found the route already created never reports a second, different one.
          const ids = mine.map((p) => p.result?.routeId).filter((r): r is string => !!r);
          expect(new Set(ids).size).toBe(ids.length);

          for (const id of draftIds) await removePublication(id);
        },
      ),
      { numRuns: 100 },
    );
  }, 120_000);
});
