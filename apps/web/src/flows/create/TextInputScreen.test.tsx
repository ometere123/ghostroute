// **Validates: Requirements 1.1, 1.2, 1.3** (compile gating, server compile, local fallback)
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { compile } from '@ghostroute/core';
import { DraftProvider } from '../../store/draftStore';
import { AmbiguityReviewScreen } from './AmbiguityReviewScreen';
import { CompilerSourceBadge } from './CompilerSourceBadge';
import { COMPILE_DISABLED_MESSAGE } from './CompileButton';
import { EXAMPLE_DIRECTIONS } from './examples';
import { TextInputScreen } from './TextInputScreen';

const DIRECTIONS = 'Start at the blue gate. Turn left at the big mango tree. Walk past the yellow kiosk.';

function renderScreen() {
  return render(
    <MemoryRouter initialEntries={['/create']}>
      <DraftProvider>
        <Routes>
          <Route path="/create" element={<TextInputScreen />} />
          <Route path="/create/review" element={<AmbiguityReviewScreen />} />
        </Routes>
      </DraftProvider>
    </MemoryRouter>,
  );
}

const textarea = () => screen.getByLabelText('Your directions') as HTMLTextAreaElement;
const compileButton = () => screen.getByRole('button', { name: /^Compil(e|ing)/ }) as HTMLButtonElement;
const type = (value: string) => fireEvent.change(textarea(), { target: { value } });
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Compile gating (Requirement 1.3)', () => {
  it('is disabled with the exact message when the text is empty', () => {
    renderScreen();
    expect(compileButton().disabled).toBe(true);
    expect(screen.getByText('Please enter directions before compiling.')).toBeTruthy();
    expect(COMPILE_DISABLED_MESSAGE).toBe('Please enter directions before compiling.');
  });

  it('stays disabled at 9 characters and enables at exactly 10, hiding the message', () => {
    renderScreen();
    type('123456789');
    expect(compileButton().disabled).toBe(true);
    expect(screen.getByText('Please enter directions before compiling.')).toBeTruthy();
    type('1234567890');
    expect(compileButton().disabled).toBe(false);
    expect(screen.queryByText('Please enter directions before compiling.')).toBeNull();
  });

  it('shows a character counter and limits the textarea to 10,000 characters', () => {
    renderScreen();
    expect(textarea().maxLength).toBe(10_000);
    type('abc');
    expect(screen.getByText('3 / 10000')).toBeTruthy();
  });

  it('fills the textarea from an example chip', () => {
    renderScreen();
    const ex = EXAMPLE_DIRECTIONS[0]!;
    fireEvent.click(screen.getByRole('button', { name: ex.label }));
    expect(textarea().value).toBe(ex.text);
    expect(compileButton().disabled).toBe(false);
  });
});

describe('Compile strategy in the screen', () => {
  it('falls back to the local compiler when fetch rejects, and says so', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('fetch', fetchMock);
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    expect(await screen.findByRole('heading', { name: 'Review your draft' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Compiled on this device')).toBeTruthy();
    expect(screen.getByText(/server could not be reached/)).toBeTruthy();
  });

  it('falls back to the local compiler on a 500', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } }, 500)));
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    expect(await screen.findByText('Compiled on this device')).toBeTruthy();
    expect(screen.getByText(/server had a problem/)).toBeTruthy();
  });

  it('uses the local compiler without calling fetch when offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    expect(await screen.findByText('Compiled on this device')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/You are offline, so your directions/)).toBeTruthy();
  });

  it('uses the server draft when the server answers', async () => {
    const draft = compile({ text: DIRECTIONS }).draft;
    vi.stubGlobal('fetch', vi.fn(async () => json({ draft })));
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    expect(await screen.findByText('Compiled by GhostRoute server (rules)')).toBeTruthy();
    expect(screen.queryByText('Compiled on this device')).toBeNull();
  });

  it('does not fall back on a 422: it shows the error and stays on the screen', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ error: { code: 'VALIDATION_ERROR', message: 'Request validation failed.', fields: [{ field: 'text', message: 'Text is not accepted.' }] } }, 422),
      ),
    );
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Text is not accepted.');
    await waitFor(() => expect(compileButton().disabled).toBe(false));
    expect(screen.queryByRole('heading', { name: 'Review your draft' })).toBeNull();
  });

  it('shows a loading state while the request is pending', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderScreen();
    type(DIRECTIONS);
    fireEvent.click(compileButton());
    await waitFor(() => expect(compileButton().getAttribute('aria-busy')).toBe('true'));
    expect(compileButton().disabled).toBe(true);
  });
});

describe('CompilerSourceBadge', () => {
  it('shows the label for each compiler source', () => {
    const { rerender } = render(<CompilerSourceBadge source="local" />);
    expect(screen.getByText('Compiled on this device')).toBeTruthy();
    rerender(<CompilerSourceBadge source="server" />);
    expect(screen.getByText('Compiled by GhostRoute server (rules)')).toBeTruthy();
    rerender(<CompilerSourceBadge source="ai" />);
    expect(screen.getByText('AI-assisted')).toBeTruthy();
  });

  it('explains in plain words why AI was not used', () => {
    render(<CompilerSourceBadge source="server" fallbackReason="USER_PREFERS_LOCAL" />);
    expect(screen.getByText(/You turned AI assistance off/)).toBeTruthy();
  });
});
