import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { NO_SECRET_MESSAGE, PublishSuccessPage } from './PublishSuccessPage';
import type { PublishedState } from './publishRoute';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'Abc_def-'.repeat(5) + 'xyz';
const PUBLISHED: PublishedState = {
  routeId: ROUTE_ID,
  version: 1,
  routeName: 'Synthetic route',
  authorToken: TOKEN,
  shareUrl: `https://example.test/route/${ROUTE_ID}?token=${'R'.repeat(43)}`,
  createdAt: '2026-01-01T00:00:00.000Z',
  savedOnDevice: true,
};

function renderPage(state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/create/published', state }]}>
      <Routes>
        <Route path="/create/published" element={<PublishSuccessPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('PublishSuccessPage', () => {
  it('without router state shows the safe message and no token', () => {
    const { container } = renderPage(undefined);
    expect(screen.getByText(NO_SECRET_MESSAGE)).toBeTruthy();
    expect(screen.queryByLabelText('Author token')).toBeNull();
    expect(container.textContent).not.toContain(TOKEN);
  });

  it('ignores malformed router state', () => {
    renderPage({ authorToken: 42 });
    expect(screen.getByText(NO_SECRET_MESSAGE)).toBeTruthy();
  });

  it('shows the share link and the one-time token with a save notice, then hides the token on acknowledgement', () => {
    renderPage(PUBLISHED);
    expect((screen.getByLabelText('Share link') as HTMLInputElement).value).toBe(PUBLISHED.shareUrl);
    expect((screen.getByLabelText('Author token') as HTMLInputElement).value).toBe(TOKEN);
    expect(screen.getByRole('note').textContent).toContain("it's the key to edit this route");
    expect(screen.getByRole('link', { name: 'Manage this route' }).getAttribute('href')).toBe(`/author/${ROUTE_ID}`);

    fireEvent.click(screen.getByRole('button', { name: "I've saved it" }));
    expect(screen.queryByLabelText('Author token')).toBeNull();
    expect(screen.getByText(/Token hidden/)).toBeTruthy();
  });

  it('copies the share link to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    renderPage(PUBLISHED);
    fireEvent.click(screen.getByRole('button', { name: 'Copy share link' }));
    await waitFor(() => expect(screen.getByText('Share link copied.')).toBeTruthy());
    expect(writeText).toHaveBeenCalledWith(PUBLISHED.shareUrl);
  });
});
