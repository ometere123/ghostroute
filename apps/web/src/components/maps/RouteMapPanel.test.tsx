import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Checkpoint } from '@ghostroute/core';
import { FakeMap, fakeMapLibre, resetFakes } from './fakeMapLibre.testutil';
import { CONNECTOR_LEGEND } from './geoMapModel';
import { FALLBACK_MESSAGES, NO_ANCHOR_MESSAGE, RouteMapPanel } from './RouteMapPanel';
import type { RouteMapNodeStatus } from './types';

const ctl = vi.hoisted(() => ({
  webgl: true,
  load: (): Promise<unknown> => Promise.reject(new Error('not configured')),
}));
vi.mock('./webgl', () => ({ hasWebGL: () => ctl.webgl }));
vi.mock('./loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./loadMapLibre')>()),
  loadMapLibre: () => ctl.load(),
}));

function cp(i: number, anchored: boolean): Checkpoint {
  const hex = i.toString(16).padStart(12, '0');
  return {
    id: `00000000-0000-4000-8000-${hex}`,
    instruction: `Step ${i + 1}`,
    landmarkCues: [{ id: `10000000-0000-4000-8000-${hex}`, description: 'the blue gate' }],
    ...(anchored
      ? { anchor: { lat: 6.5 + i * 0.001, lng: 3.3 + i * 0.001, accuracyM: 10, capturedAt: '2024-01-01T00:00:00.000Z', source: 'manual' as const } }
      : {}),
  };
}

const statuses = (n: number, current: number): RouteMapNodeStatus[] =>
  Array.from({ length: n }, (_, i) => (i < current ? 'confirmed' : i === current ? 'current' : 'pending'));

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  resetFakes();
  ctl.webgl = true;
  ctl.load = () => Promise.resolve(fakeMapLibre);
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const panel = (view: string) => screen.getByTestId('route-map-panel').getAttribute('data-view') === view;

describe('RouteMapPanel', () => {
  it('disables Geographic and Hybrid with an explanation when no checkpoint has an anchor', () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, false), cp(1, false)]} statuses={statuses(2, 0)} currentIndex={0} />);
    expect(screen.getByRole('button', { name: /Geographic/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: /Hybrid/ })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: /Adventure/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(NO_ANCHOR_MESSAGE)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Geographic/ }).getAttribute('aria-describedby')).toBeTruthy();
    expect(panel('adventure')).toBe(true);
  });

  it('defaults to Hybrid online with anchors, always shows attribution, and labels connectors', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true), cp(2, true)]} statuses={statuses(3, 1)} currentIndex={1} mode="author" />);
    await flush();
    expect(panel('hybrid')).toBe(true);
    expect(screen.getByTestId('adventure-map')).toBeTruthy();
    expect(screen.getByTestId('map-attribution').textContent).toContain('OpenStreetMap');
    expect(screen.getByTestId('map-attribution').textContent).toContain('OpenFreeMap');
    expect(screen.getByText(CONNECTOR_LEGEND)).toBeTruthy();
    expect(document.querySelectorAll('[data-marker-index]')).toHaveLength(3);
    const map = FakeMap.instances[0] as FakeMap;
    expect(map.options['attributionControl']).toBe(false);
    expect(map.layers.find((l) => l['id'] === 'gr-connectors')?.['paint']).toMatchObject({ 'line-dasharray': [2, 2] });
  });

  it('shows attribution but no legend when there is nothing to connect', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, false)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    expect(screen.getByTestId('map-attribution')).toBeTruthy();
    expect(screen.queryByTestId('connector-legend')).toBeNull();
  });

  it('never shows future anchors to a traveler with hideFuture', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, false), cp(2, true)]} statuses={statuses(3, 0)} currentIndex={0} hideFuture />);
    await flush();
    expect(Array.from(document.querySelectorAll('[data-marker-index]')).map((e) => e.getAttribute('data-marker-index'))).toEqual(['0']);
    cleanup();
    render(<RouteMapPanel routeId="r2" checkpoints={[cp(0, false), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} hideFuture />);
    expect(screen.getByRole('button', { name: /Hybrid/ })).toHaveProperty('disabled', true);
  });

  it('plots the GPS fix with an accuracy circle', async () => {
    render(
      <RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} currentFix={{ lat: 6.5, lng: 3.3, accuracyM: 25 }} />,
    );
    await flush();
    expect(document.querySelector('[data-marker="fix"]')).toBeTruthy();
    const map = FakeMap.instances[0] as FakeMap;
    const data = map.sources.get('gr-accuracy')?.data as { features: unknown[] };
    expect(data.features).toHaveLength(1);
    expect(map.fitBoundsCalls).toHaveLength(1);
  });

  it('falls back to Adventure with a ghost message when MapLibre fails to load', async () => {
    ctl.load = () => Promise.reject(new Error('chunk failed'));
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    expect(panel('adventure')).toBe(true);
    expect(screen.getByText(FALLBACK_MESSAGES['load-error'])).toBeTruthy();
  });

  it('falls back when the style fails before the map loads', async () => {
    FakeMap.autoLoad = false;
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    expect(panel('hybrid')).toBe(true);
    act(() => (FakeMap.instances[0] as FakeMap).emit('error', new Error('style 503')));
    expect(panel('adventure')).toBe(true);
    expect(screen.getByText(FALLBACK_MESSAGES['style-error'])).toBeTruthy();
    expect((FakeMap.instances[0] as FakeMap).removed).toBe(true);
  });
  it('keeps a loaded map when a single tile later fails', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    act(() => (FakeMap.instances[0] as FakeMap).emit('error', new Error('tile 503')));
    expect(panel('hybrid')).toBe(true);
    expect(screen.queryByTestId('map-fallback')).toBeNull();
  });  it('falls back when the device goes offline, and returns when back online', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    act(() => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
      window.dispatchEvent(new Event('offline'));
    });
    expect(panel('adventure')).toBe(true);
    expect(screen.getByText(FALLBACK_MESSAGES.offline)).toBeTruthy();
    act(() => window.dispatchEvent(new Event('online')));
    expect(panel('hybrid')).toBe(true);
  });

  it('falls back when WebGL is unavailable (real jsdom check)', async () => {
    const real = await vi.importActual<typeof import('./webgl')>('./webgl');
    vi.spyOn(console, 'error').mockImplementation(() => undefined); // jsdom logs "getContext not implemented"
    ctl.webgl = real.hasWebGL();
    expect(ctl.webgl).toBe(false);
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    expect(panel('adventure')).toBe(true);
    expect(screen.getByText(FALLBACK_MESSAGES['no-webgl'])).toBeTruthy();
  });

  it('remembers the chosen view in sessionStorage only, by keyboard', async () => {
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    await flush();
    const geo = screen.getByRole('button', { name: /Geographic/ });
    geo.focus();
    fireEvent.click(geo);
    await flush();
    expect(panel('geographic')).toBe(true);
    expect(window.sessionStorage.getItem('ghostroute.mapView.r')).toBe('geographic');
    cleanup();
    render(<RouteMapPanel routeId="r" checkpoints={[cp(0, true), cp(1, true)]} statuses={statuses(2, 0)} currentIndex={0} />);
    expect(panel('geographic')).toBe(true);
  });
});
