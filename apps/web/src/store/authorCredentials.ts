// Device-level author credentials (task 27).
//
// Keeps the one-time AUTHOR token for each published route on this device, so the author can manage the
// route later (publish a corrected version, rotate or revoke the share link, read reports).
//
//   saveAuthorCredential({ routeId, authorToken, shareUrl, routeName, version, createdAt })
//   getAuthorCredential(routeId)  -> AuthorCredential | undefined
//   listAuthorCredentials()       -> AuthorCredential[] (newest first)
//   deleteAuthorCredential(routeId)
//
// Storage: its own small IndexedDB database ('ghostroute-credentials', store 'authorTokens', keyPath
// 'routeId'), separate from the offline route database. Saving twice for the same route replaces the
// record. Records read back are checked for shape; a malformed record is ignored.
//
// Security: the token is written only to IndexedDB. This module never logs and never puts a token in a
// URL or an error message.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export const CREDENTIALS_DB_NAME = 'ghostroute-credentials';
export const CREDENTIALS_STORE = 'authorTokens';
const DB_VERSION = 1;

export interface AuthorCredential {
  routeId: string;
  /** The plaintext AUTHOR capability token. Shown to the author once, kept on this device. */
  authorToken: string;
  /** The recipient share link returned when the route was created. */
  shareUrl: string;
  routeName: string;
  version: number;
  /** ISO 8601 date-time. */
  createdAt: string;
}

interface CredentialsDB extends DBSchema {
  authorTokens: {
    key: string;
    value: AuthorCredential;
  };
}

let dbPromise: Promise<IDBPDatabase<CredentialsDB>> | null = null;

function getDb(): Promise<IDBPDatabase<CredentialsDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CredentialsDB>(CREDENTIALS_DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(CREDENTIALS_STORE)) {
          db.createObjectStore(CREDENTIALS_STORE, { keyPath: 'routeId' });
        }
      },
    }).catch((e: unknown) => {
      dbPromise = null; // allow a later retry
      throw e;
    });
  }
  return dbPromise;
}

/** Close the cached connection (tests, or before deleting the database). */
export async function closeCredentialsDb(): Promise<void> {
  if (!dbPromise) return;
  const pending = dbPromise;
  dbPromise = null;
  (await pending).close();
}

function isCredential(v: unknown): v is AuthorCredential {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['routeId'] === 'string' &&
    r['routeId'].length > 0 &&
    typeof r['authorToken'] === 'string' &&
    r['authorToken'].length > 0 &&
    typeof r['shareUrl'] === 'string' &&
    typeof r['routeName'] === 'string' &&
    typeof r['version'] === 'number' &&
    typeof r['createdAt'] === 'string'
  );
}

export async function saveAuthorCredential(credential: AuthorCredential): Promise<void> {
  if (!isCredential(credential)) throw new Error('Cannot save an incomplete author credential.');
  const db = await getDb();
  // Copy only the known fields so nothing extra is persisted.
  const { routeId, authorToken, shareUrl, routeName, version, createdAt } = credential;
  await db.put(CREDENTIALS_STORE, { routeId, authorToken, shareUrl, routeName, version, createdAt });
}

export async function getAuthorCredential(routeId: string): Promise<AuthorCredential | undefined> {
  const db = await getDb();
  const value: unknown = await db.get(CREDENTIALS_STORE, routeId);
  return isCredential(value) ? value : undefined;
}

export async function listAuthorCredentials(): Promise<AuthorCredential[]> {
  const db = await getDb();
  const all: unknown[] = await db.getAll(CREDENTIALS_STORE);
  return all.filter(isCredential).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function deleteAuthorCredential(routeId: string): Promise<void> {
  const db = await getDb();
  await db.delete(CREDENTIALS_STORE, routeId);
}
