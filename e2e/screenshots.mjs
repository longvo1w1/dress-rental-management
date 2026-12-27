import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const qa = process.argv.includes('--qa');
const name = qa ? 'qa' : 'shop',
  base = 'http://127.0.0.1:' + (qa ? 5175 : 5173);
const browser = await chromium.launch({
  channel: 'chrome',
  env: Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^CLOUDINARY_|^RENTAL_IMAGE_KEY$/i.test(name)),
  ),
});
const dir = '.local/qa/screenshots';
mkdirSync(dir, { recursive: true });
const output = [];
try {
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 960 } });
    page.setDefaultTimeout(18000);
    const failures = [];
    page.on('response', (r) => {
      if (r.status() >= 400 && !r.url().endsWith('/auth/me'))
        failures.push(r.status() + ' ' + new URL(r.url()).pathname);
    });
    page.on('pageerror', (e) => failures.push(e.message.slice(0, 120)));
    async function capture(key) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: dir + '/' + width + '-' + key + '.png', fullPage: true });
      const result = {
        key,
        width,
        heading: await page
          .locator('h1')
          .first()
          .textContent({ timeout: 500 })
          .catch(() => ''),
        overflow: await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        failures: failures.splice(0),
      };
      output.push(result);
      writeFileSync(dir + '/report.json', JSON.stringify(output, null, 2));
    }
    await page.goto(base + '/login');
    await page.locator('input[name=username]').waitFor();
    await capture('login');
    await page.fill('[name=username]', 'admin');
    await page.fill('[name=password]', readFileSync('.local/' + name + '.secret', 'utf8').trim());
    await page.click('form button.primary');
    await page.locator('.responsive-shell').waitFor();
    for (const [key, path] of Object.entries({
      dashboard: 'dashboard',
      branches: 'branches',
      roles: 'roles',
      audit: 'audit-logs',
      overtime: 'workforce/overtime',
      requests: 'workforce/requests',
      approvals: 'payroll/approvals',
      tasks: 'tasks',
      employees: 'employees',
      schedule: 'workforce',
      attendance: 'workforce/attendance',
      payroll: 'payroll',
      customers: 'customers',
      products: 'products',
      orders: 'orders',
      finance: 'expenses',
      reports: 'reports',
      settings: 'settings',
    })) {
      await page.goto(base + '/' + path, { waitUntil: 'networkidle' });
      if (key === 'dashboard') {
        for (const title of ['Hôm nay', 'Ngày mai'])
          await page.locator('h2').filter({ hasText: title }).first().waitFor({ state: 'visible' });
      }
      await capture(key);
      if (key === 'dashboard') {
        if (width === 390) await page.locator('button[title="Mở menu"]').first().click();
        await capture(width === 390 ? 'mobile-navigation' : 'sidebar');
      }
    }
    await page.close();
  }
  const issues = output.filter((x) => x.failures.length || x.overflow);
  console.log(output.length, issues);
  if (issues.length || output.length !== 60) process.exitCode = 1;
} finally {
  await browser.close();
}
