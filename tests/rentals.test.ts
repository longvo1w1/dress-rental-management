import { it, expect, afterAll, beforeAll } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import sharp from 'sharp';
import { Database } from '../server/db';
import { seed } from '../server/seed';
import { configSchema } from '../server/config';
import { createApp } from '../server/app';
import { today, shift } from '../shared/rentals';
import { rentalStore } from '../server/infrastructure/mongodb/rentals';
let db: Database, repl: MongoMemoryReplSet, app: ReturnType<typeof createApp>;
const password = randomUUID(),
  headers = { Origin: 'http://127.0.0.1:5173', 'X-Requested-With': '79sports' };
beforeAll(async () => {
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
  const post = (path: string, body: object, actor = a) =>
    actor
      .post('/api/' + path)
      .set(headers)
      .send(body);
  const add = async (price: number, category = 'Váy') =>
    (
      await post('wardrobe', {
        price,
        category,
        condition: 'Sẵn sàng',
        name: 'Mẫu',
        code: randomUUID(),
        value: 1500000,
      }).expect(200)
    ).body._id;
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
  await b.get('/api/rental-images/' + cover).expect('Content-Type', /image\/jpeg/).expect(200);
  const uploadPath = '/api/rental-images/' + low + '/product';
  await request(app).post(uploadPath).set(headers).type('image/png').send(image).expect(401);
  await a.post(uploadPath).set(headers).type('image/jpeg').send(image).expect(409);
  await a.post(uploadPath).set(headers).type('image/png').send(Buffer.from('invalid')).expect(409);
  const { body: { _id: second } } = await b.post(uploadPath).set(headers)
    .type('image/png').send(image).expect(200);
  await a.patch('/api/wardrobe/' + low).set(headers).send({ cover: second }).expect(200);
  expect((await rentalStore(db).products.findOne({ _id: low }))?.images).toEqual([second, cover]);
  await a.delete('/api/rental-images/' + second).set(headers).expect(200);
  expect((await rentalStore(db).products.findOne({ _id: low }))?.images).toEqual([cover]);
  const order = (items: string[]) => ({
    id: randomUUID(),
    items,
    fullName: 'Mẫu',
    phone: '0900000000',
    channel: 'Online',
    method: 'CASH',
    region: 'LOCAL',
    wear: day,
    due: day,
    start: day,
  });
  const race = await Promise.all([
    post('rentals', order([low, bag])),
    post('rentals', order([low, bag]), b),
  ]);
  expect(race.map((x) => x.status).sort()).toEqual([200, 409]);
  const o = race.find((x) => x.status === 200)!.body;
  expect(o).toMatchObject({ amount: 370000, identity: true, deposit: 0 });
  const hand = { results: { [low]: 'OK', [bag]: 'OK' } },
    path = 'rentals/' + o._id + '/';
  await post(path + 'handover', hand).expect(409);
  const front = await photo(o._id, 'front');
  await post(path + 'handover', hand).expect(409);
  await photo(o._id, 'back');
  await b.get('/api/rental-images/' + front).expect(403);
  await a.get('/api/rental-images/' + front).expect(200);
  await photo(o._id, 'out');
  await post(path + 'handover', hand, b).expect(200);
  await a
    .delete('/api/rental-images/' + front)
    .set(headers)
    .expect(200);
  expect(await rentalStore(db).photos.findOne({ _id: front })).toBeNull();
  await photo(o._id, 'in');
  await post(path + 'inspect', { results: { [low]: 'Bẩn' } }).expect(409);
  await post(path + 'inspect', { results: { [low]: 'Bẩn', [bag]: 'Thiếu' } }).expect(200);
  const premium = order([high]),
    p = 'rentals/' + premium.id + '/';
  await post('rentals', { ...premium, alteration: 'Sửa eo', wash: 'Giặt lại' }).expect(200);
  const delivery = { method: 'TRANSFER', results: { [high]: 'OK' } };
  await post(p + 'handover', delivery).expect(409);
  await post(p + 'prepare', {}).expect(200);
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
    ['rent', 450000],
  ]);
  await post('rentals', order([await add(300000)])).expect(409);
  await post('rentals', order([high, await add(250000)])).expect(409);
  for (const [i, region] of ['SOUTH', 'CENTRAL', 'NORTH'].entries()) {
    const product = await add(400000),
      wear = shift(day, 2 + i),
      data = { ...order([product]), region, wear, due: wear };
    const result = await post('rentals', data).expect(200);
    expect(result.body).toMatchObject({ start: day, deposit: 1500000, amount: 400000 });
    await post('rentals/' + data.id + '/handover', {
      method: 'CASH',
      results: { [product]: 'OK' },
    }).expect(200);
  }
  const shirt = await add(240000, 'Áo'),
    shoes = await add(100000, 'Giày');
  await post('rentals', order([shoes])).expect(409);
  await post('rentals', order([shirt, await add(120000, 'Quần')])).expect(409);
  const local = await post('rentals', order([shirt, shoes])).expect(200);
  expect(local.body).toMatchObject({ identity: true, deposit: 0, amount: 340000 });
  const set = await add(390000, 'Bộ trang phục');
  const shipment = await post('rentals', {
    ...order([set]), region: 'NORTH', address: 'Điểm giao thử',
    wear: shift(day, 4), due: shift(day, 5),
  }).expect(200);
  expect(shipment.body).toMatchObject({ start: day, deposit: 1500000 });
  const sent = await post('rentals/' + shipment.body._id + '/handover', {
    method: 'TRANSFER', results: { [set]: 'OK' }, shippingNote: 'TEST-001',
  }).expect(200);
  expect(sent.body).toMatchObject({ address: 'Điểm giao thử', shippingNote: 'TEST-001' });
  const tomorrow = shift(day, 1);
  const t = await post('rentals', {
    ...order([await add(250000)]),
    wear: shift(day, 3),
    region: 'SOUTH',
    due: shift(day, 4),
  }).expect(200);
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
