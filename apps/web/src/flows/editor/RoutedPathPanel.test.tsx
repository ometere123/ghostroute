// **Validates: Requirements 8.4, 8.5, 8.6, 8.7, 8.8, 9.1** (stale route path in the editor)
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { hashAnchoredCheckpoints, type GeoRouteResponse, type RoutedPath, type RouteDraft } from '@ghostroute/core';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeoResult } from '../../api/geoClient';
import {
  DraftProvider,
  hydrateDraftState,
  initialDraftState,
  isDraftRoutedPathStale,
  publishableRoutedPath,
  serializeDraftState,
  useDraft,
  type DraftContextValue,
  type DraftState,
} from '../../store/draftStore';
import {
  NEED_TWO_ANCHORS_MESSAGE,
  RECALCULATE_LABEL,
  RECALC_CLEARED_NOTE,
  RoutedPathPanel,
  STALE_BADGE_TEXT,
  type GeoRouteCall,
} from './RoutedPathPanel';

afterEach(cleanup);

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const anchor = (lat: number, lng: number) => ({ lat, lng, accuracyM: 10, source: 'manual' as const, capturedAt: '2026-01-01T00:00:00.000Z' });
const P1 = anchor(6.5, 3.3);
const P2 = anchor(6.51, 3.31);
const draft: RouteDraft = {
  checkpoints: [
    { id: A, instruction: 'Start', landmarkCues: [{ id: A, description: 'Blue gate' }], anchor: P1 },
    { id: B, instruction: 'Stop', landmarkCues: [{ id: B, description: 'Kiosk' }], anchor: P2 },
  ],
  landmarks: [],
  clarificationQuestions: [],
};
const path = (computedFor: string): RoutedPath => ({
  mode: 'walk',
  distanceM: 100,
  durationS: 80,
  geometry: [
    { lat: 6.5, lng: 3.3 },
    { lat: 6.51, lng: 3.31 },
  ],
  computedFor,
  provider: 'geoapify',
  savedBy: 'author',
  attribution: 'Powered by Geoapify',
  computedAt: '2026-01-01T00:00:00.000Z',
});
const fresh = path(hashAnchoredCheckpoints([P1, P2]));
const start: DraftState = { ...initialDraftState, draft, routeName: 'T', source: 'local', routedPath: fresh };

let ctx: DraftContextValue;
function Spy() {
  ctx = useDraft();
  return null;
}
function setup(route: GeoRouteCall, state = start) {
  return render(
    <DraftProvider initialState={state}>
      <Spy />
      <RoutedPathPanel route={route} />
    </DraftProvider>,
  );
}
const never: GeoRouteCall = () => Promise.reject(new Error('must not be called'));
const okRoute = (): GeoResult<GeoRouteResponse> => {
  const { computedFor: _c, savedBy: _s, ...bare } = fresh;
  return { state: 'ok', data: { route: { ...bare, legs: [] } } };
};

describe('stale routed path in the editor', () => {
  it('is current with the provenance label, and publishable, until an anchor changes', () => {
    setup(never);
    expect(screen.getByTestId('routed-path-current').textContent).toBe('Route path from Geoapify, saved by the route author');
    expect(screen.queryByText(STALE_BADGE_TEXT)).toBeNull();
    expect(publishableRoutedPath(ctx.state)).toEqual(fresh);
  });

  it('an anchor change marks it stale, shows the badge and button, and strips it from publishing', () => {
    setup(never);
    act(() => void ctx.updateCheckpoint(1, { anchor: anchor(6.6, 3.4) }));
    expect(screen.getByTestId('routed-path-stale').textContent).toContain(STALE_BADGE_TEXT);
    expect(screen.getByRole('button', { name: RECALCULATE_LABEL })).toBeTruthy();
    expect(screen.queryByTestId('routed-path-current')).toBeNull();
    expect(isDraftRoutedPathStale(ctx.state)).toBe(true);
    expect(publishableRoutedPath(ctx.state)).toBeUndefined();
  });

  it('a reorder marks it stale', () => {
    setup(never);
    act(() => void ctx.moveCheckpointDown(0));
    expect(screen.getByRole('button', { name: RECALCULATE_LABEL })).toBeTruthy();
  });

  it('recalculate sends only the anchored points, then the new path is current and publishable', async () => {
    const sent: unknown[] = [];
    setup(async (input) => {
      sent.push(input);
      return okRoute();
    });
    act(() => void ctx.updateCheckpoint(1, { anchor: anchor(6.6, 3.4) }));
    fireEvent.click(screen.getByRole('button', { name: RECALCULATE_LABEL }));
    await waitFor(() => expect(screen.queryByText(STALE_BADGE_TEXT)).toBeNull());
    expect(sent).toEqual([{ mode: 'walk', waypoints: [{ lat: 6.5, lng: 3.3 }, { lat: 6.6, lng: 3.4 }] }]);
    expect(isDraftRoutedPathStale(ctx.state)).toBe(false);
    expect(publishableRoutedPath(ctx.state)?.computedFor).toBe(hashAnchoredCheckpoints([P1, anchor(6.6, 3.4)]));
  });

  it('a failed recalculation clears the geometry and says maps use not-roads connectors', async () => {
    setup(async () => ({ state: 'offline' }));
    act(() => void ctx.updateCheckpoint(1, { anchor: anchor(6.6, 3.4) }));
    fireEvent.click(screen.getByRole('button', { name: RECALCULATE_LABEL }));
    expect((await screen.findByTestId('routed-path-message')).textContent).toContain(RECALC_CLEARED_NOTE);
    expect(ctx.state.routedPath).toBeUndefined();
    expect(screen.queryByRole('button', { name: RECALCULATE_LABEL })).toBeNull();
  });

  it('cannot recalculate with fewer than two anchored checkpoints', () => {
    setup(never);
    act(() => void ctx.updateCheckpoint(1, { anchor: undefined }));
    expect((screen.getByRole('button', { name: RECALCULATE_LABEL }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(NEED_TWO_ANCHORS_MESSAGE)).toBeTruthy();
  });

  it('serialize and hydrate keep the path; a corrupted one is dropped and the draft still loads', () => {
    const back = hydrateDraftState(JSON.parse(JSON.stringify(serializeDraftState(start))));
    expect(back?.routedPath).toEqual(fresh);
    const raw = JSON.parse(JSON.stringify(serializeDraftState(start))) as Record<string, unknown>;
    raw['routedPath'] = { ...fresh, geometry: [{ lat: 999, lng: 0 }] };
    const dropped = hydrateDraftState(raw);
    expect(dropped).not.toBeNull();
    expect(dropped?.routedPath).toBeUndefined();
  });
});
