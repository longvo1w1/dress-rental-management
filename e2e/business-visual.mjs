import { chromium, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
const base = 'http://127.0.0.1:5178',
  before = process.argv.includes('--before');
const dir = '.local/business/' + (before ? 'before' : 'after');
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  if (before)
    await page.route('**/*', (r) => {
      const path = new URL(r.request().url()).pathname;
      if (path.startsWith('/api/')) return r.continue();
      return r.fulfill({
        path:
          '.local/release-406d804' +
          (path.startsWith('/assets/') || path.endsWith('.svg') ? path : '/index.html'),
      });
    });
  page.setDefaultTimeout(10000);
  await page.goto(base + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();
  await page.goto(base + '/rentals/new');
  await page.locator('.rental-window').waitFor();
  await page.waitForTimeout(800);
  for (const width of [360, 375, 390, 414, 430, 768, 1024, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: dir + '/' + width + '.png' });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    console.log(width);
  }
} finally {
  await browser.close();
}
