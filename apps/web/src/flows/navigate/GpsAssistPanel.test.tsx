import 'fake-indexeddb/auto';
// **Validates: Requirements 22.1, 22.2, 22.3, 22.4, 22.5, 22.6** (GPS assist is a hint and never confirms)
import { createInitialState, type GeographicAnchor, type RouteSnapshot } from '@ghostroute/core';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeGeolocation, removeGeolocation, type FakeGeo } from '../../geo/testGeolocation';
import { __resetDbForTests, __wipeDbForTests } from '../../idb/db';
import { saveRoute } from '../../idb/routes';
import { GpsAssistPanel, NO_ANCHOR_MESSAGE } from './GpsAssistPanel';
import { JourneyScreen } from './JourneyScreen';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const ANCHOR: GeographicAnchor = { lat: 6.5, lng: 3.35, accuracyM: 10, capturedAt: '2025-01-01T10:00:00.000Z', source: 'manual' };
const cp = (n: number, anchor?: GeographicAnchor) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  instruction: `Instruction number ${n}`,
  landmarkCues: [{ id: `10000000-0000-4000-8000-00000000000${n}`, description: `Landmark cue ${n}` }],
  ...(anchor ? { anchor } : {}),
});
const snapshot = (): RouteSnapshot => ({
  id: ROUTE_ID,
  name: 'Test route',
  checkpoints: [cp(1, ANCHOR), cp(2), cp(3)],
  version: 1,
  status: 'PUBLISHED',
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-01T10:00:00.000Z',
});
const active = () => ({ ...createInitialState(3), status: 'ACTIVE' as const });

let fake: FakeGeo;
beforeEach(async () => {
  fake = installFakeGeolocation('granted');
  await __wipeDbForTests();
});
afterEach(async () => {
  cleanup();
  fake.restore();
  removeGeolocation();
  await __resetDbForTests();
});

describe('GpsAssistPanel', () => {
  it('without an anchor shows the landmarks message and never starts GPS', () => {
    const r = render(<GpsAssistPanel navState={active()} anchor={undefined} />);
    expect(r.getByTestId('gps-panel').textContent).toContain(NO_ANCHOR_MESSAGE);
    expect(fake.watchPosition).not.toHaveBeenCalled();
  });

  it('near the anchor: shows state, accuracy, straight-line distance and a hint that names the landmark', async () => {
    const r = render(<GpsAssistPanel navState={active()} anchor={ANCHOR} cueText="the blue gate" />);
    await waitFor(() => expect(fake.watchPosition).toHaveBeenCalled());
    act(() => fake.emit({ lat: 6.5, lng: 3.35, accuracy: 8 }));
    expect(r.getByTestId('gps-state').textContent).toBe('GPS is working');
    expect(r.getByTestId('gps-accuracy').textContent).toContain('8 m');
    expect(r.getByTestId('gps-distance').textContent).toContain('straight-line');
    expect(r.getByTestId('gps-hint').textContent).toContain('You may be close — look for the blue gate');
    expect(r.queryByRole('button')).toBeNull(); // the panel itself has no way to confirm
  });

  it('a poor-accuracy fix gives no near hint', async () => {
    const r = render(<GpsAssistPanel navState={active()} anchor={ANCHOR} />);
    await waitFor(() => expect(fake.watchPosition).toHaveBeenCalled());
    act(() => fake.emit({ lat: 6.5, lng: 3.35, accuracy: 400 }));
    expect(r.getByTestId('gps-state').textContent).toContain('not precise enough');
    expect(r.getByTestId('gps-hint').textContent).not.toContain('close');
  });

  it('denied: says so and points back to the landmarks', async () => {
    const r = render(<GpsAssistPanel navState={active()} anchor={ANCHOR} />);
    await waitFor(() => expect(fake.watchPosition).toHaveBeenCalled());
    act(() => fake.fail(1));
    expect(r.getByTestId('gps-state').textContent).toContain('landmarks');
  });

  it('stops watching when unmounted', async () => {
    const r = render(<GpsAssistPanel navState={active()} anchor={ANCHOR} />);
    await waitFor(() => expect(fake.activeWatchers()).toBe(1));
    r.unmount();
    expect(fake.activeWatchers()).toBe(0);
  });
});

const journey = () => (
  <MemoryRouter initialEntries={[`/route/${ROUTE_ID}`]}>
    <Routes>
      <Route path="/route/:id" element={<JourneyScreen />} />
    </Routes>
  </MemoryRouter>
);

describe('JourneyScreen GPS assist', () => {
  it('is off by default, never auto-confirms, and stops watching when paused (UNCERTAIN) and when complete', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    const r = render(journey());
    fireEvent.click(await r.findByRole('button', { name: 'Start' }));
    await r.findByTestId('checkpoint-card');
    const toggle = r.getByTestId('gps-toggle') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(fake.watchPosition).not.toHaveBeenCalled();

    fireEvent.click(toggle);
    await waitFor(() => expect(fake.activeWatchers()).toBe(1));
    act(() => fake.emit({ lat: 6.5, lng: 3.35, accuracy: 5 }));
    await r.findByText(/You may be close/);
    // standing on the anchor does not advance the journey
    expect(r.getByTestId('progress-text').textContent).toBe('0 of 3 confirmed');
    expect(r.getByTestId('checkpoint-instruction').textContent).toBe('Instruction number 1');

    fireEvent.click(r.getByRole('button', { name: "I can't find it" }));
    await r.findByTestId('recovery-view');
    expect(fake.activeWatchers()).toBe(0);

    fireEvent.click(r.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(fake.activeWatchers()).toBe(1));

    // checkpoint 2 has no anchor
    fireEvent.click(await r.findByRole('button', { name: "I'm here" }));
    await waitFor(() => expect(r.getByTestId('gps-panel').textContent).toContain(NO_ANCHOR_MESSAGE));
    expect(fake.activeWatchers()).toBe(0);

    fireEvent.click(r.getByRole('button', { name: "I'm here" }));
    await r.findByText('Instruction number 3');
    fireEvent.click(r.getByRole('button', { name: "I'm here" }));
    await waitFor(() => expect(r.queryByTestId('gps-toggle')).toBeNull());
    expect(fake.activeWatchers()).toBe(0);
  }, 30_000);
});
