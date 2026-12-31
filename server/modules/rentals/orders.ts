import { registerReview } from './review.js';
import { fullyPaid, registerSchedule } from './schedule.js';
import { registerEvents, preview, collect, returnStamp } from '../pricing/events.js';
import { settlement } from '../../../shared/pricing/settlement.js';
import { dateAt } from '../../../shared/pricing/duration.js';
import { registerPricing, pricing, coupons } from '../pricing/service.js';
import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  inspectionResults,
  pendingDamage,
  isGarment,
  method,
  note,
  reservation,
  createReservation,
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
  registerEvents(app, db, core);
  registerSchedule(app, db, core);
  registerReview(app, db, core);
  const { orders, products, photos, ledger, change, branch, busy } = storeFor(db, core);
  async function receiveDeposit(
    o: Rental,
    body: Record<string, unknown>,
    auth: import('../../shared/core-contract.js').Authority,
    session: import('mongodb').ClientSession,
    advance: boolean,
  ) {
    ensure(o.deposit > 0 && !o.depositReceipt && o.state === 'reserved', 'Kiểm tra cọc đã nhận');
    if (advance)
      ensure(
        o.pricing?.policy.collectAtBooking !== false &&
          !!o.pricing &&
          auth.permissions.includes('rentals.handover') &&
          body.depositAmount === o.deposit,
        'Kiểm tra quyền thu và số tiền cọc',
      );
    ensure(
      !(await ledger.findOne({ branchId: o.branchId, order: o._id, kind: 'deposit' }, { session })),
      'Đã nhận cọc',
    );
    const receipt = {
      by: auth.user.fullName,
      userId: auth.user._id,
      at: new Date().toISOString(),
      amount: o.deposit,
      method: method.parse(advance ? body.depositMethod : body.method),
      note: note.parse(body.depositNote ?? ''),
    };
    await ledger.insertOne(
      {
        _id: randomUUID(),
        branchId: o.branchId,
        order: o._id,
        kind: 'deposit',
        actor: receipt.by,
        amount: o.deposit,
        method: receipt.method,
        day: today(),
        note: receipt.note,
      },
      { session },
    );
    o.depositReceipt = receipt;
  }
  app.post('/api/rentals/:id/deposit', async (req, res) =>
    res.json(
      await change(req, 'rentals.handover', 'DEPOSIT', async (session, branchId, auth) => {
        const o = await orders.findOne(
          { _id: z.uuid().parse(req.params.id), branchId },
          { session },
        );
        ensure(o, 'Không tìm thấy đơn');
        await receiveDeposit(o, req.body, auth, session, true);
        await orders.replaceOne({ _id: o._id, branchId }, o, { session });
        return o;
      }),
    ),
  );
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
        const { id, ...a } = createReservation.parse(req.body);
        const lines = await products
          .find({ branchId, _id: { $in: a.items }, condition: 'Sẵn sàng' }, { session })
          .toArray();
        ensure(lines.length === a.items.length, 'Sản phẩm chưa sẵn sàng');
        for (const line of lines) {
          delete line.cost;
          delete line.history;
        }

        const price = await pricing(db, branchId, { ...req.body, start: a.start }, lines, session);
        a.start = price.start;
        a.receive = price.receive;
        if (price.shippingFee !== undefined) a.shippingFee = price.shippingFee;
        else delete a.shippingFee;
        ensure(
          a.start >= today() && a.start <= a.wear && a.wear <= a.due,
          'Kiểm tra ngày giao, mặc và trả',
        );
        ensure(!price.issues.length, price.issues.join(' · '));
        const rule = price.rule;

        ensure(
          req.body.paid === true &&
            req.body.total === price.total &&
            req.body.token === price.token,
          'Giá đã thay đổi. Xem báo giá mới và xác nhận lại.',
        );
        if (price.coupon)
          ensure(
            (
              await coupons(db).updateOne(
                { _id: price.coupon.id, branchId, revision: price.coupon.revision, active: true },
                { $inc: { uses: 1 } },
                { session },
              )
            ).matchedCount,
            'Mã đã thay đổi',
          );
        ensure(
          a.items.length > 0 || (!a.alteration && !a.wash),
          'Makeup lẻ không có yêu cầu sửa hoặc giặt',
        );
        ensure(!a.alterBy || a.alterBy <= a.start, 'Hạn sửa phải trước hoặc trong ngày giao');
        ensure(
          (!a.alteration && !a.wash) || lines.some(isGarment),
          'Chọn trang phục cần giặt hoặc sửa',
        );
        const work = workFor({ ...a, lines });
        await products.updateMany(
          { branchId, _id: { $in: a.items } },
          { $set: { reservationLock: id } },
          { session },
        );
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
          amount: price.total,
          pricing: {
            ...price,
            confirmedAt: new Date().toISOString(),
            confirmedBy: auth.user.fullName,
          },
          deposit: rule.deposit,
          identity: rule.identity,
        };
        if (req.body.depositNow === true) await receiveDeposit(row, req.body, auth, session, true);
        await orders.insertOne(row, { session });
        await ledger.insertOne(
          {
            _id: randomUUID(),
            branchId,
            actor: auth.user.fullName,
            kind: 'rent',
            makeupFee: price.makeupFee,
            firstWearFee: price.firstWearFee,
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
                  actor: auth.user.fullName,
                  amount: o.deposit,
                  day: today(),
                },
                { session },
              );
            if (action === 'handover' && !o.items.length && o.pricing?.makeupFee) {
              ensure(
                o.state === 'reserved' && o.start <= today(),
                'Chưa đến ngày hẹn hoặc đã hoàn tất Makeup',
              );
              ensure(await fullyPaid(db, o, session), 'Chưa ghi nhận thanh toán');
              o.state = 'closed';
              o.receivedAt = new Date().toISOString();
              o.receivedBy = auth.user.fullName;
            } else if (action === 'prepare') {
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
              if (
                o.state === 'returned' &&
                !o.pendingFees?.length &&
                !o.deposit &&
                !settlement(o).balance
              )
                o.state = 'closed';
              o.resolvedBy = auth.user.fullName;
            } else if (action === 'refund') {
              ensure(
                req.body.amount === undefined || req.body.amount === o.deposit,
                'Số tiền hoàn phải bằng tiền cọc đang giữ',
              );
              ensure(
                o.state === 'returned' &&
                  o.deposit > 0 &&
                  !o.pendingFees?.length &&
                  !settlement(o).balance &&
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
                Object.keys(results).length > 0 &&
                  Object.keys(results).every(
                    (k) => o.items.includes(k) && results[k] && !o.results?.[k],
                  ) &&
                  ((action === 'inspect' && o.pricing) || o.items.every((k) => results[k])),
                'Kiểm tra từng món',
              );
              const stamp =
                  action === 'inspect'
                    ? returnStamp(o, req.body.actualReturnAt, auth.permissions)
                    : new Date().toISOString(),
                day = dateAt(stamp);
              const event = o.pricing
                ? await preview(
                    db,
                    o,
                    Object.keys(results),
                    action === 'handover',
                    day,
                    session,
                    stamp,
                  )
                : null;
              if (event) {
                if (
                  req.body.actualReturnAt ||
                  event.amount ||
                  event.issues.length ||
                  event.conflicts.length ||
                  req.body.eventToken
                )
                  ensure(
                    event.token === req.body.eventToken,
                    'Phụ thu hoặc lịch đã thay đổi, vui lòng xem lại',
                  );
                if (action === 'handover') {
                  ensure(!event.issues.length, event.issues.join(' · '));
                  await products.updateMany(
                    { branchId, _id: { $in: o.items } },
                    { $set: { reservationLock: randomUUID() } },
                    { session },
                  );
                  o.tracking = Object.fromEntries(
                    event.lines.map((x) => [
                      x.id,
                      { ...x, actualPickupAt: stamp, inspectionStatus: 'out' },
                    ]),
                  );
                  if (event.amount)
                    await collect(
                      db,
                      o,
                      { ...req.body, amount: event.amount, balance: event.amount },
                      auth.user.fullName,
                      session,
                    );
                } else {
                  if (event.issues.length)
                    o.pendingFees = [...new Set([...(o.pendingFees ?? []), ...event.issues])];
                  for (const line of event.lines) {
                    const track = o.tracking?.[line.id];
                    ensure(track && !track.actualReturnAt);
                    Object.assign(track, {
                      ...line,
                      lateFee: line.lateFee,
                      earlyFee: track.earlyFee,
                      actualReturnAt: stamp,
                      returnedBy: auth.user.fullName,
                      inspectionStatus: 'returned',
                      inspectionNote: note.parse(req.body.note),
                      conditionAfterReturn: results[line.id],
                    });
                  }
                }
              }
              if (action === 'handover') {
                ensure(
                  o.state === 'reserved' && o.prepared && (event || day === o.start),
                  'Kiểm tra ngày giao và công việc chuẩn bị',
                );
                ensure(
                  o.items.every((k) => results[k] === 'OK') &&
                    (await products.countDocuments(
                      { _id: { $in: o.items }, branchId, condition: 'Sẵn sàng' },
                      { session },
                    )) === o.items.length,
                );
                if (!event)
                  ensure(
                    !(await orders.findOne(
                      { branchId, items: { $in: o.items }, state: 'out' },
                      { session },
                    )),
                    'Sản phẩm chưa được trả',
                  );
                ensure(await fullyPaid(db, o, session));
                if (o.identity)
                  ensure(
                    (await photos.countDocuments(
                      { subject: _id, kind: { $in: ['front', 'back'] } },
                      { session },
                    )) === 2,
                    'Cần đủ hai mặt CCCD',
                  );
                if (o.deposit && !o.depositReceipt)
                  await receiveDeposit(o, req.body, auth, session, false);
                if (o.region !== 'LOCAL') {
                  if (req.body.shippingFee !== undefined)
                    o.shippingFee = reservation.shape.shippingFee.parse(req.body.shippingFee);
                  if (req.body.carrier !== undefined) o.carrier = note.parse(req.body.carrier);
                  if (req.body.trackingCode !== undefined)
                    o.trackingCode = note.parse(req.body.trackingCode);
                  if (req.body.address !== undefined) o.address = note.parse(req.body.address);
                  if (req.body.shippingNote !== undefined)
                    o.shippingNote = note.parse(req.body.shippingNote);
                  const policy = o.pricing?.policy;
                  ensure(
                    (o.channel !== 'Online' && !policy?.addressRequired) || o.address,
                    'Nhập địa chỉ nhận',
                  );
                  ensure(!policy?.carrierRequired || o.carrier, 'Nhập đơn vị vận chuyển');
                  ensure(!policy?.trackingRequired || o.trackingCode, 'Nhập mã vận đơn');
                }
                o.deliveredAt = stamp;
                o.deliveredBy = auth.user.fullName;
                o.state = 'out';
                o.handover = note.parse(req.body.note);
              } else {
                ensure(o.state === 'out');
                o.receivedAt = stamp;
                o.receivedBy = auth.user.fullName;
                o.results = { ...o.results, ...results };
                o.inspection = note.parse(req.body.note);
                for (const k of Object.keys(results))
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
                if (o.items.every((k) => o.results?.[k]))
                  o.state =
                    pendingDamage(o) || o.deposit || settlement(o).balance || o.pendingFees?.length
                      ? 'returned'
                      : 'closed';
                else {
                  delete o.receivedAt;
                  delete o.receivedBy;
                }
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
