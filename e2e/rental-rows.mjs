import { chromium, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
const base = 'http://127.0.0.1:5178',
  dir = '.local/qa/policies';
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(14000);
  await page.goto(base + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();

  await page.goto(base + '/orders');
  const rows = page.locator('.booking-list tbody tr');
  await rows.nth(1).waitFor();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 850 });
    const row = rows.nth(1);
    const code = await row.locator('td:first-child small').last().innerText();
    if (width === 1440) {
      await page.mouse.move(0, 0);
      const colors = await rows.evaluateAll((rs) =>
        rs.slice(0, 2).map((r) => getComputedStyle(r.cells[0]).backgroundColor),
      );
      expect(colors[0]).not.toBe(colors[1]);
      await row.hover();
      expect(
        await row
          .locator('td')
          .first()
          .evaluate((el) => getComputedStyle(el).backgroundColor),
      ).not.toBe(colors[1]);
    }
    for (const target of [
      '.booking-name',
      '.booking-piece',
      'td:nth-child(3)',
      'td:nth-child(4)',
      '.booking-status',
    ]) {
      await row.locator(target).click();
      const dialog = page.locator('dialog.booking-detail');
      await expect(dialog.locator('.order-heading')).toContainText(code);
      await dialog.getByRole('button', { name: 'Đóng', exact: true }).click();
    }
    await row.locator('.booking-name').press('Enter');
    await expect(page.locator('.order-heading')).toContainText(code);
    await page.keyboard.press('Escape');
    console.log('PASS', width);
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
