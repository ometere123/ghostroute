// Read-only access to the saved route snapshot for navigation. Writing saved routes belongs to idb/routes.ts.
import { SavedRouteSchema, type SavedRoute } from '@ghostroute/core';
import { openGhostRouteDb } from '../../idb/db';

/** A saved route plus whether it is revoked (the snapshot says so, or the server last reported it revoked). */
export type LoadedRoute = SavedRoute & { revoked: boolean };

/** The saved route, or undefined when it is absent or the stored record is invalid. */
export async function loadSavedRoute(routeId: string): Promise<LoadedRoute | undefined> {
  const db = await openGhostRouteDb();
  const raw: unknown = await db.get('savedRoutes', routeId);
  if (raw === undefined) return undefined;
  const parsed = SavedRouteSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const serverRevoked = (raw as { serverRevoked?: unknown }).serverRevoked === true;
  return { ...parsed.data, revoked: parsed.data.snapshot.status === 'REVOKED' || serverRevoked };
}
