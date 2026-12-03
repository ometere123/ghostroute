// Journey persistence (IndexedDB `journeyProgress`, one record per route).
//
// The navigation state machine lives in core. This file only stores and restores it:
//   journeyFromState(state, meta)  NavigationState -> StoredJourney   (pure)
//   stateFromJourney(journey, n)   StoredJourney   -> NavigationState (pure, null when it no longer fits)
//   getJourney / saveJourney / clearJourney  IndexedDB access, validated on read.
// Callers must `await saveJourney(...)` before rendering the next checkpoint (Requirement 9.3).
import type { NavigationState } from '@ghostroute/core';
import { guardStorage, openGhostRouteDb, StoredJourneySchema, type StoredJourney } from './db';

/** Reads the journey for a route. Returns undefined when absent or when the stored record is invalid. */
export async function getJourney(routeId: string): Promise<StoredJourney | undefined> {
  const db = await openGhostRouteDb();
  const raw: unknown = await db.get('journeyProgress', routeId);
  if (raw === undefined) return undefined;
  const parsed = StoredJourneySchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/** Writes (creates or replaces) the journey for its route. Throws StorageError on failure. */
export async function saveJourney(journey: StoredJourney): Promise<void> {
  const record = StoredJourneySchema.parse(journey);
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.put('journeyProgress', record);
  });
}

/** Deletes the journey for a route. Missing records are not an error. */
export async function clearJourney(routeId: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.delete('journeyProgress', routeId);
  });
}

export interface JourneyMeta {
  /** Existing record id and createdAt are kept; new journeys pass a fresh uuid. */
  id: string;
  routeId: string;
  routeVersion: number;
  createdAt: string;
  /** Time of this write, passed in so this function stays pure. */
  now: string;
}

/** Builds the record to persist for a navigation state. IDLE is never persisted (no journey yet). */
export function journeyFromState(state: NavigationState, meta: JourneyMeta): StoredJourney {
  return {
    id: meta.id,
    routeId: meta.routeId,
    routeVersion: meta.routeVersion,
    currentCheckpointIndex: state.currentCheckpointIndex,
    status: state.status === 'COMPLETE' ? 'COMPLETED' : 'IN_PROGRESS',
    navStatus: state.status,
    recoveryEvents: state.recoveryEvents,
    createdAt: meta.createdAt,
    updatedAt: meta.now,
  };
}

/**
 * Restores the navigation state from a stored journey. Returns null when the record cannot apply to a route
 * with `totalCheckpoints` checkpoints (index out of range). Records written without `navStatus` resume as
 * ACTIVE, or COMPLETE when marked COMPLETED.
 */
export function stateFromJourney(journey: StoredJourney, totalCheckpoints: number): NavigationState | null {
  if (totalCheckpoints < 1 || journey.currentCheckpointIndex >= totalCheckpoints) return null;
  const status: NavigationState['status'] =
    journey.status === 'COMPLETED' ? 'COMPLETE' : (journey.navStatus ?? 'ACTIVE');
  if (status === 'COMPLETE' && journey.status !== 'COMPLETED') return null;
  return {
    status,
    currentCheckpointIndex: journey.currentCheckpointIndex,
    totalCheckpoints,
    recoveryEvents: journey.recoveryEvents,
  };
}

// ---------------------------------------------------------------------------
// Task 33 name mapping. The spec names journey.ts / createJourney / updateJourney / getJourneyByRouteId;
// this module (journeys.ts) already provides them under other names. Thin aliases, no new behaviour:
//   createJourney(state, meta)   = saveJourney(journeyFromState(state, meta))
//   updateJourney(journey)       = saveJourney(journey)
//   getJourneyByRouteId(routeId) = getJourney(routeId)   (store key is routeId; one journey per route)
//   getJourneyById(journeyId)    = scan by Journey.id    (the spec's getJourney(journeyId))
// ---------------------------------------------------------------------------

export async function createJourney(state: NavigationState, meta: JourneyMeta): Promise<StoredJourney> {
  const journey = journeyFromState(state, meta);
  await saveJourney(journey);
  return journey;
}

export const updateJourney = saveJourney;

export const getJourneyByRouteId = getJourney;

/** Finds a journey by its own id (not its routeId). Undefined when absent. */
export async function getJourneyById(journeyId: string): Promise<StoredJourney | undefined> {
  const db = await openGhostRouteDb();
  const all: unknown[] = await db.getAll('journeyProgress');
  for (const raw of all) {
    const parsed = StoredJourneySchema.safeParse(raw);
    if (parsed.success && parsed.data.id === journeyId) return parsed.data;
  }
  return undefined;
}
