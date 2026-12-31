import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { date, dispatch, today, method, type Rental } from '../../../shared/rentals.js';
import { quote } from '../../../shared/pricing/engine.js';
import { collateral } from '../../../shared/pricing/collateral.js';
import { duration, dateAt } from '../../../shared/pricing/duration.js';
import { digest } from '../pricing/service.js';
import { rentalStore } from '../../infrastructure/mongodb/rentals.js';
import { ensure, storeFor } from './context.js';

export async function fullyPaid(db: Database, o: Rental, session: ClientSession) {
  const { ledger } = rentalStore(db);
  const payments = await ledger
    .find(
      { branchId: o.branchId, kind: 'rent', $or: [{ order: o._id }, { rentalId: o._id }] },
      { session },
    )
    .toArray();
  return (
    payments.some((x) => x.order === o._id) &&
    payments.reduce((sum, x) => sum + x.amount, 0) === o.amount
  );
}
import { addDays } from '../../../shared/pricing/duration.js';
const dates = z.object({
  evening: z.boolean().optional(),
  pickupTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  receive: date,
  wear: date,
  due: date,
  previous: z.string().min(1),
});
export function registerSchedule(app: Express, db: Database, core: Core) {
  const { orders, products, branch, change, busy, ledger } = storeFor(db, core);
  async function check(branchId: string, id: unknown, body: unknown, session?: ClientSession) {
    const { evening = false, pickupTime, receive, wear, due, previous } = dates.parse(body);
    const o = await orders.findOne({ _id: z.uuid().parse(id), branchId }, { session });
    ensure(
      o?.state === 'reserved' && o.pricing && !o.excel && o.region !== 'UNKNOWN',
      'Chỉ đổi lịch đơn đã đặt, chưa giao và có chính sách đã chốt',
    );
    const old = o.pricing;
    ensure(previous === old.token, 'Lịch đã được sửa. Mở lại đơn để kiểm tra.');
    if (evening)
      ensure(
        o.region === 'LOCAL' &&
          o.items.length &&
          old.policy.eveningEnabled &&
          (!pickupTime || pickupTime >= old.policy.eveningTime),
        'Kiểm tra giờ lấy tối hôm trước',
      );
    const start = evening ? addDays(receive, -1) : dispatch(receive, o.region, old.policy.lead);
    ensure(
      start >= today() && receive <= wear && wear <= due,
      'Kiểm tra ngày giao, nhận, mặc và trả',
    );
    ensure(
      old.lines.length === o.items.length && old.lines.every((x) => o.items.includes(x.id)),
      'Cần đối soát danh sách sản phẩm',
    );
    const filter = { branchId, _id: { $in: o.items }, condition: 'Sẵn sàng' as const };
    if (session && o.items.length)
      await products.updateMany(filter, { $set: { reservationLock: randomUUID() } }, { session });
    ensure(
      (await products.countDocuments(filter, { session })) === o.items.length,
      'Có món không còn sẵn sàng',
    );
    const unavailable = await busy(branchId, start, due, session, o._id);
    ensure(
      !o.items.some((k) => unavailable.includes(k)),
      'Sản phẩm đã có lịch thuê trùng thời gian này',
    );
    const items = old.lines.map((x) => {
      const item = o.lines.find((p) => p._id === x.id);
      ensure(item, 'Thiếu sản phẩm trên đơn');
      return {
        ...item,
        pricingType: x.type,
        main: x.type === 'OTHER' && x.price !== null,
        price: x.list,
      };
    });
    const coupon = old.coupon
      ? {
          ...old.coupon,
          _id: old.coupon.id,
          active: true,
          branchId,
          createdAt: old.confirmedAt,
          createdBy: old.confirmedBy,
          uses: 0,
          note: '',
        }
      : undefined;
    const q = quote(
      items,
      duration(receive, due),
      old.choice,
      coupon,
      dateAt(old.confirmedAt),
      old.policy,
      o.region,
      o.services,
    );
    ensure(!q.issues.length, q.issues.join(' · '));
    const rule = collateral(o.region, items, q);
    if (o.useIdInstead && old.policy.substituteId && rule.deposit > 0 && o.region === 'LOCAL') {
      rule.identity = true;
      rule.deposit = 0;
    }
    ensure(
      rule.deposit === o.deposit && rule.identity === o.identity,
      'Điều kiện cọc hoặc CCCD thay đổi. Cần đối soát.',
    );
    const token = digest([id, previous, start, receive, wear, due, evening, pickupTime, q.total]);
    const result = {
      evening,
      pickupTime,
      start,
      receive,
      wear,
      due,
      token,
      total: q.total,
      difference: q.total - o.amount,
    };
    return { o, old, q, result };
  }
  app.post('/api/rentals/:id/schedule-quote', core.guard('rentals.create'), async (req, res) => {
    const { result } = await check(await branch(req), req.params.id, req.body);
    res.json(result);
  });
  app.post('/api/rentals/:id/schedule', async (req, res) =>
    res.json(
      await change(req, 'rentals.create', 'RESCHEDULE', async (session, branchId, auth) => {
        const { o, old, q, result } = await check(branchId, req.params.id, req.body, session);
        const { start, receive, wear, due, token, difference } = result;
        ensure(req.body.token === token, 'Báo giá đã thay đổi');
        ensure(
          result.pickupTime !== o.pickupTime ||
            start !== o.start ||
            wear !== o.wear ||
            due !== o.due ||
            receive !== (o.receive ?? o.start),
          'Lịch chưa thay đổi',
        );
        ensure(await fullyPaid(db, o, session), 'Cần đối soát khoản đã thu');
        if (difference) {
          ensure(
            req.body.confirmed === true && req.body.difference === difference,
            'Xác nhận số tiền chênh lệch trước khi lưu',
          );
          ensure(
            auth.permissions.includes(
              difference > 0 ? 'finance.create_income' : 'finance.create_expense',
            ),
            'Cần quyền thu hoặc chi để đổi lịch có chênh lệch',
          );
          await ledger.insertOne(
            {
              _id: randomUUID(),
              branchId,
              rentalId: o._id,
              kind: 'rent',
              method: method.parse(req.body.method),
              amount: difference,
              adjustments: q.lines.map((x) => ({
                item: x.id,
                amount: x.net - old.lines.find((l) => l.id === x.id)!.net,
              })),
              actor: auth.user.fullName,
              day: today(),
              note: difference > 0 ? 'Thu thêm khi đổi lịch' : 'Hoàn tiền khi đổi lịch',
            },
            { session },
          );
        }
        (o.scheduleHistory ??= []).push({
          at: new Date().toISOString(),
          by: auth.user.fullName,
          start: o.start,
          receive: o.receive ?? o.start,
          wear: o.wear,
          due: o.due,
          amount: o.amount,
          token: old.token,
        });
        if (o.alterBy && o.alterBy > start && !o.prepared) o.alterBy = start;
        Object.assign(o, {
          evening: result.evening,
          pickupTime: result.pickupTime,
          amount: q.total,
          start,
          receive,
          wear,
          due,
          pricing: { ...old, ...q, start, receive, token },
        });
        ensure(
          (
            await orders.replaceOne(
              { _id: o._id, branchId, state: 'reserved', 'pricing.token': old.token },
              o,
              { session },
            )
          ).matchedCount,
          'Lịch đã thay đổi',
        );
        return o;
      }),
    ),
  );
}
