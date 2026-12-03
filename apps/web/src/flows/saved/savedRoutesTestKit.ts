// Test helpers for the saved routes page: synthetic routes seeded into the real (fake-indexeddb) database.
// Only used by *.test.tsx files in this folder.
import type { RouteSnapshot } from '@ghostroute/core';
import { saveJourney } from '../../idb/journeys';
import { enqueueReport } from '../../idb/pendingReports';
import { deleteRoute, saveRoute, updateServerStatus } from '../../idb/routes';

export const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const NOW = '2026-03-10T12:00:00.000Z';

export interface RouteSeed {
  /** 1-based index; also derives the route id. */
  n: number;
  name: string;
  localVersion: number;
  /** When set, the server was checked and reported this version. */
  serverVersion?: number | undefined;
  revoked: boolean;
  journey: 'none' | 'IN_PROGRESS' | 'COMPLETED';
  pendingReports: number;
  /** ISO time of the last server check. */
  checkedAt: string;
}

export function snapshotFor(seed: Pick<RouteSeed, 'n' | 'name' | 'localVersion'>): RouteSnapshot {
  const { n, name, localVersion } = seed;
  return {
    id: uuid(n),
    name,
    checkpoints: [
      { id: uuid(1000 + n), instruction: 'Walk to the blue gate', landmarkCues: [{ id: uuid(2000 + n), description: 'blue gate' }] },
      { id: uuid(3000 + n), instruction: 'Stop at the kiosk', landmarkCues: [{ id: uuid(4000 + n), description: 'kiosk' }] },
    ],
    version: localVersion,
    status: 'PUBLISHED',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

export async function seedRoute(seed: RouteSeed): Promise<void> {
  const routeId = uuid(seed.n);
  await saveRoute(snapshotFor(seed), { serverCheckedAt: seed.checkedAt });
  if (seed.serverVersion !== undefined || seed.revoked) {
    await updateServerStatus(routeId, {
      serverVersion: seed.serverVersion ?? seed.localVersion,
      revoked: seed.revoked,
      checkedAt: seed.checkedAt,
    });
  }
  if (seed.journey !== 'none') {
    await saveJourney({
      id: uuid(5000 + seed.n),
      routeId,
      routeVersion: seed.localVersion,
      currentCheckpointIndex: seed.journey === 'COMPLETED' ? 1 : 0,
      status: seed.journey,
      recoveryEvents: [],
      createdAt: seed.checkedAt,
      updatedAt: seed.checkedAt,
    });
  }
  for (let i = 0; i < seed.pendingReports; i++) {
    await enqueueReport({
      routeId,
      routeVersion: seed.localVersion,
      checkpointIndex: i % 2,
      type: 'BLOCKED_PATH',
      id: uuid(6000 + seed.n * 10 + i),
      idempotencyKey: uuid(7000 + seed.n * 10 + i),
      now: seed.checkedAt,
    });
  }
}

export async function removeSeeded(seeds: readonly RouteSeed[]): Promise<void> {
  for (const s of seeds) await deleteRoute(uuid(s.n));
}
