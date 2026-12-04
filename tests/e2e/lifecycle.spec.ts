// The 20-step route lifecycle in one real-browser test, with two isolated browser contexts:
// the author and the traveler share no cookies, IndexedDB or service worker.
// All data is synthetic. The directions below are made up for this test and are not one of the in-app examples.
import { expect, test } from '@playwright/test';
import {
  bearer,
  confirmCheckpoints,
  gotoSavedInApp,
  listReportsViaApi,
  tokenOf,
  waitForServiceWorkerControl,
} from './helpers';

const LIFECYCLE_DIRECTIONS =
  'Begin at the purple lamp post. Turn right at the drum shop. Go a little way, then turn at the orange bench. Stop at the striped umbrella stall.';
const ROUTE_NAME = 'E2E synthetic lifecycle route (test data)';
const CORRECTED_TEXT = 'Turn left at the orange bench, then stop at the striped umbrella stall.';
const RECOVERY_FALLBACK = 'The author has not provided recovery instructions for this step.';

test('author publishes, traveler follows offline and reports, author corrects, traveler restarts and completes', async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const baseURL = String(testInfo.project.use.baseURL);
  const authorCtx = await browser.newContext({ baseURL });
  const travelerCtx = await browser.newContext({ baseURL });
  const author = await authorCtx.newPage();
  const traveler = await travelerCtx.newPage();
  const pageErrors: string[] = [];
  for (const p of [author, traveler]) p.on('pageerror', (e) => pageErrors.push(e.message));

  try {
    // 1. Create a new route.
    await author.goto('/');
    await author.getByRole('link', { name: 'Create a route' }).click();
    await author.waitForURL('**/create');

    // 2. Enter previously unseen informal directions.
    await author.getByLabel('Your directions').fill(LIFECYCLE_DIRECTIONS);
    await author.getByRole('button', { name: 'Compile' }).click();
    await author.waitForURL('**/create/review');

    // 3. The compiler detects an ambiguity and asks instead of guessing.
    const open = author.locator('[data-testid="clarification-card"][data-status="UNRESOLVED"]');
    await expect(open.first()).toBeVisible();
    const openAtStart = await open.count();
    expect(openAtStart).toBeGreaterThan(0);
    await expect(author.getByTestId('progress')).toContainText(`0 of ${openAtStart} resolved`);

    // 4. Resolve every question in the UI: one with the author's own words, the rest with the same free-text path.
    const direction = author.locator('[data-testid="clarification-card"]', { hasText: 'does not say which way' });
    if (await direction.count()) {
      await direction.locator('input').first().fill('Turn left at the orange bench');
      await direction.getByRole('button', { name: 'Save answer' }).click();
      await expect(direction).toHaveAttribute('data-status', 'RESOLVED');
    }
    for (let guard = 0; guard < 20 && (await open.count()) > 0; guard += 1) {
      const card = open.first();
      await card.locator('input').first().fill('Yes, that is what I meant');
      await card.getByRole('button', { name: 'Save answer' }).click();
    }
    await expect(open).toHaveCount(0);
    await expect(author.getByTestId('progress')).toContainText(`${openAtStart} of ${openAtStart} resolved`);

    // 5. Confirm the checkpoints and publish.
    await author.getByRole('button', { name: 'Continue to checkpoints' }).click();
    await author.waitForURL('**/create/edit');
    const instructionFields = author.getByLabel('What should the traveler do here?');
    // react-router 7 commits the new screen in a transition, so the URL can change a frame before the editor renders.
    await expect(instructionFields.first()).toBeVisible();
    const checkpointCount = await instructionFields.count();
    expect(checkpointCount).toBeGreaterThanOrEqual(2);
    // The compiler never invents a landmark. Where it found none, the author writes one.
    const cueTexts = ['purple lamp post', 'drum shop', 'orange bench', 'striped umbrella stall', 'end of the lane'];
    const lacking = author.getByRole('group', { name: /Landmark cues/ }).filter({ has: author.getByRole('alert') });
    for (let n = 0; (await lacking.count()) > 0 && n < 10; n += 1) {
      const group = lacking.first();
      await group.getByRole('button', { name: 'Add a landmark cue' }).click();
      await group.getByRole('textbox').first().fill(cueTexts[n % cueTexts.length] as string);
    }
    await expect(lacking).toHaveCount(0);
    await author.getByLabel('Route name').first().fill(ROUTE_NAME);
    await author.getByRole('button', { name: /Preview & publish/ }).click();
    await author.waitForURL('**/create/preview');
    await author.getByRole('button', { name: 'Publish route' }).click();
    await author.waitForURL('**/create/published');

    // 6. The recipient link and the one-time author token are on the success page.
    const shareUrl = await author.locator('#share-link').inputValue();
    const authorToken = await author.locator('#author-token').inputValue();
    const manageHref = await author.getByRole('link', { name: 'Manage this route' }).getAttribute('href');
    const routeId = decodeURIComponent((manageHref ?? '').split('/').pop() ?? '');
    expect(shareUrl).toContain(`/route/${routeId}`);
    expect(tokenOf(shareUrl)).toHaveLength(43);
    expect(authorToken).toHaveLength(43);
    expect(tokenOf(shareUrl)).not.toBe(authorToken);

    // 7. Open the link in the traveler context. The route is fetched and saved on that device.
    await traveler.goto(shareUrl);
    await expect(traveler.getByTestId('start-panel')).toBeVisible();
    await expect(traveler).not.toHaveURL(/token=/);

    // 8. The route is saved for offline use.
    await gotoSavedInApp(traveler);
    const savedEntry = traveler.getByTestId('saved-route');
    await expect(savedEntry).toHaveCount(1);
    await expect(savedEntry).toContainText(ROUTE_NAME);
    await expect(savedEntry.getByTestId('local-version')).toHaveText('1');
    await waitForServiceWorkerControl(traveler);

    // 9. Disconnect the network.
    await travelerCtx.setOffline(true);
    await expect(traveler.locator('[data-connectivity="offline"]')).toBeVisible();

    // 10. Reload the app offline. The service worker serves the shell and the saved route is still listed.
    await traveler.reload();
    await expect(traveler.getByRole('heading', { level: 1, name: 'Saved routes' })).toBeVisible();
    await expect(traveler.getByTestId('offline-notice')).toBeVisible();
    await expect(traveler.getByTestId('saved-route')).toContainText(ROUTE_NAME);

    // 11. Navigate through the checkpoints, offline. Only the current checkpoint is shown.
    await traveler.getByRole('button', { name: `Open ${ROUTE_NAME}` }).click();
    await traveler.waitForURL(`**/route/${routeId}`);
    await expect(traveler.getByTestId('offline-note')).toBeVisible();
    await traveler.getByRole('button', { name: 'Start' }).click();
    await expect(traveler.getByTestId('checkpoint-card').getByText(`Checkpoint 1 of ${checkpointCount}`)).toBeVisible();
    await confirmCheckpoints(traveler, 1);
    await expect(traveler.getByTestId('checkpoint-card')).not.toContainText(`Checkpoint 3 of`);

    // 12. Pause at an uncertain landmark. Only the author's recovery text, or the fixed fallback, is shown.
    await traveler.getByRole('button', { name: "I can't find it" }).click();
    await expect(traveler.getByTestId('recovery-view')).toContainText(RECOVERY_FALLBACK);
    await expect(traveler.getByRole('button', { name: 'I found it' })).toBeVisible();

    // 13. Create a report while offline. It is queued on the device.
    await traveler.getByRole('button', { name: 'Report a problem' }).click();
    const dialog = traveler.getByRole('dialog');
    await expect(dialog.getByTestId('report-offline-note')).toBeVisible();
    await dialog.getByLabel('Missing Landmark').check();
    await dialog.getByLabel('Note (optional)').fill('Synthetic test report: the orange bench is missing.');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await expect(dialog.getByTestId('report-status')).toContainText("will send when you're back online");
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(traveler.locator('[data-connectivity]')).toContainText('1 report waiting to send');
    // Nothing reached the server while offline.
    expect(await listReportsViaApi(author.request, routeId, authorToken)).toHaveLength(0);

    // 14. Restore connectivity.
    await travelerCtx.setOffline(false);

    // 15. The report syncs: the indicator clears, the Saved page shows nothing waiting, and the API holds exactly one report.
    await expect(traveler.locator('[data-connectivity="online"]')).toBeVisible();
    await expect(traveler.locator('[data-connectivity]')).not.toContainText('waiting to send', { timeout: 20_000 });
    await gotoSavedInApp(traveler);
    await expect(traveler.getByTestId('saved-route')).not.toContainText('waiting to be sent');
    await expect(traveler.getByTestId('sync-status')).toContainText('Synced');
    await expect.poll(async () => (await listReportsViaApi(author.request, routeId, authorToken)).length).toBe(1);
    const [synced] = await listReportsViaApi(author.request, routeId, authorToken);
    expect(synced).toMatchObject({ checkpointIndex: 1, type: 'MISSING_LANDMARK', occurrenceCount: 1, status: 'OPEN', routeVersion: 1 });

    // 16. The author inspects the report in /author/:routeId.
    await author.goto(`/author/${encodeURIComponent(routeId)}`);
    const group = author.locator('[data-testid="report-group"][data-checkpoint-index="1"]');
    await expect(group).toBeVisible();
    await expect(group).toContainText('Checkpoint 2');
    await expect(group).toContainText(/Missing landmark/i);
    await expect(group).toContainText('Reported 1 time');
    await expect(group).toContainText('the orange bench is missing');

    // 17. The author corrects the route and publishes version 2.
    await author.getByRole('button', { name: 'Publish correction' }).click();
    const correction = author.getByTestId('correction-editor');
    await expect(correction).toBeVisible();
    await correction.getByLabel('What should the traveler do here?').nth(1).fill(CORRECTED_TEXT);
    await correction.getByRole('button', { name: 'Publish correction' }).click();
    await expect(author.getByText('Version 2 is published')).toBeVisible();
    await expect(author.getByTestId('author-route-name')).toBeVisible();
    await expect(author.getByText('Version 2', { exact: true })).toBeVisible();
    // The old report is closed against the old version.
    await expect(author.getByTestId('no-open-reports')).toBeVisible();

    // 18. The traveler's next app start checks the server and shows "Route Updated". Their copy is still version 1.
    await traveler.goto('/');
    await expect(traveler.locator('[data-connectivity]')).toContainText('Last synced');
    await gotoSavedInApp(traveler);
    const entry = traveler.getByTestId('saved-route');
    await expect(entry.getByText('Route Updated')).toBeVisible();
    await expect(entry.getByTestId('local-version')).toHaveText('1');

    // 19. The traveler downloads the corrected route and restarts it.
    await entry.getByRole('button', { name: /with the new version/ }).click();
    await traveler.getByRole('dialog').getByRole('button', { name: 'Download and restart' }).click();
    await traveler.waitForURL(`**/route/${routeId}`);
    await expect(traveler.getByTestId('start-panel')).toBeVisible();
    await expect(traveler.getByTestId('provenance')).toContainText('Version 2');
    await traveler.getByRole('button', { name: 'Start' }).click();
    await confirmCheckpoints(traveler, 1);
    await expect(traveler.getByTestId('checkpoint-instruction')).toHaveText(CORRECTED_TEXT);

    // 20. Complete the journey. The completion screen appears only after the final confirmation.
    const complete = traveler.getByTestId('journey-complete');
    for (let index = 1; index < checkpointCount; index += 1) {
      await expect(complete).toHaveCount(0);
      await expect(traveler.getByTestId('checkpoint-card').getByText(`Checkpoint ${index + 1} of ${checkpointCount}`)).toBeVisible();
      await traveler.getByRole('button', { name: "I'm here" }).click();
    }
    await expect(complete).toBeVisible();
    await expect(traveler.getByRole('heading', { level: 1, name: 'You made it!' })).toBeVisible();
    await expect(traveler.getByRole('button', { name: "I'm here" })).toHaveCount(0);

    // The traveler's capability could not have read the author's reports.
    const forbidden = await traveler.request.get(`/api/routes/${encodeURIComponent(routeId)}/reports`, {
      headers: bearer(tokenOf(shareUrl)),
    });
    expect(forbidden.status()).toBe(403);
    expect(pageErrors).toEqual([]);
  } finally {
    await authorCtx.close();
    await travelerCtx.close();
  }
});
