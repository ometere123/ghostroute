// Shared Playwright helpers. Everything drives the real UI with synthetic directions.
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const WIDTHS = [320, 1440] as const;

/** Synthetic directions. They describe no real place or person. */
export const SYNTHETIC_DIRECTIONS =
  'Start at the blue gate. Turn left at the big mango tree. Walk past the yellow kiosk, then stop at the green water tank.';

export interface PublishedRoute {
  shareUrl: string;
  authorToken: string;
  routeId: string;
  name: string;
}

/** Clears IndexedDB and storage so each test starts as a first-time visitor. */
export async function resetDevice(page: Page): Promise<void> {
  await page.goto('/');
  await page.evaluate(async () => {
    const dbs = (await indexedDB.databases?.()) ?? [];
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise<void>((res) => {
            if (!d.name) return res();
            const r = indexedDB.deleteDatabase(d.name);
            r.onsuccess = r.onerror = r.onblocked = () => res();
          }),
      ),
    );
    sessionStorage.clear();
  });
}

export async function fillDirections(page: Page, text = SYNTHETIC_DIRECTIONS): Promise<void> {
  await page.goto('/create');
  await page.getByLabel('Your directions').fill(text);
}

/** Resolves every open clarification question the way an author would: by picking the first suggestion or typing. */
export async function answerAllQuestions(page: Page): Promise<void> {
  // react-router 7 commits the new screen in a transition, so the URL can change a frame before the review renders.
  await expect(page.getByRole('heading', { level: 1, name: 'Review your draft' })).toBeVisible();
  for (let guard = 0; guard < 20; guard += 1) {
    const open = page.locator('[data-testid="clarification-card"][data-status="UNRESOLVED"]');
    if ((await open.count()) === 0) return;
    const card = open.first();
    const suggestion = card.getByRole('group', { name: 'Suggested answers' }).getByRole('button').first();
    if (await suggestion.count()) {
      await suggestion.click();
    } else {
      await card.locator('input').first().fill('Yes, that is what I meant');
      await card.getByRole('button', { name: 'Save answer' }).click();
    }
  }
}

/** Compile, review and edit with synthetic directions, then stop on /create/preview. */
export async function authorToPreview(page: Page, name = 'Synthetic Walk'): Promise<void> {
  await fillDirections(page);
  await page.getByRole('button', { name: 'Compile' }).click();
  await page.waitForURL('**/create/review');
  await answerAllQuestions(page);
  await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
  await page.waitForURL('**/create/edit');
  await page.getByLabel('Route name').first().fill(name);
  await page.getByRole('button', { name: /Preview & publish/ }).click();
  await page.waitForURL('**/create/preview');
}

/** Full author flow through to the published page. Returns the share link and author token shown once. */
export async function publishRoute(page: Page, name = 'Synthetic Walk'): Promise<PublishedRoute> {
  await authorToPreview(page, name);
  await page.getByRole('button', { name: 'Publish route' }).click();
  await page.waitForURL('**/create/published');
  const shareUrl = await page.locator('#share-link').inputValue();
  const authorToken = await page.locator('#author-token').inputValue();
  const manage = await page.getByRole('link', { name: 'Manage this route' }).getAttribute('href');
  const routeId = decodeURIComponent((manage ?? '').split('/').pop() ?? '');
  return { shareUrl, authorToken, routeId, name };
}

/** Opens a share link, which saves the route on this device, and waits for the journey start panel. */
export async function openShareLink(page: Page, shareUrl: string): Promise<void> {
  await page.goto(shareUrl);
  await expect(page.getByTestId('start-panel')).toBeVisible();
}

/** True when the page itself scrolls sideways. Inner labelled regions may scroll. */
export async function pageScrollsSideways(page: Page): Promise<{ scrollWidth: number; clientWidth: number }> {
  return page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
  });
}

/**
 * Visible buttons and links that extend past the viewport edge, ignoring anything inside an element that scrolls
 * on its own (such as the labelled adventure-map region).
 */
export async function clippedControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out: string[] = [];
    const insideScroller = (el: Element): boolean => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if ((o === 'auto' || o === 'scroll') && p.scrollWidth > p.clientWidth) return true;
      }
      return false;
    };
    for (const el of Array.from(document.querySelectorAll('button, a[href], input, textarea, select, [role="button"]'))) {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || style.visibility === 'hidden' || style.display === 'none') continue;
      if (el.closest('.sr-only')) continue;
      if (insideScroller(el)) continue;
      if (r.left < -0.5 || r.right > vw + 0.5) {
        out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 40)}" [${Math.round(r.left)}..${Math.round(r.right)}] vw=${vw}`);
      }
    }
    return out;
  });
}

/**
 * Walks every primary screen by driving the real UI, calling `visit(name)` once the screen has settled.
 * Screens: home, create, review, edit, preview, published, journey-start, journey-active, journey-uncertain,
 * journey-report, journey-next, journey-complete, saved, author-dashboard, author-route.
 */
export async function walkScreens(page: Page, visit: (name: string) => Promise<void>): Promise<PublishedRoute> {
  await resetDevice(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await visit('home');

  await fillDirections(page);
  await visit('create');

  await page.getByRole('button', { name: 'Compile' }).click();
  await page.waitForURL('**/create/review');
  await expect(page.getByRole('heading', { level: 1, name: 'Review your draft' })).toBeVisible();
  await visit('review');
  await answerAllQuestions(page);

  await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
  await page.waitForURL('**/create/edit');
  await page.getByLabel('Route name').first().fill('Synthetic Walk');
  await visit('edit');

  await page.getByRole('button', { name: /Preview & publish/ }).click();
  await page.waitForURL('**/create/preview');
  await visit('preview');

  await page.getByRole('button', { name: 'Publish route' }).click();
  await page.waitForURL('**/create/published');
  const shareUrl = await page.locator('#share-link').inputValue();
  const authorToken = await page.locator('#author-token').inputValue();
  const manage = await page.getByRole('link', { name: 'Manage this route' }).getAttribute('href');
  const routeId = decodeURIComponent((manage ?? '').split('/').pop() ?? '');
  await visit('published');
  const published = { shareUrl, authorToken, routeId, name: 'Synthetic Walk' };

  await openShareLink(page, shareUrl);
  await visit('journey-start');

  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('checkpoint-card')).toBeVisible();
  await visit('journey-active');

  await page.getByRole('button', { name: "I can't find it" }).click();
  await expect(page.getByTestId('recovery-view')).toBeVisible();
  await visit('journey-uncertain');

  await page.getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await visit('journey-report');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'I found it' }).click();
  await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of')).toBeVisible();
  await visit('journey-next');

  // Walk to the end.
  for (let guard = 0; guard < 20; guard += 1) {
    const here = page.getByRole('button', { name: "I'm here" });
    if (!(await here.isVisible().catch(() => false))) break;
    await here.click();
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await visit('journey-complete');

  await page.goto('/saved');
  await expect(page.getByTestId('saved-route').first()).toBeVisible();
  await visit('saved');

  await page.goto('/author');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await visit('author-dashboard');

  await page.goto(`/author/${encodeURIComponent(routeId)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await visit('author-route');
  return published;
}

/** The capability token carried in a share link's query string. */
export function tokenOf(shareUrl: string): string {
  const token = new URL(shareUrl).searchParams.get('token');
  if (!token) throw new Error('Share link has no token');
  return token;
}

export const bearer = (token: string): Record<string, string> => ({ Authorization: `Bearer ${token}` });

/** Reports the API holds for a route, read with the AUTHOR token. */
export async function listReportsViaApi(
  request: APIRequestContext,
  routeId: string,
  authorToken: string,
): Promise<Array<{ id: string; checkpointIndex: number; type: string; occurrenceCount: number; status: string; routeVersion: number }>> {
  const res = await request.get(`/api/routes/${encodeURIComponent(routeId)}/reports`, { headers: bearer(authorToken) });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { reports: Array<{ id: string; checkpointIndex: number; type: string; occurrenceCount: number; status: string; routeVersion: number }> }).reports;
}

/**
 * Waits until the service worker is active and controls this page, so an offline reload is served from the
 * precache. If the page was loaded before the worker took over, reloads once (online) to get under its control.
 */
export async function waitForServiceWorkerControl(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const controlled = () => page.evaluate(() => navigator.serviceWorker.controller !== null);
  if (!(await controlled())) {
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
  }
  await expect.poll(controlled, { message: 'service worker should control the page' }).toBe(true);
}

/** Opens the Saved routes page through the in-app navigation (a client-side route change, no page load). */
export async function gotoSavedInApp(page: Page): Promise<void> {
  // The desktop nav is hidden below the md breakpoint (768 px), where the bottom nav is used instead.
  const wide = (page.viewportSize()?.width ?? 1280) >= 768;
  await page
    .getByRole('navigation', { name: wide ? 'Primary' : 'Primary (mobile)', exact: true })
    .getByRole('link', { name: /saved/i })
    .click();
  await page.waitForURL('**/saved');
  await expect(page.getByRole('heading', { level: 1, name: 'Saved routes' })).toBeVisible();
}

/** Starts the journey and presses "I'm here" `times` times. Leaves the traveler on the next checkpoint. */
export async function confirmCheckpoints(page: Page, times: number): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await page.getByRole('button', { name: "I'm here" }).click();
    await expect(page.getByTestId('checkpoint-card').getByText(`Checkpoint ${i + 2} of`)).toBeVisible();
  }
}

export async function axeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  return results.violations;
}

export function summarize(violations: Awaited<ReturnType<typeof axeViolations>>): string[] {
  return violations.map(
    (v) => `${v.impact} ${v.id}: ${v.nodes.length} node(s) e.g. ${v.nodes[0]?.target.join(' ')} :: ${v.nodes[0]?.failureSummary?.split('\n')[1] ?? ''}`,
  );
}
