import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { getPendingAuthorSecret, sha256Hex } from '../../store/authorCredentials';
import { createPublisher, publishWithAuthorSecret } from './publishRoute';

const req = { name: 'Synthetic', checkpoints: [] } as never;
const ID = '00000000-0000-4000-8000-000000000042';

const HASH_RE = /^[0-9a-f]{64}$/;

describe('Author_Secret publish', () => {
  const valid = {
    name: 'Synthetic',
    checkpoints: [
      { id: ID, instruction: 'a', landmarkCues: [{ id: ID, description: 'b' }] },
      { id: ID, instruction: 'c', landmarkCues: [{ id: ID, description: 'd' }] },
    ],
  } as never;

  it('persists the secret before sending, sends only the hash, and verifies with the secret', async () => {
    const calls: string[] = [];
    let sentHash = '';
    const out = await publishWithAuthorSecret(valid, 'key-persist-0001', {
      createRoute: async (r, k) => {
        sentHash = (r as { authorTokenHash?: string }).authorTokenHash ?? '';
        const stored = await getPendingAuthorSecret(k);
        calls.push(`send:${stored?.status}`);
        expect(JSON.stringify(r)).not.toContain(stored!.authorSecret);
        return { routeId: ID, version: 1, authorTokenHash: sentHash };
      },
      getRoute: async (_id, token) => {
        calls.push('verify');
        expect(await sha256Hex(token)).toBe(sentHash);
        return {};
      },
    });
    expect(sentHash).toMatch(HASH_RE);
    expect(calls).toEqual(['send:pending', 'verify']);
    expect(out.kind).toBe('confirmed');
    expect((await getPendingAuthorSecret('key-persist-0001'))?.status).toBe('confirmed');
  });

  it('does not send when the secret cannot be stored', async () => {
    const spy = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('quota');
    });
    let sent = false;
    const out = await publishWithAuthorSecret(valid, 'key-nostore-0001', {
      createRoute: async () => {
        sent = true;
        return { routeId: ID, version: 1 };
      },
      getRoute: async () => ({}),
    });
    spy.mockRestore();
    expect(out.kind).toBe('storage-error');
    expect(sent).toBe(false);
  });

  it('is not accessible when the echo does not match, the verification is refused, or nothing is returned', async () => {
    const getRoute = async () => ({});
    const mismatch = await publishWithAuthorSecret(valid, 'key-mismatch-001', {
      createRoute: async () => ({ routeId: ID, version: 1, authorTokenHash: 'a'.repeat(64) }),
      getRoute,
    });
    expect(mismatch.kind).toBe('not-accessible');
    const refused = await publishWithAuthorSecret(valid, 'key-refused-0001', {
      createRoute: async (r) => ({ routeId: ID, version: 1, authorTokenHash: (r as { authorTokenHash: string }).authorTokenHash }),
      getRoute: async () => {
        throw new ApiError(403, 'FORBIDDEN', 'x');
      },
    });
    expect(refused.kind).toBe('not-accessible');
    const nothing = await publishWithAuthorSecret(valid, 'key-nothing-0001', {
      createRoute: async () => ({ routeId: ID, version: 1 }),
      getRoute,
    });
    expect(nothing.kind).toBe('not-accessible');
  });

  it('falls back to the server token from an older server without verifying', async () => {
    const token = 'T'.repeat(43);
    let verified = false;
    const out = await publishWithAuthorSecret(valid, 'key-oldserver-001', {
      createRoute: async () => ({ routeId: ID, version: 1, token, shareUrl: 'https://example.test/r' }),
      getRoute: async () => {
        verified = true;
        return {};
      },
    });
    expect(out).toMatchObject({ kind: 'confirmed', authorToken: token, serverToken: true });
    expect(verified).toBe(false);
  });

  it('createPublisher reports not-accessible, never success, for an unverifiable route', async () => {
    const publisher = createPublisher({
      createRoute: async () => ({ routeId: ID, version: 1 }),
      newKey: () => 'key-publisher-001',
    });
    expect((await publisher.publish(valid)).kind).toBe('not-accessible');
  });
});

describe('createPublisher 409 handling', () => {
  it('reports the route id the server names in its message', async () => {
    const publisher = createPublisher({
      createRoute: () =>
        Promise.reject(new ApiError(409, 'CONFLICT', `This request was already completed (route ${ID}, version 1).`)),
      newKey: () => 'key-12345678',
    });
    const outcome = await publisher.publish(req);
    expect(outcome).toMatchObject({ kind: 'already-published', routeId: ID });
  });

  it('reuses one key for a retry of the same body', async () => {
    const keys: string[] = [];
    let n = 0;
    const publisher = createPublisher({
      createRoute: (_r, key) => {
        keys.push(key);
        return Promise.reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
      },
      newKey: () => `key-${++n}-12345678`,
    });
    await publisher.publish(req);
    await publisher.publish(req);
    expect(keys[0]).toBe(keys[1]);
  });

  it('after a reload (a new publisher), resumes the pending attempt for the same body with the same key and hash', async () => {
    const body = { name: 'Synthetic reload walk', checkpoints: [] } as never;
    const sent: { key: string; hash: string }[] = [];
    const lost = createPublisher({
      createRoute: (r, key) => {
        sent.push({ key, hash: (r as { authorTokenHash: string }).authorTokenHash });
        return Promise.reject(new ApiError(500, 'INTERNAL_ERROR', 'response lost'));
      },
      newKey: () => 'key-reload-first-0001',
    });
    await lost.publish(body);
    const resumed = createPublisher({
      createRoute: (r, key) => {
        sent.push({ key, hash: (r as { authorTokenHash: string }).authorTokenHash });
        return Promise.reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
      },
      newKey: () => 'key-reload-second-0001',
    });
    await resumed.publish(body);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    // A different body still gets a fresh key.
    await resumed.publish({ name: 'Synthetic other walk', checkpoints: [] } as never);
    expect(sent[2]?.key).toBe('key-reload-second-0001');
  });
});

describe('createPublisher 422 handling', () => {
  it('turns STALE_ROUTED_PATH and UNRESOLVED_QUESTIONS prefixes into actionable details', async () => {
    const publisher = createPublisher({
      createRoute: () =>
        Promise.reject(
          new ApiError(422, 'VALIDATION_ERROR', 'Resolve the open places before publishing.', [
            { field: 'checkpoints.1', message: 'UNRESOLVED_QUESTIONS: an unresolved place needs a resolved clarification.' },
            { field: 'routedPath', message: 'STALE_ROUTED_PATH: recompute the route path for the current checkpoints.' },
          ]),
        ),
      newKey: () => 'key-12345678',
    });
    const outcome = await publisher.publish(req);
    expect(outcome.kind).toBe('blocked');
    const details = outcome.kind === 'blocked' ? outcome.details : [];
    expect(details).toEqual([
      'Answer the open questions about these landmarks: checkpoint 2.',
      'The route path is out of date — recalculate it or remove it.',
    ]);
    expect(details.join(' ')).not.toMatch(/STALE_ROUTED_PATH|UNRESOLVED_QUESTIONS/);
  });
});
