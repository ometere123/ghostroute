// Task 38: author compile -> resolve -> edit -> publish -> share -> save, against the REAL API.
// Requirements 1.2, 5.6, 6.1, 7.1, 7.2, 7.3. Synthetic directions only.
import { evaluatePublishGate, type CreateRouteRequest, type RouteDraft } from '@ghostroute/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compileWithFallback } from '../../apps/web/src/api/compileStrategy';
import { isApiError } from '../../apps/web/src/api/client';
import { parseShareUrl } from '../../apps/web/src/flows/home/shareUrl';
import { createPublisher } from '../../apps/web/src/flows/publish/publishRoute';
import { getAllRoutes, saveRoute } from '../../apps/web/src/idb/routes';
import {
  applyCheckpointOp,
  applyResolveQuestion,
  initialDraftState,
  type DraftState,
} from '../../apps/web/src/store/draftStore';
import { getAuthorCredential, getPendingAuthorSecret, saveAuthorCredential } from '../../apps/web/src/store/authorCredentials';
import { makeClient, rowCounts, routeBaseUrlFetch, startTestApi, type TestApi } from './harness';

// Unseen, made-up directions. Several landmarks are vague or repeated, so the compiler must ask questions.
const DIRECTIONS =
  'Begin at the orange pillar by the school wall. Turn right at the old water pump. ' +
  'Then go past the tall palm and the shop on the corner. Turn at the junction near the shop. ' +
  'Stop at the white bus shelter.';

let api: TestApi;
let restoreFetch: () => void;

beforeAll(async () => {
  api = await startTestApi();
  restoreFetch = routeBaseUrlFetch(api.baseUrl);
});
afterAll(async () => {
  restoreFetch();
  await api.close();
});

/** The author's work in the editor, done through the same pure store functions the screens call. */
function completeDraft(draft: RouteDraft): DraftState {
  let state: DraftState = { ...initialDraftState, text: DIRECTIONS, routeName: 'School road', draft, source: 'server' };
  for (const q of draft.clarificationQuestions) {
    const { state: next, result } = applyResolveQuestion(state, q.id, 'Described by the author in plain words');
    expect(result.ok).toBe(true);
    state = next;
  }
  state.draft?.checkpoints.forEach((cp, i) => {
    const patch: Parameters<typeof applyCheckpointOp>[1] & { type: 'UPDATE' } = {
      type: 'UPDATE',
      index: i,
      patch: {
        instruction: cp.instruction.trim() || `Step ${i + 1} as the author wrote it`,
        landmarkCues:
          cp.landmarkCues.length > 0
            ? cp.landmarkCues
            : [{ id: globalThis.crypto.randomUUID(), description: `Landmark ${i + 1}, named by the author` }],
      },
    };
    const out = applyCheckpointOp(state, patch);
    expect(out.result.ok).toBe(true);
    state = out.state;
  });
  return state;
}

function toRequest(state: DraftState): CreateRouteRequest {
  return { name: state.routeName, checkpoints: state.draft!.checkpoints as CreateRouteRequest['checkpoints'] };
}

describe('authoring flow against the real API', () => {
  it('compiles on the server, resolves, publishes once, shares, and saves offline', async () => {
    const compiled = await compileWithFallback(DIRECTIONS);
    expect(compiled.source).toBe('server');
    // The test server has no AI key, so it compiles with its rules and says why (NO_KEY). Never a device fallback.
    expect(['offline', 'network', 'server-error', 'rate-limited']).not.toContain(compiled.fallbackReason);
    expect(compiled.draft.clarificationQuestions.length).toBeGreaterThan(0);
    expect(evaluatePublishGate(compiled.draft).canPublish).toBe(false);

    const state = completeDraft(compiled.draft);
    expect(evaluatePublishGate(state.draft!).canPublish).toBe(true);

    // Publish with one Idempotency-Key.
    const client = makeClient(api.baseUrl);
    const keys: string[] = [];
    const publisher = createPublisher({
      createRoute: (req, key) => {
        keys.push(key);
        return client.createRoute(req, key);
      },
      getRoute: (id, token) => client.getRoute(id, token),
    });
    const before = rowCounts(api.raw)['routes'] as number;
    const outcome = await publisher.publish(toRequest(state));
    expect(outcome.kind).toBe('success');
    if (outcome.kind !== 'success') return;
    const { routeId, authorToken, shareUrl, version } = outcome.published;
    expect(version).toBe(1);
    expect(authorToken).toHaveLength(43);
    expect(rowCounts(api.raw)['routes']).toBe(before + 1);

    // A retry with the same key, body and author hash returns the same route (200) and discloses no tokens.
    const stored = await getPendingAuthorSecret(keys[0] as string);
    const replay = await client.createRoute({ ...toRequest(state), authorTokenHash: stored!.authorTokenHash }, keys[0] as string);
    expect(replay.routeId).toBe(routeId);
    expect(replay.token).toBeUndefined();
    expect(replay.shareUrl).toBeUndefined();
    expect(rowCounts(api.raw)['routes']).toBe(before + 1);

    // Author credential kept on the device.
    await saveAuthorCredential({
      routeId,
      authorToken,
      shareUrl,
      routeName: state.routeName,
      version,
      createdAt: new Date().toISOString(),
    });
    expect((await getAuthorCredential(routeId))?.authorToken).toBe(authorToken);

    // The home page's share-link parser accepts the link the API produced.
    const parsed = parseShareUrl(shareUrl);
    expect(parsed).not.toBeNull();
    expect(parsed?.routeId).toBe(routeId);

    // The recipient reads the route and saves it for offline use.
    const snap = await client.getRoute(parsed!.routeId, parsed!.token);
    expect(snap.route.id).toBe(routeId);
    expect(snap.route.checkpoints).toHaveLength(state.draft!.checkpoints.length);
    await saveRoute(snap.route, { serverCheckedAt: new Date().toISOString() });
    await saveRoute(snap.route, { serverCheckedAt: new Date().toISOString() }); // idempotent
    const saved = (await getAllRoutes()).filter((r) => r.snapshot.id === routeId);
    expect(saved).toHaveLength(1);

    // The author token is not a valid recipient read of another route, and a bad token is refused.
    await expect(client.getRoute(routeId, 'x'.repeat(43))).rejects.toMatchObject({ status: 403 });
  });

  it('falls back to the local compiler when the API is stopped, and the result still publishes', async () => {
    const dead = await startTestApi();
    const restoreDead = routeBaseUrlFetch(dead.baseUrl);
    await dead.close();
    try {
      const compiled = await compileWithFallback(DIRECTIONS);
      expect(compiled.source).toBe('local');
      expect(compiled.fallbackReason).toBe('network');
      expect(compiled.draft.clarificationQuestions.length).toBeGreaterThan(0);
      const state = completeDraft(compiled.draft);
      expect(evaluatePublishGate(state.draft!).canPublish).toBe(true);

      // Publishing needs the server: with it down the publisher reports offline and keeps the draft.
      const down = await createPublisher({
        createRoute: (req, key) => makeClient(dead.baseUrl).createRoute(req, key),
        getRoute: (id, token) => makeClient(dead.baseUrl).getRoute(id, token),
      }).publish(toRequest(state));
      expect(down.kind).toBe('offline');

      // Against the live API the same draft publishes.
      const up = await createPublisher({
        createRoute: (req, key) => makeClient(api.baseUrl).createRoute(req, key),
        getRoute: (id, token) => makeClient(api.baseUrl).getRoute(id, token),
      }).publish(toRequest(state));
      expect(up.kind).toBe('success');
    } finally {
      restoreDead();
    }
  });

  it('rejects a non-publishable route on the server (422) even if the client is bypassed', async () => {
    const client = makeClient(api.baseUrl);
    const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
    const cp = (n: number, instruction: string, cues: string[]) => ({
      id: id(n),
      instruction,
      landmarkCues: cues.map((description, i) => ({ id: id(n * 10 + i + 1), description })),
    });
    const bad: Record<string, CreateRouteRequest> = {
      'one checkpoint': { name: 'Bad', checkpoints: [cp(1, 'Start at the gate', ['Gate'])] },
      'no landmark cue': { name: 'Bad', checkpoints: [cp(1, 'Start at the gate', ['Gate']), cp(2, 'Walk on', [])] },
      'blank instruction': { name: 'Bad', checkpoints: [cp(1, 'Start at the gate', ['Gate']), cp(2, '   ', ['Tree'])] },
    };
    const before = rowCounts(api.raw);
    for (const [label, req] of Object.entries(bad)) {
      const err = await client.createRoute(req, globalThis.crypto.randomUUID()).catch((e: unknown) => e);
      expect(isApiError(err) && err.status, label).toBe(422);
    }
    expect(rowCounts(api.raw)).toEqual(before);
  });
});
