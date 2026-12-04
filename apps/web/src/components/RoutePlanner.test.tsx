import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { evaluatePublishGate } from '@ghostroute/core';
import { toGeoDraft } from '../flows/PlanRoute/toGeoDraft';
import type { GeoResult } from '../api/geoClient';
import type { GeoRouteResponse } from '@ghostroute/core';
import {
  NO_ROUTE_MESSAGE,
  NOT_ROADS_NOTE,
  OSM_ATTRIBUTION,
  QUOTA_PLANNER_MESSAGE,
  RoutePlanner,
  type PlannedRoute,
} from './RoutePlanner';

afterEach(cleanup);

const ROUTE: PlannedRoute = {
  mode: 'walk',
  distanceM: 1200,
  durationS: 900,
  geometry: [
    { lat: 6.5, lng: 3.3 },
    { lat: 6.51, lng: 3.31 },
    { lat: 6.52, lng: 3.32 },
  ],
  legs: [
    {
      steps: [
        { instruction: 'Head north', provenance: 'provider', coordinate: { lat: 6.5, lng: 3.3 } },
        { instruction: 'Turn right', provenance: 'provider', coordinate: { lat: 6.51, lng: 3.31 } },
      ],
    },
  ],
  provider: 'geoapify',
  attribution: 'Powered by Geoapify',
  computedAt: '2026-01-01T00:00:00.000Z',
};

type RouteFn = NonNullable<Parameters<typeof RoutePlanner>[0]['route']>;
const answer = (r: GeoResult<GeoRouteResponse>): RouteFn => vi.fn(async () => r) as unknown as RouteFn;

function setBoth(rerender: (pin: { lat: number; lng: number }) => void) {
  fireEvent.click(screen.getByRole('button', { name: 'Set origin' }));
  fireEvent.click(within(screen.getByTestId('panel-origin')).getByRole('button', { name: 'Use the map pin' }));
  rerender({ lat: 6.6, lng: 3.4 });
  fireEvent.click(screen.getByRole('button', { name: 'Set destination' }));
  fireEvent.click(within(screen.getByTestId('panel-destination')).getByRole('button', { name: 'Use the map pin' }));
}

function renderPlanner(route: RouteFn, onTurn = vi.fn()) {
  const ui = (pin: { lat: number; lng: number }) => (
    <RoutePlanner mapPin={pin} route={route} offline={false} onTurnIntoGhostRoute={onTurn} />
  );
  const view = render(ui({ lat: 6.5, lng: 3.3 }));
  setBoth((pin) => view.rerender(ui(pin)));
  return { onTurn };
}

describe('RoutePlanner', () => {
  it('offers Walking and Driving only after two confirmed places', () => {
    const route = answer({ state: 'ok', data: { route: ROUTE } });
    const view = render(<RoutePlanner mapPin={{ lat: 6.5, lng: 3.3 }} route={route} offline={false} onTurnIntoGhostRoute={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Walking' })).toBeNull();
    expect(screen.getByTestId('modes-hint')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Set origin' }));
    fireEvent.click(within(screen.getByTestId('panel-origin')).getByRole('button', { name: 'Use the map pin' }));
    expect(screen.queryByRole('button', { name: 'Walking' })).toBeNull();
    view.rerender(<RoutePlanner mapPin={{ lat: 6.6, lng: 3.4 }} route={route} offline={false} onTurnIntoGhostRoute={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Set destination' }));
    fireEvent.click(within(screen.getByTestId('panel-destination')).getByRole('button', { name: 'Use the map pin' }));
    expect(screen.getByRole('button', { name: 'Walking' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Driving' })).toBeTruthy();
    expect(route).not.toHaveBeenCalled();
  });

  it('shows provider distance, duration and attribution, and hands the route over on "Turn into a GhostRoute"', async () => {
    const route = answer({ state: 'ok', data: { route: ROUTE } });
    const { onTurn } = renderPlanner(route);
    fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
    const result = await screen.findByTestId('route-result');
    expect(result.textContent).toContain('1.2 km');
    expect(result.textContent).toContain('15 min');
    expect(result.textContent).toContain('calculated by the provider');
    expect(result.textContent).toContain('straight-line, not walking distance');
    expect(screen.getByTestId('planner-attribution').textContent).toContain('Powered by Geoapify');
    expect(screen.getByTestId('planner-attribution').textContent).toContain(OSM_ATTRIBUTION);
    fireEvent.click(screen.getByRole('button', { name: 'Turn into a GhostRoute' }));
    expect(onTurn).toHaveBeenCalledWith({ route: ROUTE, mode: 'walk' });
  });

  it('says no route was found and draws nothing', async () => {
    renderPlanner(answer({ state: 'ok', data: { route: null } }));
    fireEvent.click(screen.getByRole('button', { name: 'Driving' }));
    const box = await screen.findByTestId('no-route');
    expect(box.textContent).toContain(NO_ROUTE_MESSAGE);
    expect(screen.queryByTestId('pins-connector')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn into a GhostRoute' })).toBeNull();
  });

  it('on quota exhaustion shows the unavailable message and a dashed "not roads" connector between the pins', async () => {
    renderPlanner(answer({ state: 'quota-exhausted' }));
    fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
    const box = await screen.findByTestId('planner-failure');
    expect(box.textContent).toContain(QUOTA_PLANNER_MESSAGE);
    expect(screen.getByTestId('pins-connector').textContent).toContain(NOT_ROADS_NOTE);
    expect(screen.getByTestId('pins-connector').textContent).toContain('straight-line, not walking distance');
    // Pins and coordinates stay available.
    expect(screen.getByRole('button', { name: 'Change origin' })).toBeTruthy();
  });

  it('uses honest offline copy', async () => {
    renderPlanner(answer({ state: 'offline' }));
    fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
    await waitFor(() => expect(screen.getByTestId('planner-failure').getAttribute('data-code')).toBe('offline'));
    expect(screen.getByTestId('planner-failure').textContent).toContain('offline');
  });

  it('turns the provider steps into a draft whose empty cues keep the publish gate closed', () => {
    const ids = Array.from({ length: 4 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    let n = 0;
    const { draft } = toGeoDraft({ route: ROUTE, mode: 'walk', attribution: ROUTE.attribution, now: ROUTE.computedAt, newId: () => ids[n++]! });
    expect(draft.checkpoints).toHaveLength(2);
    expect(draft.checkpoints.every((c) => c.landmarkCues.length === 0)).toBe(true);
    expect(evaluatePublishGate(draft).canPublish).toBe(false);
  });
});
