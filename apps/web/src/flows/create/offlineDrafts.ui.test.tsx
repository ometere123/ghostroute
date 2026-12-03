// Tasks 57.1, 57.2 and 58 in the UI: autosave and resume, offline "Publish when I'm back online", AI switch.
// **Validates: Requirements 25.3, 27.1, 27.2, 27.3**
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { compile, type RouteDraft } from '@ghostroute/core';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __wipeDbForTests } from '../../idb/db';
import { listDrafts, loadDraft, saveDraft } from '../../idb/drafts';
import { listPublications } from '../../idb/publishQueue';
import { __resetSyncStateForTests } from '../../idb/syncManager';
import { DraftProvider, initialDraftState, type DraftState } from '../../store/draftStore';
import { DraftAutosave, releaseDraftId } from '../../store/DraftAutosave';
import { PreviewMode } from '../editor/PreviewMode';
import { TextInputScreen } from './TextInputScreen';

const TEXT = 'Start at the blue gate. Turn left at the mango tree. Stop at the yellow kiosk.';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const readyDraft: RouteDraft = {
  checkpoints: [
    { id: A, instruction: 'Walk to the blue gate.', landmarkCues: [{ id: A, description: 'Blue gate' }] },
    { id: B, instruction: 'Stop at the kiosk.', landmarkCues: [{ id: B, description: 'Kiosk' }] },
  ],
  landmarks: [],
  clarificationQuestions: [],
};
const ready = (): DraftState => ({ ...initialDraftState, text: TEXT, routeName: 'Synthetic route', draft: readyDraft, source: 'local' });

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}</p>;
}

beforeEach(async () => {
  await __wipeDbForTests();
  __resetSyncStateForTests();
  releaseDraftId();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('autosave and resume', () => {
  it('saves the draft after a pause, and "Continue your draft" brings it back after a reload', async () => {
    const first = render(
      <DraftProvider initialState={{ ...initialDraftState, text: TEXT }}>
        <DraftAutosave delayMs={10} />
      </DraftProvider>,
    );
    await waitFor(async () => expect((await listDrafts()).length).toBe(1));
    first.unmount();
    releaseDraftId(); // a reload forgets the in-memory draft id

    render(
      <MemoryRouter initialEntries={['/create']}>
        <DraftProvider>
          <Routes>
            <Route path="/create" element={<TextInputScreen />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </DraftProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Continue your draft' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Continue/ }));
    // The saved draft had only text, so it reopens on this screen with the text restored.
    await waitFor(() =>
      expect((screen.getByRole('textbox', { name: /Your directions/ }) as HTMLTextAreaElement).value).toBe(TEXT),
    );
  });

  it('lists several drafts and deletes one', async () => {
    await saveDraft(A, { ...initialDraftState, text: TEXT, routeName: 'First' });
    await saveDraft(B, { ...initialDraftState, text: TEXT, routeName: 'Second' });
    render(
      <MemoryRouter initialEntries={['/create']}>
        <DraftProvider>
          <TextInputScreen />
        </DraftProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('First')).toBeTruthy();
    expect(screen.getByText('Second')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Delete draft: First/ }));
    await waitFor(() => expect(screen.queryByText('First')).toBeNull());
    expect((await listDrafts()).map((d) => d.id)).toEqual([B]);
  });
});

describe('Publish when I am back online', () => {
  it('queues a gated draft when offline, keeps the draft as waiting, and goes back to /create', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(
      <MemoryRouter initialEntries={['/create/preview']}>
        <DraftProvider initialState={ready()}>
          <Routes>
            <Route path="/create/preview" element={<PreviewMode />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </DraftProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: "Publish when I'm back online" }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/create'));
    const queue = await listPublications();
    expect(queue).toHaveLength(1);
    expect(queue[0]?.status).toBe('queued');
    expect(queue[0]?.payload.name).toBe('Synthetic route');
    expect((await loadDraft(queue[0]!.draftId))?.status).toBe('queued');
  });

  it('is not offered while online', () => {
    render(
      <MemoryRouter initialEntries={['/create/preview']}>
        <DraftProvider initialState={ready()}>
          <PreviewMode />
        </DraftProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: "Publish when I'm back online" })).toBeNull();
  });

  it('is not offered when the publish gate fails', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const open: DraftState = {
      ...ready(),
      draft: { ...readyDraft, checkpoints: [{ id: A, instruction: '', landmarkCues: [] }, readyDraft.checkpoints[1]!] },
    };
    render(
      <MemoryRouter initialEntries={['/create/preview']}>
        <DraftProvider initialState={open}>
          <PreviewMode />
        </DraftProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: "Publish when I'm back online" })).toBeNull();
  });
});

describe('AI assistance switch', () => {
  it('is on by default, is remembered, and turns on preferLocal when off', async () => {
    const draft = compile({ text: TEXT }).draft;
    const f = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) =>
      new Response(JSON.stringify({ draft, compiler: 'rules', fallbackReason: 'USER_PREFERS_LOCAL' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', f);
    render(
      <MemoryRouter initialEntries={['/create']}>
        <DraftProvider>
          <Routes>
            <Route path="/create" element={<TextInputScreen />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </DraftProvider>
      </MemoryRouter>,
    );
    const toggle = screen.getByRole('checkbox', { name: /Use AI assistance when available/ }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(localStorage.getItem('ghostroute.useAi')).toBe('off');
    fireEvent.change(screen.getByRole('textbox', { name: /Your directions/ }), { target: { value: TEXT } });
    fireEvent.click(screen.getByRole('button', { name: 'Compile' }));
    await waitFor(() => expect(f).toHaveBeenCalled());
    expect(JSON.parse(String(f.mock.calls[0]?.[1]?.body))).toEqual({ text: TEXT, preferLocal: true });
  });
});
