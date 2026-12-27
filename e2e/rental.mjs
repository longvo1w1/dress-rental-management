import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()),
  base = 'http://127.0.0.1:5173',
  code = 'TEST-' + randomUUID().slice(0, 6);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('response', (r) => {
  if (r.status() >= 400 && !r.url().endsWith('/auth/me'))
    errors.push([r.status(), new URL(r.url()).pathname]);
});
page.setDefaultTimeout(9000);
const click = (name) => page.getByRole('button', { name, exact: true }).click();
const fill = (name, v) => page.locator('[name="' + name + '"]').fill(v);
const width = async () =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
try {
  await page.goto(base + '/login');
  await fill('username', 'admin');
  await fill('password', readFileSync('.local/shop.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();
  await page.goto(base + '/products');
  await click('Thêm sản phẩm');
  for (const [k, v] of Object.entries({
    code,
    name: 'Váy thử nghiệm',
    price: '450000',
    value: '1800000',
  }))
    await fill(k, v);
  await click('Lưu và thêm ảnh');
  await page.locator('dialog input[type=file]').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: await sharp({ create: { width: 120, height: 180, channels: 3, background: '#965682' } })
      .png()
      .toBuffer(),
  });
  await expect(page.locator('dialog img')).toBeVisible();
  await click('Đóng');
  await page.getByRole('button', { name: 'Quản lý ảnh ' + code, exact: true }).click();
  await expect(page.locator('dialog img')).toBeVisible();
  await click('Đóng');
  await page.locator('tr').filter({ hasText: code }).getByText('Chọn thuê').click();
  for (const k of ['Ngày mặc', 'Ngày giao', 'Hẹn trả'])
    await page.getByLabel(k, { exact: true }).fill(day);
  await expect(
    page.locator('label').filter({ hasText: code }).locator('input[type=checkbox]'),
  ).toBeChecked();
  await page.getByLabel('Số điện thoại', { exact: true }).fill('0900' + String(Date.now()).slice(-6));
  await page.getByLabel('Tên khách', { exact: true }).fill('Khách thử nghiệm');
  await width();
  await page.screenshot({ path: '.local/visual/create-order.png', fullPage: true });
  await click('Đã thu 450.000đ · Xác nhận đơn');
  await page.locator('dialog input[type=checkbox]').check();
  await width();
  await click('Đã thu cọc và giao đủ');
  const row = page.locator('tr').filter({ hasText: code });
  await row.getByText('Đang thuê').click();
  await page.locator('dialog select').first().selectOption('Sẵn sàng');
  await click('Hoàn tất kiểm tra');
  await row.getByText('Chờ hoàn cọc').click();
  await click('Xác nhận hoàn cọc');
  await expect(row).toContainText('Hoàn tất');
  await width();
  expect(errors).toEqual([]);
  console.log('E2E shop OK');
} catch (e) {
  console.log(errors, await page.locator('[role=alert]').allTextContents());
  await page.screenshot({ path: '.local/visual/failed.png' });
  throw e;
} finally {
  await browser.close();
}
