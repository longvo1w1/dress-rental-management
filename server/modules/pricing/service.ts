import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Express } from 'express';
import type { ClientSession } from 'mongodb';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { storeFor, ensure } from '../rentals/context.js';
import {
  code,
  type Coupon,
  couponInput,
  selection,
  policyV1,
} from '../../../shared/pricing/types.js';
import { quote } from '../../../shared/pricing/engine.js';
import { today, policy, product, reservation, type Product } from '../../../shared/rentals.js';
export const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const coupons = (db: Database) => db.db.collection<Coupon>('rentalCoupons');
const request = reservation
  .pick({ items: true, region: true, start: true, due: true, wear: true })
  .extend({ days: z.number().int().min(1).max(365), choice: selection, code: code.optional() });
export async function pricing(
  db: Database,
  branchId: string,
  body: unknown,
  items: Product[],
  session?: ClientSession,
) {
  const a = request.parse(body);
  ensure(
    items.length === a.items.length &&
      items.every(
        (x) =>
          a.items.includes(x._id) &&
          product.shape.price.safeParse(x.price).success &&
          product.shape.value.safeParse(x.value).success,
      ),
    'Kiểm tra tồn kho và giá sản phẩm',
  );
  const coupon = a.code ? await coupons(db).findOne({ branchId, code: a.code }, { session }) : null;
  const result = quote(
    [...items].sort((x, y) => x._id.localeCompare(y._id)),
    a.days,
    a.choice,
    coupon ?? undefined,
    today(),
    policyV1,
  );
  const dresses = items.filter((x) => x.pricingType === 'DRESS');
  let rule = dresses.length === 1 ? policy(dresses[0], a.region) : null;
  if (rule && a.region === 'LOCAL') {
    const d = result.lines.find((x) => x.type === 'DRESS')!;
    if (
      d.price === null ||
      d.price === 300000 ||
      d.list > 300000 !== d.price > 300000 ||
      (d.list > 300000 && d.price - result.discountTotal <= 300000)
    )
      rule = null;
  }
  const token = digest([branchId, a, result, rule]);
  return { ...result, rule, token };
}
export function registerPricing(app: Express, db: Database, core: Core) {
  const { orders, products, branch, change } = storeFor(db, core);
  const store = coupons(db);
  app.post('/api/pricing/quote', core.guard('rentals.create'), async (req, res) => {
    const branchId = await branch(req),
      a = request.parse(req.body);
    const lines = await products
      .find({ branchId, _id: { $in: a.items }, condition: 'Sẵn sàng' })
      .toArray();
    res.json(await pricing(db, branchId, a, lines));
  });
  app.get('/api/coupons', core.guard('settings.update'), async (req, res) => {
    const branchId = await branch(req);
    const used = await orders
      .find(
        { branchId, 'pricing.coupon.id': { $exists: true } },
        { projection: { _id: 1, 'pricing.coupon.id': 1 } },
      )
      .toArray();
    res.json(
      (await store.find({ branchId }).toArray()).map((c) => ({
        ...c,
        orders: used.filter((x) => x.pricing?.coupon?.id === c._id).map((x) => x._id),
      })),
    );
  });
  for (const create of [true, false]) {
    app[create ? 'post' : 'patch'](create ? '/api/coupons' : '/api/coupons/:id', async (req, res) =>
      res.json(
        await change(
          req,
          'settings.update',
          create ? 'COUPON_CREATE' : 'COUPON_EDIT',
          async (session, branchId, auth) => {
            const input = couponInput.parse(req.body);
            if (create) {
              const row = {
                ...input,
                _id: randomUUID(),
                branchId,
                uses: 0,
                revision: 1,
                createdBy: auth.user.fullName,
                createdAt: new Date().toISOString(),
              };
              await store.insertOne(row, { session });
              return row;
            }
            const row = await store.findOneAndUpdate(
              {
                _id: z.uuid().parse(req.params.id),
                branchId,
                revision: z.number().int().parse(req.body.revision),
              },
              {
                $set: input,
                $inc: { revision: 1 },
                $unset: {
                  ...(!input.to ? { to: '' as const } : {}),
                  ...(!input.from ? { from: '' as const } : {}),
                },
              },
              { session, returnDocument: 'after' },
            );
            ensure(row, 'Mã đã thay đổi. Vui lòng tải lại.');
            return row;
          },
        ),
      ),
    );
  }
}
