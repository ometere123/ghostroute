import { expect, test, type Page } from '@playwright/test';
import { authorToPreview, axeViolations, openShareLink, publishRoute, resetDevice, summarize } from './helpers';

/** Presses Tab until the focused element's visible text or aria-label matches. Fails after `max` presses. */
async function tabTo(page: Page, name: RegExp, max = 80): Promise<void> {
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const label = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el ? `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`.trim() : '';
    });
    if (name.test(label)) return;
  }
  throw new Error(`Keyboard focus never reached ${name}`);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await resetDevice(page);
});

for (const width of [320, 1440]) {
  test(`axe finds no serious or critical issues on the create, journey, saved and author screens at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const route = await publishRoute(page);
    const failures: string[] = [];
    const scan = async (screen: string) => {
      await page.waitForLoadState('networkidle');
      const serious = (await axeViolations(page)).filter((v) => v.impact === 'serious' || v.impact === 'critical');
      for (const line of summarize(serious)) failures.push(`${screen}: ${line}`);
    };

    await page.goto('/create');
    await expect(page.getByLabel('Your directions')).toBeVisible();
    await scan('TextInputScreen');

    await openShareLink(page, route.shareUrl);
    await page.getByRole('button', { name: 'Start' }).click();
    await expect(page.getByTestId('checkpoint-card')).toBeVisible();
    await scan('JourneyScreen');

    await page.goto('/saved');
    await expect(page.getByTestId('saved-route')).toBeVisible();
    await scan('SavedRoutesPage');

    await page.goto('/author');
    await expect(page.getByTestId('author-route')).toBeVisible();
    await scan('AuthorDashboard (list)');

    await page.goto(`/author/${encodeURIComponent(route.routeId)}`);
    await expect(page.getByTestId('author-route-name')).toBeVisible();
    await scan('AuthorDashboard (route)');

    expect(failures, failures.join('\n')).toEqual([]);
  });
}

test('focus moves to the page heading after a route change', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Primary (mobile)' }).getByRole('link', { name: /saved/i }).click();
  await page.waitForURL('**/saved');
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('H1');

  await page.getByRole('navigation', { name: 'Primary (mobile)' }).getByRole('link', { name: /create/i }).click();
  await page.waitForURL('**/create');
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toContain('Create a route');
});

test('the report dialog traps Tab, closes on Escape and returns focus to its opener', async ({ page }) => {
  const route = await publishRoute(page);
  await openShareLink(page, route.shareUrl);
  await page.getByRole('button', { name: 'Start' }).click();
  const opener = page.getByRole('button', { name: 'Report a problem' });
  await opener.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press(i % 2 === 0 ? 'Tab' : 'Shift+Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  }
  for (let i = 0; i < 25; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('validation errors are announced through an alert', async ({ page }) => {
  await authorToPreview(page);
  await page.goBack();
  await page.waitForURL('**/create/edit');
  const first = page.getByLabel('What should the traveler do here?').first();
  await first.fill('');
  const alert = page.getByRole('alert').filter({ hasText: 'Add an instruction for this checkpoint.' });
  await expect(alert).toBeVisible();
  await expect(first).toHaveAttribute('aria-invalid', 'true');
  await expect(first).toHaveAccessibleDescription(/Add an instruction/);
});

test('a whole journey can be completed with the keyboard alone', async ({ page }) => {
  const route = await publishRoute(page);
  await openShareLink(page, route.shareUrl);
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await tabTo(page, /^Start$/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('checkpoint-card')).toBeVisible();

  // Take the "can't find it" detour once, then finish with "I'm here" / "I found it" on every step.
  await tabTo(page, /I can't find it/);
  await page.keyboard.press('Space');
  await expect(page.getByTestId('recovery-view')).toBeVisible();
  await tabTo(page, /I found it/);
  await page.keyboard.press('Enter');

  for (let guard = 0; guard < 10; guard += 1) {
    if (await page.getByRole('heading', { name: /you made it|journey complete|well done|arrived/i }).count()) break;
    const here = page.getByRole('button', { name: "I'm here" });
    if (!(await here.isVisible().catch(() => false))) break;
    await tabTo(page, /I'm here/);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
  }
  await expect(page.getByTestId('checkpoint-card')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: "I'm here" })).toHaveCount(0);
});
