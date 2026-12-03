// Device-local RECIPIENT capability per saved route (IndexedDB `recipientCredentials`, keyPath 'routeId').
//
// Why it is stored: after a reload the share link's token is gone from the address bar (security.md), but
// the sync manager still needs it to send queued reports and to check a saved route for updates or
// revocation. Author credentials are already kept on the device the same way.
//
//   saveRecipientCredential(routeId, token, now)   one record per route; saving again replaces it
//   getRecipientCredential(routeId)                the record, or undefined when absent or malformed
//   deleteRecipientCredential(routeId)             not an error when absent
//
// Rules: never in localStorage, URLs, logs or analytics. This module never logs.
// idb/routes.ts deleteRoute removes the route's credential in the same transaction.
import { guardStorage, openGhostRouteDb, type StoredRecipientCredential } from './db';

export type RecipientCredential = StoredRecipientCredential;

function parse(raw: unknown): RecipientCredential | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r['routeId'] !== 'string' || r['routeId'] === '') return undefined;
  if (typeof r['token'] !== 'string' || r['token'] === '') return undefined;
  if (typeof r['savedAt'] !== 'string' || r['savedAt'] === '') return undefined;
  return { routeId: r['routeId'], token: r['token'], savedAt: r['savedAt'] };
}

/** Stores the credential. Throws TypeError for an empty route id or token, StorageError if the write fails. */
export async function saveRecipientCredential(
  routeId: string,
  token: string,
  now: string = new Date().toISOString(),
): Promise<void> {
  if (routeId === '' || token === '') throw new TypeError('A route id and a token are required.');
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.put('recipientCredentials', { routeId, token, savedAt: now });
  });
}

export async function getRecipientCredential(routeId: string): Promise<RecipientCredential | undefined> {
  const db = await openGhostRouteDb();
  return parse(await db.get('recipientCredentials', routeId));
}

export async function deleteRecipientCredential(routeId: string): Promise<void> {
  await guardStorage(async () => {
    const db = await openGhostRouteDb();
    await db.delete('recipientCredentials', routeId);
  });
}
