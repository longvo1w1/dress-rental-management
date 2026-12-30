import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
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

  const client = new MongoClient('mongodb://127.0.0.1:27986/?directConnection=true', {
    serverSelectionTimeoutMS: 3500,
  });
  const id = randomUUID();
  const db = client.db('policy_preview');
  try {
    const stock = await (await page.request.get(base + '/api/wardrobe')).json();
    const item = stock[0];
    const day = '2026-12-01';
    await db
      .collection('rentals')
      .insertOne({
        _id: id,
        branchId: item.branchId,
        customerId: '',
        fullName: 'QA Excel',
        phone: '',
        state: 'review',
        start: day,
        due: day,
        wear: '',
        amount: 0,
        deposit: 0,
        identity: false,
        prepared: true,
        items: [],
        lines: [],
        region: 'UNKNOWN',
        channel: 'Chưa ghi',
        method: 'CASH',
        wash: '',
        alteration: '',
        excel: {
          key: id,
          sheet: 'Tháng 12',
          row: 12,
          batch: 'QA',
          review: ['Thiếu mã món thuê'],
          deposit: '/',
          paid: '',
          extra: '',
          missingTotal: true,
        },
      });
    const modal = page.locator('dialog.review-dialog');
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(base + '/orders?id=' + id);
      await page.getByRole('button', { name: 'Cập nhật đối soát' }).click();
      await expect(modal).toBeVisible();
      await modal.screenshot({ path: dir + '/review-' + width + '.png' });
      expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
      if (width === 1366) {
        await modal.getByLabel('Tìm món thuê').fill(item.code);
        await modal.locator('.review-match').first().click();
        await modal.getByLabel('Tổng đơn').fill('350000');
        await modal.getByLabel('Ghi chú').fill('QA kiểm tra');
        await modal.getByRole('button', { name: 'Lưu từng phần' }).click();
      } else {
        await expect(modal.getByLabel('Ghi chú')).toHaveValue('QA kiểm tra');
        await modal.getByLabel('Số điện thoại').fill('09' + String(Date.now()).slice(-8));
        await modal.getByLabel('Trạng thái giao nhận').selectOption('returned');
        await modal.getByLabel('Ngày trả thực tế').fill(day);
        await modal.getByLabel('Phí thuê').selectOption('paid');
        await modal.getByLabel('Thông tin cọc').fill('Không cọc');
        await modal.getByRole('checkbox').check();
        await modal.getByRole('button', { name: 'Xác nhận đã trả và hoàn tất' }).click();
      }
      await expect(modal).toHaveCount(0, { timeout: 6000 });
    }
    const row = await db.collection('rentals').findOne({ _id: id });
    expect(row.state).toBe('closed');
    expect(row.amount).toBe(350000);
    expect(errors).toEqual([]);
    console.log('PASS QA Excel desktop and mobile');
  } finally {
    await client.close();
  }
} finally {
  await browser.close();
}
