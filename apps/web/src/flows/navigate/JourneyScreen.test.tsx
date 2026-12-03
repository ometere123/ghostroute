import 'fake-indexeddb/auto';
import { RECOVERY_FALLBACK_MESSAGE, type RouteSnapshot } from '@ghostroute/core';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { __resetDbForTests, __wipeDbForTests } from '../../idb/db';
import { getJourney } from '../../idb/journeys';
import { getRecipientCredential, saveRecipientCredential } from '../../idb/recipientCredentials';
import { getRoute, saveRoute } from '../../idb/routes';
import { refreshSavedRouteStatus } from '../../idb/syncManager';
import { JourneyScreen, REVOKED_MESSAGE, SAVE_FIRST_MESSAGE } from './JourneyScreen';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const cp = (n: number, recovery?: string) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  instruction: `Instruction number ${n}`,
  landmarkCues: [{ id: `10000000-0000-4000-8000-00000000000${n}`, description: `Landmark cue ${n}` }],
  ...(recovery ? { recoveryInstructions: recovery } : {}),
});
const snapshot = (status: RouteSnapshot['status'] = 'PUBLISHED'): RouteSnapshot => ({
  id: ROUTE_ID,
  name: 'Test route',
  checkpoints: [cp(1, 'Ask at the kiosk.'), cp(2), cp(3)],
  version: 1,
  status,
  createdAt: '2025-01-01T10:00:00.000Z',
  updatedAt: '2025-01-01T10:00:00.000Z',
});

const screen = () => (
  <MemoryRouter initialEntries={[`/route/${ROUTE_ID}`]}>
    <Routes>
      <Route path="/route/:id" element={<JourneyScreen />} />
      <Route path="/saved" element={<p>saved page</p>} />
    </Routes>
  </MemoryRouter>
);

beforeEach(async () => {
  await __wipeDbForTests();
});
afterEach(async () => {
  cleanup();
  await __resetDbForTests();
});

describe('JourneyScreen', () => {
  it('asks the traveler to save the route first when it is not on the device', async () => {
    const { findByText } = render(screen());
    expect(await findByText(SAVE_FIRST_MESSAGE)).toBeTruthy();
  });

  it('shows one checkpoint at a time, persists each step, and resumes after a reload', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    const first = render(screen());
    expect((await first.findByTestId('provenance')).textContent).toContain('version 1');
    fireEvent.click(await first.findByRole('button', { name: 'Start' }));

    expect((await first.findByTestId('checkpoint-instruction')).textContent).toBe('Instruction number 1');
    expect(first.container.textContent).not.toContain('Instruction number 2');
    expect(first.getByTestId('progress-text').textContent).toBe('0 of 3 confirmed');

    fireEvent.click(first.getByRole('button', { name: "I'm here" }));
    await waitFor(() => expect(first.getByTestId('checkpoint-instruction').textContent).toBe('Instruction number 2'));
    expect(first.getByTestId('progress-text').textContent).toBe('1 of 3 confirmed');
    expect(first.container.textContent).not.toContain('Instruction number 3');
    expect((await getJourney(ROUTE_ID))?.currentCheckpointIndex).toBe(1);

    first.unmount();
    const resumed = render(screen());
    expect((await resumed.findByTestId('checkpoint-instruction')).textContent).toBe('Instruction number 2');
  });

  it('UNCERTAIN shows only the fallback message when the author wrote no recovery text, and can go back', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    const r = render(screen());
    fireEvent.click(await r.findByRole('button', { name: 'Start' }));
    fireEvent.click(await r.findByRole('button', { name: "I'm here" }));
    await r.findByText('Instruction number 2');
    fireEvent.click(r.getByRole('button', { name: "I can't find it" }));
    expect((await r.findByTestId('recovery-text')).textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
    fireEvent.click(r.getByRole('button', { name: 'Go back' }));
    await waitFor(() => expect(r.queryByTestId('recovery-view')).toBeNull());
    expect((await getJourney(ROUTE_ID))?.navStatus).toBe('ACTIVE');
  });

  it('reaches the completion screen only after the final checkpoint is confirmed', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    const r = render(screen());
    fireEvent.click(await r.findByRole('button', { name: 'Start' }));
    for (let i = 1; i <= 3; i += 1) {
      expect(r.queryByTestId('journey-complete')).toBeNull();
      await r.findByText(`Instruction number ${i}`);
      fireEvent.click(r.getByRole('button', { name: "I'm here" }));
    }
    expect(await r.findByTestId('journey-complete')).toBeTruthy();
    expect((await getJourney(ROUTE_ID))?.status).toBe('COMPLETED');
  });

  it('a share link for an already saved route replaces a different stored credential, then strips the token', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    await saveRecipientCredential(ROUTE_ID, 'old-token', '2025-01-02T08:00:00.000Z');
    window.history.replaceState(null, '', `/route/${ROUTE_ID}?token=rotated-token`);
    const r = render(
      <MemoryRouter initialEntries={[`/route/${ROUTE_ID}?token=rotated-token`]}>
        <Routes>
          <Route path="/route/:id" element={<JourneyScreen />} />
        </Routes>
      </MemoryRouter>,
    );
    await r.findByTestId('provenance');
    await waitFor(async () => expect((await getRecipientCredential(ROUTE_ID))?.token).toBe('rotated-token'));
    expect(window.location.search).not.toContain('token');
    expect((await getRoute(ROUTE_ID))?.snapshot.version).toBe(1);
  });

  it('a newer server version only records serverVersion; the active journey keeps its snapshot', async () => {
    await saveRoute(snapshot(), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    await saveRecipientCredential(ROUTE_ID, 'device-token', '2025-01-02T08:00:00.000Z');
    const first = render(screen());
    fireEvent.click(await first.findByRole('button', { name: 'Start' }));
    fireEvent.click(await first.findByRole('button', { name: "I'm here" }));
    await first.findByText('Instruction number 2');
    first.unmount();

    const newer: RouteSnapshot = { ...snapshot(), version: 2, checkpoints: [cp(7), cp(8)] };
    await refreshSavedRouteStatus({
      api: { createReport: async () => ({}), getRoute: async () => ({ route: newer, revision: 2 }) as never },
      isOnline: () => true,
    });

    const stored = await getRoute(ROUTE_ID);
    expect(stored?.serverVersion).toBe(2);
    expect(stored?.snapshot.version).toBe(1);
    expect(stored?.snapshot.checkpoints).toHaveLength(3);
    const resumed = render(screen());
    expect((await resumed.findByTestId('checkpoint-instruction')).textContent).toBe('Instruction number 2');
    expect(resumed.getByTestId('provenance').textContent).toContain('version 1');
    expect((await getJourney(ROUTE_ID))?.routeVersion).toBe(1);
  });

  it('blocks start and resume for a revoked route', async () => {
    await saveRoute(snapshot('REVOKED'), { serverCheckedAt: '2025-01-02T08:00:00.000Z' });
    const r = render(screen());
    expect((await r.findByTestId('revoked-panel')).textContent).toContain(REVOKED_MESSAGE);
    expect(r.queryByRole('button', { name: 'Start' })).toBeNull();
  });
});
