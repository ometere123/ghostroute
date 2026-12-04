// Task 61.1 gap closers: map view switches never change progress, the Adventure_Map works offline, and GPS assist
// degrades cleanly when the browser has no geolocation at all. Synthetic data only.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { openShareLink, resetDevice, waitForServiceWorkerControl } from './helpers';

const MAP_CAPTION = 'Schematic only: not to scale. It shows the order of checkpoints, not real streets or distances.';
const OFFLINE_NOTE = "You're offline, so the real map is taking a nap. The adventure map works without a connection.";
const UNAVAILABLE = 'GPS is not available right now. You can still follow the landmarks.';

async function publishAnchored(request: APIRequestContext, name: string): Promise<string> {
  const pts = [
    { lat: 6.5, lng: 3.35 },
    { lat: 6.5006, lng: 3.3506 },
    { lat: 6.501, lng: 3.351 },
  ];
  const res = await request.post('/api/routes', {
    headers: { 'Idempotency-Key': `geo-gaps-${name.replace(/[^A-Za-z0-9]/g, '-')}-${Date.now()}-${Math.floor(Math.random() * 1e9)}` },
    data: {
      name,
      checkpoints: pts.map((p, i) => ({
        id: `00000000-0000-4000-8000-00000000000${i + 1}`,
        instruction: `Synthetic step ${i + 1}`,
        landmarkCues: [{ id: `10000000-0000-4000-8000-00000000000${i + 1}`, description: `Synthetic landmark ${i + 1}` }],
        anchor: { ...p, accuracyM: 10, capturedAt: '2025-01-01T10:00:00.000Z', source: 'manual' },
      })),
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { shareUrl: string }).shareUrl;
}

async function startAndConfirmFirst(page: Page, shareUrl: string): Promise<void> {
  await resetDevice(page);
  await openShareLink(page, shareUrl);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 1 of 3')).toBeVisible();
  await page.getByRole('button', { name: "I'm here" }).click();
  await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of 3')).toBeVisible();
}

async function expectProgress(page: Page): Promise<void> {
  await expect(page.getByTestId('progress-text')).toHaveText('1 of 3 confirmed');
  await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of 3')).toBeVisible();
}

test('switching map views never changes journey progress, including after a reload', async ({ page, request }) => {
  const shareUrl = await publishAnchored(request, 'Synthetic Gap Walk A');
  await startAndConfirmFirst(page, shareUrl);
  await expectProgress(page);
  for (const view of ['adventure', 'geographic', 'hybrid', 'adventure']) {
    await page.locator(`[data-view-option="${view}"]`).click();
    await expectProgress(page);
  }
  await page.reload();
  await expect(page.getByTestId('checkpoint-card')).toBeVisible();
  await expectProgress(page);
});

test('the Adventure_Map and confirming work offline, and real-map views explain why they are unavailable', async ({ page, context, request }) => {
  const shareUrl = await publishAnchored(request, 'Synthetic Gap Walk B');
  await resetDevice(page);
  await openShareLink(page, shareUrl);
  await waitForServiceWorkerControl(page);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: /^Start|^Resume/ }).first().click();
  await expect(page.getByTestId('checkpoint-card')).toBeVisible();

  const panel = page.getByTestId('route-map-panel');
  await expect(panel.getByRole('region', { name: /Adventure map/ })).toBeVisible();
  await expect(panel.getByText(MAP_CAPTION)).toBeVisible();

  for (const view of ['geographic', 'hybrid']) {
    await page.locator(`[data-view-option="${view}"]`).click();
    await expect(panel.getByTestId('map-fallback')).toContainText(OFFLINE_NOTE);
    await expect(panel.getByRole('region', { name: /Adventure map/ })).toBeVisible();
    await expect(panel.getByText(MAP_CAPTION)).toBeVisible();
  }

  await page.getByRole('button', { name: "I'm here" }).click();
  await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of 3')).toBeVisible();
  await expect(page.getByTestId('progress-text')).toHaveText('1 of 3 confirmed');
});

test('GPS assist says it is unavailable when the browser has no geolocation, and "I\'m here" still works', async ({ browser, request }, info) => {
  const shareUrl = await publishAnchored(request, 'Synthetic Gap Walk C');
  const ctx = await browser.newContext({ baseURL: String(info.project.use.baseURL) });
  try {
    await ctx.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => undefined });
    });
    const page = await ctx.newPage();
    await openShareLink(page, shareUrl);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('checkpoint-card')).toBeVisible();
    await page.getByTestId('gps-toggle').check();
    await expect(page.getByTestId('gps-state')).toHaveText(UNAVAILABLE, { timeout: 15_000 });
    await page.getByRole('button', { name: "I'm here" }).click();
    await expect(page.getByTestId('checkpoint-card').getByText('Checkpoint 2 of 3')).toBeVisible();
  } finally {
    await ctx.close();
  }
});
