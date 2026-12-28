import { chromium, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const base = 'http://127.0.0.1:5175';
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const button = (name) => p.getByRole('button', { name, exact: true });
  await p.goto(base + '/login');
  await button('Hiện mật khẩu').click();
  await expect(p.locator('[name=password]')).toHaveAttribute('type', 'text');
  await button('Ẩn mật khẩu').click();
  await p.fill('[name=username]', 'admin');
  await p.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await p.press('[name=password]', 'Enter');
  await p.locator('.cv-metrics').waitFor();
  await button('Ngày mai').click();
  await p.keyboard.press('Control+k');
  await p.getByLabel('Tìm trong cửa hàng').fill('CV-001');
  await p.locator('.cv-search a[href^="/products?id="]').first().click();
  await p
    .locator('dialog')
    .getByRole('heading', { name: /CV-001/ })
    .waitFor();
  await p.keyboard.press('Escape');
  await p.goto(base + '/reports');
  const file = p.waitForEvent('download');
  await button('Xuất báo cáo').click();
  expect((await file).suggestedFilename()).toContain('.csv');
  await p.goto(base + '/integrations');
  const run = async (name, action) => {
    const response = p.waitForResponse((r) => r.url().endsWith('/cloudinary/' + action));
    await button(name).click();
    expect((await response).status()).toBe(200);
  };
  await run('Kiểm tra kết nối', 'check');
  await expect(p.getByText(/Đã kết nối/)).toBeVisible();
  await expect(button('Xóa ảnh thử')).toBeDisabled();
  try {
    await run('Upload ảnh thử', 'upload');
    await expect(p.getByText(/Đã tải lên và đọc lại/)).toBeVisible();
  } finally {
    await run('Xóa ảnh thử', 'remove');
  }
  await expect(button('Xóa ảnh thử')).toBeDisabled();
  await p.setViewportSize({ width: 320, height: 568 });
  await p.locator('.cv-bottom a[href="/products"]').click();
  await p.locator('.catalog-grid').waitFor();
  await button('Thêm').click();
  await p.locator('#club-navigation a[href="/calendar"]').click();
  await expect(p.locator('.cv-agenda')).toBeVisible();
  console.log('Login, search, reports, Cloudinary check/upload/delete and mobile navigation OK');
} finally {
  await browser.close();
}
