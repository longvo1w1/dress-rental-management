import { vi, it, expect, afterAll, beforeAll } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';

import { Database } from '../server/db';
import { seed } from '../server/seed';
import { configSchema } from '../server/config';
import { createApp } from '../server/app';
import { today, shift } from '../shared/rentals';
import { rentalStore, initializeRentals } from '../server/infrastructure/mongodb/rentals';
let db: Database, repl: MongoMemoryReplSet, app: ReturnType<typeof createApp>;
const password = randomUUID(),
  headers = { Origin: 'http://127.0.0.1:5173', 'X-Requested-With': '79sports' };
beforeAll(async () => {
  for (const name of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'])
    vi.stubEnv(name, '');
  process.env.RENTAL_IMAGE_KEY = randomBytes(32).toString('hex');
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  db = await new Database(repl.getUri(), 'policy_test').connect();
  await seed(db, 'admin', password, false);
  await db.users.updateOne({ username: 'admin' }, { $set: { forcePasswordChange: false } });
  app = createApp(
    db,
    configSchema.parse({
      MONGODB_URI: repl.getUri(),
      FRONTEND_URL: headers.Origin,
      NODE_ENV: 'test',
    }),
  );
});
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db?.client.close();
  await repl?.stop();
});
async function agent(name: string) {
  const c = request.agent(app);
  await c.post('/api/auth/login').set(headers).send({ username: name, password }).expect(200);
  return c;
}
it('isolates simulation, publishes immutable branch revisions, schedules and restores without a cron job', async () => {
  const a = await agent('admin'),
    path = '/api/pricing-policies';
  const root = await db.users.findOne({ username: 'admin' });
  for (const code of ['STAFF', 'MANAGER', 'ADMIN']) {
    const role = await db.roles.findOne({ code });
    await db.users.insertOne({
      ...root!,
      username: 'test' + code.toLowerCase(),
      employeeCode: 'QA' + code,
      _id: randomUUID(),
      roleIds: [role!._id],
    });
  }
  const staff = await agent('teststaff'),
    manager = await agent('testmanager'),
    other = await agent('testadmin');
  const current = (await a.get(path + '/current').expect(200)).body;
  const draft = {
    note: 'QA',
    config: {
      ...current.config,
      percentage: 15,
      late: { ...current.config.late, bands: [{ from: 1, to: null, rate: 30000 }] },
    },
    base: current._id,
  };
  const create = (data: object) => a.post(path).set(headers).send(data);
  const publish = (id: string, data: object) =>
    a
      .post(path + '/' + id + '/publish')
      .set(headers)
      .send(data);
  await manager.get(path + '/current').expect(200);
  await staff.get(path + '/current').expect(403);
  for (const client of [manager, staff])
    await client.post(path).set(headers).send(draft).expect(403);
  const { orders, products, ledger } = rentalStore(db);
  const counts = () =>
    Promise.all([
      orders.countDocuments(),
      products.countDocuments(),
      ledger.countDocuments(),
      db.db.collection('rentalPricingPolicies').countDocuments(),
      db.db.collection('rentalCoupons').find().toArray(),
    ]);
  const before = await counts();
  const request = {
    config: draft.config,
    start: today(),
    due: shift(today(), 2),
    early: 0,
    late: 0,
    shippingFee: 0,
    choice: 'TRIPLE',
    region: 'LOCAL',
    items: Array.from({ length: 3 }, () => ({
      pricingType: 'DRESS',
      price: 350000,
      value: 1000000,
    })),
  };
  const sim = (
    await manager
      .post(path + '/simulate')
      .set(headers)
      .send(request)
      .expect(200)
  ).body;
  expect(sim.before.total).toBe(945000);
  expect(sim.after.total).toBe(892500);
  expect(await counts()).toEqual(before);
  const items = [];
  for (let i = 0; i < 3; i++)
    items.push(
      (
        await a
          .post('/api/wardrobe')
          .set(headers)
          .send({
            code: randomUUID(),
            name: 'QA',
            category: 'Váy',
            condition: 'Sẵn sàng',
            price: 350000,
            value: 1200000,
          })
          .expect(200)
      ).body._id,
    );
  const receive = shift(today(), 3);
  const book = {
    items,
    id: randomUUID(),
    region: 'SOUTH',
    start: today(),
    receive,
    wear: receive,
    due: shift(receive, 1),
    shippingFee: 38000,
    carrier: 'QA',
    trackingCode: 'QA001',
    address: 'QA',
    choice: 'TRIPLE',
    days: 99,
    paid: true,
    method: 'CASH',
    channel: 'Online',
    phone: '0900012548',
    fullName: 'Khách QA',
  };
  const offer = async (body: object) =>
    (await a.post('/api/pricing/quote').set(headers).send(body).expect(200)).body;
  const old = await offer(book);
  expect(old).toMatchObject({
    netRentalTotal: 885000,
    days: 2,
    discountTotal: 105000,
    rule: { deposit: 3600000 },
    start: shift(receive, -2),
  });
  const confirmed = (
    await a
      .post('/api/rentals')
      .set(headers)
      .send({ ...book, token: old.token, total: old.netRentalTotal })
      .expect(200)
  ).body;
  expect(confirmed.shippingFee).toBe(38000);
  expect(confirmed.amount).toBe(885000);
  const d = (await create(draft).expect(200)).body;
  await create({ ...draft, config: { ...draft.config, percentage: 110 } }).expect(400);
  const attempts = await Promise.all(
    [a, other].map((c) =>
      c
        .patch(path + '/' + d._id)
        .set(headers)
        .send(draft),
    ),
  );
  expect(attempts.map((x) => x.status).sort()).toEqual([200, 409]);
  const next = attempts.find((x) => x.status === 200)!.body;
  const input = { requestId: randomUUID(), base: current._id };
  await publish(next._id, input).expect(200);
  await publish(next._id, input).expect(200);
  await a
    .patch(path + '/' + next._id)
    .set(headers)
    .send(draft)
    .expect(409);
  expect((await offer(book)).netRentalTotal).toBe(832500);
  await a
    .post('/api/rentals')
    .set(headers)
    .send({ ...book, id: randomUUID(), token: old.token, total: old.netRentalTotal })
    .expect(409);
  expect((await orders.findOne({ _id: book.id }))?.pricing?.policy.late.bands[0].rate).toBe(20000);
  const restored = (
    await a
      .post(path + '/' + current._id + '/restore')
      .set(headers)
      .send({ base: next._id, note: 'Trở lại' })
      .expect(200)
  ).body;
  const when = new Date(Date.now() + 86400000).toISOString();
  await publish(restored._id, {
    base: next._id,
    effectiveAt: when,
    requestId: randomUUID(),
  }).expect(200);
  await initializeRentals(db);
  await initializeRentals(db);
  const { current: effective } = await import('../server/modules/pricing/policies');
  expect((await effective(db, current.branchId))._id).toBe(next._id);
  expect((await effective(db, current.branchId, undefined, when))._id).toBe(restored._id);
  expect(
    (await a.get(path + '/history').expect(200)).body.filter(
      (r: { status: string }) => r.status === 'ACTIVE',
    ),
  ).toHaveLength(1);
  expect(await db.audits.countDocuments({ module: 'pricing_policies', action: 'PUBLISH' })).toBe(2);
}, 60000);
it('resolves pending fee without collecting it or netting against the deposit', async () => {
  const a = await agent('admin'),
    { orders, ledger } = rentalStore(db);
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const id = (
    await post('wardrobe', {
      code: randomUUID(),
      name: 'Mẫu',
      category: 'Váy',
      condition: 'Sẵn sàng',
      price: 350000,
      value: 1200000,
    }).expect(200)
  ).body._id;
  const data = {
    items: [id],
    id: randomUUID(),
    region: 'LOCAL',
    start: today(),
    wear: today(),
    due: today(),
    choice: 'NONE',
    paid: true,
    method: 'CASH',
    address: 'Địa chỉ QA',
    channel: 'Online',
    phone: '0900012548',
    fullName: 'Khách QA',
  };
  const q = (await post('pricing/quote', data).expect(200)).body;
  await post('rentals', { ...data, token: q.token, total: q.netRentalTotal }).expect(200);
  const path = 'rentals/' + data.id + '/';
  await post(path + 'handover', { method: 'CASH', results: { [id]: 'OK' } }).expect(200);
  await post(path + 'inspect', { results: { [id]: 'Sẵn sàng' } }).expect(200);
  await orders.updateOne(
    { _id: data.id },
    { $set: { pendingFees: ['QA'], ['tracking.' + id + '.pending']: ['QA'] } },
  );
  await post(path + 'refund', { method: 'CASH' }).expect(409);
  const decision = { expected: ['QA'], item: id, amount: 30000, reason: 'QA' };
  await post(path + 'reconcile', { ...decision, reason: '' }).expect(400);
  await post(path + 'reconcile', decision).expect(200);
  await post(path + 'reconcile', decision).expect(409);
  expect(await ledger.countDocuments({ rentalId: data.id })).toBe(0);
  await post(path + 'refund', { method: 'CASH' }).expect(409);
  await post(path + 'payments', {
    amount: 30000,
    balance: 30000,
    method: 'CASH',
    paymentId: randomUUID(),
  }).expect(200);
  await post(path + 'refund', { method: 'CASH' }).expect(200);
  expect((await ledger.findOne({ order: data.id, kind: 'refund' }))?.amount).toBe(500000);
});

it('records services once and completes standalone makeup without inventory or collateral', async () => {
  const a = await agent('admin'),
    { orders, ledger } = rentalStore(db);
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const id = (
    await post('wardrobe', {
      code: randomUUID(),
      name: 'Mẫu',
      category: 'Váy',
      condition: 'Sẵn sàng',
      price: 350000,
      value: 1200000,
    }).expect(200)
  ).body._id;
  const data = {
    items: [id],
    id: randomUUID(),
    region: 'LOCAL',
    start: today(),
    wear: today(),
    due: today(),
    choice: 'NONE',
    paid: true,
    method: 'CASH',
    address: 'Địa chỉ QA',
    channel: 'Online',
    phone: '0900012548',
    fullName: 'Khách QA',
  };

  for (const solo of [true, false]) {
    const body = {
      ...data,
      id: randomUUID(),
      items: solo ? [] : [id],
      services: {
        makeup: true,
        firstWear: solo ? [] : [{ item: id, amount: 100000, note: 'Mẫu mới' }],
      },
    };
    const q = (await post('pricing/quote', body).expect(200)).body;
    expect(q.issues).toEqual([]);
    expect(q.total).toBe(solo ? 349000 : 659000);
    const payload = { ...body, total: q.total, token: q.token };
    await post('rentals', { ...payload, total: 0 }).expect(409);
    await post('rentals', payload).expect(200);
    const path = 'rentals/' + body.id + '/handover';
    await post(path, solo ? {} : { method: 'CASH', results: { [id]: 'OK' } }).expect(200);
    await post(path, solo ? {} : { method: 'CASH', results: { [id]: 'OK' } }).expect(409);
    expect((await orders.findOne({ _id: body.id }))?.state).toBe(solo ? 'closed' : 'out');
    const rows = await ledger.find({ order: body.id, kind: 'rent' }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: q.total,
      makeupFee: q.makeupFee,
      firstWearFee: q.firstWearFee,
    });
  }
});

it('reschedules only the current reservation, preserves charges and rejects stale or conflicting edits', async () => {
  const a = await agent('admin'),
    { orders, ledger } = rentalStore(db);
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const id = (
    await post('wardrobe', {
      code: randomUUID(),
      name: 'Mẫu',
      category: 'Váy',
      condition: 'Sẵn sàng',
      price: 350000,
      value: 1200000,
    }).expect(200)
  ).body._id;
  const data = {
    items: [id],
    id: randomUUID(),
    region: 'LOCAL',
    start: today(),
    wear: today(),
    due: today(),
    choice: 'NONE',
    paid: true,
    method: 'CASH',
    address: 'Địa chỉ QA',
    channel: 'Online',
    phone: '0900012548',
    fullName: 'Khách QA',
  };

  const book = async (offset: number) => {
    const day = shift(today(), offset);
    const input = {
      ...data,
      id: randomUUID(),
      start: day,
      wear: day,
      due: day,
      services: { makeup: true, firstWear: [{ item: id, amount: 100000, note: 'QA' }] },
    };
    const price = (await post('pricing/quote', input).expect(200)).body;
    return (await post('rentals', { ...input, token: price.token, total: price.total }).expect(200))
      .body;
  };
  const original = await book(2);
  await book(4);
  const path = 'rentals/' + original._id + '/schedule';
  const body = (n: number) => ({
    previous: original.pricing.token,
    receive: shift(today(), n),
    wear: shift(today(), n),
    due: shift(today(), n),
  });
  await post(path + '-quote', body(4)).expect(409);
  await post(path + '-quote', body(-1)).expect(409);
  const longer = { ...body(2), due: shift(today(), 3) };
  const diff = (await post(path + '-quote', longer).expect(200)).body;
  expect(diff.difference).toBe(20000);
  await post(path, { ...longer, token: diff.token }).expect(409);
  const move = body(3);
  const next = (await post(path + '-quote', move).expect(200)).body;
  expect(next.total).toBe(original.amount);
  await post(path, { ...move, token: 'stale' }).expect(409);
  await post(path, { ...move, token: next.token }).expect(200);
  await post(path, { ...move, token: next.token }).expect(409);
  const updated = await orders.findOne({ _id: original._id });
  expect(updated).toMatchObject({
    start: move.receive,
    amount: original.amount,
    deposit: original.deposit,
  });
  expect(updated?.scheduleHistory?.[0].start).toBe(original.start);
  expect(await ledger.countDocuments({ order: original._id })).toBe(1);
  await book(2);
  const extend = {
    ...body(3),
    previous: next.token,
    receive: shift(today(), 5),
    wear: shift(today(), 5),
    due: shift(today(), 6),
  };
  const increase = (await post(path + '-quote', extend).expect(200)).body;
  const collect = {
    ...extend,
    token: increase.token,
    confirmed: true,
    method: 'TRANSFER',
    difference: 20000,
  };
  await post(path, collect).expect(200);
  await post(path, collect).expect(409);
  const shorter = { ...body(3), previous: increase.token };
  const refund = (await post(path + '-quote', shorter).expect(200)).body;
  await post(path, {
    ...shorter,
    token: refund.token,
    confirmed: true,
    method: 'CASH',
    difference: -20000,
  }).expect(200);
  expect(
    (await ledger.find({ rentalId: original._id }).toArray())
      .map((x) => x.amount)
      .sort((a, b) => a - b),
  ).toEqual([-20000, 20000]);
  expect((await orders.findOne({ _id: original._id }))?.amount).toBe(original.amount);
});

it('saves Excel review drafts and confirms returns without creating payments', async () => {
  const a = await agent('admin');
  const { orders, ledger } = rentalStore(db);
  const product = (
    await a
      .post('/api/wardrobe')
      .set(headers)
      .send({
        name: 'QA review',
        code: randomUUID(),
        category: 'Váy',
        price: 120000,
        value: 500000,
        condition: 'Sẵn sàng',
      })
      .expect(200)
  ).body;
  const branchId = product.branchId;
  const id = randomUUID();
  const excel = {
    key: id,
    batch: 'test',
    sheet: 'Tháng 12',
    row: 44,
    main: 'QA',
    deposit: '/',
    paid: '',
    extra: '',
    review: ['Chưa xác định khách'],
    missingTotal: true,
  };
  const row = {
    _id: id,
    branchId,
    items: [],
    lines: [],
    fullName: 'Chưa xác định khách',
    phone: '',
    customerId: '',
    start: '',
    due: '',
    wear: '',
    amount: 0,
    deposit: 0,
    identity: false,
    prepared: true,
    state: 'review',
    excel,
    region: 'UNKNOWN',
    channel: 'Chưa ghi',
    method: 'CASH',
    wash: '',
    alteration: '',
  } as const;
  await orders.insertOne({ ...row, items: [], lines: [] });
  const post = (body: object) =>
    a
      .post('/api/rentals/' + id + '/excel-review')
      .set(headers)
      .send(body);
  const draft = {
    revision: 0,
    customerId: '',
    phone: '',
    fullName: 'Khách thử',
    items: [product._id],
    bill: null,
    paid: 'unknown',
    collateral: '',
    note: 'Chờ bổ sung',
    start: today(),
    wear: '',
    due: '',
    returned: '',
    region: 'UNKNOWN',
    channel: 'Chưa ghi',
    delivery: 'out',
    finish: false,
    address: '',
  };
  await post({ ...draft, finish: true }).expect(409);
  await post({ ...draft, items: [randomUUID()] }).expect(409);
  await post(draft).expect(200);
  await post(draft).expect(409);
  expect(await orders.findOne({ _id: id })).toMatchObject({
    state: 'review',
    excel,
    reviewEdit: { revision: 1, delivery: 'out' },
  });
  const complete = {
    ...draft,
    revision: 1,
    phone: '0901118852',
    due: today(),
    returned: today(),
    bill: 120000,
    paid: 'paid',
    collateral: 'Đã hoàn',
    delivery: 'returned',
    finish: true,
  };
  await post({ ...complete, channel: 'Online' }).expect(409);
  await post(complete).expect(200);
  await post(complete).expect(409);
  const final = await orders.findOne({ _id: id });
  expect(final).toMatchObject({
    state: 'closed',
    amount: 120000,
    deposit: 0,
    excel,
    reviewEdit: { revision: 2, finish: true },
  });
  expect(final?.customerId).toBeTruthy();
  expect(await ledger.countDocuments({ $or: [{ order: id }, { rentalId: id }] })).toBe(0);
  expect(await db.db.collection('rentalReviewHistory').countDocuments({ order: id })).toBe(2);
});
