import { chromium, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
const root = '.local/qa/alignment/';
mkdirSync(root, { recursive: true });
const ext = mkdtempSync(join(tmpdir(), 'chouvie-zoom-'));
writeFileSync(
  join(ext, 'manifest.json'),
  JSON.stringify({
    name: 'Chouvie QA zoom',
    manifest_version: 3,
    version: '1.0',
    background: { service_worker: 'worker.js' },
  }),
);
writeFileSync(join(ext, 'worker.js'), 'chrome.runtime.onInstalled.addListener(()=>{})');
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  viewport: null,
  args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--window-size=1887,960'],
});
const checks = [];
try {
  const worker =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }));
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const session = await ctx.newCDPSession(p);
  let release;
  await p.route('**/*', async (r) => {
    const u = new URL(r.request().url());
    if (u.origin !== 'http://127.0.0.1:5175') return r.abort();
    if (u.pathname === '/api/auth/login')
      await new Promise((resolve) => {
        release = resolve;
      });
    if (u.pathname.startsWith('/api/'))
      return r.fulfill({
        status: 401,
        json: { error: { message: 'Sai tên đăng nhập hoặc mật khẩu.' } },
      });
    return r.fulfill({
      path: resolve('dist/web', u.pathname === '/login' ? 'index.html' : u.pathname.slice(1)),
    });
  });
  await p.goto('http://127.0.0.1:5175/login');
  const eye = p.locator('.cv-eye'),
    pw = p.locator('#login-password'),
    user = p.locator('#login-username'),
    submit = p.locator('button.primary');
  await eye.waitFor();
  async function measure(state, previous) {
    const m = await p.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const rect = (s) => {
        const e = document.querySelector(s),
          r = e.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          w: r.width,
          h: r.height,
          cy: r.y + r.height / 2,
          size: parseFloat(getComputedStyle(e).fontSize),
          clip: e.scrollWidth > e.clientWidth + 1,
        };
      };
      const [a, b, c, d, i, label1, label2, help] = [
        '#login-username',
        '#login-password',
        'button.primary',
        '.cv-eye',
        '.cv-eye svg',
        'label[for=login-username]',
        'label[for=login-password]',
        'main small',
      ].map(rect);
      return {
        a,
        b,
        c,
        d,
        i,
        label1,
        label2,
        help,
        width: innerWidth,
        dpr: devicePixelRatio,
        overflow: document.documentElement.scrollWidth - innerWidth,
      };
    });
    const { a, b, c, d, i, label1, label2, help } = m;
    checks.push({ state, ...m });
    writeFileSync(root + 'alignment.json', JSON.stringify(checks));
    const near = (a, b) =>
      expect(Math.abs(a - b), state + ' ' + a + ' vs ' + b).toBeLessThanOrEqual(1);
    for (const el of [a, b, c]) {
      near(el.left, a.left);
      near(el.right, a.right);
      near(el.w, a.w);
      near(el.h, 50);
      expect(el.size).toBeGreaterThanOrEqual(15);
      expect(el.clip).toBe(false);
    }
    for (const el of [d, i]) {
      near(el.cy, b.cy);
      expect(
        el.left >= b.left && el.right <= b.right && el.top >= b.top && el.bottom <= b.bottom,
      ).toBe(true);
    }
    near(d.h, 44);
    near(d.w, 44);
    near(label2.top - a.bottom, 20);
    near(a.top - label1.bottom, 8);
    near(b.top - label2.bottom, 8);
    expect(m.overflow).toBeLessThanOrEqual(0);
    expect(c.top >= b.bottom && help.top >= c.bottom).toBeTruthy();
    if (m.width <= 768) expect(a.size).toBeGreaterThanOrEqual(16);
    if (previous) for (const k of ['a', 'b', 'c', 'help']) near(m[k].top, previous[k].top);
    return m;
  }
  for (const zoom of [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1]) {
    const actual = await worker.evaluate(async (z) => {
      const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      await chrome.tabs.setZoom(t.id, z);
      return chrome.tabs.getZoom(t.id);
    }, zoom);
    expect(actual).toBeCloseTo(zoom, 2);
    const m = await measure('zoom ' + zoom);
    await eye.hover();
    await measure('hover', m);
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await measure('shown', m);
    await eye.click();
    await measure('hidden', m);
  }
  for (const width of [320, 360, 375, 390, 414, 430, 768, 1366, 1440, 1887, 1920, 2560]) {
    await p.setViewportSize({ width, height: width === 320 ? 568 : width === 1887 ? 883 : 900 });
    await p.reload();
    await eye.waitFor();
    const m = await measure('empty');
    await submit.click();
    await measure('validation', m);
    await user.fill('qa');
    await pw.fill('test-only');
    await measure('filled', m);
    await eye.focus();
    await measure('focus', m);
    await eye.click();
    await measure('visible', m);
    await eye.click();
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root: doc } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: doc.nodeId,
      selector: '#login-password',
    });
    await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] });
    await measure('autofill-style', m);
    await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    await pw.press('Enter');
    await expect(submit).toHaveText('Đang đăng nhập...');
    await measure('loading', m);
    release();
    await expect(p.getByRole('alert')).toHaveText('Sai tên đăng nhập hoặc mật khẩu.');
    await measure('error', m);
  }
  await p.setViewportSize({ width: 375, height: 310 });
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ ratio: 1 });
  console.log(
    checks.length,
    'checks, max center offset',
    Math.max(...checks.map((m) => Math.abs(m.i.cy - m.b.cy))),
  );
} finally {
  await ctx.close();
  rmSync(ext, { recursive: true, force: true });
}
