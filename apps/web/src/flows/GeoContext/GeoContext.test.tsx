// Workflow B lookup flow. Requirements 6.3, 6.4, 6.5, 6.6.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { GeoPlaceCandidate } from '@ghostroute/core';
import { ClarificationQuestionCard } from '../../components/ClarificationQuestionCard';
import { DraftProvider, useDraft, type DraftContextValue } from '../../store/draftStore';
import { stateFor, VALID_DRAFT } from '../create/gateFixtures';
import { choicesFor, GeoContextPanel, GPS_DENIED_MESSAGE, TOO_SHORT_MESSAGE, UNVERIFIED_LABEL, type GeoContextPanelProps } from './GeoContext';

afterEach(cleanup);

let draft: DraftContextValue;
function Spy() {
  draft = useDraft();
  return null;
}

const cand = (label: string, lat = 6.5, lng = 3.4): GeoPlaceCandidate => ({ label, placeType: 'amenity', lat, lng });
const okSearch = (candidates: GeoPlaceCandidate[]): NonNullable<GeoContextPanelProps['search']> => async () => ({
  state: 'ok',
  data: { candidates, attribution: 'Powered by Geoapify' },
});

function setup(props: GeoContextPanelProps = {}) {
  render(
    <DraftProvider initialState={stateFor(VALID_DRAFT)}>
      <Spy />
      <GeoContextPanel now={() => '2026-01-01T00:00:00.000Z'} {...props} />
    </DraftProvider>,
  );
}
const findButtons = () => screen.getAllByRole('button', { name: /^Find on map/ });

describe('GeoContext lookup', () => {
  it('lists a single candidate without selecting it, and the anchor stays unset', async () => {
    setup({ search: okSearch([cand('Synthetic Gate')]) });
    fireEvent.click(findButtons()[0]!);
    expect(await screen.findAllByTestId('place-candidate')).toHaveLength(1);
    expect(draft.checkpoints[0]!.anchor).toBeUndefined();
  });

  it('picking a candidate sets a provider anchor on the matching checkpoint only', async () => {
    setup({ search: okSearch([cand('Synthetic Gate', 6.51, 3.41), cand('Other Gate')]) });
    fireEvent.click(findButtons()[0]!);
    fireEvent.click((await screen.findAllByTestId('place-candidate'))[0]!);
    await waitFor(() => expect(draft.checkpoints[0]!.anchor?.provenance).toBe('provider'));
    expect(draft.checkpoints[0]!.anchor).toMatchObject({ lat: 6.51, lng: 3.41 });
    expect(draft.checkpoints[0]!.landmarkCues[0]!.provenance).toBe('provider');
    expect(draft.checkpoints[1]!.anchor).toBeUndefined();
  });

  it('"None of these / unmapped" keeps it unresolved, unanchored and unverified', async () => {
    setup({ search: okSearch([cand('Synthetic Gate')]) });
    fireEvent.click(findButtons()[0]!);
    fireEvent.click(await screen.findByTestId('place-unmapped'));
    await waitFor(() => expect(draft.checkpoints[0]!.landmarkCues[0]!.provenance).toBe('unresolved'));
    expect(draft.checkpoints[0]!.anchor).toBeUndefined();
    expect(screen.getAllByTestId('landmark-status')[0]!.textContent).toBe(UNVERIFIED_LABEL);
  });

  it('GPS needs consent first, then sets a user-confirmed device anchor', async () => {
    let asked = 0;
    setup({ getFix: async () => { asked += 1; return { lat: 6.6, lng: 3.5, accuracyM: 12, timestamp: 0 }; } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Confirm with GPS/ })[0]!);
    expect(asked).toBe(0);
    expect(draft.checkpoints[0]!.anchor).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Allow location and use it' }));
    await waitFor(() => expect(draft.checkpoints[0]!.anchor?.provenance).toBe('user-confirmed'));
    expect(draft.checkpoints[0]!.anchor?.source).toBe('device');
    expect(asked).toBe(1);
  });

  it('denied GPS says so and sets nothing', async () => {
    setup({ getFix: () => Promise.reject('denied') });
    fireEvent.click(screen.getAllByRole('button', { name: /^Confirm with GPS/ })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Allow location and use it' }));
    expect(await screen.findByText(new RegExp(GPS_DENIED_MESSAGE.slice(0, 20)))).toBeTruthy();
    expect(draft.checkpoints[0]!.anchor).toBeUndefined();
  });

  it.each([
    ['quota', { state: 'quota-exhausted' as const }, /unavailable today/i],
    ['no key', { state: 'no-key' as const }, /not set up/i],
    ['offline', { state: 'offline' as const }, /offline/i],
    ['zero results', { state: 'ok' as const, data: { candidates: [], attribution: 'x' } }, /No places found/i],
  ])('%s shows honest copy and leaves the flow usable', async (_n, result, copy) => {
    setup({ search: async () => result });
    fireEvent.click(findButtons()[0]!);
    expect(await screen.findByText(copy)).toBeTruthy();
    expect(draft.checkpoints[0]!.anchor).toBeUndefined();
    expect((findButtons()[0] as HTMLButtonElement).disabled).toBe(false);
  });

  it('a landmark under 3 characters is not searched', async () => {
    let calls = 0;
    render(
      <DraftProvider
        initialState={stateFor({
          ...VALID_DRAFT,
          checkpoints: [{ ...VALID_DRAFT.checkpoints[0]!, landmarkCues: [{ id: VALID_DRAFT.checkpoints[0]!.landmarkCues[0]!.id, description: 'ab' }] }, VALID_DRAFT.checkpoints[1]!],
        })}
      >
        <GeoContextPanel search={async () => { calls += 1; return { state: 'offline' }; }} />
      </DraftProvider>,
    );
    await act(async () => { fireEvent.click(findButtons()[0]!); });
    expect(screen.getByText(new RegExp(TOO_SHORT_MESSAGE.slice(0, 25)))).toBeTruthy();
    expect(calls).toBe(0);
  });

  it('the area is only a bias passed to the search, never written to a checkpoint', async () => {
    const seen: unknown[] = [];
    setup({ search: async (i) => { seen.push(i.bias); return { state: 'ok', data: { candidates: [], attribution: 'x' } }; } });
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '6.5' } });
    fireEvent.change(screen.getByLabelText('Longitude'), { target: { value: '3.4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Use these coordinates' }));
    fireEvent.click(findButtons()[0]!);
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toEqual({ lat: 6.5, lon: 3.4 });
    expect(draft.checkpoints.every((c) => c.anchor === undefined)).toBe(true);
  });
});

describe('lookup candidate list selection', () => {
  // Property 47: No automatic selection, including a single candidate
  // **Validates: Requirements 6.3, 6.4**
  it('Property 47: the card resolves nothing until the author acts', () => {
    const label = fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,30}$/);
    fc.assert(
      fc.property(
        fc.array(fc.record({ label, placeType: fc.constantFrom('amenity', 'street'), lat: fc.double({ min: -90, max: 90, noNaN: true }), lng: fc.double({ min: -180, max: 180, noNaN: true }) }), { minLength: 1, maxLength: 20 }),
        (cs) => {
          let resolved = 0;
          render(
            <ClarificationQuestionCard
              question={{ id: 'q', text: 'Which place?', targetType: 'LANDMARK', targetId: 'c', status: 'UNRESOLVED' }}
              candidates={choicesFor(cs)}
              allowUnmapped
              onResolve={() => { resolved += 1; return { ok: true }; }}
            />,
          );
          expect(screen.getAllByTestId('place-candidate')).toHaveLength(cs.length);
          expect(resolved).toBe(0);
          expect(new Set(choicesFor(cs).map((c) => c.label)).size).toBe(cs.length);
          cleanup();
        },
      ),
      { numRuns: 100 },
    );
  });
});
