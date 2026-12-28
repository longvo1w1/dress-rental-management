import { registerPricing } from '../pricing/service.js';
import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  inspectionResults,
  pendingDamage,
  isGarment,
  dispatch,
  method,
  note,
  policy,
  reservation,
  today,
  type Rental,
} from '../../../shared/rentals.js';
import { customerInput } from '../../../shared/business.js';
import { createCustomer } from '../customers/customers.js';
import { businessStore } from '../../shared/database/customers-store.js';
import { ensure, storeFor } from './context.js';
function workFor(o: Pick<Rental, 'lines' | 'wash' | 'alteration'>) {
  return o.lines.flatMap((p) =>
    (isGarment(p)
      ? [o.wash && 'Giặt: ' + o.wash, o.alteration && 'Sửa: ' + o.alteration]
      : ['Chuẩn bị phụ kiện']
    )
      .filter(Boolean)
      .map((label, i) => ({ id: p._id + '-' + i, item: p._id, label })),
  );
}
export function registerOrders(app: Express, db: Database, core: Core) {
  registerPricing(app, db, core);
  const { orders, products, photos, ledger, change, branch, busy } = storeFor(db, core);
  app.get('/api/rentals', core.guard('rentals.view'), async (req, res) => {
    const branchId = await branch(req);
    const list = await orders.find({ branchId }).sort({ start: -1 }).toArray();
    const ids = [
      ...new Set(list.flatMap((o) => o.lines.flatMap((p) => [p._id, p.modelId ?? p._id]))),
    ];
    const catalog = await products
      .find({ branchId, _id: { $in: ids } }, { projection: { images: 1 } })
      .toArray();
    const images = new Map(catalog.map((p) => [p._id, p.images]));
    for (const order of list)
      for (const line of order.lines)
        line.images = images.get(line._id)?.length
          ? images.get(line._id)!
          : (images.get(line.modelId ?? '') ?? []);
    for (const o of list) if (!o.prepared && !o.work) o.work = workFor(o);
    res.json(list);
  });
  app.post('/api/rentals', async (req, res) =>
    res.json(
      await change(req, 'rentals.create', 'RESERVE', async (session, branchId, auth) => {
        const { id, ...a } = reservation.parse(req.body);
        if (a.region !== 'LOCAL') a.start = dispatch(a.wear, a.region);
        ensure(
          a.start >= today() && a.start <= a.wear && a.wear <= a.due,
          'Kiểm tra ngày giao, mặc và trả.',
        );
        const lines = await products
          .find({ branchId, _id: { $in: a.items }, condition: 'Sẵn sàng' }, { session })
          .toArray();
        ensure(lines.length === a.items.length, 'Sản phẩm chưa sẵn sàng');
        for (const line of lines) {
          delete line.cost;
          delete line.history;
        }
        const garments = lines.filter(isGarment);
        ensure(
          garments.length === 1,
          'Chọn một trang phục chính hoặc một bộ, có thể kèm giày, túi và phụ kiện.',
        );
        const amount = lines.reduce((n, p) => n + p.price, 0);
        ensure(
          req.body.paid === true && req.body.total === amount,
          'Kiểm tra giá và xác nhận đã thu đủ tiền thuê',
        );
        const work = workFor({ ...a, lines });
        const rule = policy(garments[0], a.region);
        ensure(rule, 'Giá 300.000đ đang chờ chính sách');
        const unavailable = await busy(branchId, a.start, a.due, session);
        ensure(
          !a.items.some((k) => unavailable.includes(k)),
          'Đã có đơn giữ sản phẩm trong thời gian này',
        );
        const input = customerInput.parse({ fullName: a.fullName, phone: a.phone, branchId });
        ensure(input.phone, 'Nhập số điện thoại');
        const matches = await businessStore(db)
          .customers.find(
            { branchId, normalizedPhone: input.phone, status: { $ne: 'MERGED' } },
            { session },
          )
          .toArray();
        const selectedId = z.uuid().optional().parse(req.body.customerId);
        const existing = selectedId ? matches.find((c) => c._id === selectedId) : matches[0];
        ensure(!selectedId || existing, 'Mã khách không khớp số điện thoại hoặc chi nhánh');
        ensure(
          selectedId || matches.length < 2,
          'Số điện thoại có nhiều khách. Chọn đúng mã khách.',
        );
        ensure(!existing || existing.status === 'ACTIVE', 'Kiểm tra trạng thái khách hàng');
        if (!existing)
          ensure(auth.permissions.includes('customers.create'), 'Cần quyền tạo khách hàng');
        const customer = existing ?? (await createCustomer(db, core, req, session, auth, input));
        const row: Rental = {
          ...a,
          _id: id,
          customerId: customer._id,
          fullName: customer.fullName,
          phone: input.phone,
          branchId,
          lines,
          prepared: work.length === 0,
          work,
          state: 'reserved',
          amount: lines.reduce((n, p) => n + p.price, 0),
          ...rule,
        };
        await orders.insertOne(row, { session });
        await ledger.insertOne(
          {
            _id: randomUUID(),
            branchId,
            kind: 'rent',
            order: id,
            amount: row.amount,
            method: a.method,
            day: today(),
          },
          { session },
        );
        return row;
      }),
    ),
  );
  for (const action of ['prepare', 'handover', 'inspect', 'resolve', 'refund'] as const) {
    app.post('/api/rentals/:id/' + action, async (req, res) =>
      res.json(
        await change(
          req,
          'rentals.' + (action === 'resolve' ? 'refund' : action),
          action.toUpperCase(),
          async (session, branchId, auth) => {
            const _id = z.uuid().parse(req.params.id);
            const o = await orders.findOne({ _id, branchId }, { session });
            ensure(o, 'Không tìm thấy đơn');
            const pay = async (kind: 'refund' | 'deposit') =>
              ledger.insertOne(
                {
                  _id: randomUUID(),
                  branchId,
                  order: _id,
                  kind,
                  method: method.parse(req.body.method),
                  amount: o.deposit,
                  day: today(),
                },
                { session },
              );
            if (action === 'prepare') {
              ensure(o.state === 'reserved' && !o.prepared);
              o.work ??= workFor(o);
              const task = o.work.find((t) => t.id === req.body.task);
              ensure(task && !task.doneAt, 'Chọn một việc chưa xong');
              if (req.body.start === true) {
                ensure(!task.startedAt, 'Đã bắt đầu công việc');
                task.startedAt = new Date().toISOString();
                task.startedBy = auth.user.fullName;
              } else {
                task.doneBy = auth.user.fullName;
                task.doneAt = new Date().toISOString();
              }
              o.prepared = o.work.every((t) => t.doneAt);
            } else if (action === 'resolve') {
              ensure((o.state === 'returned' || o.state === 'closed') && pendingDamage(o));
              o.resolution = z.string().trim().min(1).max(1000).parse(req.body.note);
              o.resolvedAt = new Date().toISOString();
              o.resolvedBy = auth.user.fullName;
            } else if (action === 'refund') {
              ensure(
                o.state === 'returned' &&
                  o.deposit > 0 &&
                  !pendingDamage(o) &&
                  o.items.every((i) => o.results?.[i]) &&
                  (await ledger.findOne(
                    { order: _id, kind: 'deposit', amount: o.deposit },
                    { session },
                  )),
              );
              await pay('refund');
              o.state = 'closed';
            } else {
              const results = z.record(z.uuid(), z.string()).parse(req.body.results);
              ensure(
                Object.keys(results).length === o.items.length && o.items.every((k) => results[k]),
                'Kiểm tra từng món',
              );
              if (action === 'handover') {
                ensure(
                  o.state === 'reserved' && o.prepared && today() === o.start,
                  'Kiểm tra ngày giao và công việc chuẩn bị',
                );
                ensure(
                  o.items.every((k) => results[k] === 'OK') &&
                    (await products.countDocuments(
                      { _id: { $in: o.items }, branchId, condition: 'Sẵn sàng' },
                      { session },
                    )) === o.items.length,
                );
                ensure(
                  !(await orders.findOne(
                    { branchId, items: { $in: o.items }, state: 'out' },
                    { session },
                  )),
                  'Sản phẩm chưa được trả',
                );
                ensure(
                  await ledger.findOne({ order: _id, kind: 'rent', amount: o.amount }, { session }),
                );
                if (o.identity)
                  ensure(
                    (await photos.countDocuments(
                      { subject: _id, kind: { $in: ['front', 'back'] } },
                      { session },
                    )) === 2,
                    'Cần đủ hai mặt CCCD',
                  );
                if (o.deposit) await pay('deposit');
                if (o.region !== 'LOCAL') {
                  if (req.body.address !== undefined) o.address = note.parse(req.body.address);
                  if (req.body.shippingNote !== undefined)
                    o.shippingNote = note.parse(req.body.shippingNote);
                }
                o.deliveredAt = new Date().toISOString();
                o.deliveredBy = auth.user.fullName;
                o.state = 'out';
                o.handover = note.parse(req.body.note);
              } else {
                ensure(o.state === 'out');
                o.receivedAt = new Date().toISOString();
                o.receivedBy = auth.user.fullName;
                o.results = results;
                o.inspection = note.parse(req.body.note);
                for (const k of o.items)
                  await products.updateOne(
                    { _id: k, branchId },
                    {
                      $set: { condition: z.enum(inspectionResults).parse(results[k]) },
                      $push: {
                        history: {
                          at: o.receivedAt,
                          condition: results[k],
                          by: auth.user.fullName,
                        },
                      },
                    },
                    { session },
                  );
                o.state = o.deposit ? 'returned' : 'closed';
              }
            }
            await orders.replaceOne({ _id, branchId }, o, { session });
            return o;
          },
        ),
      ),
    );
  }
}
