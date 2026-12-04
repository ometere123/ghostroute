// Publish helper (task 27, extended by geo-discovery task 3.2). Wraps POST /api/routes with a retry-safe
// Idempotency-Key and a client-held Author_Secret.
//
//   const publisher = createPublisher({ createRoute, getRoute, newKey });   // all default to the real ones
//   const outcome = await publisher.publish({ name, checkpoints });
//
// One Idempotency-Key is generated per publish attempt and reused for every retry of the same request
// body, so a double-click or a retry after a lost response cannot create two routes. The key is cleared
// after a success. If the body changes (the author edited the draft), a new key is used, because the API
// rejects a key that is reused with a different body.
//
// Outcomes never throw. Messages never contain tokens or secrets.
import type { CreateRouteRequest, CreateRouteResponse } from '@ghostroute/core';
import {
  createRoute as apiCreateRoute,
  getRoute as apiGetRoute,
  isApiError,
  isNetworkError,
  newIdempotencyKey,
} from '../../api/client';
import {
  findPendingAuthorSecretByDigest,
  generateAuthorSecret,
  getPendingAuthorSecret,
  saveAuthorCredential,
  savePendingAuthorSecret,
  sha256Hex,
  type PendingAuthorSecret,
} from '../../store/authorCredentials';
import { humanizePublishFields } from './publishIssues';

export const OFFLINE_PUBLISH_MESSAGE = "You're offline — publishing needs a connection. Your draft is kept.";
export const UNREACHABLE_PUBLISH_MESSAGE =
  "Couldn't reach the GhostRoute server — publishing needs a connection. Your draft is kept. Please try again.";
export const ALREADY_PUBLISHED_MESSAGE =
  'This route was already published by an earlier attempt, so no second copy was made. ' +
  'Its access tokens are shown only once and cannot be shown again.';
export const NOT_ACCESSIBLE_MESSAGE =
  'The route was created, but this device could not confirm that it can manage it, so it is not reported as published. Please try again.';
export const STORAGE_FAILED_MESSAGE =
  'Could not save the author key on this device, so nothing was sent. Your draft is kept. Please try again.';

/** A verified publication. The author credential is the Author_Secret, or a server token from an older server. */
export interface ConfirmedPublication {
  routeId: string;
  version: number;
  authorToken: string;
  /** Empty when the server returned none (hash-bound publish). */
  shareUrl: string;
  createdAt: string;
  /** False when the credential could not be written to the device credential store. */
  savedOnDevice: boolean;
  /** True when an older server ignored the hash and minted its own token. */
  serverToken: boolean;
}

export type AuthorPublishResult =
  | ({ kind: 'confirmed' } & ConfirmedPublication)
  | { kind: 'not-accessible'; message: string; routeId?: string }
  /** The Author_Secret could not be stored, so no request was sent. */
  | { kind: 'storage-error'; message: string };

export interface AuthorPublishDeps {
  createRoute: (req: CreateRouteRequest, key: string) => Promise<CreateRouteResponse>;
  getRoute: (routeId: string, token: string) => Promise<unknown>;
  now?: () => Date;
}

/** SHA-256 hex of the request body (without any hash field), used to find a pending attempt after a reload. */
export function requestDigestOf(req: CreateRouteRequest): Promise<string> {
  const { authorTokenHash: _ignored, ...rest } = req as CreateRouteRequest & { authorTokenHash?: string };
  return sha256Hex(JSON.stringify(rest));
}

/**
 * Publishes with a client-held Author_Secret (Requirement 11).
 *   1. Reuse the stored secret for this Idempotency-Key, or generate one and persist it (pending) BEFORE sending.
 *      If that write fails, nothing is sent.
 *   2. Send the request with only the SHA-256 hash.
 *   3. Verify by fetching the route with the secret as the author token. Only then mark it confirmed.
 * A response with a server `token` and no hash echo (older server) uses that token instead.
 * Network and API errors from the send, and network or 5xx errors while verifying, are thrown so the caller can
 * retry with the same key. The same key and hash replay to the same route.
 */
export async function publishWithAuthorSecret(
  req: CreateRouteRequest,
  key: string,
  deps: AuthorPublishDeps,
): Promise<AuthorPublishResult> {
  const now = deps.now ?? (() => new Date());
  let pending: PendingAuthorSecret;
  try {
    const existing = await getPendingAuthorSecret(key);
    if (existing) pending = existing;
    else {
      const authorSecret = generateAuthorSecret();
      pending = {
        idempotencyKey: key,
        authorSecret,
        authorTokenHash: await sha256Hex(authorSecret),
        routeName: req.name,
        status: 'pending',
        createdAt: now().toISOString(),
        requestDigest: await requestDigestOf(req),
      };
      await savePendingAuthorSecret(pending);
    }
  } catch {
    return { kind: 'storage-error', message: STORAGE_FAILED_MESSAGE };
  }

  const res = await deps.createRoute({ ...req, authorTokenHash: pending.authorTokenHash }, key);

  let authorToken: string;
  let serverToken = false;
  if (res.authorTokenHash !== undefined) {
    // Re-derive the hash from the secret this device holds. The server's echo must match it.
    if (res.authorTokenHash !== (await sha256Hex(pending.authorSecret))) {
      return { kind: 'not-accessible', message: NOT_ACCESSIBLE_MESSAGE, routeId: res.routeId };
    }
    authorToken = pending.authorSecret;
    try {
      await deps.getRoute(res.routeId, authorToken);
    } catch (e) {
      if (isApiError(e) && (e.status === 403 || e.status === 404)) {
        return { kind: 'not-accessible', message: NOT_ACCESSIBLE_MESSAGE, routeId: res.routeId };
      }
      throw e;
    }
  } else if (res.token) {
    authorToken = res.token;
    serverToken = true;
  } else {
    return { kind: 'not-accessible', message: NOT_ACCESSIBLE_MESSAGE, routeId: res.routeId };
  }

  const createdAt = now().toISOString();
  const shareUrl = res.shareUrl ?? '';
  let savedOnDevice = true;
  try {
    await saveAuthorCredential({
      routeId: res.routeId,
      authorToken,
      shareUrl,
      routeName: req.name,
      version: res.version,
      createdAt,
    });
    await savePendingAuthorSecret({ ...pending, status: 'confirmed', routeId: res.routeId });
  } catch {
    savedOnDevice = false; // the success page tells the author to save the key by hand
  }
  return {
    kind: 'confirmed',
    routeId: res.routeId,
    version: res.version,
    authorToken,
    shareUrl,
    createdAt,
    savedOnDevice,
    serverToken,
  };
}

export type PublishOutcome =
  | { kind: 'success'; published: ConfirmedPublication }
  | { kind: 'offline'; message: string }
  /** 422: the server-side publish gate refused the route. `details` lists each blocking issue. */
  | { kind: 'blocked'; message: string; details: string[] }
  /** 409: the same attempt was already completed. `routeId` is set when the server named it. */
  | { kind: 'already-published'; message: string; routeId?: string }
  /** The route exists but this device cannot manage it, or the author key could not be stored. Not a success. */
  | { kind: 'not-accessible'; message: string }
  | { kind: 'error'; message: string };

export interface PublisherDeps {
  createRoute?: (req: CreateRouteRequest, key: string) => Promise<CreateRouteResponse>;
  getRoute?: (routeId: string, token: string) => Promise<unknown>;
  newKey?: () => string;
}

export interface Publisher {
  publish(req: CreateRouteRequest): Promise<PublishOutcome>;
}

export function createPublisher(deps: PublisherDeps = {}): Publisher {
  const api: AuthorPublishDeps = {
    createRoute: deps.createRoute ?? ((req, key) => apiCreateRoute(req, key)),
    getRoute: deps.getRoute ?? ((id, token) => apiGetRoute(id, token)),
  };
  const makeKey = deps.newKey ?? newIdempotencyKey;
  let attempt: { body: string; key: string } | null = null;
  let inFlight: Promise<PublishOutcome> | null = null;

  async function run(req: CreateRouteRequest): Promise<PublishOutcome> {
    const body = JSON.stringify(req);
    if (!attempt || attempt.body !== body) {
      // After a reload the in-memory attempt is gone. Resume a pending attempt for the same body (same key and
      // secret), so a lost response never turns into a second route.
      let key: string | undefined;
      try {
        key = (await findPendingAuthorSecretByDigest(await requestDigestOf(req)))?.idempotencyKey;
      } catch {
        key = undefined; // storage unreadable: publishWithAuthorSecret reports the storage error
      }
      attempt = { body, key: key ?? makeKey() };
    }
    try {
      const result = await publishWithAuthorSecret(req, attempt.key, api);
      if (result.kind !== 'confirmed') return { kind: 'not-accessible', message: result.message };
      attempt = null;
      return { kind: 'success', published: result };
    } catch (e) {
      if (isNetworkError(e)) {
        return {
          kind: 'offline',
          message: e.kind === 'offline' ? OFFLINE_PUBLISH_MESSAGE : UNREACHABLE_PUBLISH_MESSAGE,
        };
      }
      if (isApiError(e)) {
        if (e.status === 409) {
          // The API names the route in the message ("route <uuid>, version n"), not in `fields`.
          const routeId =
            e.fields.find((f) => f.field === 'routeId')?.message ??
            /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.exec(e.message)?.[0];
          return { kind: 'already-published', message: ALREADY_PUBLISHED_MESSAGE, ...(routeId ? { routeId } : {}) };
        }
        if (e.status === 422) {
          return { kind: 'blocked', message: e.message, details: humanizePublishFields(e.fields) };
        }
        return { kind: 'error', message: e.message };
      }
      return { kind: 'error', message: 'Something went wrong while publishing. Your draft is kept.' };
    }
  }

  return {
    publish(req) {
      // A second click while a request is running joins it instead of sending another.
      if (inFlight) return inFlight;
      const p = run(req).finally(() => {
        inFlight = null;
      });
      inFlight = p;
      return p;
    },
  };
}

/** What PreviewMode puts in router state for the success page. Never in the URL. */
export interface PublishedState {
  routeId: string;
  version: number;
  routeName: string;
  authorToken: string;
  shareUrl: string;
  createdAt: string;
  /** False when saving the token to this device failed, so the author must keep it by hand. */
  savedOnDevice?: boolean;
}

export function isPublishedState(v: unknown): v is PublishedState {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r['routeId'] === 'string' &&
    typeof r['version'] === 'number' &&
    typeof r['routeName'] === 'string' &&
    typeof r['authorToken'] === 'string' &&
    r['authorToken'].length > 0 &&
    typeof r['shareUrl'] === 'string' &&
    typeof r['createdAt'] === 'string'
  );
}
