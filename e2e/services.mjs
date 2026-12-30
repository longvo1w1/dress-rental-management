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
  await page.getByRole('checkbox', { name: /^Makeup/ }).check();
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
  const toggle = page.locator('.first-wear input[type=checkbox]');
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(page.locator('.first-wear select')).toBeVisible();
  await page.getByRole('checkbox', { name: /^Makeup/ }).check();
  await page.locator('.first-wear select').selectOption('150000');
  await expect(page.getByRole('button', { name: /Đã thu 709.000đ/ })).toBeVisible();
  await page.locator('.booking-services').screenshot({ path: dir + '/services.png' });
  const cheap = await page.request.post(base + '/api/wardrobe', {
    headers: { Origin: base, 'X-Requested-With': '79sports' },
    data: {
      code: 'ID' + Date.now(),
      name: 'Bà Ba QA CCCD',
      category: 'Bộ trang phục',
      price: 90000,
      value: 800000,
      condition: 'Sẵn sàng',
    },
  });
  expect(cheap.ok()).toBeTruthy();
  await page.goto(base + '/rentals/new?item=' + (await cheap.json())._id);
  await expect(page.locator('.id-check')).toContainText('Cần hai mặt');
  await expect(page.getByRole('button', { name: /Đã thu 90.000đ/ })).toBeVisible();
  await toggle.check();
  await expect(page.getByRole('button', { name: /Đã thu 190.000đ/ })).toBeVisible();
  await toggle.uncheck();
  await expect(page.getByRole('button', { name: /Đã thu 90.000đ/ })).toBeVisible();
  await toggle.check();
  await page.locator('.first-wear select').selectOption('100000');
  await page.locator('input[type=tel]').fill('09' + String(Date.now()).slice(-8));
  await page.getByLabel('Tên khách').fill('QA CCCD');
  await page.getByRole('button', { name: /Đã thu 190.000đ/ }).click();
  await page.getByRole('button', { name: 'Sửa lịch đặt' }).click();
  const editor = page.locator('.cv-reschedule');
  const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await editor.getByLabel('Ngày khách nhận').fill(future);
  await expect(editor).toContainText('Không đổi tiền thuê');
  const later = new Date(Date.parse(future) + 86400000).toISOString().slice(0, 10);
  await editor.getByLabel('Hẹn trả').fill(later);
  await expect(editor).toContainText('Không đổi tiền thuê');
  await editor.getByLabel('Hẹn trả').fill(future);
  await expect(editor).toContainText('Không đổi tiền thuê');
  await editor.screenshot({ path: dir + '/schedule.png' });
  const saved = page.waitForResponse((r) => r.url().endsWith('/schedule'));
  await editor.getByRole('button', { name: 'Lưu lịch mới' }).click();
  const response = await saved;
  expect(response.status()).toBe(200);
  const updated = await response.json();
  expect(updated.start).toBe(future);
  await page.goto(base + '/orders?id=' + updated._id);
  await page.locator('.booking-detail').waitFor();
  await page.screenshot({ path: dir + '/detail-mobile.png' });
  const id = page.locator('dialog .id-check');
  await expect(id).toContainText('Chưa có ảnh');
  const hand = page.getByRole('button', { name: 'Đã giao đủ' });
  await expect(hand).toBeDisabled();
  const mock = {
    name: 'mock.png',
    mimeType: 'image/png',
    buffer: await page.locator('dialog .id-check').screenshot(),
  };
  await page.getByLabel('CCCD mặt trước').setInputFiles(mock);
  await expect(id).toContainText('Thiếu mặt sau');
  await expect(hand).toBeDisabled();
  await page.getByLabel('CCCD mặt sau').setInputFiles(mock);
  await expect(id).toContainText('Đã có đủ hai mặt');
  await expect(hand).toBeEnabled();
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto(base + '/rentals/new?item=' + item);
  await page.locator('input[type=tel]').fill('09' + String(Date.now()).slice(-8));
  await page.getByLabel('Tên khách').fill('QA đổi lịch');
  await page.getByRole('button', { name: /Đã thu 310.000đ/ }).click();
  await page.getByRole('button', { name: 'Sửa lịch đặt' }).click();
  await expect(editor).toBeVisible();
  const original = await editor.getByLabel('Hẹn trả').inputValue();
  const extra = new Date(Date.parse(original) + 86400000).toISOString().slice(0, 10);
  for (const [next, label] of [
    [extra, 'Đã thu thêm'],
    [original, 'Đã hoàn lại'],
  ]) {
    await editor.getByLabel('Hẹn trả').fill(next);
    await editor.getByRole('checkbox', { name: new RegExp(label + ' 20.000đ') }).check();
    await editor.screenshot({ path: dir + '/schedule-desktop.png' });
    const result = page.waitForResponse((r) => r.url().endsWith('/schedule'));
    await editor.getByRole('button', { name: 'Lưu lịch mới' }).click();
    const res = await result;
    expect(res.status()).toBe(200);
    const row = await res.json();
    expect(row.due).toBe(next);
    await page.goto(base + '/orders?id=' + row._id);
    await page.getByRole('button', { name: 'Sửa lịch đặt' }).click();
  }
  expect(errors).toEqual([]);
  console.log('Makeup and dress checkout OK');
} finally {
  await browser.close();
}
