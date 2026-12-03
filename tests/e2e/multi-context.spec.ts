// Author and recipient in separate browser contexts (separate cookies, IndexedDB and service workers).
// Everything is synthetic. Each test publishes its own route, so tests do not depend on each other.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { authorToPreview, bearer, publishRoute, tokenOf, type PublishedRoute } from './helpers';

const FORBIDDEN_TEXT = 'This link or token is not valid.';
const NOT_VALID_LINK = 'This link is not valid any more';
const UUID_ZERO = '00000000-0000-4000-8000-000000000000';

interface Pair {
  authorCtx: BrowserContext;
  travelerCtx: BrowserContext;
  author: Page;
  traveler: Page;
  route: PublishedRoute;
  recipientToken: string;
}

async function openPair(browser: Browser, baseURL: string, openAsTraveler = true): Promise<Pair> {
  const authorCtx = await browser.newContext({ baseURL });
  const travelerCtx = await browser.newContext({ baseURL });
  const author = await authorCtx.newPage();
  const traveler = await travelerCtx.newPage();
  const route = await publishRoute(author, 'E2E synthetic multi-context route (test data)');
  if (openAsTraveler) {
    await traveler.goto(route.shareUrl);
    await expect(traveler.getByTestId('start-panel')).toBeVisible();
  }
  return { authorCtx, travelerCtx, author, traveler, route, recipientToken: tokenOf(route.shareUrl) };
}

async function closePair(p: Pair): Promise<void> {
  await p.authorCtx.close();
  await p.travelerCtx.close();
}

const baseOf = (info: { project: { use: { baseURL?: string | undefined } } }): string => String(info.project.use.baseURL);

test('both contexts work at the same time and keep separate storage', async ({ browser }, info) => {
  const p = await openPair(browser, baseOf(info));
  try {
    // Concurrent: the traveler walks the route while the author opens the manager.
    await Promise.all([
      (async () => {
        await p.traveler.getByRole('button', { name: 'Start' }).click();
        await expect(p.traveler.getByTestId('checkpoint-card')).toBeVisible();
        await p.traveler.getByRole('button', { name: "I'm here" }).click();
        await expect(p.traveler.getByTestId('checkpoint-card').getByText('Checkpoint 2 of')).toBeVisible();
      })(),
      (async () => {
        await p.author.goto(`/author/${encodeURIComponent(p.route.routeId)}`);
        await expect(p.author.getByTestId('author-route-name')).toBeVisible();
      })(),
    ]);
    // The author device has no saved traveler copy; the traveler device has no author key.
    await p.author.goto('/saved');
    await expect(p.author.getByTestId('saved-routes-empty')).toBeVisible();
    await p.traveler.goto(`/author/${encodeURIComponent(p.route.routeId)}`);
    await expect(p.traveler.getByTestId('no-credential')).toBeVisible();
    await p.traveler.goto('/author');
    await expect(p.traveler.getByTestId('author-empty')).toBeVisible();
  } finally {
    await closePair(p);
  }
});

test('a recipient token gets 403 on every author endpoint and changes nothing', async ({ browser }, info) => {
  const p = await openPair(browser, baseOf(info));
  try {
    const { routeId } = p.route;
    const id = encodeURIComponent(routeId);
    const req = p.traveler.request;
    const headers = bearer(p.recipientToken);

    // The recipient may read the snapshot. Reuse its real checkpoints as a valid publish body.
    const snapshot = await req.get(`/api/routes/${id}`, { headers });
    expect(snapshot.status()).toBe(200);
    const { route } = (await snapshot.json()) as { route: { version: number; checkpoints: unknown[] } };

    const attempts: Array<{ name: string; run: () => Promise<{ status(): number; text(): Promise<string> }> }> = [
      { name: 'publish', run: () => req.post(`/api/routes/${id}/publish`, { headers, data: { checkpoints: route.checkpoints } }) },
      { name: 'versions', run: () => req.post(`/api/routes/${id}/versions`, { headers, data: { checkpoints: route.checkpoints } }) },
      { name: 'delete', run: () => req.delete(`/api/routes/${id}`, { headers }) },
      { name: 'rotate', run: () => req.post(`/api/routes/${id}/tokens/rotate`, { headers, data: {} }) },
      { name: 'list reports', run: () => req.get(`/api/routes/${id}/reports`, { headers }) },
      { name: 'patch report', run: () => req.patch(`/api/routes/${id}/reports/${UUID_ZERO}`, { headers, data: { status: 'RESOLVED' } }) },
    ];
    for (const a of attempts) {
      const res = await a.run();
      const body = await res.text();
      expect(res.status(), `${a.name} with a recipient token`).toBe(403);
      expect(body, `${a.name} must not echo the token`).not.toContain(p.recipientToken);
      expect(body).toContain(FORBIDDEN_TEXT);
    }

    // The same endpoints with no token at all are refused the same way.
    expect((await req.delete(`/api/routes/${id}`)).status()).toBe(403);

    // An author token cannot submit reports (recipient-only), also a 403.
    const asAuthor = await p.author.request.post(`/api/routes/${id}/reports`, {
      headers: bearer(p.route.authorToken),
      data: { routeVersion: 1, checkpointIndex: 0, type: 'MISSING_LANDMARK' },
    });
    expect(asAuthor.status()).toBe(403);

    // Nothing changed: the recipient link still works, the route is still version 1 and published.
    const after = await req.get(`/api/routes/${id}`, { headers });
    expect(after.status()).toBe(200);
    const afterBody = (await after.json()) as { route: { version: number; status: string } };
    expect(afterBody.route).toMatchObject({ version: 1, status: 'PUBLISHED' });
    const reports = await p.author.request.get(`/api/routes/${id}/reports`, { headers: bearer(p.route.authorToken) });
    expect(reports.status()).toBe(200);
  } finally {
    await closePair(p);
  }
});

test('a revoked route blocks the traveler from starting or resuming', async ({ browser }, info) => {
  const p = await openPair(browser, baseOf(info));
  try {
    const { routeId } = p.route;
    // The traveler is mid-journey when the author revokes.
    await p.traveler.getByRole('button', { name: 'Start' }).click();
    await expect(p.traveler.getByTestId('checkpoint-card')).toBeVisible();

    await p.author.goto(`/author/${encodeURIComponent(routeId)}`);
    await p.author.getByRole('button', { name: 'Revoke route' }).click();
    await p.author.getByRole('dialog').getByRole('button', { name: 'Revoke route' }).click();
    await expect(p.author.getByTestId('author-forbidden')).toContainText('This route is revoked');

    // The server now refuses the recipient link.
    const res = await p.traveler.request.get(`/api/routes/${encodeURIComponent(routeId)}`, { headers: bearer(p.recipientToken) });
    expect(res.status()).toBe(403);

    // The traveler's next app start learns of it. Opening the route shows the revoked panel and no way to continue.
    await p.traveler.goto('/');
    await expect(p.traveler.locator('[data-connectivity]')).toContainText('Last synced');
    await p.traveler.goto(`/route/${encodeURIComponent(routeId)}`);
    await expect(p.traveler.getByTestId('revoked-panel')).toBeVisible();
    await expect(p.traveler.getByRole('button', { name: 'Start' })).toHaveCount(0);
    await expect(p.traveler.getByRole('button', { name: "I'm here" })).toHaveCount(0);

    await p.traveler.goto('/saved');
    const entry = p.traveler.getByTestId('saved-route');
    await expect(entry.getByText('Route Revoked')).toBeVisible();
    await expect(entry.getByRole('button', { name: /^Resume/ })).toBeDisabled();
  } finally {
    await closePair(p);
  }
});

test('unknown and expired links show a safe error and the token leaves the address bar', async ({ browser }, info) => {
  const p = await openPair(browser, baseOf(info), false);
  try {
    const { routeId } = p.route;
    const id = encodeURIComponent(routeId);

    // Unknown: well-formed (43 base64url characters) but never issued.
    const unknown = 'A'.repeat(43);
    await p.traveler.goto(`/route/${id}?token=${unknown}`);
    await expect(p.traveler.getByRole('alert').filter({ hasText: NOT_VALID_LINK })).toBeVisible();
    await expect(p.traveler).not.toHaveURL(/token=/);
    await expect(p.traveler.getByRole('button', { name: 'Start' })).toHaveCount(0);
    expect(await p.traveler.evaluate(() => document.body.innerText)).not.toContain(unknown);

    // Expired: the author rotates to a link that expires in 2 seconds, then the clock runs out.
    const rotate = await p.author.request.post(`/api/routes/${id}/tokens/rotate`, {
      headers: bearer(p.route.authorToken),
      data: { expiresAt: new Date(Date.now() + 2000).toISOString() },
    });
    expect(rotate.status()).toBe(200);
    const shortLived = ((await rotate.json()) as { shareUrl: string }).shareUrl;
    const shortToken = tokenOf(shortLived);
    // The old link stopped working at rotation.
    expect((await p.traveler.request.get(`/api/routes/${id}`, { headers: bearer(p.recipientToken) })).status()).toBe(403);
    await p.traveler.waitForTimeout(2500);
    await p.traveler.goto(shortLived);
    await expect(p.traveler.getByRole('alert').filter({ hasText: NOT_VALID_LINK })).toBeVisible();
    await expect(p.traveler).not.toHaveURL(/token=/);
    expect(await p.traveler.evaluate(() => document.body.innerText)).not.toContain(shortToken);
    expect(await p.traveler.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);

    // Nothing was saved on the traveler's device.
    await p.traveler.goto('/saved');
    await expect(p.traveler.getByTestId('saved-routes-empty')).toBeVisible();
  } finally {
    await closePair(p);
  }
});

test('malformed share links are handled without saving anything or crashing', async ({ browser }, info) => {
  const baseURL = baseOf(info);
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  try {
    // Pasted into the home page: rejected before any navigation.
    await page.goto('/');
    const field = page.getByLabel('Share link');
    for (const bad of [
      'not a link at all',
      'https://example.invalid/route/not-a-uuid?token=short',
      `https://example.invalid/route/${UUID_ZERO}`,
      `https://example.invalid/route/${UUID_ZERO}?token=${'x'.repeat(42)}`,
      `https://example.invalid/other/${UUID_ZERO}?token=${'x'.repeat(43)}`,
    ]) {
      await field.fill(bad);
      await page.getByRole('button', { name: 'Open link' }).click();
      await expect(page.getByText('That does not look like a GhostRoute link.')).toBeVisible();
      await expect(page).toHaveURL(/\/$/);
    }

    // Typed straight into the address bar: a safe error state, token removed, nothing saved.
    await page.goto('/route/not-a-uuid?token=short');
    await expect(page.getByRole('heading', { level: 1, name: 'Save this route to your device first' })).toBeVisible();
    await expect(page).not.toHaveURL(/token=/);
    await expect(page.getByRole('button', { name: 'Start' })).toHaveCount(0);
    await page.goto(`/route/${UUID_ZERO}?token=${'x'.repeat(43)}`);
    await expect(page.getByRole('alert').filter({ hasText: NOT_VALID_LINK })).toBeVisible();
    await expect(page).not.toHaveURL(/token=/);
    await page.goto('/saved');
    await expect(page.getByTestId('saved-routes-empty')).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test('double-clicking Publish creates exactly one route', async ({ browser }, info) => {
  const baseURL = baseOf(info);
  const ctx = await browser.newContext({ baseURL });
  const page = await ctx.newPage();
  try {
    const created: Array<{ status: number; routeId: string | undefined }> = [];
    let posts = 0;
    page.on('request', (r) => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/routes') posts += 1;
    });
    page.on('response', (res) => {
      const r = res.request();
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/routes') {
        void res
          .json()
          .then((b: { routeId?: string }) => created.push({ status: res.status(), routeId: b.routeId }))
          .catch(() => created.push({ status: res.status(), routeId: undefined }));
      }
    });
    await authorToPreview(page, 'E2E synthetic double-publish route (test data)');
    const publish = page.getByRole('button', { name: 'Publish route' });
    // Two click events in the same task, before React can disable the button, then a real double-click.
    await publish.evaluate((b: HTMLElement) => {
      b.click();
      b.click();
    });
    await page.waitForURL('**/create/published');
    await expect.poll(() => created.length).toBe(posts);
    expect(posts).toBeGreaterThanOrEqual(1);
    const ids = new Set(created.map((c) => c.routeId));
    expect(ids.size, `route ids from ${created.length} responses`).toBe(1);
    expect(created.every((c) => c.status === 201 || c.status === 200)).toBe(true);

    // One route on the dashboard, and one author key on the device.
    await page.goto('/author');
    await expect(page.getByTestId('author-route')).toHaveCount(1);
  } finally {
    await ctx.close();
  }
});
