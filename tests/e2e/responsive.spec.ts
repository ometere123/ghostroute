import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  WIDTHS,
  axeViolations,
  clippedControls,
  pageScrollsSideways,
  summarize,
  walkScreens,
} from './helpers';

const SHOTS = join(process.cwd(), 'docs', 'submission', 'screenshots');

for (const width of WIDTHS) {
  test(`every primary screen fits at ${width}px and passes axe`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const problems: string[] = [];
    const axeAll: string[] = [];
    await walkScreens(page, async (name) => {
      await page.waitForTimeout(150);
      const { scrollWidth, clientWidth } = await pageScrollsSideways(page);
      if (scrollWidth > clientWidth) problems.push(`${name}@${width}: page scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`);
      for (const c of await clippedControls(page)) problems.push(`${name}@${width}: clipped ${c}`);
      const v = await axeViolations(page);
      for (const line of summarize(v)) axeAll.push(`${name}@${width}: ${line}`);
    });
    mkdirSync('test-results', { recursive: true });
    writeFileSync(`test-results/findings-${width}.txt`, [...problems, ...axeAll].join('\n'));
    expect(problems, problems.join('\n')).toEqual([]);
    expect(axeAll, axeAll.join('\n')).toEqual([]);
  });
}

test('screenshots of every screen at 390px and 1440px', async ({ page }) => {
  test.skip(!process.env['E2E_SCREENSHOTS'], 'set E2E_SCREENSHOTS=1 to regenerate docs/submission/screenshots');
  mkdirSync(SHOTS, { recursive: true });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await walkScreens(page, async (name) => {
      // The bottom nav is position:fixed, so a full-page capture would paste it mid-page.
      // The bottom nav is position:fixed; hide it (via CSSOM, which the CSP allows) so it is not pasted mid-page.
      await page.evaluate(() => {
        document.querySelectorAll<HTMLElement>('nav[aria-label="Primary (mobile)"]').forEach((n) => n.style.setProperty('display', 'none', 'important'));
      });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `${name}-${width}.png`), fullPage: true });
    });
  }
});
