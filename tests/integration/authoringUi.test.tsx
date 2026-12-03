// Task 38: the authoring screens, rendered, talking to the REAL API over HTTP.
// TextInputScreen -> AmbiguityReviewScreen -> CheckpointEditorScreen -> PreviewMode -> PublishSuccessPage.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Outlet, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AmbiguityReviewScreen } from '../../apps/web/src/flows/create/AmbiguityReviewScreen';
import { TextInputScreen } from '../../apps/web/src/flows/create/TextInputScreen';
import { CheckpointEditorScreen } from '../../apps/web/src/flows/editor/CheckpointEditorScreen';
import { PreviewMode } from '../../apps/web/src/flows/editor/PreviewMode';
import { PublishSuccessPage } from '../../apps/web/src/flows/publish/PublishSuccessPage';
import { getAuthorCredential } from '../../apps/web/src/store/authorCredentials';
import { DraftProvider } from '../../apps/web/src/store/draftStore';
import { parseShareUrl } from '../../apps/web/src/flows/home/shareUrl';
import { routeBaseUrlFetch, startTestApi, type TestApi } from './harness';

const DIRECTIONS =
  'Begin at the orange pillar by the school wall. Turn right at the old water pump. ' +
  'Then go past the tall palm and the shop on the corner. Turn at the junction near the shop. ' +
  'Stop at the white bus shelter.';

let api: TestApi;
let restoreFetch: () => void;
let lastLocation = '';

beforeAll(async () => {
  api = await startTestApi();
  restoreFetch = routeBaseUrlFetch(api.baseUrl);
});
afterAll(async () => {
  restoreFetch();
  await api.close();
});
afterEach(cleanup);

function LocationProbe() {
  const l = useLocation();
  lastLocation = `${l.pathname}${l.search}${l.hash}`;
  return null;
}

function CreateLayout() {
  return (
    <DraftProvider>
      <Outlet />
    </DraftProvider>
  );
}

const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });

describe('authoring screens against the real API', () => {
  it('walks from directions to a published route with a one-time author token', async () => {
    render(
      <MemoryRouter initialEntries={['/create']}>
        <LocationProbe />
        <Routes>
          <Route path="/create" element={<CreateLayout />}>
            <Route index element={<TextInputScreen />} />
            <Route path="review" element={<AmbiguityReviewScreen />} />
            <Route path="edit" element={<CheckpointEditorScreen />} />
            <Route path="preview" element={<PreviewMode />} />
            <Route path="published" element={<PublishSuccessPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // 1. Directions -> server compile.
    type(screen.getByLabelText(/your directions/i), DIRECTIONS);
    fireEvent.click(screen.getByRole('button', { name: 'Compile' }));
    await screen.findByRole('heading', { name: 'Review your draft' }, { timeout: 15_000 });
    expect(screen.getByText(/Compiled by GhostRoute server/i)).toBeTruthy();

    // 2. Answer every question. Publishing is blocked until then.
    const cards = screen.getAllByTestId('clarification-card');
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      type(within(card).getByLabelText(/your own answer/i), 'Described by the author in plain words');
      fireEvent.click(within(card).getByRole('button', { name: 'Save answer' }));
    }
    await waitFor(() =>
      expect(screen.getAllByTestId('clarification-card').every((c) => c.getAttribute('data-status') === 'RESOLVED')).toBe(true),
    );
    expect(screen.getByTestId('progress').textContent).toBe(`${cards.length} of ${cards.length} resolved`);

    // 3. Fill the checkpoints the compiler could not give a landmark cue.
    fireEvent.click(screen.getByRole('button', { name: 'Continue to checkpoints' }));
    await screen.findByRole('heading', { name: 'Edit checkpoints' });
    expect((screen.getByRole('button', { name: /preview & publish/i }) as HTMLButtonElement).disabled).toBe(true);
    const items = screen.getAllByTestId(/^checkpoint-item-\d+$/);
    for (const [i, item] of items.entries()) {
      if (within(item).queryAllByLabelText(/^Landmark cue \d+$/).length === 0) {
        fireEvent.click(within(item).getByRole('button', { name: 'Add a landmark cue' }));
        type(within(item).getByLabelText('Landmark cue 1'), `Landmark ${i + 1}, named by the author`);
      }
    }
    type(screen.getByLabelText(/route name/i), 'School road');
    await waitFor(() =>
      expect((screen.getByRole('button', { name: /preview & publish/i }) as HTMLButtonElement).disabled).toBe(false),
    );
    fireEvent.click(screen.getByRole('button', { name: /preview & publish/i }));

    // 4. Preview, then publish.
    await screen.findByRole('heading', { name: 'Preview' });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Publish route' }));
    });
    await screen.findByRole('heading', { name: 'Your route is published!' }, { timeout: 15_000 });

    const shareUrl = (screen.getByLabelText('Share link') as HTMLInputElement).value;
    const authorToken = (screen.getByLabelText('Author token') as HTMLInputElement).value;
    const parsed = parseShareUrl(shareUrl);
    expect(parsed).not.toBeNull();
    expect(authorToken).toHaveLength(43);
    expect(authorToken).not.toBe(parsed?.token);

    // The token is never in the address (router or window) and the credential is on the device.
    expect(lastLocation).toBe('/create/published');
    expect(window.location.href).not.toContain(authorToken);
    expect(window.location.href).not.toContain(parsed!.token);
    expect((await getAuthorCredential(parsed!.routeId))?.authorToken).toBe(authorToken);

    // Exactly one route was created on the server.
    expect((api.raw.prepare('SELECT COUNT(*) AS n FROM routes').get() as { n: number }).n).toBe(1);

    // Acknowledging hides the token.
    fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
    expect(screen.queryByLabelText('Author token')).toBeNull();
  });
});
