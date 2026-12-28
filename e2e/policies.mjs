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
  const path = base + '/settings/rental-policies';
  const current = await page.request.get(base + '/api/pricing-policies/current');
  expect(current.ok()).toBeTruthy();
  const { config } = await current.json();
  const dress = { pricingType: 'DRESS', price: 350000, value: 900000 };
  const three = [dress, dress, dress];
  async function preview(items, overrides = {}) {
    const res = await page.request.post(base + '/api/pricing-policies/simulate', {
      headers: { Origin: base, 'X-Requested-With': '79sports' },
      data: {
        items,
        config,
        start: '2027-01-10',
        due: '2027-01-12',
        region: 'LOCAL',
        choice: 'NONE',
        early: 0,
        late: 0,
        shippingFee: 0,
        ...overrides,
      },
    });
    expect(res.ok(), String(res.status())).toBeTruthy();
    return (await res.json()).before;
  }
  expect((await preview(three, { due: '2027-01-14' })).total).toBe(1090000);
  expect((await preview(three, { late: 3 })).late).toBe(20000);
  expect((await preview(three, { late: 6 })).late).toBe(70000);
  expect((await preview([...three, dress], { late: 2 })).total).toBe(1400000);
  for (const count of [1, 2, 3, 4]) {
    const r = await preview(Array(count).fill(dress), {
      region: 'SOUTH',
      due: '2027-01-11',
      choice: count === 3 ? 'TRIPLE' : 'NONE',
      shippingFee: 45000,
    });
    expect(r.rule.deposit).toBe(900000 * count);
    expect(r.shippingFee).toBe(45000);
    if (count === 3) expect(r.price.netRentalTotal).toBe(885000);
  }
  const jewel = { ...dress, pricingType: 'JEWELRY' };
  expect((await preview([dress, jewel, jewel, jewel], { late: 1 })).total).toBe(405000);
  const pairs = ['SHOES', 'BAG', 'SHOES', 'BAG'].map((pricingType) => ({ ...dress, pricingType }));
  expect((await preview(pairs)).total).toBe(200000);
  console.log('PASS policy simulator scenarios');
  const names = [
    'Giá thuê',
    'Tiền cọc và CCCD',
    'Phụ thu',
    'Khuyến mãi',
    'Phụ kiện và trang sức',
    'Vận chuyển',
    'Lịch sử',
    'Tính thử giá',
  ];
  const labels = [
    'rates',
    'deposit',
    'fees',
    'discount',
    'accessories',
    'shipping',
    'history',
    'simulator',
    'pending',
  ];
  const tab = async (i) => {
    const drop = page.locator('select[aria-label="Nhóm chính sách"]');
    if (await drop.isVisible()) await drop.selectOption(String(i));
    else
      await page
        .locator('.rp-body nav')
        .getByRole('button', { name: names[i], exact: true })
        .click();
    await expect(page.locator('.rp-editor h2')).toHaveText(names[i]);
  };
  async function capture(w, i) {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(120);
    await page.evaluate(() => window.scrollTo(0, 0));
    const metrics = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      window.innerWidth,
    ]);
    expect(metrics[0]).toBe(metrics[1]);
    await page.screenshot({
      path: dir + '/' + w + '-' + labels[i] + '.png',
      animations: 'disabled',
    });
  }
  for (const w of [390, 768, 1366, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: w === 390 ? 844 : 960 });
    await page.goto(path, { waitUntil: 'networkidle' });
    await page.locator('.rp-editor').waitFor();
    for (let i = 0; i < 8; i++) {
      await tab(i);
      if (i < 6) await expect(page.locator('.rp-bar')).toBeInViewport();
      if (i === 3) await page.getByLabel('Mức giảm (%)').fill('15');
      if (i === 7) await expect(page.locator('.rp-editor')).toContainText('892.500đ');
      await capture(w, i);
    }
    await page.goto(base + '/finance/pending-fees', { waitUntil: 'networkidle' });
    await expect(page.locator('.rp')).toBeVisible();
    await capture(w, 8);
    console.log('PASS', w);
  }
  await page.goto(path, { waitUntil: 'networkidle' });
  await tab(2);
  await page.getByLabel('Từ ngày', { exact: true }).last().fill('3');
  await expect(page.locator('.rp [role=alert]')).toBeVisible();
  await page.getByRole('button', { name: 'Hủy thay đổi' }).click();
  await tab(3);
  await page.getByLabel('Mức giảm (%)').fill('15');
  await page.getByLabel('Ghi chú thay đổi').fill('Bản thử giao diện');
  await page.getByRole('button', { name: 'Lưu nháp' }).click();
  await expect(page.locator('.rp [role=status]')).toContainText('Đã lưu nháp');
  await page.getByRole('button', { name: 'So sánh', exact: true }).click();
  await expect(page.locator('.rp-diff')).toContainText('15');
  if (process.argv.includes('--publish')) {
    await tab(3);
    page.on('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Áp dụng ngay' }).click();
    await expect(page.locator('.rp-meta strong')).not.toContainText('1.0');
    await tab(6);
    await page
      .locator('.rp-history')
      .filter({ hasText: '1.0 · Đã lưu trữ' })
      .getByRole('button', { name: 'Khôi phục thành nháp' })
      .click();
    await page.getByRole('button', { name: 'Áp dụng ngay' }).click();
    await expect(page.locator('.rp-meta b')).toHaveCount(0);
    console.log('PASS publish and restore');
  }
  expect(errors).toEqual([]);
} finally {
  await browser.close();
}
