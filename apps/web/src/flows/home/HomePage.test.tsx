import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { HomePage, INVALID_LINK_MESSAGE } from './HomePage';
import { NO_RECENT_MESSAGE, type RecentRoute } from '../../components/SharedRoutePanel';
import { parseShareUrl } from './shareUrl';

afterEach(cleanup);

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'Abc_def-'.repeat(5) + 'xyz'; // 43 characters

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{`${loc.pathname}${loc.search}`}</p>;
}

function renderHome(loadRecent: () => Promise<RecentRoute[]> = async () => []) {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage loadRecent={loadRecent} />} />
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
  it('puts the map first, then six working actions', () => {
    renderHome();
    const map = document.querySelector('[data-testid="home-map"], [data-testid="home-map-fallback"]');
    const actions = screen.getByRole('heading', { name: 'What would you like to do?' });
    expect(map).toBeTruthy();
    expect(map!.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 1 })[0]!.textContent).toContain('Find your way');
    expect(screen.getByRole('link', { name: /Where are you going\?/ }).getAttribute('href')).toBe('/plan');
    expect(screen.getByRole('link', { name: /Convert written directions/ }).getAttribute('href')).toBe('/create');
    expect(screen.getByRole('link', { name: /Try a demo/ }).getAttribute('href')).toBe('/demo');
    expect(screen.getByRole('link', { name: /Saved routes/ }).getAttribute('href')).toBe('/saved');
    expect(screen.getByRole('button', { name: /Use my location/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open a shared route/ })).toBeTruthy();
  });

  it('opens the consent panel from "Use my location" and names the providers', () => {
    renderHome();
    expect(screen.queryByTestId('location-consent')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    expect(screen.getByTestId('location-consent').textContent).toContain('Geoapify');
    expect(screen.getAllByRole('button', { name: /Use my location/ })[0]!.getAttribute('aria-expanded')).toBe('true');
  });

  it('"Plan a route from here" opens /plan with the point as origin in router state, not in the URL', () => {
    function PlanSpy() {
      const loc = useLocation();
      return <p data-testid="plan-spy">{JSON.stringify({ url: `${loc.pathname}${loc.search}${loc.hash}`, state: loc.state })}</p>;
    }
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<HomePage loadRecent={async () => []} />} />
          <Route path="/plan" element={<PlanSpy />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Use my location/ }));
    const form = screen.getByRole('form', { name: 'Type coordinates' });
    fireEvent.change(within(form).getByLabelText('Latitude'), { target: { value: '6.5244' } });
    fireEvent.change(within(form).getByLabelText('Longitude'), { target: { value: '3.3792' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Use these coordinates' }));
    fireEvent.click(screen.getByRole('link', { name: 'Plan a route from here' }));
    const seen = JSON.parse(screen.getByTestId('plan-spy').textContent ?? '{}') as { url: string; state: { origin: Record<string, unknown> } };
    expect(seen.url).toBe('/plan');
    expect(seen.url).not.toMatch(/6\.5244|3\.3792/);
    expect(seen.state.origin).toMatchObject({ lat: 6.5244, lng: 3.3792, source: 'manual' });
  });

  it('opens a valid pasted share link inside the app', async () => {
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: /Open a shared route/ }));
    fireEvent.change(screen.getByLabelText('Share link'), { target: { value: `https://elsewhere.test/route/${ROUTE_ID}?token=${TOKEN}` } });
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe(`/route/${ROUTE_ID}?token=${TOKEN}`));
  });

  it('shows an error for a link that is not a GhostRoute share link, without echoing it', () => {
    renderHome();
    fireEvent.click(screen.getByRole('button', { name: /Open a shared route/ }));
    fireEvent.change(screen.getByLabelText('Share link'), { target: { value: 'https://example.test/nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open link' }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(INVALID_LINK_MESSAGE);
    expect(alert.textContent).not.toContain('example.test');
  });

  it('says why the saved list is empty, and opens a saved route from it', async () => {
    const view = renderHome();
    fireEvent.click(screen.getByRole('button', { name: /Open a shared route/ }));
    expect((await screen.findByTestId('no-recent')).textContent).toBe(NO_RECENT_MESSAGE);
    view.unmount();

    renderHome(async () => [{ routeId: ROUTE_ID, name: 'Market walk', version: 2 }]);
    fireEvent.click(screen.getByRole('button', { name: /Open a shared route/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Market walk/ }));
    expect(screen.getByTestId('where').textContent).toBe(`/route/${ROUTE_ID}`);
  });
});
