import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { DraftProvider, useDraft } from '../../store/draftStore';
import { PlanRoutePage } from './PlanRoutePage';
import type { PlannedRoute } from '../../components/RoutePlanner';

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

describe('PlanRoutePage', () => {
  it('puts the provider draft into the draft store and opens the editor, with empty cues and a closed gate', async () => {
    const route = vi.fn(async () => ({ state: 'ok' as const, data: { route: ROUTE } }));
    render(
      <MemoryRouter initialEntries={['/plan']}>
        <DraftProvider>
          <Routes>
            <Route path="/plan" element={<PlanRoutePage route={route as never} offline={false} />} />
            <Route path="/create/edit" element={<Editor />} />
          </Routes>
        </DraftProvider>
      </MemoryRouter>,
    );
    // Both places come from typed coordinates (no map pin has been dropped in jsdom).
    for (const slot of ['origin', 'destination'] as const) {
      fireEvent.click(screen.getByRole('button', { name: `Set ${slot}` }));
      const panel = screen.getByTestId(`panel-${slot}`);
      const form = within(panel).getAllByRole('form', { name: 'Type coordinates' })[0]!;
      fireEvent.change(within(form).getByLabelText('Latitude'), { target: { value: slot === 'origin' ? '6.5' : '6.6' } });
      fireEvent.change(within(form).getByLabelText('Longitude'), { target: { value: slot === 'origin' ? '3.3' : '3.4' } });
      fireEvent.click(within(form).getByRole('button', { name: 'Use these coordinates' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Walking' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Turn into a GhostRoute' }));
    expect(screen.getByTestId('editor').textContent).toBe('/create/edit|2|no-cues|blocked');
  });
});
