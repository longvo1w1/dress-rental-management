import { chromium, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
const origin = 'http://127.0.0.1:5178',
  dir = '.local/qa/pricing';
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(origin + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const post = async (path, data) => {
    const r = await page.request.post(origin + '/api/' + path, {
      data,
      headers: { Origin: origin, 'X-Requested-With': '79sports' },
    });
    expect(r.ok(), path + ' ' + r.status()).toBeTruthy();
    return r.json();
  };
  const prefix = 'QA' + randomUUID().slice(0, 6).toUpperCase();
  const ids = [];
  for (const [i, category] of [
    'Váy',
    'Váy',
    'Váy',
    'Giày',
    'Túi',
    'Nón',
    'Trang sức',
    'Trang sức',
    'Trang sức',
    'Túi',
  ].entries()) {
    const product = await post('wardrobe', {
      code: prefix + '-' + i,
      name: category + ' QA',
      category,
      price: 350000,
      value: 1200000,
      condition: 'Sẵn sàng',
    });
    ids.push(product._id);
  }
  await post('coupons', {
    code: prefix + 'P',
    name: 'QA 15',
    type: 'PERCENTAGE',
    value: 15,
    active: true,
  });
  await post('coupons', {
    code: prefix,
    name: 'QA',
    type: 'FIXED_AMOUNT',
    value: 50000,
    active: true,
  });
  const snap = async (name) => {
    for (const width of [390, 768, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      const box = page.locator('.cv-cart .price-box');
      await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(90);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await box.screenshot({ path: dir + '/' + width + '-' + name + '.png' });
    }
    console.log('PASS', name);
  };
  for (const [name, indexes, days, choice, expected] of [
    ['one', [0], 1, 'NONE', '310.000đ'],
    ['two', [0], 2, 'NONE', '330.000đ'],
    ['three', [0], 3, 'NONE', '350.000đ'],
    ['triple', [0, 1, 2], 3, 'TRIPLE', '945.000đ'],
    ['short-triple', [0, 1, 2], 2, 'TRIPLE', '891.000đ'],
    ['coupon', [0, 1, 2], 3, 'COUPON', '1.000.000đ'],
    ['with-shoe', [0, 1, 2, 3], 3, 'NONE', '1.120.000đ'],
    ['combo', [3, 4], 3, 'NONE', '100.000đ'],
    ['bag-hat', [4, 5], 3, 'NONE', '100.000đ'],
    ['shoe-hat', [3, 5], 3, 'NONE', '100.000đ'],
    ['two-bags', [4, 9], 3, 'NONE', '140.000đ'],
    ['combo-extra', [3, 4, 5], 3, 'NONE', '170.000đ'],
    ['borrow', [0, 6, 7], 3, 'NONE', '350.000đ'],
    ['jewels', [6, 7, 8], 3, 'NONE', '60.000đ'],
    ['fixed', [0], 2, 'COUPON', '280.000đ'],
    ['percent', [0], 3, 'COUPON', '297.500đ'],
    ['cap', [6], 3, 'COUPON', '0đ'],
  ]) {
    const params = new URLSearchParams({ wear: day, due: new Date(Date.parse(day)+(days-1)*86400000).toISOString().slice(0,10), start: day });
    for (const index of indexes) params.append('item', ids[index]);
    await page.goto(origin + '/rentals/new?' + params);
    await expect(page.getByLabel('Số ngày thuê đã chốt')).toHaveValue(String(days));
    if (choice !== 'NONE') {
      await page
        .getByLabel('Mã giảm giá', { exact: true })
        .fill(name === 'percent' ? prefix + 'P' : prefix);
      await expect(page.locator('option[value="' + choice + '"]')).toBeEnabled();
      await page.getByLabel('Ưu đãi', { exact: true }).selectOption(choice);
    }
    await expect(page.locator('.cv-cart .price-row').last().locator('strong')).toHaveText(expected);
    await snap(name);
  }
} finally {
  await browser.close();
}
