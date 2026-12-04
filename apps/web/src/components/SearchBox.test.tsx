import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GeoResult } from '../api/geoClient';
import type { GeoAutocompleteResponse } from '@ghostroute/core';
import { NO_RESULTS_MESSAGE, SearchBox, SEARCH_UNAVAILABLE_MESSAGE } from './SearchBox';

const one = { label: 'Blue Gate Market', placeType: 'amenity', lat: 6.5, lng: 3.3 };
type R = GeoResult<GeoAutocompleteResponse>;
const ok = (candidates: typeof one[]): R => ({ state: 'ok', data: { candidates, attribution: 'Powered by Geoapify' } });

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function typeAndSettle(text: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
}

describe('SearchBox', () => {
  it('debounces 250 ms and sends nothing under 3 characters', async () => {
    const search = vi.fn(async () => ok([]));
    render(<SearchBox search={search} onConfirm={vi.fn()} />);
    await typeAndSettle('ab');
    expect(search).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'abc' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(249);
    });
    expect(search).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('never selects a single result; needs a pick and then Confirm place', async () => {
    const onConfirm = vi.fn();
    const onPreview = vi.fn();
    render(<SearchBox search={async () => ok([one])} onConfirm={onConfirm} onPreview={onPreview} />);
    await typeAndSettle('blue gate');
    const opt = screen.getByRole('option');
    expect(opt.getAttribute('aria-selected')).toBe('false');
    expect((screen.getByRole('button', { name: 'Confirm place' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onPreview).not.toHaveBeenCalled();
    fireEvent.click(opt);
    expect(onPreview).toHaveBeenCalledWith(one);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm place' }));
    expect(onConfirm).toHaveBeenCalledWith(one);
  });

  it('arrow keys only highlight; Enter picks', async () => {
    const onPreview = vi.fn();
    render(<SearchBox search={async () => ok([one])} onConfirm={vi.fn()} onPreview={onPreview} />);
    await typeAndSettle('blue gate');
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(onPreview).not.toHaveBeenCalled();
    expect(screen.getByRole('option').getAttribute('aria-selected')).toBe('false');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('option').getAttribute('aria-selected')).toBe('true');
  });

  it('shows no-results differently from an error, and keeps the typed text', async () => {
    const { rerender } = render(<SearchBox search={async () => ok([])} onConfirm={vi.fn()} />);
    await typeAndSettle('nowhere');
    expect(screen.getByRole('status').textContent).toContain(NO_RESULTS_MESSAGE);
    rerender(<SearchBox search={async (): Promise<R> => ({ state: 'error', message: 'Server broke.' })} onConfirm={vi.fn()} />);
    await typeAndSettle('nowhere2');
    expect(screen.getByRole('status').textContent).toContain('Server broke.');
    expect(screen.getByRole('status').textContent).not.toContain(NO_RESULTS_MESSAGE);
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('nowhere2');
  });

  it.each([
    ['quota-exhausted', SEARCH_UNAVAILABLE_MESSAGE],
    ['rate-limited', 'try again shortly'],
    ['no-key', 'not set up'],
    ['offline', 'offline'],
  ] as const)('shows honest copy for %s', async (state, copy) => {
    render(<SearchBox search={async (): Promise<R> => ({ state })} onConfirm={vi.fn()} />);
    await typeAndSettle('blue gate');
    expect(screen.getByRole('status').textContent).toContain(copy);
    expect(screen.getByRole('button', { name: 'Use these coordinates' })).toBeTruthy();
  });

  it('disables search when offline but keeps coordinates and attribution', () => {
    render(<SearchBox offline onConfirm={vi.fn()} />);
    expect((screen.getByRole('combobox') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('offline');
    expect(screen.getByText('Powered by Geoapify')).toBeTruthy();
  });

  it('validates manual coordinates', () => {
    const onManualPoint = vi.fn();
    render(<SearchBox onConfirm={vi.fn()} onManualPoint={onManualPoint} onRequestMapPin={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '95' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use these coordinates' }));
    expect(onManualPoint).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '6.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use these coordinates' }));
    expect(onManualPoint).toHaveBeenCalledWith({ lat: 6.5, lng: 3 });
  });
});
