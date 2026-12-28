import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import type { ClientSession } from 'mongodb';
import type { Express } from 'express';
import { z } from 'zod';
import { ensure, storeFor } from '../rentals/context.js';
import { rentalStore } from '../../infrastructure/mongodb/rentals.js';
import { type Rental, type Movement, method, today, money } from '../../../shared/rentals.js';
import { eventQuote, settlement } from '../../../shared/pricing/settlement.js';
import { dateAt } from '../../../shared/pricing/duration.js';
import { digest } from './service.js';
export async function preview(
  db: Database,
  o: Rental,
  ids: string[],
  handover: boolean,
  day: string,
  session?: ClientSession,
) {
  ensure(
    o.pricing && (handover ? o.state === 'reserved' : o.state === 'out'),
    'Trạng thái đơn đã thay đổi',
  );
  ensure(
    ids.length &&
      new Set(ids).size === ids.length &&
      ids.every((k) => o.items.includes(k) && !o.results?.[k]),
    'Chọn món chưa trả',
  );
  const { orders, products } = rentalStore(db);
  const pickup = handover ? day : dateAt(o.deliveredAt!);
  const q = eventQuote(
    o.pricing,
    ids,
    o.start,
    o.due,
    pickup,
    handover ? undefined : day,
    o.region === 'LOCAL',
  );
  const through = [o.due, day, q.freeReturnThrough ?? ''].sort().pop()!;
  const overlaps = await orders
    .find(
      {
        branchId: o.branchId,
        _id: { $ne: o._id },
        items: { $in: ids },
        state: { $in: ['reserved', 'out'] },
        $or: [
          { state: 'out' },
          { start: { $lte: through }, due: { $gte: handover ? day : o.due } },
        ],
      },
      { session },
    )
    .toArray();
  const affected = overlaps.filter((row) =>
    ids.some((k) => row.items.includes(k) && !row.results?.[k]),
  );
  if (handover) {
    ensure(day <= o.start && o.prepared, 'Kiểm tra lịch và việc chuẩn bị');
    ensure(
      !affected.some((r) => r.state === 'out' || r.start <= o.due),
      'Trùng lịch hoặc sản phẩm chưa được trả',
    );
    ensure(
      (await products.countDocuments(
        { branchId: o.branchId, _id: { $in: ids }, condition: 'Sẵn sàng' },
        { session },
      )) === ids.length,
      'Sản phẩm chưa sẵn sàng',
    );
  }
  const conflicts = affected.map((r) => r._id.slice(-8)).sort();
  return { ...q, conflicts, day, token: digest([o._id, day, q, conflicts, o.feePaid]) };
}
export async function collect(
  db: Database,
  o: Rental,
  body: Record<string, unknown>,
  actor: string,
  session: ClientSession,
) {
  const amount = money.parse(body.amount),
    balance = settlement(o).balance;
  ensure(
    !o.pendingFees?.length && amount <= balance && body.balance === balance,
    'Số dư đã thay đổi, kiểm tra lại',
  );
  let skip = o.feePaid ?? 0,
    left = amount;
  const fees: NonNullable<Movement['fees']> = [];
  for (const phase of ['earlyFee', 'lateFee'] as const) {
    for (const x of Object.values(o.tracking ?? {}).sort(
      (a, b) =>
        (a.actualReturnAt ?? '').localeCompare(b.actualReturnAt ?? '') || a.id.localeCompare(b.id),
    )) {
      const due = x[phase],
        used = Math.min(skip, due),
        part = Math.min(due - used, left);
      skip -= used;
      left -= part;
      if (part)
        fees.push({
          item: x.id,
          kind: phase === 'earlyFee' ? 'EARLY_PICKUP_FEE' : x.kind,
          amount: part,
        });
    }
  }
  ensure(!left);
  await rentalStore(db).ledger.insertOne(
    {
      _id: z.uuid().parse(body.paymentId),
      branchId: o.branchId,
      rentalId: o._id,
      kind: 'surcharge',
      day: today(),
      amount,
      method: method.parse(body.method),
      actor,
      fees,
    },
    { session },
  );
  o.feePaid = (o.feePaid ?? 0) + amount;
}
export function registerEvents(app: Express, db: Database, core: Core) {
  const { orders, branch, change, ledger } = storeFor(db, core);
  for (const h of [true, false]) {
    app.post(
      '/api/rentals/:id/' + (h ? 'handover-quote' : 'return-quote'),
      core.guard(h ? 'rentals.handover' : 'rentals.inspect'),
      async (req, res) => {
        const o = await orders.findOne({
          branchId: await branch(req),
          _id: z.uuid().parse(req.params.id),
        });
        ensure(o);
        res.json(
          await preview(
            db,
            o,
            h ? o.items : z.array(z.uuid()).min(1).max(100).parse(req.body.items),
            h,
            today(),
          ),
        );
      },
    );
  }
  app.post('/api/rentals/:id/payments', async (req, res) =>
    res.json(
      await change(
        req,
        'finance.create_income',
        'SURCHARGE_PAYMENT',
        async (session, branchId, auth) => {
          const o = await orders.findOne(
            { branchId, _id: z.uuid().parse(req.params.id) },
            { session },
          );
          ensure(o?.pricing);
          const previous = await ledger.findOne(
            { _id: z.uuid().parse(req.body.paymentId) },
            { session },
          );
          if (previous) {
            ensure(
              previous.rentalId === o._id &&
                previous.amount === req.body.amount &&
                previous.method === req.body.method,
            );
            return o;
          }
          await collect(db, o, req.body, auth.user.fullName, session);
          if (!o.deposit && o.state === 'returned' && !settlement(o).balance) o.state = 'closed';
          await orders.replaceOne({ _id: o._id, branchId }, o, { session });
          return o;
        },
      ),
    ),
  );
}
