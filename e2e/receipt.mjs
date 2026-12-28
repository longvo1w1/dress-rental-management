import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:5178';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10000);
  await page.goto(base + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();
  const list = await (await page.request.get(base + '/api/rentals')).json();
  const order = list.find((o) => o.state === 'closed' && o.pricing);
  await page.goto(base + '/orders?id=' + order._id);
  await page.locator('.print-preview summary').first().click();
  await expect(page.locator('dialog .receipt')).toContainText('RENT BY CHOUVIE');
  const pdf = await page.pdf({ path: '.local/qa/screenshots/receipt.pdf', format: 'A4' });
  expect(pdf.length).toBeGreaterThan(5000);
  await page.goto(base + '/orders');
  await page.getByRole('button', { name: 'Mã giảm giá' }).click();
  const code = randomUUID().slice(0, 8).toUpperCase();
  for (const [name, value] of Object.entries({ code, name: 'Kiểm tra coupon', value: '15000' }))
    await page.locator('dialog [name=' + name + ']').fill(value);
  await page.getByRole('button', { name: 'Lưu mã' }).click();
  const row = page.locator('dialog .price-box').filter({ hasText: code });
  await row.getByText('Chỉnh sửa').click();
  await page.locator('dialog [name=active]').uncheck();
  await page.getByRole('button', { name: 'Lưu mã' }).click();
  await expect(row).toContainText('Tạm ngừng');
  await row.screenshot({ path: '.local/qa/screenshots/coupon.png' });
  console.log('PASS receipt and coupon');
} finally {
  await browser.close();
}
