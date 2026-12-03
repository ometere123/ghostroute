// Offline behaviour with the real Workbox service worker (production build, served by the real API).
// "Offline" is Chromium's network emulation for the context (context.setOffline), which also fires the page's
// online/offline events. Every test publishes its own synthetic route in a separate author context.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  WIDTHS,
  axeViolations,
  clippedControls,
  confirmCheckpoints,
  gotoSavedInApp,
  listReportsViaApi,
  openShareLink,
  pageScrollsSideways,
  publishRoute,
  summarize,
  waitForServiceWorkerControl,
  type PublishedRoute,
} from './helpers';

const baseOf = (info: { project: { use: { baseURL?: string | undefined } } }): string => String(info.project.use.baseURL);

async function publishInFreshContext(browser: Browser, baseURL: string, name: string): Promise<PublishedRoute> {
  const ctx = await browser.newContext({ baseURL });
  try {
    return await publishRoute(await ctx.newPage(), name);
  } finally {
    await ctx.close();
  }
}

interface Traveler {
  ctx: BrowserContext;
  page: Page;
  route: PublishedRoute;
}

/** A traveler device that has saved the route and is controlled by the service worker. */
async function savedTraveler(browser: Browser, baseURL: string, name: string): Promise<Traveler> {
  const route = await publishInFreshContext(browser, baseURL, name);
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  await openShareLink(page, route.shareUrl);
  await waitForServiceWorkerControl(page);
  return { ctx, page, route };
}

async function queueReportOffline(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Report a problem' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Changed Landmark').check();
  await dialog.getByRole('button', { name: 'Send report' }).click();
  await expect(dialog.getByTestId('report-status')).toContainText("will send when you're back online");
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
}

test('offline reload renders the app shell within 2 seconds, served by the service worker', async ({ browser }, info) => {
  const t = await savedTraveler(browser, baseOf(info), 'E2E synthetic offline shell route (test data)');
  try {
    const { page } = t;
    // The Workbox worker is the one serving: it is active, controls the page, and has precached the shell.
    const precached = await page.evaluate(async () => {
      const names = await caches.keys();
      const hits = await Promise.all(names.map(async (n) => (await (await caches.open(n)).match('/index.html', { ignoreSearch: true })) !== undefined));
      return { names, hasShell: hits.some(Boolean) };
    });
    expect(precached.names.some((n) => n.includes('precache'))).toBe(true);
    expect(precached.hasShell).toBe(true);

    await t.ctx.setOffline(true);
    const started = Date.now();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('banner')).toBeVisible({ timeout: 2000 });
    await expect(page.getByRole('navigation', { name: 'Primary', exact: true })).toBeVisible({ timeout: 2000 });
    await expect(page.getByTestId('start-panel')).toBeVisible({ timeout: 2000 });
    const elapsed = Date.now() - started;
    expect(elapsed, `offline reload took ${elapsed} ms`).toBeLessThan(2000);
    await expect(page.locator('[data-connectivity="offline"]')).toBeVisible();

    // Another route of the app, loaded cold while offline, is served the same shell.
    await page.goto('/saved');
    await expect(page.getByRole('heading', { level: 1, name: 'Saved routes' })).toBeVisible({ timeout: 2000 });
    await expect(page.getByTestId('saved-route')).toHaveCount(1);
  } finally {
    await t.ctx.close();
  }
});

test('the journey advances offline, makes no API calls, and progress survives reloads', async ({ browser }, info) => {
  const t = await savedTraveler(browser, baseOf(info), 'E2E synthetic offline journey route (test data)');
  try {
    const { page } = t;
    await t.ctx.setOffline(true);
    await page.reload();
    await expect(page.getByTestId('start-panel')).toBeVisible();

    const apiCalls: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/api/')) apiCalls.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });

    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 1 of')).toBeVisible();
    await confirmCheckpoints(page, 1);
    expect(apiCalls, 'advancing a journey must not need the network').toEqual([]);

    // Progress was written before the next checkpoint rendered, so a reload resumes here.
    await page.reload();
    await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of')).toBeVisible();
    await expect(page.getByTestId('checkpoint-card')).not.toContainText('Checkpoint 3 of');

    // Pause at an uncertain landmark, reload: still uncertain, with confirm available.
    await page.getByRole('button', { name: "I can't find it" }).click();
    await expect(page.getByTestId('recovery-view')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId('recovery-view')).toBeVisible();
    await page.getByRole('button', { name: 'I found it' }).click();
    await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 3 of')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 3 of')).toBeVisible();
    expect(apiCalls).toEqual([]);
  } finally {
    await t.ctx.close();
  }
});

test('a report made offline is queued, survives a reload, and is sent once when back online', async ({ browser }, info) => {
  const t = await savedTraveler(browser, baseOf(info), 'E2E synthetic offline report route (test data)');
  try {
    const { page, route } = t;
    const author = await browser.newContext({ baseURL: baseOf(info) });
    try {
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByTestId('checkpoint-card')).toBeVisible();
      await t.ctx.setOffline(true);
      await queueReportOffline(page);
      await expect(page.locator('[data-connectivity]')).toContainText('1 report waiting to send');
      await expect(page.getByText('You reported this step')).toBeVisible();

      await page.reload();
      await expect(page.locator('[data-connectivity]')).toContainText('1 report waiting to send');
      await gotoSavedInApp(page);
      await expect(page.getByTestId('saved-route')).toContainText('1 report waiting to be sent');
      expect(await listReportsViaApi(author.request, route.routeId, route.authorToken)).toHaveLength(0);

      await t.ctx.setOffline(false);
      await expect(page.locator('[data-connectivity]')).not.toContainText('waiting to send', { timeout: 20_000 });
      await expect.poll(async () => (await listReportsViaApi(author.request, route.routeId, route.authorToken)).length).toBe(1);
      const [report] = await listReportsViaApi(author.request, route.routeId, route.authorToken);
      expect(report).toMatchObject({ checkpointIndex: 0, type: 'CHANGED_LANDMARK', occurrenceCount: 1 });
    } finally {
      await author.close();
    }
  } finally {
    await t.ctx.close();
  }
});

test('connectivity flapping does not duplicate a queued report', async ({ browser }, info) => {
  const t = await savedTraveler(browser, baseOf(info), 'E2E synthetic flapping route (test data)');
  const author = await browser.newContext({ baseURL: baseOf(info) });
  try {
    const { page, route } = t;
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('checkpoint-card')).toBeVisible();
    await t.ctx.setOffline(true);
    await queueReportOffline(page);
    await expect(page.locator('[data-connectivity]')).toContainText('1 report waiting to send');

    // Unplug and replug quickly, with gaps short enough that a send is in flight when the network drops.
    for (let i = 0; i < 8; i += 1) {
      await t.ctx.setOffline(false);
      await page.waitForTimeout(20 + (i % 3) * 30);
      await t.ctx.setOffline(true);
      await page.waitForTimeout(10 + (i % 2) * 40);
    }
    await t.ctx.setOffline(false);

    await expect(page.locator('[data-connectivity]')).not.toContainText('waiting to send', { timeout: 30_000 });
    await expect(page.locator('[data-connectivity]')).not.toContainText('failed to send');
    await expect.poll(async () => (await listReportsViaApi(author.request, route.routeId, route.authorToken)).length).toBe(1);

    // Give any stray duplicate time to arrive, then count again.
    await page.waitForTimeout(2500);
    const reports = await listReportsViaApi(author.request, route.routeId, route.authorToken);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ type: 'CHANGED_LANDMARK', occurrenceCount: 1 });
  } finally {
    await author.close();
    await t.ctx.close();
  }
});

test('when IndexedDB cannot be opened the app shows a clear error and keeps working', async ({ browser }, info) => {
  const baseURL = baseOf(info);
  const route = await publishInFreshContext(browser, baseURL, 'E2E synthetic storage failure route (test data)');
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  // Every open request fails the way a browser with storage disabled does.
  await page.addInitScript(() => {
    IDBFactory.prototype.open = function open(): IDBOpenDBRequest {
      const request = new EventTarget() as unknown as IDBOpenDBRequest;
      Object.defineProperty(request, 'error', { value: new DOMException('Simulated storage failure', 'UnknownError') });
      Object.defineProperty(request, 'readyState', { value: 'done' });
      setTimeout(() => request.dispatchEvent(new Event('error')), 0);
      return request;
    };
  });
  try {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    await page.goto('/saved');
    const alert = page.getByRole('alert').filter({ hasText: 'Could not read the routes saved on this device.' });
    await expect(alert).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(alert).toBeVisible();

    await page.goto('/author');
    await expect(page.getByRole('alert').filter({ hasText: 'Could not read the author keys saved on this device.' })).toBeVisible();

    // Opening a share link cannot save the route. The traveler is told, not left with a blank page.
    await page.goto(route.shareUrl);
    await expect(page.getByRole('alert').filter({ hasText: 'We could not read your saved routes on this device.' })).toBeVisible();
    await expect(page).not.toHaveURL(/token=/);
    await expect(page.getByRole('button', { name: 'Start' })).toHaveCount(0);

    // The shell is still usable: navigate on from the error.
    await page.getByRole('navigation', { name: 'Primary', exact: true }).getByRole('link', { name: 'Home' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

for (const width of WIDTHS) {
  test(`offline screens fit at ${width}px without horizontal scroll and pass axe`, async ({ browser }, info) => {
    const t = await savedTraveler(browser, baseOf(info), 'E2E synthetic offline layout route (test data)');
    try {
      const { page } = t;
      await page.setViewportSize({ width, height: 900 });
      const problems: string[] = [];
      const check = async (name: string) => {
        await page.waitForTimeout(150);
        const { scrollWidth, clientWidth } = await pageScrollsSideways(page);
        if (scrollWidth > clientWidth) problems.push(`${name}@${width}: scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`);
        for (const c of await clippedControls(page)) problems.push(`${name}@${width}: clipped ${c}`);
        for (const line of summarize(await axeViolations(page))) problems.push(`${name}@${width}: ${line}`);
      };

      await t.ctx.setOffline(true);
      await page.reload();
      await expect(page.getByTestId('start-panel')).toBeVisible();
      await expect(page.getByTestId('offline-note')).toBeVisible();
      await check('journey-start-offline');

      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByTestId('checkpoint-card')).toBeVisible();
      await check('journey-active-offline');

      await page.getByRole('button', { name: 'Report a problem' }).click();
      await expect(page.getByTestId('report-offline-note')).toBeVisible();
      await check('report-dialog-offline');
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await gotoSavedInApp(page);
      await expect(page.getByTestId('offline-notice')).toBeVisible();
      await check('saved-offline');

      expect(problems, problems.join('\n')).toEqual([]);
    } finally {
      await t.ctx.close();
    }
  });
}
