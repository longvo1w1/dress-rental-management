import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const ref = process.argv.includes('--reference'),
  name = ref ? 'reference' : 'shop',
  base = 'http://127.0.0.1:' + (ref ? 5174 : 5173);
const browser = await chromium.launch({ channel: 'chrome' });
const dir = '.local/visual/' + name;
mkdirSync(dir, { recursive: true });
const output = [];
try {
  for (const width of [1440, 390]) {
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
      await page.screenshot({ path: dir + '/' + key + '-' + width + '.png' });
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
      employees: 'employees',
      schedule: 'workforce',
      attendance: 'workforce/attendance',
      payroll: 'payroll',
      customers: 'customers',
      products: 'products',
      orders: ref ? 'pos' : 'orders',
      finance: 'expenses',
      reports: ref ? 'finance' : 'reports',
      settings: 'settings',
    })) {
      await page.goto(base + '/' + path, { waitUntil: 'networkidle' });
      if (!ref && key === 'dashboard') {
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
  console.log(output.filter((x) => x.failures.length || x.overflow));
} finally {
  await browser.close();
}
