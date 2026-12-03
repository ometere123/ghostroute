// Property 38: Switching map views preserves journey state
// **Validates: Requirements 23.3**
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { useState } from 'react';
import type { Checkpoint } from '@ghostroute/core';
import { FakeMap, fakeMapLibre, resetFakes } from './fakeMapLibre.testutil';
import { RouteMapPanel } from './RouteMapPanel';
import type { MapView, RouteMapNodeStatus } from './types';

const ctl = vi.hoisted(() => ({
  webgl: true,
  load: (): Promise<unknown> => Promise.reject(new Error('not configured')),
}));
vi.mock('./webgl', () => ({ hasWebGL: () => ctl.webgl }));
vi.mock('./loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./loadMapLibre')>()),
  loadMapLibre: () => ctl.load(),
}));

interface Journey {
  currentIndex: number;
  statuses: RouteMapNodeStatus[];
  confirmedCount: number;
}

type Step = MapView | 'offline' | 'online' | 'tileError';

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

const hex12 = (i: number) => i.toString(16).padStart(12, '0');

const journeyArb = fc
  .integer({ min: 2, max: 8 })
  .chain((n) =>
    fc.record({
      anchored: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      coords: fc.array(fc.record({ lat: fc.double({ min: -60, max: 60, noNaN: true }), lng: fc.double({ min: -170, max: 170, noNaN: true }) }), { minLength: n, maxLength: n }),
      currentIndex: fc.integer({ min: 0, max: n - 1 }),
      ahead: fc.array(fc.constantFrom<RouteMapNodeStatus>('pending', 'uncertain', 'reported', 'blocked'), { minLength: n, maxLength: n }),
      hideFuture: fc.boolean(),
      mode: fc.constantFrom<'author' | 'traveler'>('author', 'traveler'),
      startOnline: fc.boolean(),
      loadFails: fc.boolean(),
      fix: fc.option(fc.record({ lat: fc.double({ min: -60, max: 60, noNaN: true }), lng: fc.double({ min: -170, max: 170, noNaN: true }), accuracyM: fc.double({ min: 1, max: 500, noNaN: true }) }), { nil: null }),
      steps: fc.array(fc.constantFrom<Step>('adventure', 'geographic', 'hybrid', 'offline', 'online', 'tileError'), { minLength: 1, maxLength: 8 }),
    }),
  );

describe('Property 38: Switching map views preserves journey state', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('journey state is deep-equal before and after any sequence of view switches and fallbacks', async () => {
    await fc.assert(
      fc.asyncProperty(journeyArb, async (g) => {
        resetFakes();
        window.sessionStorage.clear();
        ctl.webgl = true;
        ctl.load = g.loadFails ? () => Promise.reject(new Error('chunk failed')) : () => Promise.resolve(fakeMapLibre);
        let online = g.startOnline;
        const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);

        const checkpoints: Checkpoint[] = g.anchored.map((a, i) => ({
          id: `00000000-0000-4000-8000-${hex12(i)}`,
          instruction: `Step ${i + 1}`,
          landmarkCues: [{ id: `10000000-0000-4000-8000-${hex12(i)}`, description: 'a kiosk' }],
          ...(a ? { anchor: { ...(g.coords[i] as { lat: number; lng: number }), accuracyM: 10, capturedAt: '2024-01-01T00:00:00.000Z', source: 'map-pin' as const } } : {}),
        }));
        const statuses = g.ahead.map((s, i) => (i < g.currentIndex ? 'confirmed' : i === g.currentIndex ? 'current' : s));
        const initial: Journey = deepFreeze({
          currentIndex: g.currentIndex,
          statuses,
          confirmedCount: statuses.filter((s) => s === 'confirmed').length,
        });
        const snapshot = structuredClone(initial);
        deepFreeze(checkpoints);
        let latest: Journey = initial;
        let renders = 0;

        // The harness owns the journey. RouteMapPanel takes no callbacks, so the only ways it could alter
        // journey state are mutating the (frozen) props, or causing the harness to re-render with new state.
        function Harness() {
          const [journey] = useState<Journey>(initial);
          latest = journey;
          renders += 1;
          return (
            <RouteMapPanel
              routeId="route-p38"
              checkpoints={checkpoints}
              statuses={journey.statuses}
              currentIndex={journey.currentIndex}
              hideFuture={g.hideFuture}
              mode={g.mode}
              currentFix={g.fix}
            />
          );
        }

        const { container } = render(<Harness />);
        await act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });

        for (const step of g.steps) {
          if (step === 'offline' || step === 'online') {
            online = step === 'online';
            act(() => {
              window.dispatchEvent(new Event(step));
            });
          } else if (step === 'tileError') {
            const live = FakeMap.instances.filter((m) => !m.removed);
            act(() => {
              for (const m of live) m.emit('error', new Error('tile 503'));
            });
          } else {
            const button = container.querySelector<HTMLButtonElement>(`[data-view-option="${step}"]`);
            if (button) fireEvent.click(button);
          }
          await act(async () => {
            await Promise.resolve();
            await Promise.resolve();
          });
          expect(latest).toBe(initial);
        }

        expect(latest).toEqual(snapshot);
        expect(initial).toEqual(snapshot);
        // View switches re-render the panel only, never the journey owner.
        expect(renders).toBe(1);
        // The only thing persisted is the presentational view choice.
        const keys = Object.keys(window.sessionStorage);
        expect(keys.every((k) => k === 'ghostroute.mapView.route-p38')).toBe(true);
        cleanup();
        onLineSpy.mockRestore();
      }),
      { numRuns: 100 },
    );
  }, 120_000);
});
