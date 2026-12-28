import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const root = '.local/qa/premium/',
  before = process.argv.includes('--before'),
  dir = root + (before ? 'before/' : 'after/');
mkdirSync(dir, { recursive: true });
const base = 'http://127.0.0.1:5175';
const routes = [
  'dashboard',
  'products',
  'orders',
  'rentals/new',
  'customers',
  'expenses',
  'reports',
  'employees',
  'workforce',
  'workforce/attendance',
  'workforce/overtime',
  'workforce/requests',
  'workforce/attendance-policy',
  'payroll',
  'payroll/approvals',
  'my-payslips',
  'tasks',
  'branches',
  'roles',
  'audit-logs',
  'settings',
  'change-password',
  ...(before ? [] : ['calendar', 'handover', 'care', 'deposits', 'integrations', 'categories']),
];
const sizes = [
  [1440, 900],
  [390, 844],
  [320, 568],
  [360, 800],
  [430, 932],
  [768, 1024],
  [1024, 768],
  [1366, 768],
  [1920, 1080],
];
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ locale: 'vi-VN' });
const results = [];
try {
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== base) return route.abort();
    if (u.pathname.startsWith('/api/')) return route.continue();
    const file =
      u.pathname.startsWith('/assets/') ||
      u.pathname.endsWith('.webp') ||
      u.pathname.endsWith('.svg')
        ? u.pathname.slice(1)
        : 'index.html';
    return route.fulfill({ path: (before ? root + 'base/' : 'dist/web/') + file });
  });
  const main = await ctx.newPage();
  const capture = async (p, name, [width, height]) => {
    await p.setViewportSize({ width, height });
    await p.waitForTimeout(100);
    await p.evaluate(() => document.fonts.ready);
    await p.evaluate(async () => {
      const visible = [...document.images].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width && b.top < innerHeight && b.bottom > 0;
      });
      await Promise.all(visible.map((el) => el.decode().catch(() => {})));
    });
    await p.screenshot({
      path: dir + width + '-' + name.replaceAll('/', '_') + '.png',
      animations: 'disabled',
    });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    results.push({ name, width, overflow });
    writeFileSync(dir + 'report.json', JSON.stringify(results));
  };
  await main.goto(base + '/login');
  await main.locator('[name=username]').waitFor();
  for (const size of sizes) await capture(main, 'login', size);
  await main.fill('[name=username]', 'admin');
  await main.fill('[name=password]', readFileSync('.local/qa.secret', 'utf8').trim());
  await main.click('form button.primary');
  await main.locator('.responsive-shell').waitFor();
  const errors = [];
  await Promise.all(
    [1, 2, 3].map(async () => {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(e.message.slice(0, 80)));
      p.on('response', (r) => {
        if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]);
      });
      while (routes.length) {
        const name = routes.shift();
        await p.goto(base + '/' + name, { waitUntil: 'networkidle', timeout: 60000 });
        for (const size of sizes) await capture(p, name, size);
        if (name === 'products') {
          await p.getByRole('button', { name: 'Thêm sản phẩm', exact: true }).click();
          for (const size of sizes) await capture(p, 'editor', size);
        }
      }
    }),
  );
  console.log(
    results.length,
    'captures',
    results.filter((r) => r.overflow),
    errors.slice(0, 10),
  );
  if (errors.length || results.some((r) => r.overflow)) process.exitCode = 1;
} finally {
  await browser.close();
}
