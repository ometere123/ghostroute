// Properties 27 and 28 for the saved routes page. Routes are written to a real (fake-indexeddb) database
// with the real idb modules, then the real page is rendered and read back through the DOM.
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import fc from 'fast-check';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __wipeDbForTests } from '../../idb/db';
import { SavedRoutesPage } from './SavedRoutesPage';
import { NOW, removeSeeded, seedRoute, uuid, type RouteSeed } from './savedRoutesTestKit';

let onLine = true;

beforeEach(async () => {
  await __wipeDbForTests();
  onLine = true;
  vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => onLine);
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await __wipeDbForTests();
});

const nameArb = fc.stringMatching(/^[A-Za-z][A-Za-z0-9]{2,12}( [A-Za-z0-9]{2,10}){0,2}$/);
const checkedAtArb = fc
  .integer({ min: 0, max: 20 * 60 * 60 * 1000 }) // within the last 20 hours, so no stale warning is involved
  .map((ago) => new Date(Date.parse(NOW) - ago).toISOString());

/** One to three routes with distinct ids and names, built inside the valid input space. */
const seedsArb = (
  extra: (n: number) => fc.Arbitrary<Partial<Omit<RouteSeed, 'n' | 'name'>>>,
): fc.Arbitrary<RouteSeed[]> =>
  fc.integer({ min: 1, max: 3 }).chain((count) =>
    fc.tuple(
      ...Array.from({ length: count }, (_, i) =>
        fc.tuple(nameArb, extra(i + 1)).map(([name, rest]): RouteSeed => ({
          n: i + 1,
          name: `${name} ${i + 1}`,
          localVersion: 1,
          revoked: false,
          journey: 'none',
          pendingReports: 0,
          checkedAt: NOW,
          ...rest,
        })),
      ),
    ),
  );

async function renderPage(count: number): Promise<void> {
  render(
    <MemoryRouter>
      <SavedRoutesPage now={() => new Date(NOW)} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getAllByTestId('saved-route')).toHaveLength(count));
}

const card = (n: number): HTMLElement =>
  screen.getAllByTestId('saved-route').find((el) => el.getAttribute('data-route-id') === uuid(n))!;

describe('SavedRoutesPage properties', () => {
  // Property 28: Saved route list field completeness
  // **Validates: Requirements 16.1**
  it('Property 28: every saved route entry shows its name, local version, sync status and journey status', async () => {
    const extra = () =>
      fc.record({
        localVersion: fc.integer({ min: 1, max: 40 }),
        journey: fc.constantFrom('none', 'IN_PROGRESS', 'COMPLETED') as fc.Arbitrary<RouteSeed['journey']>,
        pendingReports: fc.integer({ min: 0, max: 2 }),
        checkedAt: checkedAtArb,
      });
    await fc.assert(
      fc.asyncProperty(seedsArb(extra), fc.boolean(), async (seeds, online) => {
        onLine = online;
        try {
          for (const s of seeds) await seedRoute(s);
          await renderPage(seeds.length);
          for (const s of seeds) {
            const el = card(s.n);
            expect(within(el).getByRole('heading', { level: 2 }).textContent).toBe(s.name);
            expect(within(el).getByTestId('local-version').textContent).toBe(String(s.localVersion));
            const sync = s.pendingReports > 0 ? 'Pending Sync' : online ? 'Synced' : 'Offline';
            expect(within(el).getByTestId('sync-status').textContent).toBe(sync);
            const journey = s.journey === 'none' ? 'Not Started' : s.journey === 'IN_PROGRESS' ? 'In Progress' : 'Completed';
            expect(within(el).getByTestId('journey-status').textContent).toBe(journey);
            expect(within(el).getByTestId('last-synced').textContent).toMatch(/^Last synced: /);
          }
        } finally {
          cleanup();
          await removeSeeded(seeds);
        }
      }),
      { numRuns: 100 },
    );
  }, 180_000);

  // Property 27: Stale route badge display
  // **Validates: Requirements 15.2, 15.3**
  it('Property 27: "Route Updated" iff the server version is newer; "Route Revoked" disables navigation', async () => {
    const extra = () =>
      fc.record({
        localVersion: fc.integer({ min: 1, max: 40 }),
        serverVersion: fc.option(fc.integer({ min: 1, max: 45 }), { nil: undefined }),
        revoked: fc.boolean(),
        journey: fc.constantFrom('none', 'IN_PROGRESS', 'COMPLETED') as fc.Arbitrary<RouteSeed['journey']>,
        checkedAt: checkedAtArb,
      });
    await fc.assert(
      fc.asyncProperty(seedsArb(extra), async (seeds) => {
        try {
          for (const s of seeds) await seedRoute(s);
          await renderPage(seeds.length);
          for (const s of seeds) {
            const el = card(s.n);
            const updated = s.serverVersion !== undefined && s.serverVersion > s.localVersion;
            expect(within(el).queryByText('Route Updated') !== null).toBe(updated);
            expect(within(el).queryByText('Route Revoked') !== null).toBe(s.revoked);

            const nav = within(el)
              .getAllByRole('button')
              .filter((b) => /^(Resume|Open|Restart) /.test(b.getAttribute('aria-label') ?? ''));
            expect(nav.length).toBeGreaterThan(0);
            for (const b of nav) expect((b as HTMLButtonElement).disabled).toBe(s.revoked);
            // Deleting is always possible, so a revoked route can still be cleared from the device.
            expect((within(el).getByRole('button', { name: /^Delete / }) as HTMLButtonElement).disabled).toBe(false);
          }
        } finally {
          cleanup();
          await removeSeeded(seeds);
        }
      }),
      { numRuns: 100 },
    );
  }, 180_000);
});
