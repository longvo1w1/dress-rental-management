import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const alignment = process.argv.includes('--alignment');
const root = alignment ? '.local/qa/alignment/' : '.local/qa/premium/',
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
  ...(before && !alignment
    ? []
    : ['calendar', 'handover', 'care', 'deposits', 'integrations', 'categories']),
];
const sizes = alignment
  ? [
      [1887, 883],
      [390, 844],
      [768, 1024],
      [1366, 768],
      [1440, 900],
      [1920, 1080],
      [2560, 1440],
    ]
  : [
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
    const issues = await p.evaluate(() => {
      const problems = [];
      for (const el of document.querySelectorAll(
        'dialog[open],button,input,select,.button,header,.form-grid,.cv-row',
      )) {
        const b = el.getBoundingClientRect(),
          s = getComputedStyle(el);
        if (!b.width || !b.height || s.visibility === 'hidden' || el.closest('[inert]')) continue;
        const key = el.tagName + ' ' + el.className;
        if (
          el.matches('dialog') &&
          (b.left < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1)
        )
          problems.push(key + ' modal');
        if (
          el.matches('button,.button') &&
          el.scrollWidth > el.clientWidth + 2 &&
          s.textOverflow !== 'ellipsis'
        )
          problems.push(key + ' clipped ' + el.textContent.trim().slice(0, 22));
        const svg = el.querySelector(':scope > svg:only-child');
        if (svg && el.matches('button') && !el.textContent.trim()) {
          const r = svg.getBoundingClientRect();
          if (r.width && Math.abs(r.y + r.height / 2 - b.y - b.height / 2) > 1)
            problems.push(key + ' icon ' + (el.getAttribute('aria-label') || ''));
        }
      }
      return [...new Set(problems)];
    });
    results.push({ name, width, overflow, issues });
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
        if (alignment && name === 'orders') {
          await p.locator('tbody tr button').first().click();
          await p.locator('dialog').waitFor();
          for (const size of sizes) await capture(p, 'detail', size);
        }
        if (alignment && name === 'rentals/new') {
          await p
            .locator('input[type=date]')
            .first()
            .fill(new Date(Date.now() + 86400000 * 5).toISOString().slice(0, 10));
          await p.locator('.cv-items label').first().waitFor();
          await p.locator('.cv-items input').first().check();
          for (const size of sizes) await capture(p, 'payment', size);
        }
        if (name === 'products') {
          if (alignment) {
            await p.locator('.catalog-photo').first().click();
            await p.locator('dialog').waitFor();
            for (const size of sizes) await capture(p, 'gallery', size);
            await p.keyboard.press('Escape');
          }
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
  if (errors.length || results.some((r) => r.overflow || (alignment && r.issues.length)))
    process.exitCode = 1;
} finally {
  await browser.close();
}
