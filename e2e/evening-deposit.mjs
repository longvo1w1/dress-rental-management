import { chromium, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
const base = 'http://127.0.0.1:5178';
mkdirSync('.local/business', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(10000);
  await page.goto(base + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();

  const code = 'EV' + Date.now();
  const response = await page.request.post(base + '/api/wardrobe', {
    headers: { Origin: base, 'X-Requested-With': '79sports' },
    data: {
      code,
      name: 'Váy thử lấy tối',
      category: 'Váy',
      price: 350000,
      value: 1000000,
      condition: 'Sẵn sàng',
    },
  });
  expect(response.ok()).toBeTruthy();
  const id = (await response.json())._id;
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  await page.goto(base + '/rentals/new?item=' + id);
  await page.getByRole('button', { name: 'Ngày mai', exact: true }).click();
  await page.getByRole('checkbox', { name: /Lấy tối hôm trước/ }).check();
  await page.getByRole('radio', { name: 'Nhận cọc ngay' }).check();
  await page.getByRole('checkbox', { name: /Đã nhận đủ/ }).check();
  await page.locator('input[type=tel]').fill('09' + String(Date.now()).slice(-8));
  await page.getByLabel('Tên khách').fill('QA Lấy tối');
  await page.locator('[name=alteration]').fill('Sửa eo');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/rentals') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: /Đã thu 810.000đ/ }).click();
  const r = await saved;
  expect(r.status()).toBe(200);
  expect(await r.json()).toMatchObject({
    start: day,
    amount: 310000,
    depositReceipt: { amount: 500000 },
  });
  await page.goto(base + '/orders?view=calendar');
  await page.getByLabel('Tìm đơn').fill(code);
  const order = page
    .locator('[data-order-day="' + day + '"] .order-entry')
    .filter({ hasText: code });
  await expect(order).toContainText('Cần sửa');
  await expect(order).toContainText('Lấy sớm từ 20:00');
  await order.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '.local/business/evening.png' });
  await order.click();
  await expect(page.locator('dialog')).toContainText('Cọc đang giữ');
  console.log('PASS evening calendar, alteration and deposit');
} finally {
  await browser.close();
}
