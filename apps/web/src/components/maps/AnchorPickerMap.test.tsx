import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  AnchorPickerMap,
  BROKEN_PICKER_MESSAGE,
  OFFLINE_PICKER_MESSAGE,
  OFFLINE_PICKER_MESSAGE_PARENT_FORM,
  parseCoordinates,
} from './AnchorPickerMap';
import { FakeMap, FakeMarker, fakeMapLibre, resetFakes } from './fakeMapLibre.testutil';

const ctl = vi.hoisted(() => ({
  webgl: true,
  load: (): Promise<unknown> => Promise.reject(new Error('not configured')),
}));
vi.mock('./webgl', () => ({ hasWebGL: () => ctl.webgl }));
vi.mock('./loadMapLibre', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./loadMapLibre')>()),
  loadMapLibre: () => ctl.load(),
}));

const flush = () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

beforeEach(() => {
  resetFakes();
  ctl.webgl = true;
  ctl.load = () => Promise.resolve(fakeMapLibre);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AnchorPickerMap', () => {
  it('drops a pin on tap, and dragging it reports the new position', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<AnchorPickerMap value={null} onChange={onChange} label="Checkpoint 1 location" />);
    await flush();
    const map = FakeMap.instances[0] as FakeMap;
    act(() => map.emit('click', { lngLat: { lat: 6.123456789, lng: 3.987654321 } }));
    expect(onChange).toHaveBeenLastCalledWith({ lat: 6.123457, lng: 3.987654 });
    rerender(<AnchorPickerMap value={{ lat: 6.123457, lng: 3.987654 }} onChange={onChange} label="Checkpoint 1 location" />);
    expect(screen.getByTestId('anchor-readout').textContent).toBe('Lat 6.123457, Lng 3.987654');
    const marker = FakeMarker.instances[0] as FakeMarker;
    expect(marker.options['draggable']).toBe(true);
    marker.setLngLat([3.5, 6.5]);
    marker.emit('dragend');
    expect(onChange).toHaveBeenLastCalledWith({ lat: 6.5, lng: 3.5 });
    expect(screen.getByTestId('map-attribution').textContent).toContain('OpenStreetMap');
  });

  it('falls back to manual entry offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const onChange = vi.fn();
    render(<AnchorPickerMap value={null} onChange={onChange} label="Start location" />);
    expect(screen.getByText(OFFLINE_PICKER_MESSAGE)).toBeTruthy();
    expect(FakeMap.instances).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '91' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '3.3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set location' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '6.45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set location' }));
    expect(onChange).toHaveBeenCalledWith({ lat: 6.45, lng: 3.3 });
  });

  it('with showManualEntry={false} renders no coordinate fields and points at the parent form', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<AnchorPickerMap value={null} onChange={() => undefined} label="Start location" showManualEntry={false} />);
    expect(screen.getByText(OFFLINE_PICKER_MESSAGE_PARENT_FORM)).toBeTruthy();
    expect(screen.queryByLabelText('Latitude')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set location' })).toBeNull();
  });

  it('falls back to manual entry when the map fails to load', async () => {
    ctl.load = () => Promise.reject(new Error('chunk failed'));
    render(<AnchorPickerMap value={null} onChange={() => undefined} label="Start location" />);
    await flush();
    expect(screen.getByText(BROKEN_PICKER_MESSAGE)).toBeTruthy();
  });

  it('parses coordinates only inside the valid range', () => {
    expect(parseCoordinates('', '3')).toBeNull();
    expect(parseCoordinates('-90', '180')).toEqual({ lat: -90, lng: 180 });
    expect(parseCoordinates('abc', '3')).toBeNull();
    expect(parseCoordinates('0', '-180.1')).toBeNull();
  });
});
