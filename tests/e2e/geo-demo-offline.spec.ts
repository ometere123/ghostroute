// geo-discovery 13.3: Demo_Journey (local only), offline behaviour with a saved routedPath, deep links, and layout.
// Synthetic data only. /api/geo/* is mocked, so the real provider is never called.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { mockGeo, geoPresets } from './geoMocks';
import {
  WIDTHS,
  axeViolations,
  clippedControls,
  openShareLink,
  pageScrollsSideways,
  publishRoute,
  resetDevice,
  summarize,
  waitForServiceWorkerControl,
  type PublishedRoute,
} from './helpers';

const baseOf = (info: { project: { use: { baseURL?: string | undefined } } }): string => String(info.project.use.baseURL);

/** Number of records in a real IndexedDB store. 0 when the database or store does not exist yet. */
async function countStore(page: Page, store: string): Promise<number> {
  return page.evaluate(
    (name) =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open('ghostroute');
        open.onerror = () => resolve(0);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains(name)) {
            db.close();
            resolve(0);
            return;
          }
          const req = db.transaction(name, 'readonly').objectStore(name).count();
          req.onsuccess = () => {
            db.close();
            resolve(req.result);
          };
          req.onerror = () => {
            db.close();
            resolve(0);
          };
        };
      }),
    store,
  );
}

async function demoIsLocal(page: Page, fn: () => Promise<void>): Promise<void> {
  const apiCalls: string[] = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith('/api/') && pathname !== '/api/geo/status') apiCalls.push(`${r.method()} ${pathname}`);
  });
  const before = { saved: await countStore(page, 'savedRoutes'), pending: await countStore(page, 'pendingReports') };
  await fn();
  expect(apiCalls, 'the demo must not call the API').toEqual([]);
  expect(await countStore(page, 'savedRoutes')).toBe(before.saved);
  expect(await countStore(page, 'pendingReports')).toBe(before.pending);
}

test.describe('Demo journey', () => {
  test('plays the whole synthetic journey from Home with no API writes and no real-store writes', async ({ page }) => {
    await mockGeo(page, geoPresets.ok);
    await resetDevice(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: /Find your way by landmarks/ })).toBeVisible();

    await demoIsLocal(page, async () => {
      await page.getByRole('link', { name: /Try a demo/ }).click();
      await page.waitForURL('**/demo');
      const demo = page.getByTestId('demo-journey');
      await expect(demo).toBeVisible();
      await expect(demo.getByText('Synthetic demo')).toBeVisible();

      await demo.getByRole('button', { name: 'Start' }).click();
      await expect(demo.getByTestId('demo-checkpoint-card')).toContainText('Checkpoint 1 of 3');
      await demo.getByRole('button', { name: "I'm here" }).click();

      // Clarification step: confirm is blocked until the visitor answers.
      await expect(demo.getByTestId('demo-checkpoint-card')).toContainText('Checkpoint 2 of 3');
      await expect(demo.getByTestId('demo-clarification')).toBeVisible();
      await expect(demo.getByRole('button', { name: "I'm here" })).toBeDisabled();
      await demo.getByTestId('demo-clarification').getByRole('group', { name: 'Suggested answers' }).getByRole('button').first().click();
      await expect(demo.getByRole('button', { name: "I'm here" })).toBeEnabled();
      await demo.getByRole('button', { name: "I'm here" }).click();
      await expect(demo.getByTestId('demo-checkpoint-card')).toContainText('Checkpoint 3 of 3');

      // "I can't find it" shows only the author's recovery text.
      await demo.getByRole('button', { name: "I can't find it" }).click();
      const recovery = demo.getByTestId('recovery-view');
      await expect(recovery).toBeVisible();
      await expect(recovery).toContainText('ask the person at the kiosk next door');

      // A report stays in the tab and says so.
      await demo.getByRole('button', { name: 'Report a problem' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Changed Landmark').check();
      await dialog.getByRole('button', { name: 'Save demo report' }).click();
      await expect(dialog.getByTestId('demo-report-status')).toHaveText(/Demo.{1,3}not sent/);
      await dialog.getByRole('button', { name: 'Done' }).click();
      await expect(demo.getByTestId('demo-report-badge')).toHaveText(/Demo.{1,3}not sent/);

      // Finish. The app never navigates by itself.
      await demo.getByRole('button', { name: 'I found it' }).click();
      const end = page.getByTestId('demo-end');
      await expect(end).toBeVisible();
      await expect(end.getByRole('heading', { name: 'You finished the demo!' })).toBeVisible();
      await page.waitForTimeout(1500);
      await expect(page).toHaveURL(/\/demo$/);
      await expect(end.getByRole('button', { name: 'Start a real route' })).toBeVisible();

      await end.getByRole('button', { name: 'Start a real route' }).click();
      await page.waitForURL('**/create');
    });
  });
});

interface Traveler {
  ctx: BrowserContext;
  page: Page;
  route: PublishedRoute;
}

/** Saves a synthetic route on a traveler device, adds anchors and a routedPath to the saved snapshot, and waits for SW control. */
async function travelerWithRoutedPath(browser: Browser, baseURL: string): Promise<Traveler> {
  const authorCtx = await browser.newContext({ baseURL });
  let route: PublishedRoute;
  try {
    route = await publishRoute(await authorCtx.newPage(), 'E2E synthetic routed path route (test data)');
  } finally {
    await authorCtx.close();
  }
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  await mockGeo(page, geoPresets.ok);
  await openShareLink(page, route.shareUrl);
  await waitForServiceWorkerControl(page);
  // Add synthetic geography to the saved snapshot (IndexedDB), as a route published with a routed path would have it.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const o = indexedDB.open('ghostroute');
      o.onsuccess = () => res(o.result);
      o.onerror = () => rej(o.error);
    });
    const tx = db.transaction('savedRoutes', 'readwrite');
    const store = tx.objectStore('savedRoutes');
    const all: any[] = await new Promise((res) => {
      const r = store.getAll();
      r.onsuccess = () => res(r.result);
    });
    const now = new Date().toISOString();
    for (const rec of all) {
      rec.snapshot.checkpoints = rec.snapshot.checkpoints.map((cp: any, i: number) => ({
        ...cp,
        anchor: { lat: 10 + i * 0.001, lng: 20 + i * 0.001, accuracyM: 20, capturedAt: now, source: 'provider', provenance: 'provider' },
      }));
      rec.snapshot.routedPath = {
        mode: 'walk',
        distanceM: 300,
        durationS: 240,
        geometry: [
          { lat: 10, lng: 20 },
          { lat: 10.001, lng: 20.001 },
        ],
        computedFor: 'synthetic-hash',
        provider: 'geoapify',
        savedBy: 'author',
        attribution: 'Powered by Geoapify',
        computedAt: now,
      };
      store.put(rec);
    }
    await new Promise<void>((res) => (tx.oncomplete = () => res()));
    db.close();
  });
  await page.reload();
  await expect(page.getByTestId('start-panel')).toBeVisible();
  return { ctx, page, route };
}

async function savedRoutedPath(page: Page): Promise<{ points: number; allAnchored: boolean } | null> {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const o = indexedDB.open('ghostroute');
        o.onsuccess = () => {
          const db = o.result;
          const r = db.transaction('savedRoutes', 'readonly').objectStore('savedRoutes').getAll();
          r.onsuccess = () => {
            db.close();
            const snap = r.result[0]?.snapshot;
            resolve(snap?.routedPath ? { points: snap.routedPath.geometry.length, allAnchored: snap.checkpoints.length > 0 && snap.checkpoints.every((c: any) => c.anchor) } : null);
          };
        };
      }),
  );
}

test.describe('Offline with a saved routedPath', () => {
  test('navigates offline, shows the adventure map, falls back for Geographic and Hybrid, keeps the routedPath', async ({ browser }, info) => {
    const t = await travelerWithRoutedPath(browser, baseOf(info));
    try {
      const { page } = t;
      expect(await savedRoutedPath(page)).toEqual({ points: 2, allAnchored: true });

      await t.ctx.setOffline(true);
      await page.reload();
      await expect(page.getByTestId('start-panel')).toBeVisible();
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 1 of')).toBeVisible();

      const panel = page.getByTestId('route-map-panel');
      await expect(panel).toBeVisible();
      await expect(page.getByTestId('adventure-map')).toBeVisible();
      await expect(panel).toHaveAttribute('data-view', 'adventure');

      for (const view of ['geographic', 'hybrid'] as const) {
        await panel.locator(`[data-view-option="${view}"]`).click();
        await expect(page.getByTestId('map-fallback')).toContainText("You're offline");
        await expect(panel).toHaveAttribute('data-view', 'adventure');
        await expect(page.getByTestId('adventure-map')).toBeVisible();
        await expect(page.getByTestId('geographic-map')).toHaveCount(0);
      }

      // Navigation still works with no network, and the saved path is still in the snapshot.
      await page.getByRole('button', { name: "I'm here" }).click();
      await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of')).toBeVisible();
      expect(await savedRoutedPath(page)).toEqual({ points: 2, allAnchored: true });
    } finally {
      await t.ctx.close();
    }
  });

  test('Home and Plan show honest offline states for map and search', async ({ browser }, info) => {
    const t = await travelerWithRoutedPath(browser, baseOf(info));
    try {
      const { page } = t;
      await page.goto('/');
      await waitForServiceWorkerControl(page);
      await t.ctx.setOffline(true);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: /Find your way by landmarks/ })).toBeVisible();
      await expect(page.getByTestId('home-map-fallback')).toContainText('The map needs a connection');

      // Place search lives in the planner (/plan). Loaded cold while offline, it is served the shell.
      await page.goto('/plan');
      await expect(page.getByRole('heading', { level: 1, name: 'Plan a route' })).toBeVisible();
      await page.getByRole('button', { name: 'Set origin' }).click();
      await expect(page.getByText('You are offline, so search is paused.').first()).toBeVisible();
    } finally {
      await t.ctx.close();
    }
  });
});

test.describe('Deep links', () => {
  const screens: Array<{ path: string; heading: RegExp | string }> = [
    { path: '/', heading: /Find your way by landmarks/ },
    { path: '/plan', heading: 'Plan a route' },
    { path: '/demo', heading: 'Try a demo' },
    { path: '/create', heading: 'Create a route' },
    { path: '/saved', heading: 'Saved routes' },
    { path: '/route/00000000-0000-4000-8000-0000000000aa', heading: /.+/ },
  ];

  test('direct load and refresh render each screen, and back works', async ({ page }) => {
    await mockGeo(page, geoPresets.ok);
    for (const s of screens) {
      await page.goto(s.path);
      await expect(page.getByRole('heading', { level: 1, name: s.heading }).first(), `direct load ${s.path}`).toBeVisible();
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: s.heading }).first(), `refresh ${s.path}`).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${s.path.replace(/\//g, '\\/')}$`));
    }

    // An unknown route id is told it is not saved, not a blank page.
    await page.goto('/route/00000000-0000-4000-8000-0000000000aa');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.getByTestId('checkpoint-card')).toHaveCount(0);

    // Back works across in-app and direct navigation.
    await page.goto('/');
    await page.getByRole('link', { name: /Try a demo/ }).click();
    await page.waitForURL('**/demo');
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: /Find your way by landmarks/ })).toBeVisible();
    await page.getByRole('link', { name: /Where are you going/ }).click();
    await page.waitForURL('**/plan');
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await page.goForward();
    await expect(page.getByRole('heading', { level: 1, name: 'Plan a route' })).toBeVisible();
  });
});

for (const width of WIDTHS) {
  test(`Home, Plan and Demo fit at ${width}px with no horizontal scroll and no serious axe issues`, async ({ page }) => {
    await mockGeo(page, geoPresets.ok);
    await page.setViewportSize({ width, height: 900 });
    const problems: string[] = [];
    for (const [name, path] of [['home', '/'], ['plan', '/plan'], ['demo', '/demo']] as const) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await page.waitForTimeout(1000);
      const { scrollWidth, clientWidth } = await pageScrollsSideways(page);
      if (scrollWidth > clientWidth) problems.push(`${name}@${width}: scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`);
      for (const c of await clippedControls(page)) problems.push(`${name}@${width}: clipped ${c}`);
      const serious = (await axeViolations(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical');
      for (const line of summarize(serious)) problems.push(`${name}@${width}: ${line}`);
    }
    expect(problems, problems.join('\n')).toEqual([]);
  });
}
