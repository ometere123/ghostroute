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
export const PENDING_SECRETS_STORE = 'pendingAuthorSecrets';
const DB_VERSION = 2;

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

/**
 * An Author_Secret that was generated for a publish attempt (task 3.2, Requirement 11). Written BEFORE the request is
 * sent, keyed by the attempt's Idempotency-Key, so a lost response or a reload can resume with the same secret.
 * pending until the route was fetched back with the secret; then confirmed.
 */
export interface PendingAuthorSecret {
  idempotencyKey: string;
  /** 43-character base64url, 256 bits. Plaintext, IndexedDB only. */
  authorSecret: string;
  /** SHA-256 hex of authorSecret, the only part sent to the server. */
  authorTokenHash: string;
  routeName: string;
  status: 'pending' | 'confirmed';
  createdAt: string;
  routeId?: string;
  /** SHA-256 hex of the request body this secret was made for, so a reload can resume the same attempt. */
  requestDigest?: string;
}

interface CredentialsDB extends DBSchema {
  authorTokens: {
    key: string;
    value: AuthorCredential;
  };
  pendingAuthorSecrets: {
    key: string;
    value: PendingAuthorSecret;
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
        if (!db.objectStoreNames.contains(PENDING_SECRETS_STORE)) {
          db.createObjectStore(PENDING_SECRETS_STORE, { keyPath: 'idempotencyKey' });
        }
        if (!db.objectStoreNames.contains(PENDING_SECRETS_STORE)) {
          db.createObjectStore(PENDING_SECRETS_STORE, { keyPath: 'idempotencyKey' });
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

// ---------------------------------------------------------------------------------------------------
// Author_Secret (task 3.2). The secret is the AUTHOR capability token: 32 random bytes as base64url.

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const HASH_RE = /^[0-9a-f]{64}$/;

/** 256 bits of randomness as 43 base64url characters. */
export function generateAuthorSecret(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** SHA-256 of the UTF-8 text as lowercase hex. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function isPendingSecret(v: unknown): v is PendingAuthorSecret {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['idempotencyKey'] === 'string' &&
    typeof r['authorSecret'] === 'string' &&
    SECRET_RE.test(r['authorSecret']) &&
    typeof r['authorTokenHash'] === 'string' &&
    HASH_RE.test(r['authorTokenHash']) &&
    typeof r['routeName'] === 'string' &&
    (r['status'] === 'pending' || r['status'] === 'confirmed') &&
    typeof r['createdAt'] === 'string'
  );
}

/** Writes the record and waits for the transaction to commit. Throws if storage fails. */
export async function savePendingAuthorSecret(record: PendingAuthorSecret): Promise<void> {
  if (!isPendingSecret(record)) throw new Error('Cannot save an incomplete author secret.');
  const db = await getDb();
  const { idempotencyKey, authorSecret, authorTokenHash, routeName, status, createdAt, routeId, requestDigest } = record;
  await db.put(PENDING_SECRETS_STORE, {
    idempotencyKey,
    authorSecret,
    authorTokenHash,
    routeName,
    status,
    createdAt,
    ...(routeId ? { routeId } : {}),
    ...(typeof requestDigest === 'string' && HASH_RE.test(requestDigest) ? { requestDigest } : {}),
  });
}

/**
 * The newest still-pending secret made for exactly this request body, if any. Lets a publish that lost its response
 * resume after a reload with the same Idempotency-Key and secret, so the server re-confirms instead of creating a
 * second route.
 */
export async function findPendingAuthorSecretByDigest(requestDigest: string): Promise<PendingAuthorSecret | undefined> {
  const db = await getDb();
  const all: unknown[] = await db.getAll(PENDING_SECRETS_STORE);
  return all
    .filter(isPendingSecret)
    .filter((r) => r.status === 'pending' && r.requestDigest === requestDigest)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export async function getPendingAuthorSecret(idempotencyKey: string): Promise<PendingAuthorSecret | undefined> {
  const db = await getDb();
  const value: unknown = await db.get(PENDING_SECRETS_STORE, idempotencyKey);
  return isPendingSecret(value) ? value : undefined;
}

export async function deletePendingAuthorSecret(idempotencyKey: string): Promise<void> {
  const db = await getDb();
  await db.delete(PENDING_SECRETS_STORE, idempotencyKey);
}
