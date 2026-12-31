import type { Express } from 'express';
import { z } from 'zod';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { asPolicy, config, type Policy } from '../../../shared/pricing/config.js';
import { code, group, selection } from '../../../shared/pricing/types.js';
import { duration, addDays } from '../../../shared/pricing/duration.js';
import { eventQuote } from '../../../shared/pricing/settlement.js';
import { quote } from '../../../shared/pricing/engine.js';
import { today, reservation, dispatch } from '../../../shared/rentals.js';
import { storeFor, ensure } from '../rentals/context.js';
import { collateral } from './deposits.js';
import { current } from './policies.js';
export function registerSimulator(app: Express, db: Database, core: Core) {
  app.post(
    '/api/pricing-policies/simulate',
    core.guard('pricing_policies.simulate'),
    async (req, res) => {
      const branchId = await storeFor(db, core).branch(req);
      const a = z
        .object({
          config,
          items: z
            .array(
              z.object({
                pricingType: group,
                price: z.number().int().min(0).max(1e12),
                value: z.number().int().min(0).max(1e12),
                borrowable: z.boolean().optional(),
              }),
            )
            .max(100),
          evening: z.boolean().default(false),
          makeup: z.boolean().default(false),
          firstWear: z.array(z.number().int().min(0).max(1e9)).max(100).default([]),
          start: z.iso.date(),
          due: z.iso.date(),
          region: reservation.shape.region,
          code: code.optional(),
          choice: selection,
          early: z.number().int().min(0).max(365),
          late: z.number().int().min(0).max(365),
          shippingFee: z.number().int().min(0).max(1e9),
        })
        .parse(req.body);
      const items = a.items.map((x, i) => ({ ...x, _id: String(i) })),
        days = duration(a.start, a.due);
      ensure(days > 0, 'Kiểm tra ngày nhận và trả');
      const coupon = a.code
        ? await db.db
            .collection<import('../../../shared/pricing/types.js').Coupon>('rentalCoupons')
            .findOne({ branchId, code: a.code })
        : null;
      const active = asPolicy(await current(db, branchId)),
        day = today();
      function run(p: Policy) {
        const price = quote(items, days, a.choice, coupon ?? undefined, day, p, a.region, {
            makeup: a.makeup,
            firstWear: a.firstWear.flatMap((amount, i) =>
              amount ? [{ amount, item: String(i), note: '' }] : [],
            ),
          }),
          rule = collateral(a.region, items, price);
        const ids = items.map((x) => x._id),
          local = a.region === 'LOCAL',
          start = local ? a.start : dispatch(a.start, a.region, p.lead),
          pickup = addDays(start, -a.early);
        const basis =
          local &&
          a.evening &&
          a.early === 1 &&
          p.eveningEnabled &&
          a.config.eveningTime >= p.eveningTime
            ? pickup
            : start;
        const early = eventQuote(price, ids, basis, a.due, pickup, undefined, local),
          late = eventQuote(price, ids, basis, a.due, pickup, addDays(a.due, a.late), local);
        const issues = [...price.issues, ...early.issues, ...late.issues];
        const total = issues.length ? null : price.total + early.amount! + late.amount!;
        return {
          price,
          rule,
          start,
          issues,
          early: early.amount,
          late: late.amount,
          total,
          atPickup: rule && early.amount !== null ? rule.deposit + early.amount : null,
          shippingFee: local ? 0 : a.shippingFee,
        };
      }
      const before = run(active),
        after = run({ ...active, ...a.config });
      res.json({
        before,
        after,
        difference:
          after.total !== null && before.total !== null ? after.total - before.total : null,
      });
    },
  );
}
