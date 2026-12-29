import { vi, it, expect, afterAll, beforeAll } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import sharp from 'sharp';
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
  db = await new Database(repl.getUri(), 'dress_test').connect();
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
it('reserves once across two users, enforces inspection, image permissions and separate collateral', async () => {
  const root = await db.users.findOne({ username: 'admin' }),
    role = await db.roles.findOne({ code: 'RECEPTIONIST' });
  await db.users.insertOne({
    ...root!,
    username: 'desk',
    employeeCode: 'DESK',
    _id: randomUUID(),
    roleIds: [role!._id],
  });
  const a = await agent('admin'),
    b = await agent('desk'),
    day = today();
  const confirm = async (data: object) => {
    const input = { ...data, days: 3, choice: 'NONE' };
    const { body } = await a.post('/api/pricing/quote').set(headers).send(input).expect(200);
    return { ...input, paid: true, total: body.total, token: body.token };
  };
  const post = (path: string, body: object, actor = a) => {
    return actor
      .post('/api/' + path)
      .set(headers)
      .send(body);
  };
  const add = async (price: number, category = 'Váy') => {
    const id = (
      await post('wardrobe', {
        price,
        category,
        condition: 'Sẵn sàng',
        name: 'Mẫu',
        code: randomUUID(),
        value: 1500000,
      }).expect(200)
    ).body._id;

    return id;
  };
  const image = await sharp({ create: { width: 20, height: 40, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const photo = async (id: string, kind: string) =>
    (
      await b
        .post('/api/rental-images/' + id + '/' + kind)
        .set(headers)
        .type('image/png')
        .send(image)
        .expect(200)
    ).body._id;
  const low = await add(250000),
    high = await add(450000),
    bag = await add(120000, 'Túi');
  const cover = await photo(low, 'product');
  await b
    .get('/api/rental-images/' + cover)
    .expect('Content-Type', /image\/jpeg/)
    .expect(200);
  const model = (
    await post('wardrobe', {
      price: 350000,
      category: 'Váy',
      condition: 'Sẵn sàng',
      name: 'Ảnh mẫu',
      code: randomUUID(),
      value: 900000,
      quantity: 2,
    }).expect(200)
  ).body;
  const modelCover = await photo(model._id, 'product');
  const family = async (path: string) =>
    (await a.get('/api/wardrobe' + path).expect(200)).body.filter(
      (p: { modelId: string }) => p.modelId === model._id,
    );
  const dates = '?start=' + day + '&due=' + day;
  for (const condition of ['Đang sửa', 'Ngừng cho thuê', 'Chờ sửa']) {
    await a
      .patch('/api/wardrobe/' + model._id)
      .set(headers)
      .send({ condition })
      .expect(200);
    const stock = await family('');
    expect(stock).toHaveLength(2);
    expect(stock[1].modelImages).toEqual([modelCover]);
    const available = await family(dates);
    expect(available).toHaveLength(1);
    expect(available[0].condition).toBe('Sẵn sàng');
    expect(available[0].modelImages).toBeUndefined();
  }
  await a
    .patch('/api/wardrobe/' + model._id)
    .set(headers)
    .send({ condition: 'Sẵn sàng' })
    .expect(200);
  expect((await family(dates))[1].modelImages).toEqual([modelCover]);
  const uploadPath = '/api/rental-images/' + low + '/product';
  await a.post(uploadPath).set(headers).type('image/png').send(Buffer.alloc(8388609)).expect(413);
  const thumb = await b.get('/api/rental-images/' + cover + '?w=96').expect(200);
  await b
    .get('/api/rental-images/' + cover + '?w=96')
    .set('If-None-Match', thumb.headers.etag)
    .expect(304);
  await b.get('/api/rental-images/' + cover + '?w=999').expect(400);
  await request(app).post(uploadPath).set(headers).type('image/png').send(image).expect(401);
  await a.post(uploadPath).set(headers).type('image/jpeg').send(image).expect(409);
  await a.post(uploadPath).set(headers).type('image/png').send(Buffer.from('invalid')).expect(409);
  const {
    body: { _id: second },
  } = await b.post(uploadPath).set(headers).type('image/png').send(image).expect(200);
  await a
    .patch('/api/wardrobe/' + low)
    .set(headers)
    .send({ cover: second })
    .expect(200);
  expect((await rentalStore(db).products.findOne({ _id: low }))?.images).toEqual([second, cover]);
  const patch = (body: object) =>
    a
      .patch('/api/wardrobe/' + low)
      .set(headers)
      .send(body);
  await patch({ images: [cover, cover] }).expect(409);
  await patch({ images: [randomUUID(), cover] }).expect(409);
  await patch({ images: [cover, second] }).expect(200);
  const sample = await rentalStore(db).products.findOne({ _id: low });
  const changed = await patch({ product: { ...sample, color: 'Đỏ', images: [] } }).expect(200);
  expect(changed.body.images).toEqual([cover, second]);
  expect(changed.body.color).toBe('Đỏ');
  await a
    .delete('/api/rental-images/' + second)
    .set(headers)
    .expect(200);
  expect((await rentalStore(db).products.findOne({ _id: low }))?.images).toEqual([cover]);
  const order = (items: string[]) => ({
    id: randomUUID(),
    items,
    fullName: 'Mẫu',
    phone: '0900000000',
    channel: 'Online',
    address: 'Địa chỉ QA',
    method: 'CASH',
    region: 'LOCAL',
    wear: day,
    due: day,
    start: day,
  });
  const lowOrder = await confirm(order([low, bag]));
  for (const missing of [{ phone: undefined }, { phone: '  ' }, { address: undefined }, { address: '  ' }]) {
    await post('rentals', { ...lowOrder, ...missing }).expect(400);
  }
  const race = await Promise.all([
    post('rentals', lowOrder),
    post('rentals', { ...lowOrder, id: randomUUID() }, b),
  ]);
  expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
  const o = race.find((x) => x.status === 200)!.body;
  expect(o).toMatchObject({ address: 'Địa chỉ QA', amount: 280000, identity: true, deposit: 0 });
  const hand = { results: { [low]: 'OK', [bag]: 'OK' } },
    path = 'rentals/' + o._id + '/';
  await post(path + 'prepare', { task: o.work[0].id, start: true }).expect(200);
  await post(path + 'prepare', { task: o.work[0].id, start: true }).expect(409);
  await post(path + 'handover', hand).expect(409);
  await post(path + 'prepare', { task: o.work[0].id }).expect(200);
  await post(path + 'handover', hand).expect(409);
  vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'shop-test');
  vi.stubEnv('CLOUDINARY_API_KEY', 'mock-key');
  vi.stubEnv('CLOUDINARY_API_SECRET', 'mock-secret');
  await b.get('/api/integrations/cloudinary').expect(403);
  await post('integrations/cloudinary/upload', {}, b).expect(403);
  vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
  await post('integrations/cloudinary/check', {}).expect(502);
  const diagnostic = await a.get('/api/integrations/cloudinary').expect(200);
  expect(diagnostic.body.last.online).toBe(false);
  expect(diagnostic.text).not.toContain('mock-secret');
  let remoteId = '';
  const cloud = vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body as FormData;
    if (url.endsWith('/upload')) {
      remoteId = String(body.get('public_id'));
      expect(body.get('type')).toBe('authenticated');
      expect(body.get('signature')).toMatch(/^[a-f0-9]{64}$/);
      expect((body.get('file') as Blob).type).toBe('image/png');
      return Response.json({ type: 'authenticated', public_id: remoteId });
    }
    if (url.endsWith('/destroy')) {
      expect(body.get('public_id')).toBe(remoteId);
      return Response.json({ result: 'ok' });
    }
    expect(url).toContain('/image/authenticated/s--');
    expect(url.endsWith(remoteId + '.png')).toBe(true);
    return new Response(new Uint8Array([255, 216, 255]), {
      headers: { 'Content-Type': 'image/png' },
    });
  });
  vi.stubGlobal('fetch', cloud);
  const remote = await photo(high, 'product');
  const doc = await rentalStore(db).photos.findOne({ _id: remote });
  expect(doc?.asset?.publicId).toBe('dress-rental/products/' + remote);
  expect(doc?.bytes).toBeUndefined();
  await b.get('/api/rental-images/' + remote).expect(200);
  await a
    .delete('/api/rental-images/' + remote)
    .set(headers)
    .expect(200);
  await b.get('/api/rental-images/' + cover).expect(200);
  expect(cloud).toHaveBeenCalledTimes(3);
  const front = await photo(o._id, 'front');
  await post(path + 'prepare', { task: o.work[0].id }).expect(409);
  await post(path + 'handover', hand).expect(409);
  await photo(o._id, 'back');
  await b.get('/api/rental-images/' + front + '?w=96').expect(403);
  await b.get('/api/rental-images/' + front).expect(403);
  await a.get('/api/rental-images/' + front).expect(200);
  await photo(o._id, 'out');
  expect(cloud).toHaveBeenCalledTimes(3);
  vi.unstubAllGlobals();
  await post(path + 'handover', hand, b).expect(200);
  await a
    .delete('/api/rental-images/' + front)
    .set(headers)
    .expect(200);
  expect(await rentalStore(db).photos.findOne({ _id: front })).toBeNull();
  await photo(o._id, 'in');
  const damage = await photo(o._id, 'damage');
  const damageDoc = await rentalStore(db).photos.findOne({ _id: damage });
  expect(damageDoc?.asset).toBeUndefined();
  expect(damageDoc?.bytes).toBeDefined();
  expect(cloud).toHaveBeenCalledTimes(3);
  expect((await post(path + 'inspect', { results: { [low]: 'Bẩn' } }).expect(200)).body.state).toBe(
    'out',
  );
  await post(path + 'inspect', { results: { [low]: 'Bẩn' } }).expect(409);
  await post(path + 'inspect', { results: { [low]: 'Bẩn', [bag]: 'Thiếu' } }).expect(409);
  await post(path + 'inspect', { results: { [bag]: 'Thiếu' } }).expect(200);
  const premium = order([high]),
    p = 'rentals/' + premium.id + '/';
  await post(
    'rentals',
    await confirm({ ...premium, alteration: 'Sửa eo', wash: 'Giặt lại' }),
  ).expect(200);
  const delivery = { method: 'TRANSFER', results: { [high]: 'OK' } };
  await post(p + 'handover', delivery).expect(409);
  await post(p + 'prepare', {}).expect(409);
  const first = await post(p + 'prepare', { task: high + '-0' }).expect(200);
  expect(first.body.prepared).toBe(false);
  await post(p + 'handover', delivery).expect(409);
  await post(p + 'prepare', { task: high + '-1' }).expect(200);
  await post(p + 'handover', delivery).expect(200);
  await post(p + 'handover', delivery).expect(409);
  await post(p + 'refund', delivery).expect(409);
  await post(p + 'inspect', { results: { [high]: 'Sẵn sàng' } }).expect(200);
  const refunds = await Promise.all([
    post(p + 'refund', delivery),
    post(p + 'refund', delivery, b),
  ]);
  expect(refunds.map((x) => x.status).sort()).toEqual([200, 409]);
  const ledger = await rentalStore(db)
    .ledger.find({ order: premium.id })
    .sort({ kind: 1 })
    .toArray();
  expect(ledger.map((x) => [x.kind, x.amount])).toEqual([
    ['deposit', 500000],
    ['refund', 500000],
    ['rent', 410000],
  ]);
  expect((await post('rentals', await confirm(order([await add(300000)]))).expect(200)).body.deposit).toBe(500000)
  expect((await post('rentals', await confirm(order([high, await add(250000)]))).expect(200)).body.deposit).toBe(500000)
  for (const [i, region] of ['SOUTH', 'CENTRAL', 'NORTH'].entries()) {
    const product = await add(400000),
      wear = shift(day, 2 + i),
      data = { ...order([product]), region, wear, due: wear };
    const result = await post('rentals', await confirm(data)).expect(200);
    expect(result.body).toMatchObject({ start: day, deposit: 1500000, amount: 360000 });
    await post('rentals/' + data.id + '/handover', {
      method: 'CASH',
      results: { [product]: 'OK' },
    }).expect(200);
  }
  const shirt = await add(240000, 'Áo'),
    shoes = await add(100000, 'Giày');
  expect((await post('rentals', await confirm(order([await add(100000,'Giày')]))).expect(200)).body).toMatchObject({deposit:0,identity:true})
  const outfit = await post('rentals', await confirm(order([shirt, await add(120000, 'Quần')]))).expect(200);
  expect(outfit.body.amount).toBe(360000);
  // An already booked garment must still block the next order.
  await post('rentals', await confirm(order([shirt, shoes]))).expect(409);
  const local = await post('rentals', await confirm(order([await add(240000), shoes]))).expect(200);
  expect(local.body).toMatchObject({ identity: true, deposit: 0, amount: 270000 });
  const set = await add(390000, 'Bộ trang phục');
  const firstWear = await post('rentals', await confirm({
    ...order([set]),
    services: { makeup: false, firstWear: [{ item: set, amount: 100000, note: 'QA' }] },
  })).expect(200);
  expect(firstWear.body).toMatchObject({ amount: 490000, pricing: { netRentalTotal: 390000, firstWearFee: 100000 } });
  await post('rentals', await confirm(order([await add(90000, 'Khác')]))).expect(409);
  const shipment = await post(
    'rentals',
    await confirm({
      ...order([await add(390000)]),
      region: 'NORTH',
      address: 'Điểm giao thử',
      wear: shift(day, 4),
      due: shift(day, 5),
    }),
  ).expect(200);
  expect(shipment.body).toMatchObject({ start: day, deposit: 1500000 });
  await post('rentals/' + shipment.body._id + '/handover', {
    method: 'TRANSFER', address: '   ', results: { [shipment.body.items[0]]: 'OK' },
  }).expect(409);
  const sent = await post('rentals/' + shipment.body._id + '/handover', {
    method: 'TRANSFER',
    results: { [shipment.body.items[0]]: 'OK' },
    shippingNote: 'TEST-001',
  }).expect(200);
  expect(sent.body).toMatchObject({ address: 'Điểm giao thử', shippingNote: 'TEST-001' });
  const tomorrow = shift(day, 1);
  const t = await post(
    'rentals',
    await confirm({
      ...order([await add(250000)]),
      wear: shift(day, 3),
      region: 'SOUTH',
      due: shift(day, 4),
    }),
  ).expect(200);
  expect(t.body.start).toBe(tomorrow);
  await post('rentals/' + t.body._id + '/handover', {
    method: 'CASH',
    results: { [t.body.items[0]]: 'OK' },
  }).expect(409);
  await b.get('/api/rental-ledger').expect(403);
  await a.get('/api/notifications').expect(200);
  expect(
    await db.audits.countDocuments({ module: 'rentals', action: 'VIEW_IMAGE' }),
  ).toBeGreaterThan(0);
});

it('retries cleanup after a failed remote delete and refuses foreign branch images', async () => {
  const a = await agent('admin');
  const id = randomUUID();
  const body = {
    id,
    code: id,
    name: 'QA',
    condition: 'Sẵn sàng',
    category: 'Áo',
    price: 100000,
    value: 1500000,
  };
  for (let attempt = 0; attempt < 2; attempt++)
    await a.post('/api/wardrobe').set(headers).send(body).expect(200);
  const { products, photos } = rentalStore(db);
  expect(await products.countDocuments({ _id: id })).toBe(1);
  const _id = randomUUID(),
    branchId = randomUUID();
  const asset = { cloud: 'shop-test', publicId: 'dress-rental/products/' + _id };
  await photos.insertOne({ _id, branchId, subject: id, kind: 'product', asset });
  const fetchMock = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce(Response.json({ result: 'ok' }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'shop-test');
  vi.stubEnv('CLOUDINARY_API_KEY', randomUUID());
  vi.stubEnv('CLOUDINARY_API_SECRET', randomUUID());
  await a.get('/api/rental-images/' + _id).expect(409);
  await a
    .delete('/api/rental-images/' + _id)
    .set(headers)
    .expect(409);
  expect(fetchMock).not.toHaveBeenCalled();
  const { pendingImages, cleanImages } = await import('../server/modules/rentals/cloudinary');
  const queue = pendingImages(db);
  await queue.insertOne({ _id, ...asset, after: new Date(0) });
  await cleanImages(db, _id);
  expect((await queue.findOne({ _id }))!.after.getTime()).toBeGreaterThan(Date.now());
  await queue.updateOne({ _id }, { $set: { after: new Date(0) } });
  await cleanImages(db, _id);
  expect(await queue.findOne({ _id })).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('creates independent variants, protects the full interval and blocks unresolved refunds', async () => {
  const a = await agent('admin');
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const id = randomUUID(),
    category = 'Đầm/Váy';
  const created = await post('wardrobe/categories', {
    name: category,
    main: true,
    active: true,
  }).expect(200);
  const data = {
    id,
    category,
    name: 'Helen',
    pricingType: 'DRESS',
    price: 410000,
    cost: 700000,
    value: 1300000,
    condition: 'Sẵn sàng',
    size: 'S',
    color: 'Đỏ',
    quantity: 2,
    variants: [
      { size: 'M', color: 'Đỏ', quantity: 3 },
      { size: 'L', quantity: 1 },
    ],
  };
  await post('wardrobe', data).expect(200);
  await post('wardrobe', data).expect(200);
  const store = rentalStore(db);
  const all = await store.products.find({ modelId: id }).toArray();
  expect(all).toHaveLength(6);
  const m = all.filter((p) => p.size === 'M');
  expect(m).toHaveLength(3);
  const first = m[0]._id,
    day = today();
  const order = {
    id: randomUUID(),
    items: [first],
    start: day,
    wear: shift(day, 1),
    due: shift(day, 3),
    phone: '0900000000',
    fullName: 'Khách QA',
    channel: 'Online',
    address: 'Địa chỉ QA',
    region: 'LOCAL',
    method: 'CASH',
    total: 430000,
    paid: true,
  };
  Object.assign(order, { days: 3, choice: 'NONE' });
  Object.assign(order, { token: (await post('pricing/quote', order).expect(200)).body.token });
  await post('rentals', { ...order, paid: false }).expect(409);
  await post('rentals', { ...order, total: 1 }).expect(409);
  expect(await store.ledger.countDocuments({ order: order.id })).toBe(0);
  await post('rentals', order).expect(200);
  await post('rentals', { ...order, id: randomUUID(), wear: order.due, start: order.due }).expect(
    409,
  );
  const free = await a.get('/api/wardrobe?start=' + day + '&due=' + order.due).expect(200);
  expect(
    free.body.filter((p: { modelId: string; size: string }) => p.modelId === id && p.size === 'M'),
  ).toHaveLength(2);
  const path = 'rentals/' + order.id + '/';
  await post(path + 'handover', { method: 'CASH', results: { [first]: 'OK' } }).expect(200);
  await a
    .patch('/api/wardrobe/' + first)
    .set(headers)
    .send({ condition: 'Đang giặt' })
    .expect(409);
  await post(path + 'inspect', { results: { [first]: 'Hư hỏng' } }).expect(200);
  await post(path + 'refund', { method: 'CASH' }).expect(409);
  await post(path + 'resolve', { note: 'Đã xử lý' }).expect(200);
  await post(path + 'refund', { method: 'CASH' }).expect(200);
  await post('wardrobe/categories', {
    ...created.body,
    name: category + 'X',
    active: false,
  }).expect(200);
  await post('wardrobe', { ...data, id: randomUUID(), category: category + 'X' }).expect(409);
  expect((await store.orders.findOne({ _id: order.id }))?.lines[0].category).toBe(category);
});

it('replays model migration safely and preserves future reservations across condition edits', async () => {
  const a = await agent('admin');
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const id = randomUUID(),
    code = 'OLD-' + id.slice(0, 6);
  const fields = {
    id,
    code,
    category: 'Váy',
    name: 'Váy QA',
    price: 420000,
    cost: 120000,
    value: 1100000,
    condition: 'Sẵn sàng',
  };
  await post('wardrobe', { ...fields, price: 1.5 }).expect(400);
  await post('wardrobe', fields).expect(200);
  const { products, ledger } = rentalStore(db);
  await products.updateOne({ _id: id }, { $unset: { modelId: '' } });
  await initializeRentals(db);
  await initializeRentals(db);
  expect((await products.findOne({ _id: id }))?.modelId).toBe(id);
  const day = today(),
    next = shift(day, 7);
  const data = {
    id: randomUUID(),
    items: [id],
    start: next,
    wear: next,
    due: next,
    phone: '0900000000',
    fullName: 'Khách QA',
    channel: 'Tại cửa hàng',
    region: 'LOCAL',
    method: 'TRANSFER',
    total: 380000,
    paid: true,
  };
  Object.assign(data, { days: 3, choice: 'NONE' });
  Object.assign(data, { token: (await post('pricing/quote', data).expect(200)).body.token });
  const sent = await Promise.all([post('rentals', data), post('rentals', data)]);
  expect(sent.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await ledger.countDocuments({ order: data.id })).toBe(1);
  const change = (condition: string) =>
    a
      .patch('/api/wardrobe/' + id)
      .set(headers)
      .send({ condition });
  await change('Ngừng cho thuê').expect(409);
  await change('Đang giặt').expect(200);
  const available = async (d: string) =>
    (await a.get('/api/wardrobe?start=' + d + '&due=' + d).expect(200)).body.some(
      (p: { _id: string }) => p._id === id,
    );
  expect(await available(day)).toBe(false);
  await change('Sẵn sàng').expect(200);
  expect(await available(day)).toBe(true);
  expect(await available(next)).toBe(false);
});

it('requires a matching customer ID when two customers share a phone', async () => {
  const client = await agent('admin');
  const post = (path: string, body: object) =>
    client
      .post('/api/' + path)
      .set(headers)
      .send(body);
  const phone = '0900007754';
  await post('customers', { phone, fullName: 'A' }).expect(201);
  const other = (
    await post('customers', { phone, fullName: 'B', allowDuplicate: true }).expect(201)
  ).body;
  const item = (
    await post('wardrobe', {
      price: 200000,
      value: 900000,
      category: 'Váy',
      condition: 'Sẵn sàng',
      code: randomUUID(),
      name: 'Mẫu',
    }).expect(200)
  ).body;
  const day = today();
  const data = {
    id: randomUUID(),
    items: [item._id],
    phone,
    fullName: 'B',
    channel: 'Online',
    address: 'Địa chỉ QA',
    method: 'CASH',
    region: 'LOCAL',
    wear: day,
    start: day,
    due: day,
    paid: true,
    total: item.price-40000,
  };
  Object.assign(data, { days: 3, choice: 'NONE' });
  Object.assign(data, { token: (await post('pricing/quote', data).expect(200)).body.token });
  await post('rentals', data).expect(409);
  await post('rentals', { ...data, customerId: randomUUID() }).expect(409);
  const order = (await post('rentals', { ...data, customerId: other._id }).expect(200)).body;
  expect(order.customerId).toBe(other._id);
  expect(order.fullName).toBe('B');
});

it('TC27–33,37 revalidates prices, serializes coupon use, charges per actual return and protects payment retries', async () => {
  const a = await agent('admin');
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const store = rentalStore(db);
  const add = async (category: string) =>
    (
      await post('wardrobe', {
        code: randomUUID(),
        category,
        name: 'Mẫu thử',
        price: 450000,
        value: 1600000,
        condition: 'Sẵn sàng',
      }).expect(200)
    ).body._id as string;
  const dress = await add('Váy'),
    shoe = await add('Giày');
  const program = { code: 'TEST50', name: 'Thử', type: 'FIXED_AMOUNT', value: 50000, active: true };
  const coupon = (await post('coupons', program).expect(200)).body;
  const day = today();
  const data = {
    id: randomUUID(),
    items: [dress, shoe],
    days: 3,
    start: day,
    due: day,
    wear: day,
    choice: 'COUPON',
    code: program.code,
    region: 'LOCAL',
    fullName: 'Khách',
    phone: '0900000113',
    method: 'CASH',
    channel: 'Online',
    address: 'Địa chỉ QA',
    paid: true,
  };
  const offer = async (input: object) => (await post('pricing/quote', input).expect(200)).body;
  const old = await offer(data);
  await store.products.updateOne({ _id: dress }, { $set: { price: 460000 } });
  await post('rentals', { ...data, total: old.netRentalTotal, token: old.token }).expect(409);
  const q = await offer(data);
  expect(q.netRentalTotal).toBe(440000);
  expect(
    (await a.get('/api/coupons')).body.find((c: { _id: string }) => c._id === coupon._id).uses,
  ).toBe(0);
  const book = { ...data, total: q.netRentalTotal, token: q.token };
  const calls = await Promise.all([
    post('rentals', book),
    post('rentals', { ...book, id: randomUUID() }),
  ]);
  expect(calls.map((x) => x.status).sort()).toEqual([200, 409]);
  const row = calls.find((x) => x.status === 200)!.body;
  expect(
    (await a.get('/api/coupons')).body.find((c: { _id: string }) => c._id === coupon._id).uses,
  ).toBe(1);
  await a
    .patch('/api/coupons/' + coupon._id)
    .set(headers)
    .send({ ...coupon, active: false })
    .expect(200);
  expect((await offer(data)).issues.length).toBeGreaterThan(0);
  await store.products.updateOne({ _id: dress }, { $set: { price: 500000 } });
  expect((await store.orders.findOne({ _id: row._id }))?.pricing?.netRentalTotal).toBe(440000);
  const path = 'rentals/' + row._id + '/';
  await post(path + 'prepare', { task: row.work[0].id }).expect(200);
  await post(path + 'handover', {
    results: { [dress]: 'OK', [shoe]: 'OK' },
    method: 'CASH',
  }).expect(200);
  await post(path + 'inspect', { results: { [dress]: 'Sẵn sàng' } }).expect(200);
  await post(path + 'refund', { method: 'CASH' }).expect(409);
  // Simulate elapsed days in the isolated replica, never accept client timestamps.
  await store.orders.updateOne({ _id: row._id }, { $set: { due: shift(day, -2) } });
  const ret = (await post(path + 'return-quote', { items: [shoe] }).expect(200)).body;
  expect(ret.amount).toBe(10000);
  await post(path + 'inspect', { eventToken: ret.token, results: { [shoe]: 'Sẵn sàng' } }).expect(
    200,
  );
  await post(path + 'refund', { method: 'CASH' }).expect(409);
  const pay = { amount: 4000, balance: 10000, method: 'CASH', paymentId: randomUUID() };
  await post(path + 'payments', pay).expect(200);
  await post(path + 'payments', pay).expect(200);
  const last = { ...pay, balance: 6000, amount: 6000 };
  const race = await Promise.all([
    post(path + 'payments', { ...last, paymentId: randomUUID() }),
    post(path + 'payments', { ...last, paymentId: randomUUID() }),
  ]);
  expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(await store.ledger.countDocuments({ rentalId: row._id })).toBe(2);
  await post(path + 'refund', { method: 'CASH' }).expect(200);
  const next = shift(day, 4);
  const future = {
    ...data,
    id: randomUUID(),
    choice: 'NONE',
    code: undefined,
    items: [dress],
    wear: next,
    start: next,
    due: next,
  };
  const price = await offer(future);
  await post('rentals', { ...future, total: price.netRentalTotal, token: price.token }).expect(200);
  const early = 'rentals/' + future.id + '/';
  const quote = (await post(early + 'handover-quote', {}).expect(200)).body;
  expect(quote.amount).toBe(70000);
  const todayOrder = { ...future, id: randomUUID(), wear: day, start: day, due: day };
  const todayPrice = await offer(todayOrder);
  await post('rentals', {
    ...todayOrder,
    total: todayPrice.netRentalTotal,
    token: todayPrice.token,
  }).expect(200);
  const hand = {
    eventToken: quote.token,
    paymentId: randomUUID(),
    method: 'CASH',
    results: { [dress]: 'OK' },
  };
  await post(early + 'handover', hand).expect(409);
  await post('rentals/' + todayOrder.id + '/handover', {
    results: hand.results,
    method: 'CASH',
  }).expect(200);
  await post('rentals/' + todayOrder.id + '/inspect', { results: { [dress]: 'Sẵn sàng' } }).expect(
    200,
  );
  await post(early + 'handover', hand).expect(200);
  expect((await store.ledger.findOne({ rentalId: future.id }))?.amount).toBe(70000);
  expect((await store.orders.findOne({ _id: future.id }))?.start).toBe(next);
}, 60000);

it('uses approved per-order collateral for three dresses and preserves legacy and future schedules', async () => {
  const a = await agent('admin');
  const post = (path: string, data: object) =>
    a
      .post('/api/' + path)
      .set(headers)
      .send(data);
  const store = rentalStore(db);
  const lines = [];
  for (let i = 0; i < 3; i++)
    lines.push(
      (
        await post('wardrobe', {
          code: randomUUID(),
          category: 'Váy',
          price: 350000,
          value: 900000,
          name: 'QA',
          condition: 'Sẵn sàng',
        }).expect(200)
      ).body,
    );
  const day = today(),
    items = lines.map((x) => x._id as string);
  const data = {
    id: randomUUID(),
    items,
    days: 3,
    start: day,
    due: shift(day, 2),
    wear: day,
    choice: 'TRIPLE',
    region: 'LOCAL',
    fullName: 'Khách',
    phone: '0900003789',
    method: 'CASH',
    channel: 'Online',
    address: 'Địa chỉ QA',
    paid: true,
    total: 945000,
  };
  const old = (await post('pricing/quote', data).expect(200)).body;
  expect(old.netRentalTotal).toBe(945000);
  expect(old.rule.deposit).toBe(500000)
await post('rentals',{...data,token:'stale'}).expect(409)
const q=(await post('pricing/quote',data).expect(200)).body
  await post('rentals', { ...data, token: q.token }).expect(200);
  const path = 'rentals/' + data.id + '/';
  const future = shift(day, 3);
  const next = {
    ...data,
    id: randomUUID(),
    start: future,
    due: future,
    wear: future,
    choice: 'NONE',
    items: [items[1]],
    total: 310000,
  };
  const offer = (await post('pricing/quote', next).expect(200)).body;
  await post('rentals', { ...next, token: offer.token }).expect(200);
  const h = (await post(path + 'handover-quote', {}).expect(200)).body;
  expect(h.conflicts).toContain(next.id.slice(-8));
  const hand = { method: 'CASH', results: Object.fromEntries(items.map((k) => [k, 'OK'])) };
  await post(path + 'handover', hand).expect(409);
  await post(path + 'handover', { ...hand, eventToken: h.token }).expect(200);
  expect((await store.orders.findOne({ _id: next.id }))?.start).toBe(future);
  const historic = await store.orders.findOne({ _id: next.id });
  const legacy = { ...historic!, _id: randomUUID(), state: 'closed' as const, amount: 81700 };
  delete legacy.pricing;
  await store.orders.insertOne(legacy);
  await initializeRentals(db);
  expect(await store.orders.findOne({ _id: legacy._id })).toEqual(legacy);
  await post('rentals/' + legacy._id + '/return-quote', { items: legacy.items }).expect(409);
});
