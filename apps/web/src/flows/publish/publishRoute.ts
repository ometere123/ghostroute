// Publish helper (task 27). Wraps POST /api/routes with a retry-safe Idempotency-Key.
//
//   const publisher = createPublisher({ createRoute, newKey });   // both default to the real ones
//   const outcome = await publisher.publish({ name, checkpoints });
//
// One Idempotency-Key is generated per publish attempt and reused for every retry of the same request
// body, so a double-click or a retry after a lost response cannot create two routes. The key is cleared
// after a success. If the body changes (the author edited the draft), a new key is used, because the API
// rejects a key that is reused with a different body.
//
// Outcomes never throw. Messages never contain tokens.
import type { CreateRouteRequest, CreateRouteResponse } from '@ghostroute/core';
import { createRoute as apiCreateRoute, isApiError, isNetworkError, newIdempotencyKey } from '../../api/client';

export const OFFLINE_PUBLISH_MESSAGE = "You're offline — publishing needs a connection. Your draft is kept.";
export const UNREACHABLE_PUBLISH_MESSAGE =
  "Couldn't reach the GhostRoute server — publishing needs a connection. Your draft is kept. Please try again.";
export const ALREADY_PUBLISHED_MESSAGE =
  'This route was already published by an earlier attempt, so no second copy was made. ' +
  'Its access tokens are shown only once and cannot be shown again.';

export type PublishOutcome =
  | { kind: 'success'; response: CreateRouteResponse }
  | { kind: 'offline'; message: string }
  /** 422: the server-side publish gate refused the route. `details` lists each blocking issue. */
  | { kind: 'blocked'; message: string; details: string[] }
  /** 409: the same attempt was already completed. `routeId` is set when the server named it. */
  | { kind: 'already-published'; message: string; routeId?: string }
  | { kind: 'error'; message: string };

export interface PublisherDeps {
  createRoute?: (req: CreateRouteRequest, key: string) => Promise<CreateRouteResponse>;
  newKey?: () => string;
}

export interface Publisher {
  publish(req: CreateRouteRequest): Promise<PublishOutcome>;
}

export function createPublisher(deps: PublisherDeps = {}): Publisher {
  const create = deps.createRoute ?? ((req, key) => apiCreateRoute(req, key));
  const makeKey = deps.newKey ?? newIdempotencyKey;
  let attempt: { body: string; key: string } | null = null;
  let inFlight: Promise<PublishOutcome> | null = null;

  async function run(req: CreateRouteRequest): Promise<PublishOutcome> {
    const body = JSON.stringify(req);
    if (!attempt || attempt.body !== body) attempt = { body, key: makeKey() };
    try {
      const response = await create(req, attempt.key);
      attempt = null;
      return { kind: 'success', response };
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
          return { kind: 'blocked', message: e.message, details: e.fields.map((f) => f.message) };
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
