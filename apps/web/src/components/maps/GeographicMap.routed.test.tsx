// Geo-discovery 9.1. Requirements 8.3, 8.5, 8.7, 8.8.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { hashAnchoredCheckpoints, type Checkpoint, type RoutedPath } from '@ghostroute/core';
import { FakeMap, fakeMapLibre, resetFakes } from './fakeMapLibre.testutil';
import { CONNECTOR_LEGEND, ROUTED_PATH_LABEL, buildGeoModel } from './geoMapModel';
import { GeographicMap } from './GeographicMap';
import type { RouteMapNodeStatus } from './types';

const ctl = vi.hoisted(() => ({ load: (): Promise<unknown> => Promise.reject(new Error('x')) }));
vi.mock('./webgl', () => ({ hasWebGL: () => true }));
vi.mock('./loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./loadMapLibre')>()),
  loadMapLibre: () => ctl.load(),
}));

function cp(i: number): Checkpoint {
  const hex = i.toString(16).padStart(12, '0');
  return {
    id: `00000000-0000-4000-8000-${hex}`,
    instruction: `Step ${i + 1}`,
    landmarkCues: [{ id: `10000000-0000-4000-8000-${hex}`, description: 'the blue gate' }],
    anchor: { lat: 6.5 + i * 0.001, lng: 3.3 + i * 0.001, accuracyM: 10, capturedAt: '2024-01-01T00:00:00.000Z', source: 'manual' },
  };
}
const cps = [cp(0), cp(1), cp(2)];
const statuses: RouteMapNodeStatus[] = ['current', 'pending', 'pending'];

function path(over: Partial<RoutedPath> = {}): RoutedPath {
  return {
    mode: 'walk',
    distanceM: 1530,
    durationS: 1260,
    geometry: [
      { lat: 6.5, lng: 3.3 },
      { lat: 6.5005, lng: 3.3005 },
      { lat: 6.502, lng: 3.302 },
    ],
    computedFor: hashAnchoredCheckpoints(cps.map((c) => c.anchor)),
    provider: 'geoapify',
    savedBy: 'author',
    attribution: 'Powered by Geoapify',
    computedAt: '2024-01-01T00:00:00.000Z',
    ...over,
  };
}

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  resetFakes();
  ctl.load = () => Promise.resolve(fakeMapLibre);
});
afterEach(cleanup);

const input = { checkpoints: cps, statuses, currentIndex: 0, mode: 'author' as const };

describe('GeographicMap routed path', () => {
  it('draws a solid line, exact label, stored stats and Geoapify attribution for a valid path', async () => {
    render(<GeographicMap {...input} routedPath={path()} />);
    await flush();
    await act(async () => FakeMap.instances[0]?.emit('load'));
    const legend = screen.getByTestId('routed-legend');
    expect(legend.textContent).toContain('Route path from Geoapify, saved by the route author');
    expect(screen.getByTestId('routed-stats').textContent).toBe('1.5 km, 21 min (walking)');
    expect(screen.getByTestId('geoapify-attribution')).toBeTruthy();
    expect(screen.queryByText(CONNECTOR_LEGEND)).toBeNull();
    const map = FakeMap.instances[0] as FakeMap;
    const routed = map.layers.find((l) => l['id'] === 'gr-routed') as { paint: Record<string, unknown> };
    expect(routed.paint['line-dasharray']).toBeUndefined();
    const data = map.sources.get('gr-routed')?.data as { features: unknown[] };
    expect(data.features).toHaveLength(1);
  });

  it('never uses "verified" or "official" in any provenance wording', async () => {
    render(<GeographicMap {...input} routedPath={path()} />);
    await flush();
    const text = `${ROUTED_PATH_LABEL} ${screen.getByTestId('routed-legend').textContent} ${screen.getByTestId('map-attribution').textContent}`;
    expect(text).not.toMatch(/verified|official/i);
    expect(ROUTED_PATH_LABEL).toBe('Route path from Geoapify, saved by the route author');
  });

  it.each([
    ['missing', undefined],
    ['stale', path({ computedFor: 'deadbeefdeadbeef' })],
    ['corrupted', { ...path(), geometry: [{ lat: 1, lng: 1 }] }],
    ['garbage', 'not a path'],
  ])('shows only dashed "not roads" connectors when the path is %s', async (_n, rp) => {
    render(<GeographicMap {...input} routedPath={rp} />);
    await flush();
    expect(screen.queryByTestId('routed-legend')).toBeNull();
    expect(screen.queryByTestId('geoapify-attribution')).toBeNull();
    expect(screen.getByTestId('connector-legend').textContent).toMatch(/not roads/);
    const model = buildGeoModel({ ...input, routedPath: rp });
    expect(model.routed).toBeNull();
    expect(model.connectors).toHaveLength(2);
  });

  it('does not preview future checkpoints to a traveler with a routed path', () => {
    const model = buildGeoModel({ ...input, mode: 'traveler', hideFuture: true, routedPath: path() });
    expect(model.routed).toBeNull();
    expect(model.markers).toHaveLength(1);
  });
});
