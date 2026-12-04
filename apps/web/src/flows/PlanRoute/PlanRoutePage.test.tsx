import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { DraftProvider, useDraft } from '../../store/draftStore';
import { PlanRoutePage } from './PlanRoutePage';
import { parsePlanOrigin } from './planOrigin';
import type { PlannedRoute } from '../../components/RoutePlanner';
import { FakeMap, FakeMarker, fakeMapLibre, resetFakes } from '../../components/maps/fakeMapLibre.testutil';

// The map runs on a fake MapLibre (jsdom has no WebGL).
vi.mock('../../components/maps/webgl', () => ({ hasWebGL: () => true }));
vi.mock('../../components/maps/loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/maps/loadMapLibre')>()),
  loadMapLibre: () => Promise.resolve(fakeMapLibre),
}));

beforeEach(resetFakes);
afterEach(cleanup);

const ROUTE: PlannedRoute = {
  mode: 'walk',
  distanceM: 500,
  durationS: 400,
  geometry: [{ lat: 6.5, lng: 3.3 }, { lat: 6.51, lng: 3.31 }],
  legs: [{ steps: [{ instruction: 'Head north', provenance: 'provider', coordinate: { lat: 6.5, lng: 3.3 } }, { instruction: 'Arrive', provenance: 'provider' }] }],
  provider: 'geoapify',
  attribution: 'Powered by Geoapify',
  computedAt: '2026-01-01T00:00:00.000Z',
};

// Distinct from ROUTE: 3 steps (so a converted draft has 3 checkpoints) and a different distance.
const ROUTE_DRIVE: PlannedRoute = {
  ...ROUTE,
  mode: 'drive',
  distanceM: 900,
  durationS: 120,
  legs: [
    {
      steps: [
        { instruction: 'Head north', provenance: 'provider' },
        { instruction: 'Turn left', provenance: 'provider' },
        { instruction: 'Arrive', provenance: 'provider' },
      ],
    },
  ],
};

function Editor() {
  const loc = useLocation();
  const { checkpoints, gate } = useDraft();
  return (
    <p data-testid="editor">
      {loc.pathname}|{checkpoints.length}|{checkpoints.every((c) => c.landmarkCues.length === 0) ? 'no-cues' : 'cues'}|
      {gate?.canPublish ? 'can-publish' : 'blocked'}
    </p>
  );
}

function Url() {
  const loc = useLocation();
  return <p data-testid="url">{`${loc.pathname}${loc.search}${loc.hash}`}</p>;
}

type Entry = string | { pathname: string; state?: unknown };
function renderPage(route: unknown, entry: Entry = '/plan') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <DraftProvider>
        <Url />
        <Routes>
          <Route path="/plan" element={<PlanRoutePage route={route as never} offline={false} />} />
          <Route path="/create/edit" element={<Editor />} />
        </Routes>
      </DraftProvider>
    </MemoryRouter>,
  );
}

function typeCoords(slot: 'origin' | 'destination', lat: string, lng: string) {
  const name = new RegExp(`^(Set|Change) ${slot}$`);
  fireEvent.click(screen.getByRole('button', { name }));
  const panel = screen.getByTestId(`panel-${slot}`);
  const form = within(panel).getAllByRole('form', { name: 'Type coordinates' })[0]!;
  fireEvent.change(within(form).getByLabelText('Latitude'), { target: { value: lat } });
  fireEvent.change(within(form).getByLabelText('Longitude'), { target: { value: lng } });
  fireEvent.click(within(form).getByRole('button', { name: 'Use these coordinates' }));
}

interface Deferred {
  resolve(r: unknown): void;
  signal: AbortSignal | undefined;
}
/** A route function whose answers the test settles by hand, in any order. */
function manualRoute() {
  const calls: Deferred[] = [];
  const fn = vi.fn(
    (_input: unknown, signal?: AbortSignal) =>
      new Promise((resolve) => {
        calls.push({ resolve, signal });
      }),
  );
  return { fn, calls };
}
const ok = (route: PlannedRoute) => ({ state: 'ok' as const, data: { route } });
const settle = (d: Deferred, route: PlannedRoute) => act(async () => d.resolve(ok(route)));

describe('PlanRoutePage', () => {
  it('puts the provider draft into the draft store and opens the editor, with empty cues and a closed gate', async () => {
    const route = vi.fn(async () => ok(ROUTE));
    renderPage(route);
    typeCoords('origin', '6.5', '3.3');
    typeCoords('destination', '6.6', '3.4');
    fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Turn into a GhostRoute' }));
    expect(screen.getByTestId('editor').textContent).toBe('/create/edit|2|no-cues|blocked');
  });

  describe('route preview on the map (before conversion)', () => {
    it('passes the provider geometry and both end markers to the map, fits the bounds, and labels it as provider data', async () => {
      renderPage(vi.fn(async () => ok(ROUTE)));
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      await screen.findByTestId('route-preview-map');
      await waitFor(() => {
        const preview = FakeMap.instances.find((m) => m.sources.has('gr-routed'));
        expect(preview?.fitBoundsCalls.length).toBeGreaterThan(0);
      });
      const map = FakeMap.instances.find((m) => m.sources.has('gr-routed')) as FakeMap;
      // Geometry is drawn as a solid routed line, [lng, lat] order.
      const data = map.sources.get('gr-routed')?.data as { features: Array<{ geometry: { coordinates: number[][] } }> };
      expect(data.features).toHaveLength(1);
      expect(data.features[0]!.geometry.coordinates).toEqual([
        [3.3, 6.5],
        [3.31, 6.51],
      ]);
      const routed = map.layers.find((l) => l['id'] === 'gr-routed') as { paint: Record<string, unknown> };
      expect(routed.paint['line-dasharray']).toBeUndefined();
      // Origin and destination markers.
      const kinds = FakeMarker.instances.filter((m) => !m.removed).map((m) => m.element.dataset['markerKind']);
      expect(kinds).toContain('start');
      expect(kinds).toContain('destination');
      const starts = FakeMarker.instances.find((m) => m.element.dataset['markerKind'] === 'start')!;
      const dest = FakeMarker.instances.find((m) => m.element.dataset['markerKind'] === 'destination')!;
      expect(starts.lngLat).toEqual([3.3, 6.5]);
      expect(dest.lngLat).toEqual([3.4, 6.6]);
      // fitBounds covers both markers.
      const bounds = map.fitBoundsCalls.at(-1) as [[number, number], [number, number]];
      expect(bounds[0][0]).toBeLessThanOrEqual(3.3);
      expect(bounds[0][1]).toBeLessThanOrEqual(6.5);
      expect(bounds[1][0]).toBeGreaterThanOrEqual(3.4);
      expect(bounds[1][1]).toBeGreaterThanOrEqual(6.6);
      // Provider wording, stats, attribution. Never "verified".
      const legend = screen.getByTestId('routed-legend').textContent ?? '';
      expect(legend).toContain('Route from Geoapify');
      expect(legend).toContain('500 m');
      expect(legend).not.toMatch(/verified|official/i);
      expect(within(screen.getByTestId('route-preview-map')).getByTestId('geoapify-attribution')).toBeTruthy();
    });

    it('keeps the text summary when the map is offline', async () => {
      render(
        <MemoryRouter initialEntries={['/plan']}>
          <DraftProvider>
            <PlanRoutePage route={(async () => ok(ROUTE)) as never} offline />
          </DraftProvider>
        </MemoryRouter>,
      );
      // Offline the planner refuses to start a search, but typed coordinates and a route request still work with the seam.
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      expect((await screen.findByTestId('route-result')).textContent).toContain('500 m');
      expect(screen.getByTestId('route-preview-unavailable')).toBeTruthy();
      expect(screen.queryByTestId('route-preview-map')).toBeNull();
    });
  });

  describe('origin from "Plan a route from here"', () => {
    const state = { origin: { lat: 6.5244, lng: 3.3792, source: 'map-pin' } };

    it('prefills the origin from router state and keeps coordinates out of the URL', () => {
      renderPage(vi.fn(), { pathname: '/plan', state });
      expect(screen.getByTestId('slot-origin').textContent).toContain('6.52440, 3.37920');
      expect(screen.getByTestId('slot-origin').textContent).toContain('Set');
      expect(screen.getByTestId('url').textContent).toBe('/plan');
    });

    it('starts with an empty origin when there is no state (reload) or the state is malformed', () => {
      renderPage(vi.fn(), '/plan');
      expect(screen.getByTestId('slot-origin').textContent).toContain('Not set yet');
      cleanup();
      renderPage(vi.fn(), { pathname: '/plan', state: { origin: { lat: 'x', lng: 3, source: 'map-pin' } } });
      expect(screen.getByTestId('slot-origin').textContent).toContain('Not set yet');
      expect(parsePlanOrigin({ origin: { lat: 91, lng: 0, source: 'manual' } })).toBeNull();
      expect(parsePlanOrigin({ origin: { lat: 1, lng: 2, source: 'gps-guess' } })).toBeNull();
    });

    it('uses the prefilled origin in the route request', async () => {
      const { fn, calls } = manualRoute();
      renderPage(fn, { pathname: '/plan', state });
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      expect(fn.mock.calls[0]![0]).toMatchObject({ waypoints: [{ lat: 6.5244, lng: 3.3792 }, { lat: 6.6, lng: 3.4 }] });
      await settle(calls[0]!, ROUTE);
    });
  });

  describe('routing race', () => {
    it('never shows or converts a stale route when answers arrive out of order', async () => {
      const { fn, calls } = manualRoute();
      renderPage(fn);
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      fireEvent.click(screen.getByRole('button', { name: 'Driving' }));
      expect(calls).toHaveLength(2);
      // The first request is cancelled the moment the mode changes.
      expect(calls[0]!.signal?.aborted).toBe(true);
      expect(calls[1]!.signal?.aborted).toBe(false);
      // While a request is pending, there is nothing to convert.
      expect(screen.queryByRole('button', { name: 'Turn into a GhostRoute' })).toBeNull();
      // The newer answer arrives first, then the stale one.
      await settle(calls[1]!, ROUTE_DRIVE);
      await settle(calls[0]!, ROUTE);
      const result = screen.getByTestId('route-result');
      expect(result.textContent).toContain('900 m');
      expect(result.textContent).not.toContain('500 m');
      fireEvent.click(screen.getByRole('button', { name: 'Turn into a GhostRoute' }));
      expect(screen.getByTestId('editor').textContent).toBe('/create/edit|3|no-cues|blocked');
    });

    it('drops a late answer after the destination changes, and shows nothing to convert', async () => {
      const { fn, calls } = manualRoute();
      renderPage(fn);
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      typeCoords('destination', '6.7', '3.5');
      expect(calls[0]!.signal?.aborted).toBe(true);
      await settle(calls[0]!, ROUTE);
      expect(screen.queryByTestId('route-result')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Turn into a GhostRoute' })).toBeNull();
      expect(screen.queryByTestId('route-preview-map')).toBeNull();
      expect(screen.queryByText('Finding a route...')).toBeNull();
    });

    it('drops a late answer after the origin changes', async () => {
      const { fn, calls } = manualRoute();
      renderPage(fn);
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      typeCoords('origin', '6.55', '3.35');
      await settle(calls[0]!, ROUTE);
      expect(screen.queryByTestId('route-result')).toBeNull();
    });

    it('hides the route and its Turn button while a new mode is pending, then converts only the current mode', async () => {
      const { fn, calls } = manualRoute();
      renderPage(fn);
      typeCoords('origin', '6.5', '3.3');
      typeCoords('destination', '6.6', '3.4');
      fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
      await settle(calls[0]!, ROUTE);
      expect(screen.getByRole('button', { name: 'Turn into a GhostRoute' })).toBeTruthy();
      // Mode switch mid-flight: the walking route must not stay convertible.
      fireEvent.click(screen.getByRole('button', { name: 'Driving' }));
      expect(screen.queryByRole('button', { name: 'Turn into a GhostRoute' })).toBeNull();
      expect(screen.queryByTestId('route-result')).toBeNull();
      await settle(calls[1]!, ROUTE_DRIVE);
      fireEvent.click(screen.getByRole('button', { name: 'Turn into a GhostRoute' }));
      expect(screen.getByTestId('editor').textContent).toBe('/create/edit|3|no-cues|blocked');
    });
  });
});
