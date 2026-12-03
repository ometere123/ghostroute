// **Validates: Requirements 4.6, 5.4, 5.5, 5.6, 6.1, 7.1**
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RECOVERY_FALLBACK_MESSAGE, type RouteDraft } from '@ghostroute/core';
import { DraftProvider, initialDraftState, type DraftState } from '../../store/draftStore';
import { getAuthorCredential } from '../../store/authorCredentials';
import { PreviewMode } from './PreviewMode';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const AUTHOR_TOKEN = 'Abc_def-'.repeat(5) + 'xyz';

const draft: RouteDraft = {
  checkpoints: [
    {
      id: A,
      instruction: '  Start at the blue gate.  ',
      landmarkCues: [{ id: A, description: 'Blue gate' }, { id: 'a2', description: 'Kiosk on the right' }],
      recoveryInstructions: 'Ask at the kiosk.',
    },
    { id: B, instruction: 'Walk to the mango tree.', landmarkCues: [{ id: B, description: 'Mango tree' }] },
    { id: C, instruction: 'Stop at the yellow door.', landmarkCues: [{ id: C, description: 'Yellow door' }], recoveryInstructions: '   ' },
  ],
  landmarks: [],
  clarificationQuestions: [],
};

const stateWith = (d: RouteDraft | null, routeName = 'Synthetic route'): DraftState => ({
  ...initialDraftState,
  draft: d,
  routeName,
  source: 'local',
});

function Where() {
  const loc = useLocation();
  const s = loc.state as { authorToken?: string } | null;
  return (
    <p data-testid="where">
      {loc.pathname}|{loc.search}|{s?.authorToken ?? ''}
    </p>
  );
}

function renderPreview(initial: DraftState) {
  return render(
    <MemoryRouter initialEntries={['/create/preview']}>
      <DraftProvider initialState={initial}>
        <Routes>
          <Route path="/create/preview" element={<PreviewMode />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </DraftProvider>
    </MemoryRouter>,
  );
}

const publishButton = () => screen.getByRole('button', { name: 'Publish route' }) as HTMLButtonElement;
const overview = () => within(screen.getByRole('list', { name: 'All checkpoints' }));

describe('PreviewMode', () => {
  it('redirects to /create when there is no draft', () => {
    renderPreview(stateWith(null));
    expect(screen.getByTestId('where').textContent).toMatch(/^\/create\|/);
  });

  it('lists checkpoints in exactly the array order with unmodified text', () => {
    renderPreview(stateWith(draft));
    const items = screen.getAllByTestId('overview-instruction').map((n) => n.textContent);
    expect(items).toEqual(draft.checkpoints.map((c) => c.instruction));
    expect(overview().getAllByRole('listitem')).toHaveLength(3);
  });

  it('shows one step at a time with author text, cues and the author-preview label; steps with Next and Previous', () => {
    renderPreview(stateWith(draft));
    expect(screen.getByText(/Author preview — travelers only see one step at a time and confirm each/)).toBeTruthy();
    expect(screen.getByText('Step 1 of 3')).toBeTruthy();
    expect(screen.getByTestId('preview-instruction').textContent).toBe(draft.checkpoints[0]?.instruction);
    const cues = within(screen.getByTestId('preview-cues')).getAllByRole('listitem');
    expect(cues.map((c) => c.textContent)).toEqual(['Blue gate', 'Kiosk on the right']);
    expect(screen.getByTestId('preview-recovery').textContent).toBe('Ask at the kiosk.');
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
    expect(screen.getByTestId('preview-instruction').textContent).toBe('Walk to the mango tree.');
    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(screen.getByText('Step 1 of 3')).toBeTruthy();
  });

  it('shows the exact fixed fallback message when recovery text is missing or blank', () => {
    renderPreview(stateWith(draft));
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('preview-recovery').textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('preview-recovery').textContent).toBe(RECOVERY_FALLBACK_MESSAGE);
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('disables Publish and explains why, with a link back to editing, when the gate fails', () => {
    const broken: RouteDraft = {
      ...draft,
      checkpoints: [{ id: A, instruction: '', landmarkCues: [] }, ...draft.checkpoints.slice(1)],
    };
    renderPreview(stateWith(broken));
    expect(publishButton().disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('Cannot publish yet');
    expect(screen.getAllByRole('link', { name: 'Back to editing' })[0]?.getAttribute('href')).toBe('/create/edit');
  });

  it('disables Publish until the route has a name', () => {
    renderPreview(stateWith(draft, ''));
    expect(publishButton().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Route name'), { target: { value: 'My route' } });
    expect(publishButton().disabled).toBe(false);
  });

  it('keeps the same Idempotency-Key across a retry, then saves the token and navigates with state only', async () => {
    const keys: (string | undefined)[] = [];
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        keys.push((init.headers as Record<string, string>)['Idempotency-Key']);
        throw new TypeError('network down');
      })
      .mockImplementationOnce(async (_url: string, init: RequestInit) => {
        keys.push((init.headers as Record<string, string>)['Idempotency-Key']);
        return new Response(
          JSON.stringify({
            routeId: ROUTE_ID,
            version: 1,
            token: AUTHOR_TOKEN,
            shareUrl: `https://example.test/route/${ROUTE_ID}?token=${'R'.repeat(43)}`,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      });
    vi.stubGlobal('fetch', fetchMock);
    renderPreview(stateWith(draft));

    fireEvent.click(publishButton());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('publishing needs a connection'));
    expect(screen.getByRole('alert').textContent).toContain('Your draft is kept.');

    fireEvent.click(publishButton());
    await waitFor(() => expect(screen.getByTestId('where').textContent).toContain('/create/published'));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    const where = screen.getByTestId('where').textContent ?? '';
    expect(where).toBe(`/create/published||${AUTHOR_TOKEN}`); // token in router state, empty query string
    expect((await getAuthorCredential(ROUTE_ID))?.authorToken).toBe(AUTHOR_TOKEN);
  });

  it('shows the server blocking issues on a 422', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Cannot publish yet. Blocking: MISSING_INSTRUCTIONS.',
              fields: [{ field: 'checkpoints.0', message: 'MISSING_INSTRUCTIONS: Checkpoint 1 has no instruction.' }],
            },
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    renderPreview(stateWith(draft));
    fireEvent.click(publishButton());
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('MISSING_INSTRUCTIONS: Checkpoint 1 has no instruction.'));
  });
});
