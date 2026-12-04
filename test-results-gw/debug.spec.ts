import { test } from '@playwright/test';
import { geoPresets, mockGeo } from '../tests/e2e/geoMocks';

test('debug search', async ({ page }) => {
  page.on('console', (m) => console.log('CONSOLE', m.type(), m.text()));
  page.on('request', (r) => { if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url()); });
  page.on('requestfailed', (r) => console.log('FAILED', r.url(), r.failure()?.errorText));
  page.on('response', (r) => { if (r.url().includes('/api/')) console.log('RES', r.status(), r.url()); });
  await mockGeo(page, geoPresets.several);
  await page.goto('/plan');
  await page.getByRole('button', { name: 'Set origin' }).click();
  await page.getByRole('combobox', { name: 'Search for the starting place' }).fill('Synthetic Fixture');
  await page.waitForTimeout(3000);
  console.log(await page.getByTestId('panel-origin').innerText());
});
