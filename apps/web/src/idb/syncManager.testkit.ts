// Shared helpers for the sync manager tests. Synthetic data only.
import type { RouteSnapshot } from '@ghostroute/core';
import { ApiError, NetworkError } from '../api/client';
import { enqueueReport } from './pendingReports';
import { saveRecipientCredential } from './recipientCredentials';
import type { SyncApi, SyncDeps } from './syncManager';

export const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const TOKEN = 'K'.repeat(43);
export const T0 = '2026-03-01T10:00:00.000Z';
export const FIXED_NOW = new Date('2026-03-05T12:00:00.000Z');

export function snapshot(n: number, version = 1): RouteSnapshot {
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
  };
}

export const apiError = (status: number): ApiError =>
  new ApiError(status, status === 403 ? 'FORBIDDEN' : status === 422 ? 'VALIDATION_ERROR' : 'INTERNAL_ERROR', 'x');
export const networkError = (): NetworkError => new NetworkError('unreachable', 'x');

export interface FakeTransport {
  api: SyncApi;
  calls: { routeId: string; token: string; key: string; checkpointIndex: number }[];
  getRouteCalls: string[];
}

/** `createReport` behaviour per call number (1-based): resolve, or throw the returned error. */
export function fakeTransport(
  onCreate: (callNumber: number) => unknown | Promise<unknown> = () => ({ reportId: uuid(999) }),
  onGetRoute: (routeId: string) => Promise<{ route: RouteSnapshot; revision: number }> = () => {
    throw networkError();
  },
): FakeTransport {
  const t: FakeTransport = {
    calls: [],
    getRouteCalls: [],
    api: {
      async createReport(routeId, token, req, key) {
        t.calls.push({ routeId, token, key, checkpointIndex: req.checkpointIndex });
        return onCreate(t.calls.length);
      },
      async getRoute(routeId) {
        t.getRouteCalls.push(routeId);
        return onGetRoute(routeId) as never;
      },
    },
  };
  return t;
}

export function fakeDeps(api: SyncApi): SyncDeps & { delays: number[] } {
  const delays: number[] = [];
  return {
    api,
    delays,
    now: () => FIXED_NOW,
    sleep: async (ms) => {
      delays.push(ms);
    },
    isOnline: () => true,
  };
}

export async function queue(routeId: string, checkpointIndex: number, createdAt: string) {
  return enqueueReport({ routeId, routeVersion: 1, checkpointIndex, type: 'MISSING_LANDMARK', now: createdAt });
}

export async function withCredential(routeId: string): Promise<void> {
  await saveRecipientCredential(routeId, TOKEN, T0);
}
