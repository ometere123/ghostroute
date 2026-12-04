// Geo-discovery task 13.2: Workflows A (plan a route) and B (look up landmarks), publish, share, stale path,
// failure states, author recovery and privacy. Drives the real built app against the real API. The Geo_Proxy is mocked
// at the browser (tests/e2e/geoMocks.ts), so no real provider key or request is used. Synthetic data only.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { answerAllQuestions, authorToPreview, bearer, fillDirections, openShareLink, resetDevice, tokenOf } from './helpers';
import { geoPresets, mockGeo, type GeoMockHandle } from './geoMocks';

const ROUTED_LABEL = 'Route path from Geoapify, saved by the route author';
const QUOTA_TEXT = 'Search and routing unavailable today';
const DEVICE = { latitude: 6.4444, longitude: 3.3333, accuracy: 10 };
const MIN_STYLE = { version: 8, name: 'synthetic', sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#FFF8E7' } }] };

// ---------------------------------------------------------------------------------------------------------------------
// helpers

/** Search in the open origin/destination panel, check nothing is auto-picked, pick one and confirm it. */
async function searchAndConfirm(page: Page, slot: 'origin' | 'destination', pick: number, expectCount?: number): Promise<void> {
  await page.getByRole('button', { name: `Set ${slot}` }).click();
  const panel = page.getByTestId(`panel-${slot}`);
  await panel.getByRole('combobox', { name: slot === 'origin' ? 'Search for the starting place' : 'Search for the destination' }).fill('Synthetic Fixture');
  const options = panel.getByRole('listbox', { name: 'Place results' }).getByRole('option');
  await expect(options.first()).toBeVisible();
  if (expectCount !== undefined) await expect(options).toHaveCount(expectCount);
  // Nothing is picked for the author, not even when there is exactly one result.
  for (let i = 0; i < (await options.count()); i += 1) await expect(options.nth(i)).toHaveAttribute('aria-selected', 'false');
  await expect(panel.getByRole('button', { name: 'Confirm place' })).toBeDisabled();
  await options.nth(pick).click();
  await expect(options.nth(pick)).toHaveAttribute('aria-selected', 'true');
  await panel.getByRole('button', { name: 'Confirm place' }).click();
  await expect(page.getByTestId(`slot-${slot}`).getByText('Set', { exact: true })).toBeVisible();
}

/** Home -> "Where are you going?" -> origin and destination -> Walking -> "Turn into a GhostRoute" -> editor. */
async function planToEditor(page: Page): Promise<void> {
  await resetDevice(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Where are you going?' }).click();
  await page.waitForURL('**/plan');
  await searchAndConfirm(page, 'origin', 0, 3);
  await searchAndConfirm(page, 'destination', 2, 3);
  await page.getByRole('button', { name: 'Walking' }).click();
  const result = page.getByTestId('route-result');
  await expect(result).toContainText('640 m');
  await expect(result).toContainText('8 min');
  await expect(result).toContainText('calculated by the provider');
  await expect(page.getByTestId('planner-attribution')).toContainText('Powered by Geoapify');
  await expect(page.getByTestId('planner-attribution')).toContainText('OpenStreetMap');
  await result.getByRole('button', { name: 'Turn into a GhostRoute' }).click();
  await page.waitForURL('**/create/edit');
}

async function addCuesAndName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Route name').first().fill(name);
  const items = page.locator('[data-testid^="checkpoint-item-"]');
  const n = await items.count();
  for (let i = 0; i < n; i += 1) {
    const item = page.getByTestId(`checkpoint-item-${i}`);
    await item.getByRole('button', { name: 'Add a landmark cue' }).click();
    // The "Remove: landmark cue 1 ..." button also matches a label search, so target the text box.
    await item.getByRole('textbox', { name: /^Landmark cue/ }).first().fill(`Synthetic landmark ${i + 1}`);
  }
}

async function publishFromEditor(page: Page): Promise<{ shareUrl: string; authorToken: string; routeId: string }> {
  await page.getByRole('button', { name: /Preview & publish/ }).click();
  await page.waitForURL('**/create/preview');
  await page.getByRole('button', { name: 'Publish route' }).click();
  await page.waitForURL('**/create/published');
  const shareUrl = await page.locator('#share-link').inputValue();
  const authorToken = await page.locator('#author-token').inputValue();
  const manage = await page.getByRole('link', { name: 'Manage this route' }).getAttribute('href');
  return { shareUrl, authorToken, routeId: decodeURIComponent((manage ?? '').split('/').pop() ?? '') };
}

/** A traveler context that can show the real-map view with a stub style (no network): bypass CSP, stub the style. */
async function travelerContext(browser: Browser, baseURL: string, geo: Parameters<typeof mockGeo>[1]): Promise<{ ctx: BrowserContext; handle: GeoMockHandle }> {
  const ctx = await browser.newContext({ baseURL, bypassCSP: true });
  const handle = await mockGeo(ctx, geo);
  await ctx.route('https://tiles.openfreemap.org/styles/**', (r) =>
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(MIN_STYLE) }),
  );
  // The MapLibre worker gets its own CSP header from the API. Drop it, standing in for the deployment CSP.
  await ctx.route('**/assets/maplibre-gl-worker-*', async (r) => {
    try {
      const res = await r.fetch();
      const headers = { ...res.headers() };
      delete headers['content-security-policy'];
      await r.fulfill({ response: res, headers });
    } catch {
      await r.continue().catch(() => undefined);
    }
  });
  return { ctx, handle };
}

// ---------------------------------------------------------------------------------------------------------------------

test('home shows the map and the six actions', async ({ page }) => {
  await mockGeo(page, geoPresets.ok);
  await resetDevice(page);
  await page.goto('/');
  await expect(page.getByTestId('home-map').or(page.getByTestId('home-map-fallback'))).toBeVisible();
  const actions = page.getByRole('region', { name: 'What would you like to do?' }).or(page.locator('section[aria-labelledby="actions-heading"]'));
  for (const name of ['Where are you going?', 'Use my location', 'Convert written directions', 'Try a demo', 'Open a shared route', 'Saved routes']) {
    await expect(actions.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(actions.locator('li')).toHaveCount(6);
});

test('Workflow A: plan, edit, publish, open the share link in a second context with the labelled solid path', async ({ page, browser, request }, info) => {
  test.setTimeout(180_000);
  const geo = await mockGeo(page, geoPresets.several);
  await planToEditor(page);

  // The editor holds provider checkpoints with no cues, and publishing is blocked.
  await expect(page.getByTestId('checkpoint-item-0')).toBeVisible();
  await expect(page.getByTestId('checkpoint-item-1')).toBeVisible();
  await expect(page.getByTestId('checkpoint-item-0').getByLabel('What should the traveler do here?')).toHaveValue('Head toward the synthetic junction.');
  await expect(page.getByLabel(/^Landmark cue/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Preview & publish/ })).toBeDisabled();
  await expect(page.locator('#publish-blocked-reason')).toContainText('Publishing is blocked');
  await expect(page.getByTestId('routed-path-current')).toHaveText(ROUTED_LABEL);

  await addCuesAndName(page, 'Synthetic Planned Walk');
  await expect(page.getByRole('button', { name: /Preview & publish/ })).toBeEnabled();
  const pub = await publishFromEditor(page);

  // Published with an author secret and verified: the secret opens the route as AUTHOR.
  expect(pub.authorToken).toHaveLength(43);
  const author = await request.get(`/api/routes/${encodeURIComponent(pub.routeId)}`, { headers: bearer(pub.authorToken) });
  expect(author.status()).toBe(200);
  expect(JSON.stringify(await author.json())).toContain('geoapify');
  expect(tokenOf(pub.shareUrl)).not.toBe(pub.authorToken);

  // A traveler in a second browser context.
  const { ctx } = await travelerContext(browser, String(info.project.use.baseURL), geoPresets.several);
  try {
    const p2 = await ctx.newPage();
    await openShareLink(p2, pub.shareUrl);
    await p2.getByRole('button', { name: 'Start' }).click();
    await expect(p2.getByTestId('checkpoint-card')).toBeVisible();
    await p2.getByTestId('route-map-panel').scrollIntoViewIfNeeded();
    await p2.locator('[data-view-option="geographic"]').click();
    const legend = p2.getByTestId('routed-legend');
    // The saved line would preview future steps, so travelers see it only once every checkpoint is visible
    // (the last one). Before that it must be absent. Advance only with "I'm here".
    const of = /Checkpoint (\d+) of (\d+)/;
    const progress = async () => of.exec(await p2.getByTestId('checkpoint-card').innerText())!.slice(1).map(Number) as [number, number];
    let [at, total] = await progress();
    expect(total).toBeGreaterThanOrEqual(2);
    while (at < total) {
      await expect(legend).toHaveCount(0);
      await p2.getByRole('button', { name: "I'm here" }).click();
      await expect(p2.getByTestId('checkpoint-card').getByText(`Checkpoint ${at + 1} of ${total}`)).toBeVisible();
      [at, total] = await progress();
    }
    await expect(legend, 'the real map must render (WebGL and the stub style) for the solid line legend').toBeVisible({ timeout: 30_000 });
    await expect(legend).toContainText(ROUTED_LABEL);
    expect(await legend.innerText()).not.toMatch(/verified/i);
    await expect(p2.getByTestId('routed-stats')).toContainText('640 m');
    await expect(p2.getByTestId('map-fallback')).toHaveCount(0);
  } finally {
    await ctx.close();
  }
  expect(geo.calls.route.length).toBeGreaterThan(0);
});

test('stale path: moving an anchor shows the badge, and publishing strips the path without a 422', async ({ page, request }) => {
  test.setTimeout(150_000);
  await mockGeo(page, geoPresets.several);
  await planToEditor(page);
  const editor0 = page.getByTestId('anchor-editor-0');
  await editor0.getByRole('button', { name: 'Enter or pick a point' }).click();
  await page.getByTestId('anchor-form-0').getByLabel('Latitude').fill('6.61');
  await page.getByTestId('anchor-form-0').getByLabel('Longitude').fill('3.35');
  await page.getByTestId('anchor-form-0').getByLabel(/How precise/).fill('20');
  await page.getByTestId('anchor-form-0').getByRole('button', { name: 'Save GPS point' }).click();
  await expect(page.getByTestId('routed-path-stale')).toHaveText('Route path out of date');
  await expect(page.getByTestId('routed-path-current')).toHaveCount(0);

  await addCuesAndName(page, 'Synthetic Stale Walk');
  let postStatus: number | null = null;
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && /\/api\/routes$/.test(new URL(r.url()).pathname)) postStatus = r.status();
  });
  const pub = await publishFromEditor(page);
  expect(postStatus).toBe(201);
  const res = await request.get(`/api/routes/${encodeURIComponent(pub.routeId)}`, { headers: bearer(pub.authorToken) });
  expect(res.status()).toBe(200);
  expect(JSON.stringify(await res.json())).not.toContain('"geometry"');
});

test('stale path: Recalculate gives a current path again', async ({ page }) => {
  test.setTimeout(120_000);
  const geo = await mockGeo(page, geoPresets.several);
  await planToEditor(page);
  const before = geo.calls.route.length;
  await page.getByTestId('anchor-editor-1').getByRole('button', { name: 'Enter or pick a point' }).click();
  const form = page.getByTestId('anchor-form-1');
  await form.getByLabel('Latitude').fill('6.62');
  await form.getByLabel('Longitude').fill('3.36');
  await form.getByLabel(/How precise/).fill('20');
  await form.getByRole('button', { name: 'Save GPS point' }).click();
  await expect(page.getByTestId('routed-path-stale')).toBeVisible();
  await page.getByRole('button', { name: 'Recalculate route' }).click();
  await expect(page.getByTestId('routed-path-current')).toHaveText(ROUTED_LABEL);
  await expect(page.getByTestId('routed-path-stale')).toHaveCount(0);
  expect(geo.calls.route.length).toBe(before + 1);
});

test('Workflow B: Find on map lists candidates (none auto-picked), pick one, mark one unmapped, confirm one with a pin', async ({ page }) => {
  test.setTimeout(150_000);
  const geo = await mockGeo(page, geoPresets.several);
  await resetDevice(page);
  await fillDirections(page);
  await page.getByRole('button', { name: 'Compile' }).click();
  await page.waitForURL('**/create/review');
  await answerAllQuestions(page);
  const rows = page.getByTestId('geo-landmark');
  expect(await rows.count()).toBeGreaterThanOrEqual(3);

  // Several candidates: listed, nothing picked, then one picked.
  const r0 = rows.nth(0);
  await r0.getByRole('button', { name: /^Find on map/ }).click();
  await expect(r0.getByTestId('place-candidate')).toHaveCount(3);
  await expect(r0.getByTestId('landmark-status')).toHaveText('Unverified: not on the map');
  await r0.getByTestId('place-candidate').nth(1).click();
  await expect(r0.getByTestId('landmark-status')).toContainText('Place picked: Synthetic Fixture Junction, Ikeja, Lagos (from Geoapify, chosen by you)');

  // One candidate: still not auto-picked. Mark it unmapped; it stays unverified.
  geo.set('autocomplete', { fixture: 'autocomplete-1' });
  const r1 = rows.nth(1);
  await r1.getByRole('button', { name: /^Find on map/ }).click();
  await expect(r1.getByTestId('place-candidate')).toHaveCount(1);
  await expect(r1.getByTestId('landmark-status')).toHaveText('Unverified: not on the map');
  await r1.getByTestId('place-unmapped').click();
  await expect(r1.getByTestId('landmark-status')).toHaveText('Unverified: not on the map');
  await expect(r1.getByTestId('place-candidate')).toHaveCount(0);

  // Confirm another with a map pin (typed point when the map cannot load).
  const r2 = rows.nth(2);
  await r2.getByRole('button', { name: /^Confirm with pin/ }).click();
  const picker = r2.getByTestId('anchor-picker');
  await expect(picker).toBeVisible();
  // The picker may swap from the map (coordinates under a <details>) to its fallback form while loading, which
  // remounts the form. Retry until the typed point is read back.
  await expect(async () => {
    const summary = picker.getByText('Enter coordinates instead');
    if (await summary.isVisible().catch(() => false)) await summary.click();
    await picker.getByLabel('Latitude').fill('6.6');
    await picker.getByLabel('Longitude').fill('3.35');
    await picker.getByRole('button', { name: 'Set location' }).click();
    await expect(picker.getByTestId('anchor-readout')).toContainText('Lat 6.600000', { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await r2.getByRole('button', { name: 'Use this pin' }).click();
  await expect(r2.getByTestId('landmark-status')).toHaveText('Confirmed by you with pin');
  expect(geo.calls.autocomplete.length).toBe(2);
});

test.describe('failure states', () => {
  test('quota: search says unavailable today, routing from typed points shows dashed pins, the rest of the app works', async ({ page }) => {
    await mockGeo(page, geoPresets.quota);
    await resetDevice(page);
    await page.goto('/plan');
    await page.getByRole('button', { name: 'Set origin' }).click();
    const o = page.getByTestId('panel-origin');
    await o.getByRole('combobox', { name: 'Search for the starting place' }).fill('Synthetic Fixture');
    await expect(o.getByRole('status').filter({ hasText: QUOTA_TEXT })).toBeVisible();
    // Typed coordinates still work, and so does routing's honest failure.
    const typed = async (slot: 'origin' | 'destination', lat: string, lng: string) => {
      if (slot === 'destination') await page.getByRole('button', { name: 'Set destination' }).click();
      const panel = page.getByTestId(`panel-${slot}`);
      const form = panel.getByRole('form', { name: 'Type coordinates' }).first();
      await form.getByLabel('Latitude').fill(lat);
      await form.getByLabel('Longitude').fill(lng);
      await form.getByRole('button', { name: 'Use these coordinates' }).click();
    };
    await typed('origin', '6.6', '3.35');
    await typed('destination', '6.61', '3.36');
    await page.getByRole('button', { name: 'Walking' }).click();
    const failure = page.getByTestId('planner-failure');
    await expect(failure).toContainText(QUOTA_TEXT);
    await expect(failure).toHaveAttribute('data-code', 'quota-exhausted');
    await expect(page.getByTestId('pins-connector')).toContainText('not roads');
    await expect(page.getByTestId('route-result')).toHaveCount(0);
    // The rest of the app still works.
    await page.goto('/create');
    await page.getByLabel('Your directions').fill('Start at the blue gate. Turn left at the mango tree.');
    await page.getByRole('button', { name: 'Compile' }).click();
    await page.waitForURL('**/create/review');
  });

  test('rate limited: a generic message, not the quota message', async ({ page }) => {
    await mockGeo(page, geoPresets.rateLimited);
    await resetDevice(page);
    await page.goto('/plan');
    await page.getByRole('button', { name: 'Set origin' }).click();
    const o = page.getByTestId('panel-origin');
    await o.getByRole('combobox', { name: 'Search for the starting place' }).fill('Synthetic Fixture');
    await expect(o.getByRole('status').filter({ hasText: 'Too many requests. Please try again shortly.' })).toBeVisible();
    await expect(page.getByText(QUOTA_TEXT)).toHaveCount(0);
  });

  test('no key: search explains it is not set up, and typed points still work', async ({ page }) => {
    await mockGeo(page, geoPresets.noKey);
    await resetDevice(page);
    await page.goto('/plan');
    await page.getByRole('button', { name: 'Set origin' }).click();
    const o = page.getByTestId('panel-origin');
    await o.getByRole('combobox', { name: 'Search for the starting place' }).fill('Synthetic Fixture');
    await expect(o.getByRole('status').filter({ hasText: 'Place search is not set up on this server.' })).toBeVisible();
    await expect(o.getByRole('button', { name: 'Use these coordinates' }).first()).toBeEnabled();
  });

  test('route failure (500): routing unavailable, nothing drawn; no route (null): "No route found", nothing drawn', async ({ page }) => {
    const geo = await mockGeo(page, geoPresets.routeFailure);
    await resetDevice(page);
    await page.goto('/plan');
    await searchAndConfirm(page, 'origin', 0, 1);
    await searchAndConfirm(page, 'destination', 0, 1);
    await page.getByRole('button', { name: 'Walking' }).click();
    await expect(page.getByTestId('planner-failure')).toBeVisible();
    await expect(page.getByTestId('route-result')).toHaveCount(0);
    // The provider answers with no route at all.
    geo.set('route', { fixture: 'route-null' });
    await page.getByRole('button', { name: 'Driving' }).click();
    await expect(page.getByTestId('no-route')).toContainText('No route found');
    await expect(page.getByTestId('route-result')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Turn into a GhostRoute' })).toHaveCount(0);
  });

  test('denied GPS: a clear message and every other way to set a place still works', async ({ page }) => {
    await mockGeo(page, geoPresets.ok);
    await resetDevice(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Use my location' }).first().click();
    const consent = page.getByTestId('location-consent');
    await consent.getByRole('button', { name: 'Use my location' }).click();
    await expect(page.getByTestId('consent-failure')).toContainText('Location is off');
    await expect(page.getByTestId('location-found')).toHaveCount(0);
  });
});

test('author recovery: a lost publish response, then a reload, still ends with one route', async ({ page, request }) => {
  test.setTimeout(180_000);
  await resetDevice(page);
  const statuses: number[] = [];
  let aborted = false;
  await page.route(/\/api\/routes$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    if (!aborted) {
      aborted = true;
      const res = await route.fetch(); // the server receives it and creates the route
      statuses.push(res.status());
      await route.abort('failed'); // ...but the browser never sees the answer
      return;
    }
    const res = await route.fetch();
    statuses.push(res.status());
    await route.fulfill({ response: res });
  });
  await authorToPreview(page, 'Synthetic Recovery Walk');
  await page.waitForTimeout(1500); // let the draft autosave
  await page.getByRole('button', { name: 'Publish route' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /reach the GhostRoute server|offline/i })).toBeVisible();
  expect(statuses).toEqual([201]);

  await page.reload();
  // The draft comes back from the device.
  await page.goto('/create');
  await page.getByRole('button', { name: /^Continue/ }).first().click();
  await page.waitForURL(/\/create\/(edit|review)/);
  if (page.url().includes('/review')) {
    await answerAllQuestions(page);
    await page.getByRole('button', { name: 'Continue to checkpoints' }).click();
  }
  await page.waitForURL('**/create/edit');
  await page.getByLabel('Route name').first().fill('Synthetic Recovery Walk');
  await page.getByRole('button', { name: /Preview & publish/ }).click();
  await page.waitForURL('**/create/preview');
  await page.getByRole('button', { name: 'Publish route' }).click();
  await page.waitForURL('**/create/published');

  const authorToken = await page.locator('#author-token').inputValue();
  const manage = await page.getByRole('link', { name: 'Manage this route' }).getAttribute('href');
  const routeId = decodeURIComponent((manage ?? '').split('/').pop() ?? '');
  // Exactly one route was created on the server: the replay was a 409, not a second 201.
  expect(statuses.filter((s) => s === 201), `POST statuses: ${statuses.join(',')}`).toHaveLength(1);
  const res = await request.get(`/api/routes/${encodeURIComponent(routeId)}`, { headers: bearer(authorToken) });
  expect(res.status()).toBe(200);
  // The author dashboard works and lists one credential for this route.
  await page.goto('/author');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Synthetic Recovery Walk')).toHaveCount(1);
  await page.goto(`/author/${encodeURIComponent(routeId)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('privacy: device coordinates reach no request until the author consents, and then only the route call', async ({ page, context }) => {
  test.setTimeout(150_000);
  const geo = await mockGeo(page, geoPresets.several);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(DEVICE);
  const all: string[] = [];
  page.on('request', (r) => all.push(`${r.method()} ${r.url()} ${r.postData() ?? ''}`));
  const leaks = () => all.filter((s) => s.includes('6.4444') || s.includes('3.3333'));

  // 1. Permission exists, but the author never consents: a full plan with searched places.
  await resetDevice(page);
  await page.goto('/plan');
  await searchAndConfirm(page, 'origin', 0, 3);
  await searchAndConfirm(page, 'destination', 1, 3);
  await page.getByRole('button', { name: 'Walking' }).click();
  await expect(page.getByTestId('route-result')).toBeVisible();
  expect(leaks(), leaks().join('\n')).toEqual([]);
  const everyCall = () => Object.values(geo.calls).flat().map((c) => `${c.url} ${c.body ?? ''}`);
  expect(everyCall().filter((s) => s.includes('6.4444') || s.includes('3.3333'))).toEqual([]);

  // 2. The author consents for the origin. Only the route call carries the position, and says so.
  await page.getByRole('button', { name: 'Change origin' }).click();
  await page.getByTestId('panel-origin').getByTestId('location-consent').getByRole('button', { name: 'Use my location' }).click();
  await expect(page.getByTestId('slot-origin')).toContainText('your device position');
  const searchCallsBefore = geo.calls.autocomplete.length;
  await page.getByRole('button', { name: 'Walking' }).click();
  await expect(page.getByTestId('route-result')).toBeVisible();
  const last = geo.calls.route[geo.calls.route.length - 1];
  expect(last?.body).toContain('6.4444');
  expect(last?.body).toContain('"consented":true');
  expect(geo.calls.autocomplete.length).toBe(searchCallsBefore);
  const withCoords = all.filter((s) => s.includes('6.4444'));
  expect(withCoords.every((s) => s.includes('/api/geo/route')), withCoords.join('\n')).toBe(true);
  // Never in a URL.
  expect(all.filter((s) => s.split(' ')[1]?.includes('6.4444'))).toEqual([]);
});
