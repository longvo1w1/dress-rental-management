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

  await page.goto(base + '/rentals/new');
  await page.locator('.makeup-option input').check();
  const submit = page.getByRole('button', { name: /Đã thu 349.000đ/ });
  await expect(submit).toBeVisible({ timeout: 12000 });
  await page.locator('input[type=tel]').fill('09' + String(Date.now()).slice(-8));
  await page.getByLabel('Tên khách').fill('QA Makeup');
  await submit.click();
  await page.getByRole('button', { name: 'Hoàn tất Makeup' }).click();
  await expect(page.getByRole('button', { name: 'Hoàn tất Makeup' })).toHaveCount(0);
  const product = await page.request.post(base + '/api/wardrobe', {
    headers: { Origin: base, 'X-Requested-With': '79sports' },
    data: {
      code: 'QA' + Date.now(),
      name: 'Váy QA',
      category: 'Váy',
      price: 350000,
      value: 1000000,
      condition: 'Sẵn sàng',
    },
  });
  expect(product.ok()).toBeTruthy();
  const item = (await product.json())._id;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/rentals/new?item=' + item);
  await page.locator('.makeup-option input').check();
  await page.locator('.first-wear select').selectOption('150000');
  await expect(page.getByRole('button', { name: /Đã thu 709.000đ/ })).toBeVisible();
  await page.locator('.booking-services').screenshot({ path: dir + '/services.png' });
  expect(errors).toEqual([]);
  console.log('Makeup and dress checkout OK');
} finally {
  await browser.close();
}
