import 'fake-indexeddb/auto';
import type { RouteSnapshot } from '@ghostroute/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __wipeDbForTests, openGhostRouteDb } from './db';
import { clearJourney, getJourney, saveJourney } from './journeys';
import { enqueueReport, listAllReports } from './pendingReports';
import { deleteRoute, getAllRoutes, getRoute, saveRoute, updateServerStatus } from './routes';

const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const T0 = '2026-03-01T10:00:00.000Z';
const T1 = '2026-03-02T10:00:00.000Z';
const T2 = '2026-03-03T10:00:00.000Z';

function snapshot(n: number, version = 1, over: Partial<RouteSnapshot> = {}): RouteSnapshot {
  return {
    id: uuid(n),
    name: `Synthetic route ${n}`,
    checkpoints: [
      { id: uuid(100 + n), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(200 + n), description: 'blue gate' }] },
      { id: uuid(300 + n), instruction: 'Stop at the kiosk', landmarkCues: [{ id: uuid(400 + n), description: 'kiosk' }] },
    ],
    version,
    status: 'PUBLISHED',
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

const journeyFor = (routeId: string, routeVersion = 1) => ({
  id: uuid(900),
  routeId,
  routeVersion,
  currentCheckpointIndex: 1,
  status: 'IN_PROGRESS' as const,
  recoveryEvents: [],
  createdAt: T0,
  updatedAt: T1,
});

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  await __wipeDbForTests();
});

describe('saveRoute / getRoute / getAllRoutes', () => {
  it('saves and reads back a snapshot with server fields', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    const got = await getRoute(uuid(1));
    expect(got?.snapshot).toEqual(snapshot(1));
    expect(got).toMatchObject({ routeId: uuid(1), syncStatus: 'SYNCED', savedAt: T1, serverVersion: 1, serverRevoked: false, serverCheckedAt: T1 });
  });

  it('keeps one entry when the same route version is saved twice', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    const once = await getAllRoutes();
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    expect(await getAllRoutes()).toEqual(once);
    expect(once).toHaveLength(1);
  });

  it('keeps the original savedAt when the same version is saved again later', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    await saveRoute(snapshot(1), { serverCheckedAt: T2 });
    expect(await getAllRoutes()).toHaveLength(1);
    expect(await getRoute(uuid(1))).toMatchObject({ savedAt: T1, serverCheckedAt: T2 });
  });

  it('replaces the snapshot when a newer version is saved', async () => {
    await saveRoute(snapshot(1, 1), { serverCheckedAt: T1 });
    await saveRoute(snapshot(1, 2), { serverCheckedAt: T2 });
    expect(await getAllRoutes()).toHaveLength(1);
    expect(await getRoute(uuid(1))).toMatchObject({ savedAt: T2, snapshot: { version: 2 }, serverVersion: 2 });
  });

  it('lists the most recently saved route first and returns undefined for an unknown id', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    await saveRoute(snapshot(2), { serverCheckedAt: T2 });
    expect((await getAllRoutes()).map((r) => r.routeId)).toEqual([uuid(2), uuid(1)]);
    expect(await getRoute(uuid(99))).toBeUndefined();
  });

  it('rejects an invalid snapshot and skips invalid stored records', async () => {
    await expect(saveRoute({ ...snapshot(1), checkpoints: [] }, { serverCheckedAt: T1 })).rejects.toThrow();
    const db = await openGhostRouteDb();
    await db.put('savedRoutes', { routeId: uuid(5), junk: true } as never);
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    expect((await getAllRoutes()).map((r) => r.routeId)).toEqual([uuid(1)]);
    expect(await getRoute(uuid(5))).toBeUndefined();
  });
});

describe('updateServerStatus', () => {
  it('records the server version without changing the saved snapshot or an active journey', async () => {
    await saveRoute(snapshot(1, 1), { serverCheckedAt: T1 });
    await saveJourney(journeyFor(uuid(1), 1));
    const updated = await updateServerStatus(uuid(1), { serverVersion: 3, revoked: false, checkedAt: T2 });
    expect(updated).toMatchObject({ serverVersion: 3, serverRevoked: false, serverCheckedAt: T2, snapshot: { version: 1 }, savedAt: T1 });
    expect((await getRoute(uuid(1)))?.snapshot).toEqual(snapshot(1, 1));
    expect(await getJourney(uuid(1))).toMatchObject({ routeVersion: 1, currentCheckpointIndex: 1 });
  });

  it('records a revoked route and returns undefined for a route that is not saved', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    expect(await updateServerStatus(uuid(1), { serverVersion: 1, revoked: true, checkedAt: T2 })).toMatchObject({ serverRevoked: true });
    expect(await updateServerStatus(uuid(77), { serverVersion: 1, revoked: false, checkedAt: T2 })).toBeUndefined();
  });

  it('rejects a version below 1', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    await expect(updateServerStatus(uuid(1), { serverVersion: 0, revoked: false, checkedAt: T2 })).rejects.toThrow(RangeError);
  });
});

describe('deleteRoute', () => {
  it('removes the route, its journey and its queued reports, and leaves other routes alone', async () => {
    for (const n of [1, 2]) {
      await saveRoute(snapshot(n), { serverCheckedAt: T1 });
      await saveJourney(journeyFor(uuid(n)));
      await enqueueReport({ routeId: uuid(n), routeVersion: 1, checkpointIndex: 0, type: 'BLOCKED_PATH', now: T1 });
      await enqueueReport({ routeId: uuid(n), routeVersion: 1, checkpointIndex: 1, type: 'MISSING_LANDMARK', now: T2 });
    }
    await deleteRoute(uuid(1));
    expect(await getRoute(uuid(1))).toBeUndefined();
    expect(await getJourney(uuid(1))).toBeUndefined();
    expect(await listAllReports(uuid(1))).toEqual([]);
    expect(await getRoute(uuid(2))).toBeDefined();
    expect(await getJourney(uuid(2))).toBeDefined();
    expect(await listAllReports(uuid(2))).toHaveLength(2);
    await clearJourney(uuid(2));
  });

  it('is not an error to delete a route that is not saved', async () => {
    await expect(deleteRoute(uuid(42))).resolves.toBeUndefined();
  });
});

describe('routedPath in saved snapshots (Requirements 9.1, 9.5, 8.8)', () => {
  const routedPath = {
    mode: 'walk' as const,
    distanceM: 120,
    durationS: 90,
    geometry: [
      { lat: 6.5, lng: 3.3 },
      { lat: 6.51, lng: 3.31 },
    ],
    computedFor: 'hash-1',
    provider: 'geoapify' as const,
    savedBy: 'author' as const,
    attribution: 'Powered by Geoapify',
    computedAt: T0,
  };

  it('stores and reads back routedPath with the snapshot', async () => {
    await saveRoute(snapshot(1, 1, { routedPath }), { serverCheckedAt: T1 });
    expect((await getRoute(uuid(1)))?.snapshot.routedPath).toEqual(routedPath);
  });

  it('still loads a stored record that has no routedPath', async () => {
    await saveRoute(snapshot(1), { serverCheckedAt: T1 });
    const got = await getRoute(uuid(1));
    expect(got).toBeDefined();
    expect(got?.snapshot.routedPath).toBeUndefined();
  });

  it('drops corrupted geometry and keeps the route', async () => {
    await saveRoute(snapshot(1, 1, { routedPath }), { serverCheckedAt: T1 });
    const db = await openGhostRouteDb();
    const raw = (await db.get('savedRoutes', uuid(1))) as { snapshot: Record<string, unknown> };
    raw.snapshot['routedPath'] = { ...routedPath, geometry: [{ lat: 999, lng: 0 }] };
    await db.put('savedRoutes', raw as never);
    const got = await getRoute(uuid(1));
    expect(got).toBeDefined();
    expect(got?.snapshot.routedPath).toBeUndefined();
    expect(got?.snapshot.checkpoints).toHaveLength(2);
    expect(await getAllRoutes()).toHaveLength(1);
  });
});
