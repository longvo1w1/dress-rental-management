// This harness only changes dates of its own synthetic fixtures on the loopback replica.
import { chromium, expect } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { MongoClient } from 'mongodb';
import { Temporal } from '@js-temporal/polyfill';
import { randomUUID } from 'node:crypto';
const base = 'http://127.0.0.1:5178',
  dir = '.local/qa/pricing';
mkdirSync(dir, { recursive: true });
const mongo = new MongoClient('mongodb://127.0.0.1:27986/?directConnection=true', {
  serverSelectionTimeoutMS: 4000,
});
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  await page.goto(base + '/login');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await page.click('form button.primary');
  await page.locator('.responsive-shell').waitFor();
  const post = async (path, data) => {
    const r = await page.request.post(base + '/api/' + path, {
      data,
      headers: { Origin: base, 'X-Requested-With': '79sports' },
    });
    expect(r.ok(), path + ' ' + r.status()).toBeTruthy();
    return r.json();
  };
  const snap = async (name, locator) => {
    for (const width of [390, 768, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 950 });
      await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await locator.screenshot({ path: dir + '/' + width + '-' + name + '.png' });
    }
    console.log('PASS', name);
  };
  const date = (n) => Temporal.Now.plainDateISO('Asia/Ho_Chi_Minh').add({ days: n }).toString();
  const db = mongo.db('policy_preview');
  for (const n of [1, 3, 4, -2, -5]) {
    const lines = [];
    for (const category of n > 0 ? ['Váy'] : ['Váy', 'Giày']) {
      lines.push(
        await post('wardrobe', {
          code: randomUUID(),
          name: category + ' QA',
          category,
          price: 450000,
          value: 900000,
          condition: 'Sẵn sàng',
        }),
      );
    }
    const items = lines.map((x) => x._id),
      id = randomUUID(),
      start = date(Math.max(n, 0));
    const input = {
      id,
      items,
      start,
      wear: start,
      due: date(Math.max(n, 0) + 2),
      days: 3,
      choice: 'NONE',
      region: 'LOCAL',
      method: 'CASH',
      phone: '0901234001',
      fullName: 'Khách QA',
      channel: 'Online',
      address: 'Địa chỉ QA',
    };
    const q = await post('pricing/quote', input);
    const order = await post('rentals', {
      ...input,
      paid: true,
      token: q.token,
      total: q.netRentalTotal,
    });
    const path = 'rentals/' + id + '/';
    for (const work of order.work) await post(path + 'prepare', { task: work.id });
    if (n < 0) {
      await post(path + 'handover', {
        method: 'CASH',
        results: Object.fromEntries(items.map((k) => [k, 'OK'])),
      });
      const ts = date(n - 2) + 'T03:00:00.000Z';
      const set = { deliveredAt: ts, due: date(n), start: date(n - 2), wear: date(n - 2) };
      for (const k of items)
        Object.assign(set, {
          ['tracking.' + k + '.actualPickupAt']: ts,
          ['tracking.' + k + '.scheduledPickupDate']: date(n - 2),
          ['tracking.' + k + '.scheduledReturnDate']: date(n),
        });
      const result = await db
        .collection('rentals')
        .updateOne({ _id: id, state: 'out', 'pricing.token': q.token }, { $set: set });
      expect(result.matchedCount).toBe(1);
    }
    await page.goto(base + '/orders?id=' + id);
    const dialog = page.locator('dialog');
    await dialog.waitFor();
    if (n < 0)
      for (const s of await dialog.locator('select').all()) await s.selectOption('Sẵn sàng');
    const box = dialog.locator('.price-box').filter({ hasText: 'Phụ thu lần này' });
    const expected = {
      1: '20.000đ',
      3: '60.000đ',
      4: '70.000đ',
      '-2': '50.000đ',
      '-5': '105.000đ',
    }[n];
    await expect(
      box.locator('.price-row').filter({ hasText: 'Phụ thu lần này' }).locator('strong'),
    ).toHaveText(expected);
    await snap(n > 0 ? 'early' + n : 'late' + -n, box);
    if (n < 0) {
      const inspected = page.waitForResponse(r => r.url().endsWith('/' + id + '/inspect') && r.request().method() === 'POST');
      await dialog.getByRole('button', { name: 'Hoàn tất kiểm tra' }).click();
      expect((await inspected).status()).toBe(200);
      await expect(dialog).toHaveCount(0);
      await page.goto(base + '/orders?id=' + id);
      const amount = dialog.locator('[name=amount]');
      await expect(amount).toHaveValue(n === -2 ? '50,000' : '105,000');
      await amount.fill('10000');
      await snap('balance' + -n, dialog.locator('.price-box').filter({ hasText: 'Còn phải thu' }));
      await dialog.getByRole('button', { name: 'Xác nhận thu phụ phí' }).click();
      await expect(dialog).toHaveCount(0);
    }
  }
} finally {
  await mongo.close();
  await browser.close();
}
