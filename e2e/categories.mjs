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

  await page.goto(base + '/products');
  const open = () => page.getByRole('button', { name: 'Danh mục', exact: true }).click();
  await open();
  const dlg = page.locator('dialog.cv-categories');
  await dlg.locator('.cat-row').first().waitFor();
  for (const width of [1366, 390]) {
    await page.setViewportSize({ width, height: 850 });
    await dlg.screenshot({ path: dir + '/cats' + width + '.png' });
    expect(await dlg.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBeTruthy();
  }
  await dlg.getByLabel('Tìm danh mục').fill('ao dai');
  await dlg.locator('.cat-row').first().click();
  await expect(dlg.locator('[name=name]')).toHaveValue(/Áo dài/i);
  await dlg.screenshot({ path: dir + '/cats-edit.png' });
  await dlg.locator('.cat-back').click();
  await dlg.getByLabel('Tìm danh mục').fill('');
  await dlg.locator('.cat-add').click();
  const name = 'QA ' + Date.now();
  await dlg.locator('[name=name]').fill(name);
  await dlg.locator('[value=main]').check();
  await dlg.locator('.form-footer button').click();
  await expect(dlg).toHaveCount(0);
  await open();
  await dlg.getByLabel('Tìm danh mục').fill(name);
  await dlg.locator('.cat-row').click();
  await expect(dlg.locator('[value=main]')).toBeChecked();
  await dlg.getByRole('switch').uncheck();
  await dlg.locator('.form-footer button').click();
  await expect(dlg).toHaveCount(0);
  await open();
  await dlg.getByLabel('Tìm danh mục').fill(name);
  await expect(dlg.locator('.cat-row')).toContainText('Ngừng dùng');
  expect(errors).toEqual([]);
  console.log('PASS category manager');
} finally {
  await browser.close();
}
