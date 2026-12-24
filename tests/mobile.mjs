import 'dotenv/config';
import { chromium, expect } from '@playwright/test';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import sharp from 'sharp';
import assert from 'node:assert/strict';
const db = new URL(process.env.SHOP_DATABASE_URL);
assert.equal(db.hostname, '127.0.0.1');
assert.equal(db.pathname, '/dress_test');
process.env.NODE_ENV = 'test';
const host = express(),
  server = host.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
process.env.FRONTEND_URL = origin;
const { app } = await import('../server/index.ts');
const { pool, day } = await import('../server/db.ts');
host.use(app, express.static('dist/web'));
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && !(r.status() === 401 && r.url().endsWith('/shop')))
      errors.push([r.status(), r.url().split('/api/')[1]]);
  });
  const click = (name) => page.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
  const fill = (name, value) =>
    page.locator('[name="' + name + '"]').fill(value, { timeout: 5000 });
  const checkWidth = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      360,
    );
  await page.goto(origin);
  await fill('login', 'admin');
  await fill('password', process.env.BOOTSTRAP_PASSWORD);
  await click('Đăng nhập');
  await click('Sản phẩm');
  await checkWidth();
  await page.locator('summary').first().click();
  const code = randomUUID().slice(0, 8);
  for (const [k, v] of Object.entries({ code, name: 'Váy mẫu', price: '450000', value: '1200000' }))
    await fill(k, v);
  await click('Lưu sản phẩm');
  const card = page.locator('article').filter({ hasText: code });
  await card.locator('input[type=file]').setInputFiles(
    {
      name: 'sample.png',
      mimeType: 'image/png',
      buffer: await sharp({ create: { width: 40, height: 80, channels: 3, background: 'purple' } })
        .png()
        .toBuffer(),
    },
    { timeout: 5000 },
  );
  await expect(card.locator('img')).toBeVisible();
  await click('Tạo đơn');
  await fill('phone', '00000001');
  await page.getByPlaceholder('Tên khách').fill('Khách mẫu');
  for (const field of ['Ngày mặc', 'Ngày giao', 'Hẹn trả'])
    await page.getByLabel(field).fill(day());
  await page
    .locator('.choices label')
    .filter({ hasText: code })
    .locator('input')
    .check({ timeout: 5000 });
  await checkWidth();
  await click('Đã thu 450.000đ · Xác nhận đơn');
  const order = page.locator('details').filter({ hasText: code }).first();
  await order.locator('summary').first().click({ timeout: 5000 });
  await order.locator('input[type=checkbox]').check();
  await click('Đã thu cọc và giao');
  await order.locator('select[name]').first().waitFor();
  await order.locator('select').first().selectOption('Sẵn sàng');
  await click('Hoàn tất kiểm tra');
  await click('Hoàn 500.000đ');
  await expect(order).toContainText('Hoàn tất');
  for (const t of [
    'Tổng quan',
    'Đơn thuê',
    'Sản phẩm',
    'Khách hàng',
    'Thu chi',
    'Nhân sự',
    'Báo cáo',
    'Cài đặt',
  ]) {
    await click(t);
    await checkWidth();
  }
  expect(errors).toEqual([]);
  console.log(
    'Chrome 360px: login, product, photo, reservation, handover, inspection, refund, 8 menu widths OK',
  );
} finally {
  await browser?.close();
  server.close();
  await pool.end();
}
