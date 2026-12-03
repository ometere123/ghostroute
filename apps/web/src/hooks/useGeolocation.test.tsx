// **Validates: Requirements 22.1, 22.3, 22.7** (geolocation states, start on action, watch lifecycle)
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeGeolocation, removeGeolocation, type FakeGeo } from '../geo/testGeolocation';
import { useGeolocation, type UseGeolocation } from './useGeolocation';

let api: UseGeolocation;
function Probe() {
  api = useGeolocation();
  return <p data-testid="state">{api.state}</p>;
}
const state = () => screen.getByTestId('state').textContent;
let fake: FakeGeo | null = null;

afterEach(() => {
  cleanup();
  fake?.restore();
  fake = null;
  removeGeolocation();
});

describe('useGeolocation', () => {
  it('does nothing until start() is called', async () => {
    fake = installFakeGeolocation('granted');
    render(<Probe />);
    expect(state()).toBe('idle');
    expect(fake.watchPosition).not.toHaveBeenCalled();
    expect(fake.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('granted: a precise fix gives the granted state and the position', async () => {
    fake = installFakeGeolocation('granted');
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(fake!.watchPosition).toHaveBeenCalledTimes(1));
    expect((fake.watchPosition.mock.calls[0]?.[2] as PositionOptions).enableHighAccuracy).toBe(true);
    act(() => fake!.emit({ lat: 6.5, lng: 3.35, accuracy: 12 }));
    expect(state()).toBe('granted');
    expect(api.fix).toMatchObject({ lat: 6.5, lng: 3.35, accuracyM: 12 });
  });

  it('poor accuracy: a wide accuracy radius gives the poor-accuracy state', async () => {
    fake = installFakeGeolocation();
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(fake!.watchPosition).toHaveBeenCalled());
    act(() => fake!.emit({ lat: 6.5, lng: 3.35, accuracy: 900 }));
    expect(state()).toBe('poor-accuracy');
  });

  it('denied: a permission error gives denied', async () => {
    fake = installFakeGeolocation();
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(fake!.watchPosition).toHaveBeenCalled());
    act(() => fake!.fail(1));
    expect(state()).toBe('denied');
  });

  it('denied: the Permissions API saying denied never starts a watch', async () => {
    fake = installFakeGeolocation('denied');
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(state()).toBe('denied'));
    expect(fake.watchPosition).not.toHaveBeenCalled();
  });

  it('unavailable: no geolocation support gives unavailable', async () => {
    removeGeolocation();
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(state()).toBe('unavailable'));
  });

  it('unavailable: a position-unavailable error gives unavailable; a timeout gives error', async () => {
    fake = installFakeGeolocation();
    render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(fake!.watchPosition).toHaveBeenCalled());
    act(() => fake!.fail(2));
    expect(state()).toBe('unavailable');
    act(() => fake!.fail(3));
    expect(state()).toBe('error');
  });

  it('capture() reads one position and does not start a watch', async () => {
    fake = installFakeGeolocation();
    render(<Probe />);
    let got: Awaited<ReturnType<UseGeolocation['capture']>> = null;
    await act(async () => {
      got = await api.capture();
    });
    expect(got).toMatchObject({ lat: 6.5, lng: 3.35 });
    expect(fake.watchPosition).not.toHaveBeenCalled();
    fake.nextCurrent = { code: 1 };
    await act(async () => {
      got = await api.capture();
    });
    expect(got).toBeNull();
    expect(state()).toBe('denied');
  });

  it('stops watching on stop(), on unmount, and while the page is hidden', async () => {
    fake = installFakeGeolocation();
    const first = render(<Probe />);
    act(() => api.start());
    await waitFor(() => expect(fake!.activeWatchers()).toBe(1));
    act(() => api.stop());
    expect(fake.activeWatchers()).toBe(0);
    expect(state()).toBe('idle');

    act(() => api.start());
    await waitFor(() => expect(fake!.activeWatchers()).toBe(1));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(fake.activeWatchers()).toBe(0);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(fake.activeWatchers()).toBe(1);

    first.unmount();
    expect(fake.activeWatchers()).toBe(0);
    delete (document as unknown as Record<string, unknown>)['visibilityState'];
  });
});
