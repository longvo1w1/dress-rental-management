import 'dotenv/config';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { once } from 'node:events';
import { randomUUID as uuid } from 'node:crypto';
const db = new URL(process.env.SHOP_DATABASE_URL);
assert.equal(db.hostname, '127.0.0.1');
assert.equal(db.pathname, '/dress_test');
process.env.NODE_ENV = 'test';
const { app } = await import('../server/index.ts');
const { pool, day } = await import('../server/db.ts');
const { shiftDay } = await import('../shared/rules.ts');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
function client() {
  let cookie = '',
    branch = '';
  const call = async (path, data, expected = 200) => {
    const file = Buffer.isBuffer(data);
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        origin: process.env.FRONTEND_URL,
        cookie,
        ...(branch ? { 'x-branch': branch } : {}),
        'content-type': file ? 'image/png' : 'application/json',
      },
      body: file ? data : JSON.stringify(data),
    });
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    assert.equal(res.status, expected, path + ' ' + res.status + ' expected ' + expected);
    if (res.headers.get('content-type')?.startsWith('image')) return res.arrayBuffer();
    return res.json();
  };
  call.branch = (b) => (branch = b);
  return call;
}
try {
  const a = client(),
    m = client(),
    u = client(),
    password = uuid(),
    today = day();
  await a('shop', undefined, 401);
  await a('login', { login: 'admin', password: process.env.BOOTSTRAP_PASSWORD });
  const branch = (await a('hr/branch', { name: uuid() })).id;
  a.branch(branch);
  async function employee(c, role) {
    const login = uuid();
    const { id } = await a('hr/employee', {
      login,
      password,
      name: role,
      role,
      rate: 60000,
      otrate: 90000,
    });
    await c('login', { login, password });
    return id;
  }
  await employee(m, 'manager');
  const worker = await employee(u, 'staff');
  await u('hr/branch', { name: 'x' }, 403);
  const product = async (price, category = 'Váy') =>
    (
      await m('rental/product', {
        price,
        category,
        code: uuid(),
        name: 'Mẫu',
        value: 1800000,
        condition: 'Sẵn sàng',
      })
    ).id;
  const low = await product(250000),
    bag = await product(120000, 'Túi'),
    high = await product(400000);
  const img = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const upload = (subject, kind) => u('photo/upload/' + subject + '/' + kind, img);
  const photo = await m('photo/upload/' + low + '/product', img);
  await u('photo/' + photo.id);
  await m('photo/cover/' + photo.id + '/product', {});
  const body = {
    name: 'Mẫu',
    phone: '00000000',
    start: today,
    due: today,
    wear: today,
    region: 'LOCAL',
    channel: 'Online',
    method: 'CASH',
    products: [low, bag],
  };
  const reserve = (id, products = body.products) => ({ ...body, id, products });
  const ids = [uuid(), uuid()];
  const race = await Promise.allSettled([
    u('rental/reserve', reserve(ids[0])),
    m('rental/reserve', reserve(ids[1])),
  ]);
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(race.find((x) => x.status === 'rejected').reason.message, /409/);
  const id = race.find((x) => x.status === 'fulfilled').value.id;
  assert.equal((await u('rental/availability', { from: today, to: today })).length, 2);
  const out = { id, results: { [low]: 'OK', [bag]: 'OK' } };
  await u('rental/handover', out, 409);
  const front = await upload(id, 'front');
  await upload(id, 'back');
  await u('photo/' + front.id, undefined, 403);
  await a('photo/' + front.id);
  await upload(id, 'out');
  await u('rental/handover', out);
  await upload(id, 'in');
  await u('rental/inspect', { id, results: { [low]: 'Bẩn' } }, 409);
  await u('rental/inspect', { id, results: { [low]: 'Bẩn', [bag]: 'Thiếu' } });
  await a('photo/remove/' + front.id + '/front', {});
  await a('photo/' + front.id, undefined, 404);
  const h = uuid();
  await u('rental/reserve', reserve(h, [high]));
  await m('rental/refund', { id: h, method: 'CASH' }, 409);
  const delivery = { id: h, method: 'BANK_TRANSFER', results: { [high]: 'OK' } };
  await u('rental/handover', delivery);
  assert(
    !(
      await u('rental/availability', { from: shiftDay(today, 1), to: shiftDay(today, 1) })
    ).includes(high),
  );
  await u('rental/handover', delivery, 409);
  await u('rental/inspect', { id: h, results: { [high]: 'Sẵn sàng' } });
  await u('rental/refund', delivery, 403);
  const refunds = await Promise.allSettled([
    m('rental/refund', delivery),
    a('rental/refund', delivery),
  ]);
  assert.equal(refunds.filter((x) => x.status === 'fulfilled').length, 1);
  assert.match(refunds.find((x) => x.status === 'rejected').reason.message, /409/);
  const snap = await m('shop');
  assert.deepEqual(
    snap.ledger
      .filter((x) => x.rental === h)
      .map((x) => +x.amount)
      .sort(),
    [400000, 500000, 500000],
  );
  assert.deepEqual(
    snap.ledger.filter((x) => x.rental === id).map((x) => +x.amount),
    [370000],
  );
  await u('rental/reserve', reserve(uuid(), [await product(300000)]), 409);
  for (const [i, region] of ['SOUTH', 'CENTRAL', 'NORTH'].entries()) {
    const p = await product(250000),
      key = uuid(),
      wear = shiftDay(today, i + 3);
    await u('rental/reserve', { ...reserve(key, [p]), region, wear, due: wear });
    const o = (await u('shop')).orders.find((x) => x.id === key);
    assert.equal(o.startday, shiftDay(today, 1));
    assert.equal(+o.deposit, 1800000);
    await u('rental/handover', { id: key, method: 'CASH', results: { [p]: 'OK' } }, 409);
  }
  console.log('Rental API, race, photos, RBAC, dispatch and ledger OK');
  for (const starts of ['08:00', '13:00']) {
    const ends = starts === '08:00' ? '11:00' : '16:00';
    const { id } = await m('hr/shift', { employee: worker, day: '2024-01-07', starts, ends });
    await m('hr/correct', { id, arrival: starts, departure: ends, ot: 10, reason: 'Mẫu' });
  }
  const period = { from: '2024-01-07', period: 'week' };
  const pay = await m('hr/submit', period);
  assert.equal(
    (await m('shop')).payroll[0].entries.reduce((n, x) => n + x.total, 0),
    390000,
  );
  await m('hr/lock', pay, 403);
  await a('hr/return', { ...pay, reason: 'Rà soát' });
  await m('hr/submit', period);
  await a('hr/approve', pay);
  await a('hr/lock', pay);
  await a('hr/return', { ...pay, reason: 'Rà soát' }, 409);
  assert((await a('shop')).history.some((x) => x.action === 'lock'));
  const feb = await m('hr/shift', {
    employee: worker,
    day: '2024-02-02',
    starts: '09:00',
    ends: '11:00',
  });
  await m('hr/correct', {
    id: feb.id,
    arrival: '09:00',
    departure: '11:00',
    ot: 0,
    reason: 'test',
  });
  const month = await m('hr/submit', { from: '2024-02-01', period: 'month' });
  const monthly = (await m('shop')).payroll.find((x) => x.id === month.id);
  assert.equal(monthly.lastday, '2024-02-29');
  assert.equal(monthly.entries[0].total, 120000);
  await a('hr/approve', month);
  await a('hr/lock', month);
  const cash = { id: uuid(), kind: 'expense', amount: 40000, method: 'CASH', note: 'test' };
  await m('rental/cash', cash);
  await m('rental/cash', cash, 409);
  const now = new Date();
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
  assert(hhmm < '23:59', 'Run punch test before last minute of day');
  const live = await m('hr/shift', { employee: worker, day: today, starts: hhmm, ends: '23:59' });
  await m('hr/enter', live, 403);
  await u('hr/enter', live);
  await u('hr/enter', live, 409);
  await u('hr/exit', live);
  assert((await u('shop')).shifts.find((x) => x.id === live.id).departure);
  await u('logout', {});
  await u('shop', undefined, 401);
  console.log('Monthly payroll, cash retry, self check-in/out, logout OK');
  console.log('Two shifts, corrections, OT, payroll transitions and audit OK');
} finally {
  server.close();
  await pool.end();
}
