import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import type { ClientSession } from 'mongodb';
import type { Express } from 'express';
import { z } from 'zod';
import { ensure, storeFor } from '../rentals/context.js';
import { rentalStore } from '../../infrastructure/mongodb/rentals.js';
import {
  type Rental,
  type Movement,
  pendingDamage,
  method,
  today,
  money,
} from '../../../shared/rentals.js';
import { eventQuote, settlement } from '../../../shared/pricing/settlement.js';
import { dateAt, pickupBasis } from '../../../shared/pricing/duration.js';
import { digest } from './service.js';
export function returnStamp(o: Rental, value: unknown, permissions: string[]) {
  if (value === undefined || value === '') return new Date().toISOString();
  ensure(
    permissions.includes('pricing_policies.reconcile') && o.pricing && o.deliveredAt,
    'Cần quyền đối soát để điều chỉnh giờ trả',
  );
  const stamp = z.iso.datetime().parse(value);
  ensure(
    Date.parse(stamp) <= Date.now() &&
      Date.parse(stamp) >= Date.parse(o.deliveredAt) &&
      Object.values(o.tracking ?? {}).every(
        (t) => !t.actualReturnAt || Date.parse(t.actualReturnAt) <= Date.parse(stamp),
      ),
    'Giờ trả phải sau khi giao, không trước lần trả trước và không ở tương lai',
  );
  return stamp;
}
export async function preview(
  db: Database,
  o: Rental,
  ids: string[],
  handover: boolean,
  day: string,
  session?: ClientSession,
  stamp = new Date().toISOString(),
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
    o.evening && o.receive
      ? pickupBasis(
          o.start,
          o.receive,
          o.pricing.policy.eveningTime,
          handover ? stamp : o.deliveredAt!,
        )
      : o.start,
    o.due,
    pickup,
    handover ? undefined : day,
    o.region === 'LOCAL',
    o.tracking,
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
    ensure(
      day <= (o.evening ? o.receive! : o.start) && o.prepared,
      'Kiểm tra lịch và việc chuẩn bị',
    );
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
  ensure(amount <= balance && body.balance === balance, 'Số dư đã thay đổi, kiểm tra lại');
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
  app.get('/api/rentals/pending-fees', core.guard('pricing_policies.reconcile'), async (req, res) =>
    res.json(
      await orders
        .find({ branchId: await branch(req), 'pendingFees.0': { $exists: true } })
        .toArray(),
    ),
  );
  app.post('/api/rentals/:id/reconcile', async (req, res) =>
    res.json(
      await change(
        req,
        'pricing_policies.reconcile',
        'RECONCILE',
        async (session, branchId, auth) => {
          const input = z
            .object({
              item: z.uuid(),
              reason: z.string().trim().min(1).max(500),
              amount: z.number().int().min(0).max(1e9),
              expected: z.array(z.string()),
            })
            .parse(req.body);
          const o = await orders.findOne(
            { branchId, _id: z.uuid().parse(req.params.id) },
            { session },
          );
          ensure(
            o?.pricing &&
              o.pendingFees?.length &&
              JSON.stringify(input.expected) === JSON.stringify(o.pendingFees),
            'Danh sách đã thay đổi',
          );
          const line = o.tracking?.[input.item];
          const marked = Object.values(o.tracking ?? {}).filter((t) => t.pending?.length);
          ensure(
            line?.actualReturnAt &&
              !line.lateFee &&
              (line.pending?.length || (!marked.length && !o.reconciliation?.length)),
            'Khoản phí đã đối soát',
          );
          o.reconciliation ??= [];
          o.reconciliation.push({
            at: new Date().toISOString(),
            by: auth.user.fullName,
            reason: input.reason,
            amount: input.amount,
            items: [line.id],
            issues: line.pending?.length ? line.pending : o.pendingFees,
          });
          line.lateFee = input.amount;
          line.pending = [];
          o.pendingFees = [...new Set(marked.flatMap((t) => t.pending ?? []))];
          if (
            !o.pendingFees.length &&
            !o.deposit &&
            o.state === 'returned' &&
            !pendingDamage(o) &&
            !settlement(o).balance
          )
            o.state = 'closed';
          await orders.replaceOne({ _id: o._id, branchId }, o, { session });
          return o;
        },
      ),
    ),
  );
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
            h
              ? today()
              : dateAt(returnStamp(o, req.body.actualReturnAt, core.context(req).permissions)),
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
          if (
            !o.pendingFees?.length &&
            !o.deposit &&
            o.state === 'returned' &&
            !pendingDamage(o) &&
            !settlement(o).balance
          )
            o.state = 'closed';
          await orders.replaceOne({ _id: o._id, branchId }, o, { session });
          return o;
        },
      ),
    ),
  );
}
