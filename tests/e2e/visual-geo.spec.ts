// Rendered visual QA for the GPS, map and AI UI (task 59.2). Drives the real built app against the real API with
// synthetic data. Every screen is checked for: no sideways page scroll, no clipped controls, and zero serious or
// critical axe violations, at 320, 390 and 1440 px. Screenshots (390 and 1440 px) are written to
// docs/submission/screenshots when E2E_SCREENSHOTS=1.
//
// Geolocation is mocked with context.setGeolocation. The geographic map tries OpenFreeMap. Where the network or
// WebGL is unavailable it must fall back to the adventure map with a ghost note, and we capture that state too by
// blocking the tile host.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import {
  answerAllQuestions,
  axeViolations,
  clippedControls,
  fillDirections,
  openShareLink,
  pageScrollsSideways,
  resetDevice,
  summarize,
} from './helpers';

const SHOTS = join(process.cwd(), 'docs', 'submission', 'screenshots');
const WRITE = Boolean(process.env['E2E_SCREENSHOTS']);
// Synthetic points. They do not describe a real place.
const START = { latitude: 6.5, longitude: 3.35 };
const SECOND = { latitude: 6.501, longitude: 3.351 };

class Checker {
  readonly problems: string[] = [];
  constructor(
    private readonly page: Page,
    private readonly width: number,
  ) {}
  /** Layout and axe checks for the whole page, plus an optional screenshot of the page or a locator. */
  async at(name: string, shot?: { file: string; of?: Locator }): Promise<void> {
    const { page, width } = this;
    await page.waitForTimeout(250);
    const { scrollWidth, clientWidth } = await pageScrollsSideways(page);
    if (scrollWidth > clientWidth) await page.screenshot({ path: `test-results/overflow-${name}-${width}.png`, fullPage: true });
    if (scrollWidth > clientWidth) this.problems.push(`${name}@${width}: page scrollWidth ${scrollWidth} > ${clientWidth}`);
    for (const c of await clippedControls(page)) this.problems.push(`${name}@${width}: clipped ${c}`);
    const serious = (await axeViolations(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical');
    for (const line of summarize(serious)) this.problems.push(`${name}@${width}: axe ${line}`);
    if (WRITE && shot && (width === 390 || width === 1440)) {
      mkdirSync(SHOTS, { recursive: true });
      const path = join(SHOTS, `${shot.file}-${width}.png`);
      // The fixed bottom nav would be pasted mid-page in a full-page capture.
      await page.evaluate(() => {
        document.querySelectorAll<HTMLElement>('nav[aria-label="Primary (mobile)"]').forEach((n) => n.style.setProperty('display', 'none', 'important'));
      });
      if (shot.of) await shot.of.screenshot({ path });
      else await page.screenshot({ path, fullPage: true });
    }
  }
}

async function mockAi(page: Page): Promise<void> {
  await page.route('**/api/ai/status', (r) => r.fulfill({ json: { available: true, model: 'synthetic-model' } }));
  await page.route('**/api/compile', async (r) => {
    const res = await r.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await r.fulfill({ response: res, json: { ...body, compiler: 'ai' } });
  });
}

async function setFix(ctx: BrowserContext, p: { latitude: number; longitude: number }, accuracy: number): Promise<void> {
  await ctx.setGeolocation({ ...p, accuracy });
}

async function toEdit(page: Page, name = 'Synthetic Walk'): Promise<void> {
  await page.getByRole('button', { name: 'Compile' }).click();
  await page.waitForURL('**/create/review');
  await answerAllQuestions(page);
  await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
  await page.waitForURL('**/create/edit');
  await page.getByLabel('Route name').first().fill(name);
}

for (const width of [320, 390, 1440]) {
  test(`author with GPS anchors, then travel with GPS assist and the map views at ${width}px`, async ({ page, context, browser }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await context.grantPermissions(['geolocation']);
    await setFix(context, START, 12);
    await mockAi(page);
    const chk = new Checker(page, width);

    // AI toggle, compiler badge and the status indicator.
    await resetDevice(page);
    await fillDirections(page);
    await expect(page.getByTestId('status-ai')).toHaveText(/AI assistance: available/);
    await chk.at('create-ai-on', { file: 'ai-toggle' });
    await page.getByRole('checkbox', { name: /Use AI assistance/ }).uncheck();
    await chk.at('create-ai-off');
    if (WRITE && width === 390) await page.getByTestId('ai-toggle').screenshot({ path: join(SHOTS, 'ai-toggle-off-390.png') });
    await page.getByRole('checkbox', { name: /Use AI assistance/ }).check();
    if (WRITE && (width === 390 || width === 1440)) {
      await page.locator('[data-slot="connectivity"]').screenshot({ path: join(SHOTS, `status-indicator-${width}.png`) });
    }
    await page.getByRole('button', { name: 'Compile' }).click();
    await page.waitForURL('**/create/review');
    await expect(page.getByTestId('compiler-source')).toContainText('AI-assisted');
    await chk.at('review-ai', { file: 'ai-compile' });
    await answerAllQuestions(page);
    await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
    await page.waitForURL('**/create/edit');
    await page.getByLabel('Route name').first().fill('Synthetic Walk');

    // Anchor editor: one manual form, map picker below it.
    const editor0 = page.getByTestId('anchor-editor-0');
    await editor0.getByRole('button', { name: 'Enter or pick a point' }).click();
    await expect(editor0.getByLabel('Latitude')).toHaveCount(1);
    await editor0.getByLabel('Latitude').fill(String(START.latitude));
    await editor0.getByLabel('Longitude').fill(String(START.longitude));
    await editor0.getByLabel(/How precise/).fill('15');
    await page.waitForTimeout(1500); // let the picker try its map
    await chk.at('anchor-editor-open', { file: 'anchor-editor', of: editor0 });
    await editor0.getByRole('button', { name: 'Save GPS point' }).click();
    await expect(page.getByTestId('anchor-summary-0')).toBeVisible();
    const editor1 = page.getByTestId('anchor-editor-1');
    await setFix(context, SECOND, 400);
    await editor1.getByRole('button', { name: 'Use my current location' }).click();
    await expect(page.getByTestId('anchor-summary-1')).toBeVisible();
    await chk.at('anchor-editor-saved', { file: 'anchor-editor-saved', of: editor1 });
    await page.getByRole('button', { name: /Preview & publish/ }).click();
    await page.waitForURL('**/create/preview');
    await page.getByRole('button', { name: 'Publish route' }).click();
    await page.waitForURL('**/create/published');
    const shareUrl = await page.locator('#share-link').inputValue();

    // Traveler: GPS assist states.
    await setFix(context, START, 12);
    await openShareLink(page, shareUrl);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('checkpoint-card')).toBeVisible();
    await chk.at('journey-gps-off', { file: 'journey-gps-off' });
    await page.getByTestId('gps-toggle').check();
    await expect(page.getByTestId('gps-accuracy')).toContainText('12 m');
    await chk.at('gps-assist-near', { file: 'gps-assist', of: page.getByTestId('gps-panel') });
    await setFix(context, START, 600);
    await expect(page.getByTestId('gps-state')).toContainText('not precise enough');
    await chk.at('gps-assist-poor', { file: 'gps-assist-poor', of: page.getByTestId('gps-panel') });
    await setFix(context, START, 12);

    // Map views. First without interference: it loads OpenFreeMap or falls back on its own.
    const panel = page.getByTestId('route-map-panel');
    await panel.scrollIntoViewIfNeeded();
    await page.locator('[data-view-option="adventure"]').click();
    await chk.at('map-adventure', { file: 'map-adventure', of: panel });
    await page.locator('[data-view-option="geographic"]').click();
    await page.waitForTimeout(4000);
    const geoState = (await page.getByTestId('map-fallback').count()) > 0 ? 'fallback' : 'map';
    test.info().annotations.push({ type: 'geographic-view', description: geoState });
    await chk.at('map-geographic', { file: geoState === 'map' ? 'map-geographic' : 'map-geographic-fallback', of: panel });
    await page.locator('[data-view-option="hybrid"]').click();
    await page.waitForTimeout(2000);
    await chk.at('map-hybrid', { file: geoState === 'map' ? 'map-hybrid' : 'map-hybrid-fallback', of: panel });
    // Force the fallback by blocking the tile host, so the ghost note is always captured.
    await page.route('https://tiles.openfreemap.org/**', (r) => r.abort());
    await page.reload();
    await expect(page.getByTestId('start-panel').or(page.getByTestId('checkpoint-card'))).toBeVisible();
    if (await page.getByRole('button', { name: /^Resume|^Start/ }).count()) await page.getByRole('button', { name: /^Resume|^Start/ }).first().click();
    await expect(page.getByTestId('checkpoint-card')).toBeVisible();
    await page.locator('[data-view-option="geographic"]').click();
    await expect(page.getByTestId('map-fallback')).toBeVisible({ timeout: 20_000 });
    await chk.at('map-fallback', { file: 'map-fallback', of: page.getByTestId('route-map-panel') });
    await page.unroute('https://tiles.openfreemap.org/**');

    // Walk to the end for the completion screen.
    for (let guard = 0; guard < 20; guard += 1) {
      const here = page.getByRole('button', { name: "I'm here" });
      if (!(await here.isVisible().catch(() => false))) break;
      await here.click();
      await page.waitForTimeout(150);
    }
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await chk.at('journey-complete', { file: 'journey-complete-gps' });

    // Denied location, on a fresh device with no permission.
    const ctx2 = await browser.newContext({ viewport: { width, height: 900 } });
    const p2 = await ctx2.newPage();
    const chk2 = new Checker(p2, width);
    await openShareLink(p2, shareUrl);
    await p2.getByRole('button', { name: 'Start' }).click();
    await expect(p2.getByTestId('checkpoint-card')).toBeVisible();
    await p2.getByTestId('gps-toggle').check();
    await expect(p2.getByTestId('gps-state')).toHaveText('Location access is off. You can still follow the landmarks.', { timeout: 15_000 });
    await chk2.at('gps-assist-denied', { file: 'gps-assist-denied', of: p2.getByTestId('gps-panel') });
    // Empty state: nothing saved yet on another device.
    const ctx3 = await browser.newContext({ viewport: { width, height: 900 } });
    const p3 = await ctx3.newPage();
    const chk3 = new Checker(p3, width);
    await p3.goto('/saved');
    await expect(p3.getByRole('heading', { level: 1, name: 'Saved routes' })).toBeVisible();
    await chk3.at('saved-empty', { file: 'saved-empty' });
    // Error state: a link with a token that does not exist.
    await p3.goto('/route/00000000-0000-4000-8000-000000000000?token=' + 'A'.repeat(43));
    await p3.waitForLoadState('networkidle');
    await chk3.at('route-error', { file: 'route-error' });
    const problems = [...chk.problems, ...chk2.problems, ...chk3.problems];
    await ctx2.close();
    await ctx3.close();
    expect(problems, problems.join('\n')).toEqual([]);
  });

  test(`offline drafts, queued publish and status indicator at ${width}px`, async ({ page, context }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height: 900 });
    const chk = new Checker(page, width);
    await resetDevice(page);
    await fillDirections(page);
    await toEdit(page, 'Offline Walk');
    // A fresh page load lists the autosaved draft as "Continue your draft".
    await page.waitForTimeout(1500);
    await page.goto('/create');
    await expect(page.getByTestId('saved-drafts')).toBeVisible();
    await chk.at('drafts', { file: 'drafts', of: page.getByTestId('saved-drafts') });
    await page.getByRole('button', { name: /^Continue/ }).first().click();
    await page.waitForURL(/\/create\/(edit|review)/);
    if (page.url().includes('/review')) {
      await answerAllQuestions(page);
      await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
    }
    await page.waitForURL('**/create/edit');
    await page.getByLabel('Route name').first().fill('Offline Walk');
    await page.getByRole('button', { name: /Preview & publish/ }).click();
    await page.waitForURL('**/create/preview');
    await context.setOffline(true);
    await expect(page.getByTestId('status-network')).toContainText('Offline');
    await chk.at('status-offline', { file: 'status-offline', of: page.locator('[data-slot="connectivity"]') });
    await page.getByRole('button', { name: "Publish when I'm back online" }).click();
    await page.waitForURL('**/create');
    await expect(page.getByTestId('saved-drafts')).toContainText('Waiting to publish');
    await chk.at('drafts-queued', { file: 'drafts-queued' });
    await context.setOffline(false);
    await expect(page.locator('[data-publication="done"]')).toBeVisible({ timeout: 30_000 });
    await chk.at('queued-banner', { file: 'queued-banner' });
    expect(chk.problems, chk.problems.join('\n')).toEqual([]);
  });
}

// The real OpenFreeMap view. The API's own CSP (used by the e2e server) does not list tiles.openfreemap.org; the Vercel
// deployment CSP does. So this test bypasses CSP to see the map itself; the CSP gap is reported separately. If WebGL or the network is
// unavailable the map must fall back, and the test records which happened.
for (const width of [390, 1440]) {
  test.describe(`real map at ${width}px`, () => {
    test.use({ bypassCSP: true });
    test(`geographic and hybrid views render or fall back gracefully`, async ({ page, context, request }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width, height: 900 });
      await context.grantPermissions(['geolocation']);
      await setFix(context, START, 10);
      // bypassCSP does not reach the MapLibre worker, which gets its own CSP header from the API. Drop that header on the
      // worker script only, standing in for the deployment CSP that allows tiles.openfreemap.org.
      await context.route('**/assets/maplibre-gl-worker-*', async (r) => {
        try {
          const res = await r.fetch();
          const headers = { ...res.headers() };
          delete headers['content-security-policy'];
          await r.fulfill({ response: res, headers });
        } catch {
          await r.continue().catch(() => undefined); // the page tore the map down mid-request
        }
      });
      const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
      const pts = [START, { latitude: 6.5006, longitude: 3.3506 }, SECOND];
      const res = await request.post('/api/routes', {
        headers: { 'Idempotency-Key': `visual-${width}-${Date.now()}` },
        data: {
          name: 'Synthetic Map Walk',
          checkpoints: pts.map((p, i) => ({
            id: id(i + 1),
            instruction: `Synthetic step ${i + 1}`,
            landmarkCues: [{ id: `10000000-0000-4000-8000-00000000000${i + 1}`, description: `Synthetic landmark ${i + 1}` }],
            anchor: { lat: p.latitude, lng: p.longitude, accuracyM: 10, capturedAt: '2025-01-01T10:00:00.000Z', source: 'manual' },
          })),
        },
      });
      expect(res.status(), await res.text()).toBe(201);
      const { shareUrl } = (await res.json()) as { shareUrl: string };
      const chk = new Checker(page, width);
      await resetDevice(page);
      await openShareLink(page, shareUrl);
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByTestId('checkpoint-card')).toBeVisible();
      await page.getByTestId('gps-toggle').check();
      const panel = page.getByTestId('route-map-panel');
      await panel.scrollIntoViewIfNeeded();
      await page.locator('[data-view-option="geographic"]').click();
      await page.waitForTimeout(10_000); // OpenFreeMap tiles over a real network
      const rendered = (await page.locator('canvas.maplibregl-canvas').count()) > 0 && (await page.getByTestId('map-fallback').count()) === 0;
      test.info().annotations.push({ type: 'real-map', description: rendered ? 'rendered' : 'fell back' });
      await chk.at('real-geographic', { file: rendered ? 'map-geographic' : 'map-geographic-fallback', of: panel });
      await page.locator('[data-view-option="hybrid"]').click();
      await page.waitForTimeout(10_000);
      await chk.at('real-hybrid', { file: rendered ? 'map-hybrid' : 'map-hybrid-fallback', of: panel });
      expect(chk.problems, chk.problems.join('\n')).toEqual([]);
    });
  });
}