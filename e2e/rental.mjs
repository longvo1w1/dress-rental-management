import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { verifyCloud } from './cloud.mjs';
const verify = process.argv.includes('--cloud') ? await verifyCloud() : null;
const browser = await chromium.launch({
  channel: 'chrome',
  env: Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^CLOUDINARY_|^RENTAL_IMAGE_KEY$/i.test(name)),
  ),
});
const qa = process.argv.includes('--qa') || process.argv.includes('--pricing');
const base = 'http://127.0.0.1:' + (process.argv.includes('--pricing') ? 5178 : qa ? 5175 : 5173);
try {
  const context = await browser.newContext();
  for (const size of [390, 768, 1366, 1440, 1920]) {
    const page = await context.newPage();
    await page.setViewportSize({ width: size, height: size === 390 ? 844 : 960 });
    const snap = async (name) => {
      await width();
      await page.screenshot({
        path: '.local/qa/screenshots/' + size + '-' + name + '.png',
        fullPage: true,
      });
    };
    let product,
      started = false;
    const headers = { Origin: base, 'X-Requested-With': '79sports' };
    const api = async (path, opts = {}) => {
      const res = await page.request.fetch(base + '/api/' + path, { headers, ...opts });
      expect(res.ok(), path + ' ' + res.status()).toBeTruthy();
      return res.json();
    };

    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
        new Date(),
      ),
      code = 'TEST-' + randomUUID().slice(0, 6);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
      if (r.status() >= 400 && !r.url().endsWith('/auth/me'))
        errors.push([r.status(), new URL(r.url()).pathname]);
    });
    page.setDefaultTimeout(30000);
    const click = (name) => page.getByRole('button', { name, exact: true }).click();
    const fill = (name, v) => page.locator('[name="' + name + '"]').fill(v);
    const width = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size);
    try {
      if (size === 390) {
        await page.goto(base + '/login');
        await fill('username', 'admin');
        await fill(
          'password',
          readFileSync(qa ? '.local/qa.secret' : '.local/shop.secret', 'utf8').trim(),
        );
        await page.click('form button.primary');
        await page.locator('.responsive-shell').waitFor();
      }
      await page.goto(base + '/products');
      await click('Thêm sản phẩm');
      started = true;
      for (const [k, v] of Object.entries({
        code,
        name: 'Váy thử nghiệm',
        price: '450000',
        value: '1800000',
      }))
        await fill(k, v);
      const priceField=page.locator('[name=price]');
      await priceField.fill('');
      await priceField.pressSequentially('3000');
      await expect(priceField).toHaveValue('3,000');
      await priceField.press('Home');
      await priceField.press('ArrowRight');
      await priceField.press('5');
      await expect(priceField).toHaveValue('35,000');
      await priceField.press('Backspace');
      await expect(priceField).toHaveValue('3,000');
      await priceField.fill('450.000');
      await expect(priceField).toHaveValue('450,000');
      await click('+ Thêm size hoặc màu');
      await page.getByLabel('Size bổ sung').fill('M');
      await page.getByLabel('Số chiếc').last().fill('2');
      const files = await Promise.all(
        ['jpeg', 'png', 'webp'].map(async (format, index) => ({
          name: 'sample.' + format,
          mimeType: 'image/' + format,
          buffer: await sharp({
            create: {
              width: 240,
              height: 320,
              channels: 3,
              background: ['#965682', '#428477', '#315581'][index],
            },
          })
            .toFormat(format)
            .toBuffer(),
        })),
      );
      await page.locator('dialog input[multiple]').setInputFiles(files);
      await page.getByText('Chọn làm đại diện').last().click();
      await snap('preview');
      if (size === 390)
        await page.route('**/api/rental-images/*/product', (route) => route.abort(), { times: 1 });
      await click('Lưu sản phẩm');
      if (size === 390) {
        await expect(page.locator('dialog [role=alert]').first()).toBeVisible({ timeout: 60000 });
        await click('Thử lại ảnh chưa lưu');
      }
      const gallery = page.getByAltText('Xem ảnh lớn');
      await expect(gallery).toBeVisible({ timeout: 90000 });
      const find = async () => (await api('wardrobe')).filter((p) => p.code === code);
      const matches = await find();
      expect(matches.length).toBe(1);
      product = matches[0];
      expect((await api('wardrobe')).filter((p) => p.modelId === product._id)).toHaveLength(3);
      expect(product.images.length).toBe(3);
      if (verify) await verify(product.images);
      for (const id of product.images) {
        const response = await page.request.get(base + '/api/rental-images/' + id);
        expect(response.ok()).toBeTruthy();
        const info = await sharp(await response.body()).metadata();
        expect(info.width).toBe(240);
      }
      await click('Ảnh sau');
      await click('Xem ảnh 3');
      await page.getByText('Dịch lên').last().click();
      await expect.poll(async () => (await find())[0].images[1]).toBe(product.images[2]);
      await expect(page.getByLabel('Xem ảnh 3', { exact: true }).locator('img')).toHaveAttribute(
        'src',
        '/api/rental-images/' + product.images[1],
      );
      await click('Xem ảnh 3');
      await page.getByText('Đưa lên đầu').last().click();
      await expect.poll(async () => (await find())[0].images[0]).toBe(product.images[1]);
      await click('Sửa sản phẩm và thêm ảnh');
      await fill('color', 'Đỏ');
      await click('Lưu thay đổi');
      await expect(gallery).toBeVisible();
      await page.reload();
      await page.getByLabel('Tìm sản phẩm').fill(code);
      await page.getByLabel('Còn trống ngày').fill(day);
      await click('Bảng');
      await page.getByRole('button', { name: 'Quản lý ảnh ' + code, exact: true }).click();
      await expect(gallery).toHaveAttribute('src', '/api/rental-images/' + product.images[1]);
      await expect.poll(() => gallery.evaluate((el) => el.naturalWidth)).toBe(240);
      await snap('gallery');
      await click('Đóng');
      await snap('available');
      const productRow = page.locator('tbody tr').filter({ hasText: code + ' ·' });
      await productRow.locator('td').nth(2).click();
      await expect(gallery).toBeVisible();
      await click('Đóng');
      await click('Lưới ảnh');
      await expect(page.locator('.catalog-grid article')).toHaveCount(3);
      await snap('grid');
      await page.locator('.catalog-grid article h3').first().click();
      await expect(gallery).toBeVisible();
      await click('Đóng');
      await expect(page.locator('.catalog-modes')).not.toContainText('Lịch');
      await page.goto(base + '/rentals/new');
      const products = page.locator('.cv-items label');
      await expect(page.getByRole('button',{name:'Hôm nay',exact:true})).toHaveAttribute('aria-pressed','true');
      await expect(products.first()).toBeVisible();
      const checkCheckoutHeight = async () => {
        const gap = await page.locator('.cv-checkout form > fieldset').evaluate((field) => {
          const bottom = (node) => node.getBoundingClientRect().bottom;
          return bottom(field) - Math.max(bottom(field.querySelector('.cv-cart')), bottom(field.querySelector('.cv-items')));
        });
        expect(Math.abs(gap)).toBeLessThan(4);
      };
      await checkCheckoutHeight();
      await expect(page.locator('.cv-items input:checked')).toHaveCount(0);
      await page.getByRole('searchbox',{name:'Tìm sản phẩm'}).fill(code);
      await expect(products).toHaveCount(3);
      await click('Ngày mai');
      await expect(products).toHaveCount(3);
      await products.first().click();
      await expect(page.locator('.cv-items input:checked')).toHaveCount(1);
      await checkCheckoutHeight();
      await snap('instant-order');
      await page.goto(base + '/orders');
      await click('Lịch thuê');
      await expect(page.locator('.order-schedule img')).toHaveCount(0);
      for (const [period, count] of [
        ['1', 1],
        ['7', 7],
        ['month', new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0).getDate()],
      ]) {
        await page
          .getByRole('navigation', { name: 'Khoảng lịch' })
          .getByRole('button', {
            name: period === '1' ? 'Ngày' : period === '7' ? 'Tuần' : 'Tháng',
            exact: true,
          })
          .click();
        await expect(page.locator('[data-order-day]')).toHaveCount(count);
      }
      await snap('timeline');
      await page.goto(base + '/products');
      await page.getByLabel('Tìm sản phẩm').fill(code);
      await page.getByLabel('Còn trống ngày').fill(day);
      await click('Bảng');
      const bag = await api('wardrobe', {
        method: 'POST',
        data: {
          name: 'Túi thử',
          code: 'BAG-' + randomUUID().slice(0, 8),
          price: 50000,
          value: 200000,
          category: 'Túi',
          condition: 'Sẵn sàng',
        },
      });
      await page
        .locator('tr')
        .filter({ hasText: code + ' ·' })
        .getByText('Chọn thuê')
        .click();
      const finder = page.getByRole('searchbox',{name:'Tìm sản phẩm'});
      await expect(finder).toBeVisible();
      await expect(page.locator('.cv-items input:checked')).toHaveCount(1);
      await finder.fill(code);
      await expect(page.locator('.cv-items label')).toHaveCount(3);
      await finder.fill('vay thu nghiem '+code);
      await expect(page.locator('.cv-items label')).toHaveCount(3);
      await finder.press('Enter');
      await click('Xóa bộ lọc');
      await click('Đổi lịch · Gửi tỉnh');
      for (const k of ['Ngày mặc', 'Ngày lấy', 'Hẹn trả'])
        await page.getByLabel(k, { exact: true }).fill(day);
      await page.getByLabel('Hẹn trả',{exact:true}).fill(new Date(Date.parse(day)+172800000).toISOString().slice(0,10));await expect(page.getByLabel('Số ngày thuê đã chốt')).toHaveValue('3');
      await expect(
        page
          .locator('.cv-items label')
          .filter({ hasText: code + ' ·' })
          .locator('input[type=checkbox]'),
      ).toBeChecked();
      await page
        .locator('label')
        .filter({ hasText: bag.code })
        .locator('input[type=checkbox]')
        .check();
      const variant = (await api('wardrobe')).find(
        (p) => p.modelId === product._id && p._id !== product._id,
      );
      const tile = page.locator('.cv-items label').filter({ hasText: variant.code });
      await expect(tile).toBeVisible();
      for (const condition of ['Đang sửa', 'Ngừng cho thuê', 'Sẵn sàng']) {
        await api('wardrobe/' + variant._id, { method: 'PATCH', data: { condition } });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(tile).toHaveCount(condition === 'Sẵn sàng' ? 1 : 0);
      }
      await fill('alteration', 'Sửa eo');
      await fill('wash', 'Giặt lại');
      const source = page.locator('select[name=channel]');
      const address = page.locator('input[name=address]');
      const confirmOrder = page.getByRole('button', {name:/Xác nhận đơn/});
      await expect(address).toHaveCount(0);
      await source.selectOption('Online');
      await expect(address).toHaveAttribute('required','');
      await address.fill('12 Đường QA');
      await expect(confirmOrder).toBeDisabled();
      await address.fill('   ');
      await page
        .getByLabel('Số điện thoại', { exact: true })
        .fill('0900' + String(Date.now()).slice(-6));
      await page.getByLabel('Tên khách', { exact: true }).fill('Khách thử nghiệm');
      await expect(confirmOrder).toBeDisabled();
      await address.fill('12 Đường QA');
      await expect(confirmOrder).toBeEnabled();
      await width();
      const sidebar = page.locator('#club-navigation');
      if (size < 1200) {
        await page.locator('.mobile-menu').click();
        await expect(sidebar).toBeInViewport();
        await sidebar.locator('.drawer-close').click();
        await expect(sidebar).not.toBeInViewport();
      } else {
        await expect(sidebar).toBeInViewport();
        await expect(sidebar.locator('.wordmark')).toContainText('Chouvie');
        await expect(page.locator('.responsive-shell')).not.toHaveClass(/sidebar-collapsed/);
      }
      await snap('create-order');
      await click('Đã thu 520.000đ · Xác nhận đơn');
      await expect(page.getByRole('dialog', { name: 'Cần chuẩn bị' })).toBeVisible();
      await expect(page.locator('dialog')).toContainText('12 Đường QA');
      await snap('prepare');
      const checkCalendar = await context.newPage();
      await checkCalendar.setViewportSize(page.viewportSize());
      await checkCalendar.goto(base + '/orders?view=calendar');
      await checkCalendar.getByLabel('Tìm đơn').fill(bag.code);
      const booking = checkCalendar.locator('.order-entry:visible').first();
      await expect(booking).toContainText('Khách thử nghiệm');
      await expect(booking).toContainText(code);
      await expect(booking).toContainText(bag.code);
      await expect(booking).toContainText('Túi thử');
      await booking.click();
      await expect(checkCalendar.getByRole('dialog')).toBeVisible();
      await checkCalendar.close();
      for (const label of ['Giặt: Giặt lại', 'Sửa: Sửa eo', 'Chuẩn bị phụ kiện']) {
        await click('Hoàn thành · ' + label);
        await expect(page.locator('dialog')).toHaveCount(0);
        if (label !== 'Chuẩn bị phụ kiện') {
          await page.getByLabel('Tìm đơn').fill(code);
          await page.locator('tr').filter({ hasText: code }).getByText('Cần chuẩn bị').click();
        }
      }
      await page.getByLabel('Tìm đơn').fill(code);
      const row = page.locator('tr').filter({ hasText: code });
      await row.getByText('Chờ giao').click();
      await expect(page.locator('dialog input[type=checkbox]')).toHaveCount(2);
      for (const box of await page.locator('dialog input[type=checkbox]').all()) await box.check();
      await snap('handover');
      await click('Đã thu cọc và giao đủ');
      await row.getByText('Đang thuê').click();
      await expect(page.locator('dialog select')).toHaveCount(2);
      for (const select of await page.locator('dialog select').all())
        await select.selectOption('Sẵn sàng');
      await expect(page.locator('dialog').getByText('Phụ thu lần này')).toBeVisible();
      await snap('inspect');
      if (size === 390) {
        await page.locator('dialog select').last().selectOption('');
        await click('Hoàn tất kiểm tra');
        await row.getByText('Đã trả một phần').click();
        await expect(page.locator('dialog select')).toHaveCount(1);
        await page.locator('dialog select').selectOption('Sẵn sàng');
        await snap('partial-return');
      }
      await click('Hoàn tất kiểm tra');
      await row.getByText('Chờ hoàn cọc').click();
      await expect(page.getByRole('dialog', { name: 'Chờ hoàn cọc' })).toBeVisible();
      await snap('refund');
      await page.locator('dialog .print-preview summary').first().click();
      const receipt = page.locator('dialog .receipt');
      await expect(receipt).toContainText('RENT BY CHOUVIE');
      await expect(receipt).toContainText('520.000đ');
      await expect(receipt).not.toContainText('CCCD');
      await receipt.screenshot({ path: '.local/qa/screenshots/' + size + '-receipt.png' });
      if (size === 1440)
        await page.pdf({ path: '.local/qa/screenshots/receipt.pdf', format: 'A4' });
      await page.locator('dialog .print-preview summary').first().click();
      await click('Xác nhận hoàn cọc');
      await expect(row).toContainText('Hoàn tất');
      const order = (await api('rentals')).find((o) => o.items.includes(product._id));
      const moves = (await api('rental-ledger')).filter((m) => m.order === order._id);
      expect(moves.map((m) => m.kind).sort()).toEqual(['deposit', 'refund', 'rent']);
      expect(moves.every((m) => m.amount === (m.kind === 'rent' ? 520000 : 500000))).toBeTruthy();
      await page.goto(base + '/reports', { waitUntil: 'networkidle' });
      await expect(page.getByText('Doanh thu thuê', { exact: true })).toBeVisible();
      await expect(page.locator('tr').filter({ hasText: code + ' ·' })).toContainText('450.000');
      await snap('reports');
      await page.goto(base + '/dashboard', { waitUntil: 'networkidle' });
      await expect(page.getByRole('link', { name: /^Chờ hoàn cọc/ }).first()).toBeVisible();
      expect(errors).toEqual([]);
      console.log('E2E shop OK', size);
    } catch (e) {
      console.log(errors);
      await page.screenshot({ path: '.local/qa/failed.png' });
      throw e;
    } finally {
      const current = started && (await api('wardrobe')).find((p) => p.code === code);
      if (current)
        for (const id of current.images) await api('rental-images/' + id, { method: 'DELETE' });
      if (verify && current?.images.length) await verify(current.images, true);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
