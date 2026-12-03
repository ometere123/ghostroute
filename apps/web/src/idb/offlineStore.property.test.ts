import 'fake-indexeddb/auto';
import {
  createInitialState,
  tryTransition,
  type NavigationState,
  type ReportType,
  type RouteSnapshot,
} from '@ghostroute/core';
import fc from 'fast-check';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { __resetDbForTests, __wipeDbForTests, openGhostRouteDb } from './db';
import { createJourney, getJourney, journeyFromState } from './journeys';
import { enqueueReport, getPendingReports, listAllReports } from './pendingReports';
import { getRecipientCredential, saveRecipientCredential } from './recipientCredentials';
import { deleteRoute, getRoute, saveRoute } from './routes';

const T0 = '2026-03-01T10:00:00.000Z';
const REPORT_TYPES: ReportType[] = ['MISSING_LANDMARK', 'CHANGED_LANDMARK', 'BLOCKED_PATH'];

beforeEach(async () => {
  await __wipeDbForTests();
});
afterAll(async () => {
  await __wipeDbForTests();
  await __resetDbForTests();
});

const word = fc.stringMatching(/^[A-Za-z0-9]{1,20}$/);

const snapshotArb = (idArb: fc.Arbitrary<string>): fc.Arbitrary<RouteSnapshot> =>
  fc
    .record({
      id: idArb,
      name: word,
      version: fc.integer({ min: 1, max: 50 }),
      checkpoints: fc.array(
        fc.record({ id: fc.uuid(), instruction: word, landmarkCues: fc.array(fc.record({ id: fc.uuid(), description: word }), { minLength: 1, maxLength: 3 }) }),
        { minLength: 2, maxLength: 5 },
      ),
    })
    .map((r) => ({ ...r, status: 'PUBLISHED' as const, createdAt: T0, updatedAt: T0 }));

const dump = async () => {
  const db = await openGhostRouteDb();
  return db.getAll('savedRoutes');
};

describe('idb offline store properties', () => {
  // Property 15: IndexedDB snapshot idempotence
  // **Validates: Requirements 7.4, 9.1**
  it('Property 15: saving the same snapshot twice equals saving it once', async () => {
    await fc.assert(
      fc.asyncProperty(snapshotArb(fc.uuid()), async (snap) => {
        await __wipeDbForTests();
        await saveRoute(snap, { serverCheckedAt: T0 });
        const once = await dump();
        await __wipeDbForTests();
        await saveRoute(snap, { serverCheckedAt: T0 });
        await saveRoute(snap, { serverCheckedAt: T0 });
        const twice = await dump();
        expect(twice).toHaveLength(1);
        expect(twice).toEqual(once);
      }),
      { numRuns: 100 },
    );
  });

  // Property 29: Saved route deletion completeness
  // **Validates: Requirements 16.4**
  it('Property 29: deleteRoute leaves nothing for that route and keeps other routes intact', async () => {
    const arb = fc
      .tuple(fc.uuid(), fc.uuid())
      .filter(([a, b]) => a !== b)
      .chain(([a, b]) =>
        fc.record({
          a: snapshotArb(fc.constant(a)),
          b: snapshotArb(fc.constant(b)),
          reportIds: fc.uniqueArray(fc.uuid(), { minLength: 2, maxLength: 8 }),
          types: fc.array(fc.constantFrom(...REPORT_TYPES), { minLength: 8, maxLength: 8 }),
          journeyIds: fc.tuple(fc.uuid(), fc.uuid()),
        }),
      );
    await fc.assert(
      fc.asyncProperty(arb, async ({ a, b, reportIds, types, journeyIds }) => {
        await __wipeDbForTests();
        await saveRoute(a, { serverCheckedAt: T0 });
        await saveRoute(b, { serverCheckedAt: T0 });
        const state: NavigationState = { ...createInitialState(2), status: 'ACTIVE' };
        await createJourney(state, { id: journeyIds[0], routeId: a.id, routeVersion: a.version, createdAt: T0, now: T0 });
        await createJourney(state, { id: journeyIds[1], routeId: b.id, routeVersion: b.version, createdAt: T0, now: T0 });
        for (const [i, id] of reportIds.entries()) {
          const owner = i % 2 === 0 ? a : b;
          await enqueueReport({ id, routeId: owner.id, routeVersion: owner.version, checkpointIndex: 0, type: types[i] ?? 'BLOCKED_PATH', now: T0 });
        }
        await saveRecipientCredential(a.id, 'token-a', T0);
        await saveRecipientCredential(b.id, 'token-b', T0);
        const bBefore = { route: await getRoute(b.id), journey: await getJourney(b.id), reports: await listAllReports(b.id) };

        await deleteRoute(a.id);

        const db = await openGhostRouteDb();
        expect(await db.get('recipientCredentials', a.id)).toBeUndefined();
        expect(await getRecipientCredential(b.id)).toEqual({ routeId: b.id, token: 'token-b', savedAt: T0 });
        expect(await db.get('savedRoutes', a.id)).toBeUndefined();
        expect(await db.get('journeyProgress', a.id)).toBeUndefined();
        expect((await db.getAll('pendingReports')).filter((r) => r.routeId === a.id)).toHaveLength(0);
        expect({ route: await getRoute(b.id), journey: await getJourney(b.id), reports: await listAllReports(b.id) }).toEqual(bBefore);
      }),
      { numRuns: 100 },
    );
  });

  // Property 21: Recovery event persistence
  // **Validates: Requirements 11.4**
  it('Property 21: a REPORT_UNCERTAIN transition persists a matching recovery event', async () => {
    const arb = fc.record({
      routeId: fc.uuid(),
      journeyId: fc.uuid(),
      routeVersion: fc.integer({ min: 1, max: 50 }),
      total: fc.integer({ min: 2, max: 8 }),
      at: fc.integer({ min: 0, max: 7 }),
      ts: fc.date({ min: new Date('2020-01-01T00:00:00Z'), max: new Date('2035-01-01T00:00:00Z'), noInvalidDate: true }),
    });
    await fc.assert(
      fc.asyncProperty(arb, async ({ routeId, journeyId, routeVersion, total, at, ts }) => {
        await __wipeDbForTests();
        const target = at % total;
        const now = ts.toISOString();
        let state = createInitialState(total);
        const step = (type: 'START' | 'CONFIRM' | 'ADVANCE' | 'REPORT_UNCERTAIN') => {
          const r = tryTransition(state, { type }, { routeId, routeVersion, now });
          if (!r.ok) throw r.error;
          state = r.state;
        };
        step('START');
        for (let i = 0; i < target; i += 1) {
          step('CONFIRM');
          step('ADVANCE');
        }
        step('REPORT_UNCERTAIN');
        await createJourney(state, { id: journeyId, routeId, routeVersion, createdAt: now, now });

        const stored = await getJourney(routeId);
        expect(stored?.recoveryEvents).toContainEqual({ routeId, routeVersion, checkpointIndex: target, timestamp: now });
        expect(stored).toEqual(journeyFromState(state, { id: journeyId, routeId, routeVersion, createdAt: now, now }));
      }),
      { numRuns: 100 },
    );
  });

  describe('thin aliases (task 32/33 names)', () => {
    it('getPendingReports lists queued reports', async () => {
      const id = '11111111-1111-4111-8111-111111111111';
      await enqueueReport({ id, routeId: '22222222-2222-4222-8222-222222222222', routeVersion: 1, checkpointIndex: 0, type: 'BLOCKED_PATH', now: T0 });
      expect((await getPendingReports()).map((r) => r.id)).toEqual([id]);
    });
  });
});
