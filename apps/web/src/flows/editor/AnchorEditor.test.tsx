// **Validates: Requirements 21.1, 21.2, 21.3, 21.4, 21.5** (optional checkpoint anchors)
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RouteDraft } from '@ghostroute/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeGeolocation, removeGeolocation } from '../../geo/testGeolocation';
import {
  DraftProvider,
  hydrateDraftState,
  initialDraftState,
  useDraft,
  type DraftContextValue,
  type DraftState,
} from '../../store/draftStore';
import { ACCURACY_ERROR, ANCHOR_OPTIONAL_COPY, LAT_ERROR, LNG_ERROR, POOR_ACCURACY_WARNING } from './AnchorEditor';
import { CheckpointEditorScreen } from './CheckpointEditorScreen';
import { PreviewMode } from './PreviewMode';

afterEach(() => {
  cleanup();
  removeGeolocation();
});

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cue = (id: string, description: string) => ({ id, description });
const draft: RouteDraft = {
  checkpoints: [
    { id: A, instruction: 'Start at the gate', landmarkCues: [cue(A, 'Blue gate')] },
    { id: B, instruction: 'Stop at the kiosk', landmarkCues: [cue(B, 'Yellow kiosk')] },
  ],
  landmarks: [],
  clarificationQuestions: [],
};
const start: DraftState = { ...initialDraftState, draft, routeName: 'Test', source: 'local' };

let ctx: DraftContextValue;
function Spy() {
  ctx = useDraft();
  return null;
}
const renderEditor = (state: DraftState, path = '/create/edit') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <DraftProvider initialState={state}>
        <Spy />
        <Routes>
          <Route path="/create/edit" element={<CheckpointEditorScreen />} />
          <Route path="/create/preview" element={<PreviewMode />} />
          <Route path="/create" element={<p>CREATE</p>} />
        </Routes>
      </DraftProvider>
    </MemoryRouter>,
  );

const openForm = (i: number) => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Enter or pick a point' })[i]!);
};
// One manual form only: the map picker no longer renders its own lat/lng fields, so labels are unambiguous.
const field = (label: string) => screen.getByLabelText(new RegExp(label)) as HTMLInputElement;

describe('Anchor authoring', () => {
  it('is optional: the route stays publishable with no anchors, with copy that says so', () => {
    renderEditor(start);
    expect((screen.getByRole('button', { name: /Preview & publish/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getAllByText(ANCHOR_OPTIONAL_COPY).length).toBe(2);
    expect(screen.getByText(/GPS point \(start point\) \(optional\)/)).toBeTruthy();
    expect(screen.getByText(/GPS point \(destination\) \(optional\)/)).toBeTruthy();
  });

  it('manual entry validates every field and saves source "manual"', () => {
    renderEditor(start);
    openForm(0);
    fireEvent.change(field('Latitude'), { target: { value: '95' } });
    fireEvent.change(field('Longitude'), { target: { value: 'abc' } });
    fireEvent.change(field('How precise'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save GPS point' }));
    expect(screen.getByText(LAT_ERROR)).toBeTruthy();
    expect(screen.getByText(LNG_ERROR)).toBeTruthy();
    expect(screen.getByText(ACCURACY_ERROR)).toBeTruthy();
    expect(ctx.checkpoints[0]?.anchor).toBeUndefined();

    fireEvent.change(field('Latitude'), { target: { value: '6.52' } });
    fireEvent.change(field('Longitude'), { target: { value: '3.37' } });
    fireEvent.change(field('How precise'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save GPS point' }));
    expect(ctx.checkpoints[0]?.anchor).toMatchObject({ lat: 6.52, lng: 3.37, accuracyM: 15, source: 'manual' });
    expect(screen.getByTestId('anchor-summary-0').textContent).toContain('6.52000, 3.37000');
  });

  it('"Use my current location" saves a device anchor, warns on poor accuracy, and remove clears it', async () => {
    const fake = installFakeGeolocation();
    fake.nextCurrent = { position: { lat: 6.51, lng: 3.36, accuracy: 400 } };
    renderEditor(start);
    fireEvent.click(screen.getAllByRole('button', { name: 'Use my current location' })[1]!);
    await waitFor(() => expect(ctx.checkpoints[1]?.anchor).toBeDefined());
    expect(ctx.checkpoints[1]?.anchor).toMatchObject({ lat: 6.51, lng: 3.36, accuracyM: 400, source: 'device' });
    expect(screen.getByText(POOR_ACCURACY_WARNING)).toBeTruthy();
    expect(ctx.checkpoints[0]?.anchor).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Remove GPS point: checkpoint 2' }));
    expect(ctx.checkpoints[1]?.anchor).toBeUndefined();
  });

  it('a denied location read saves nothing and offers manual entry', async () => {
    const fake = installFakeGeolocation();
    fake.nextCurrent = { code: 1 };
    renderEditor(start);
    fireEvent.click(screen.getAllByRole('button', { name: 'Use my current location' })[0]!);
    await screen.findByText(/Location access is off/);
    expect(ctx.checkpoints[0]?.anchor).toBeUndefined();
  });

  it('renders exactly one latitude and one longitude field in the open form', () => {
    renderEditor(start);
    openForm(0);
    expect(screen.getAllByLabelText('Latitude')).toHaveLength(1);
    expect(screen.getAllByLabelText('Longitude')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Set location' })).toBeNull();
  });

  it('anchor survives draft -> preview -> serialize and reload', async () => {
    const r = renderEditor(start);
    openForm(0);
    fireEvent.change(field('Latitude'), { target: { value: '6.5' } });
    fireEvent.change(field('Longitude'), { target: { value: '3.35' } });
    fireEvent.change(field('How precise'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save GPS point' }));

    fireEvent.click(screen.getByRole('button', { name: /Preview & publish/ }));
    expect((await screen.findByTestId('preview-anchor')).textContent).toContain('6.50000, 3.35000');

    const saved = JSON.parse(JSON.stringify(ctx.serialize()));
    r.unmount();
    const restored = hydrateDraftState(saved);
    expect(restored?.draft?.checkpoints[0]?.anchor).toMatchObject({ lat: 6.5, lng: 3.35, accuracyM: 20, source: 'manual' });
    expect(restored?.draft?.checkpoints[1]?.anchor).toBeUndefined();

    renderEditor(restored!, '/create/preview');
    expect((await screen.findByTestId('preview-anchor')).textContent).toContain('6.50000, 3.35000');
  });
});
