// useSyncManager(): starts the sync manager while the app is mounted (once, at the app root).
// useSyncStatus(): the observable sync status (see idb/syncManager.ts SyncStatus) for any component.
import { useEffect, useSyncExternalStore } from 'react';
import { getSyncStatus, startSyncManager, subscribeSyncStatus, type SyncStatus } from '../idb/syncManager';

export function useSyncManager(): void {
  useEffect(() => startSyncManager(), []);
}

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus, getSyncStatus);
}
