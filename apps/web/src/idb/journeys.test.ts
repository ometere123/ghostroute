import 'fake-indexeddb/auto';
import {
  createInitialState,
  tryTransition,
  type NavigationAction,
  type NavigationState,
} from '@ghostroute/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetDbForTests, __wipeDbForTests, openGhostRouteDb } from './db';
import { clearJourney, getJourney, journeyFromState, saveJourney, stateFromJourney } from './journeys';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const JOURNEY_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2025-01-01T10:00:00.000Z';

const meta = (routeId = ROUTE_ID) => ({
  id: JOURNEY_ID,
  routeId,
  routeVersion: 1,
  createdAt: NOW,
  now: NOW,
});

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  await __resetDbForTests();
});

describe('journey persistence', () => {
  it('returns undefined when no journey exists', async () => {
    expect(await getJourney(ROUTE_ID)).toBeUndefined();
  });

  it('saves, reads and clears a journey', async () => {
    const active = tryTransition(createInitialState(3), { type: 'START' });
    if (!active.ok) throw new Error('START failed');
    await saveJourney(journeyFromState(active.state, meta()));
    const read = await getJourney(ROUTE_ID);
    expect(read?.currentCheckpointIndex).toBe(0);
    expect(read?.status).toBe('IN_PROGRESS');
    await clearJourney(ROUTE_ID);
    expect(await getJourney(ROUTE_ID)).toBeUndefined();
  });

  it('marks a completed journey COMPLETED and restores COMPLETE', async () => {
    let state = createInitialState(2);
    for (const type of ['START', 'CONFIRM', 'ADVANCE', 'CONFIRM', 'ADVANCE'] as const) {
      const r = tryTransition(state, { type });
      if (!r.ok) throw new Error(`${type} failed`);
      state = r.state;
    }
    await saveJourney(journeyFromState(state, meta()));
    const read = await getJourney(ROUTE_ID);
    expect(read?.status).toBe('COMPLETED');
    expect(read && stateFromJourney(read, 2)).toEqual(state);
  });

  it('skips an invalid stored record instead of throwing', async () => {
    const db = await openGhostRouteDb();
    await db.put('journeyProgress', { routeId: ROUTE_ID, junk: true } as never);
    expect(await getJourney(ROUTE_ID)).toBeUndefined();
  });

  it('does not restore a journey whose index no longer fits the route', async () => {
    const state: NavigationState = { status: 'ACTIVE', currentCheckpointIndex: 4, totalCheckpoints: 5, recoveryEvents: [] };
    expect(stateFromJourney(journeyFromState(state, meta()), 3)).toBeNull();
  });
});

describe('Property 17: Journey resume fidelity', () => {
  // **Validates: Requirements 9.5, 10.5**
  const isoTime = fc
    .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 0, 1) })
    .map((ms) => new Date(ms).toISOString());
  const action = fc.constantFrom<NavigationAction['type']>('CONFIRM', 'REPORT_UNCERTAIN', 'ADVANCE', 'BACK');

  it('restores the exact currentCheckpointIndex and status from a fresh connection', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: 2, max: 20 }),
        fc.integer({ min: 1, max: 50 }),
        isoTime,
        fc.array(action, { maxLength: 60 }),
        async (routeId, total, version, now, actions) => {
          // Reachable state: START, then any sequence of valid actions (invalid ones are skipped).
          let state = createInitialState(total);
          const started = tryTransition(state, { type: 'START' });
          if (!started.ok) throw new Error('START must be valid from IDLE');
          state = started.state;
          for (const type of actions) {
            const r = tryTransition(state, { type }, { routeId, routeVersion: version, now });
            if (r.ok) state = r.state;
          }

          await saveJourney(journeyFromState(state, { id: JOURNEY_ID, routeId, routeVersion: version, createdAt: now, now }));
          await __resetDbForTests(); // fresh connection, same data
          const read = await getJourney(routeId);

          expect(read).toBeDefined();
          expect(read?.currentCheckpointIndex).toBe(state.currentCheckpointIndex);
          expect(read && stateFromJourney(read, total)).toEqual(state);
        },
      ),
      { numRuns: 100 },
    );
  });
});
