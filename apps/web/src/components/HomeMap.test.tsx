import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_MAP_BROKEN_MESSAGE, HOME_MAP_OFFLINE_MESSAGE, HomeMap } from './HomeMap';
import { FakeMap, FakeMarker, fakeMapLibre, resetFakes } from './maps/fakeMapLibre.testutil';

const ctl = vi.hoisted(() => ({
  webgl: true,
  online: true,
  load: (): Promise<unknown> => Promise.reject(new Error('not configured')),
}));
vi.mock('./maps/webgl', () => ({ hasWebGL: () => ctl.webgl }));
vi.mock('../hooks/useOnlineStatus', () => ({ useOnlineStatus: () => ctl.online }));
vi.mock('./maps/loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./maps/loadMapLibre')>()),
  loadMapLibre: () => ctl.load(),
}));

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

beforeEach(() => {
  resetFakes();
  ctl.webgl = true;
  ctl.online = true;
  ctl.load = () => Promise.resolve(fakeMapLibre);
});
afterEach(() => cleanup());

describe('HomeMap', () => {
  it('shows the map with OpenFreeMap and Geoapify attribution, and drops a pin on tap', async () => {
    const onPin = vi.fn();
    render(<HomeMap onPinChange={onPin} />);
    await flush();
    expect(screen.getByTestId('map-attribution').textContent).toContain('OpenFreeMap');
    expect(screen.getByTestId('geoapify-attribution').textContent).toContain('Geoapify');
    act(() => (FakeMap.instances[0] as FakeMap).emit('click', { lngLat: { lat: 6.1234567, lng: 3.7654321 } }));
    expect(onPin).toHaveBeenCalledWith({ lat: 6.123457, lng: 3.765432 });
  });

  it('centres on a focus place without saving a pin', async () => {
    const { rerender } = render(<HomeMap />);
    await flush();
    rerender(<HomeMap focus={{ lat: 6.5, lng: 3.4 }} />);
    const map = FakeMap.instances[0] as FakeMap;
    expect(map.jumpToCalls).toHaveLength(1);
    expect((FakeMarker.instances[0] as FakeMarker).options['draggable']).toBe(false);
  });

  it('falls back to the hero and the Adventure demo when offline', () => {
    ctl.online = false;
    render(<HomeMap />);
    expect(screen.getByTestId('home-map-fallback').textContent).toContain(HOME_MAP_OFFLINE_MESSAGE);
    expect(screen.getByTestId('demo-start-panel')).toBeTruthy();
    expect(FakeMap.instances).toHaveLength(0);
  });

  it('falls back without WebGL and when the library fails to load', async () => {
    ctl.webgl = false;
    const { unmount } = render(<HomeMap />);
    expect(screen.getByTestId('home-map-fallback').textContent).toContain(HOME_MAP_BROKEN_MESSAGE);
    unmount();
    ctl.webgl = true;
    ctl.load = () => Promise.reject(new Error('chunk'));
    render(<HomeMap />);
    await flush();
    expect(screen.getByTestId('home-map-fallback')).toBeTruthy();
  });
});
