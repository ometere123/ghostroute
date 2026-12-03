import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HomePage, INVALID_LINK_MESSAGE } from './HomePage';
import { parseShareUrl } from './shareUrl';

afterEach(cleanup);

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'Abc_def-'.repeat(5) + 'xyz'; // 43 characters

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{`${loc.pathname}${loc.search}`}</p>;
}

function renderHome() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('parseShareUrl', () => {
  it('reads the route id and token from a full share URL on any host', () => {
    expect(parseShareUrl(`  https://elsewhere.test/route/${ROUTE_ID}?token=${TOKEN}  `)).toEqual({ routeId: ROUTE_ID, token: TOKEN });
    expect(parseShareUrl(`/route/${ROUTE_ID}?token=${TOKEN}`)).toEqual({ routeId: ROUTE_ID, token: TOKEN });
  });

  it('rejects wrong paths, bad ids, missing or short tokens, and non-URLs', () => {
    expect(TOKEN).toHaveLength(43);
    expect(parseShareUrl('')).toBeNull();
    expect(parseShareUrl('hello')).toBeNull();
    expect(parseShareUrl(`https://x.test/other/${ROUTE_ID}?token=${TOKEN}`)).toBeNull();
    expect(parseShareUrl(`https://x.test/route/not-a-uuid?token=${TOKEN}`)).toBeNull();
    expect(parseShareUrl(`https://x.test/route/${ROUTE_ID}`)).toBeNull();
    expect(parseShareUrl(`https://x.test/route/${ROUTE_ID}?token=short`)).toBeNull();
  });
});

describe('HomePage', () => {
  it('links "Create a route" to /create and labels the demo as made up', () => {
    renderHome();
    expect(screen.getByRole('link', { name: 'Create a route' }).getAttribute('href')).toBe('/create');
    expect(screen.getByText(/Demo route: made up for illustration/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('opens a valid pasted share link inside the app', () => {
    renderHome();
    fireEvent.change(screen.getByLabelText('Share link'), { target: { value: `https://elsewhere.test/route/${ROUTE_ID}?token=${TOKEN}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(screen.getByTestId('where').textContent).toBe(`/route/${ROUTE_ID}?token=${TOKEN}`);
  });

  it('shows an error for a link that is not a GhostRoute share link, without echoing it', () => {
    renderHome();
    fireEvent.change(screen.getByLabelText('Share link'), { target: { value: 'https://example.test/nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(INVALID_LINK_MESSAGE);
    expect(alert.textContent).not.toContain('example.test');
  });
});
