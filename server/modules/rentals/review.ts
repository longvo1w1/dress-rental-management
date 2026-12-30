import type { Express } from 'express';
import { z } from 'zod';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { today } from '../../../shared/rentals.js';
import { reviewInput, needsReview, reviewDefaults } from '../../../shared/rental-review.js';
import { businessStore } from '../../shared/database/customers-store.js';
import { customerInput } from '../../../shared/business.js';
import { createCustomer } from '../customers/customers.js';
import { ensure, storeFor } from './context.js';

export function registerReview(app: Express, db: Database, core: Core) {
  const { orders, products, change, ledger } = storeFor(db, core);
  app.post('/api/rentals/:id/excel-review', async (req, res) => {
    const a = reviewInput.parse(req.body);
    const _id = z.uuid().parse(req.params.id);
    res.json(
      await change(req, 'rentals.create', 'EXCEL_REVIEW', async (session, branchId, auth) => {
        const o = await orders.findOne({ _id, branchId }, { session });
        ensure(o && needsReview(o) && !o.pricing, 'Đơn không còn chờ kiểm tra');
        const before = reviewDefaults(o);
        ensure(before.revision === a.revision, 'Đơn đã được cập nhật. Mở lại đơn trước khi sửa.');
        const editable = o.state === 'review' || o.state === 'closed';
        if (!editable) {
          ensure(
            !a.finish &&
              a.start === o.start &&
              a.wear === o.wear &&
              a.due === o.due &&
              a.delivery === before.delivery &&
              a.items.join() === o.items.join() &&
              a.bill === before.bill,
            'Giữ nguyên lịch, món và tiền của đơn đang xử lý',
          );
        }
        if (a.finish) {
          ensure(auth.permissions.includes('rentals.inspect'), 'Cần quyền kiểm tra hàng trả');
          ensure(
            a.delivery === 'returned' &&
              a.returned &&
              a.returned <= today() &&
              a.start &&
              a.start <= a.returned &&
              a.start <= a.due,
            'Xác nhận ngày lấy, hẹn trả và ngày đã nhận lại hàng',
          );
          ensure(
            !a.wear || (a.start <= a.wear && a.wear <= a.due),
            'Ngày mặc phải nằm trong lịch thuê',
          );
          ensure(
            a.items.length && a.fullName && a.phone,
            'Bổ sung khách hàng, số điện thoại và món thuê',
          );
          ensure(
            a.bill !== null &&
              a.bill > 0 &&
              a.paid !== 'unknown' &&
              a.collateral &&
              a.collateral !== '/',
            'Kiểm tra tổng đơn, phí thuê và thông tin cọc',
          );
          ensure(a.channel !== 'Online' || a.address, 'Đơn online cần địa chỉ');
          ensure(
            !o.deposit && !o.pendingFees?.length,
            'Cần xử lý cọc và phụ phí trước khi xác nhận',
          );
        }
        if (
          a.customerId &&
          (a.finish ||
            a.customerId !== o.customerId ||
            a.phone !== (o.phone || null) ||
            a.fullName !== o.fullName)
        ) {
          const customer = await businessStore(db).customers.findOne(
            { _id: a.customerId, branchId, status: { $ne: 'MERGED' } },
            { session },
          );
          ensure(customer && customer.normalizedPhone === a.phone, 'Chọn khách khớp số điện thoại');
          a.fullName = customer.fullName;
        } else if (a.finish && !a.customerId) {
          ensure(
            auth.permissions.includes('customers.create'),
            'Chọn khách hiện có hoặc yêu cầu quyền tạo khách',
          );
          const input = customerInput.parse({ branchId, phone: a.phone, fullName: a.fullName });
          const customer = await createCustomer(db, core, req, session, auth, input);
          a.customerId = customer._id;
        }
        const lines = await products
          .find(
            { branchId, _id: { $in: a.items } },
            { session, projection: { cost: 0, history: 0, legacy: 0 } },
          )
          .toArray();
        ensure(lines.length === a.items.length, 'Có mã sản phẩm không còn trong kho chi nhánh');
        const at = new Date().toISOString(),
          by = auth.user.fullName;
        const revision = a.revision + 1;
        const reviewEdit = { ...a, revision, at, by };
        const update: Partial<typeof o> = {
          reviewEdit,
          customerId: a.customerId,
          phone: a.phone ?? '',
          fullName: a.fullName || 'Chưa xác định khách',
          address: a.address,
          channel: a.channel,
        };
        if (editable) {
          Object.assign(update, {
            fullName: a.fullName || 'Chưa xác định khách',
            phone: a.phone ?? '',
            customerId: a.customerId,
            channel: a.channel,
            region: a.region,
            address: a.address,
            start: a.start,
            wear: a.wear,
            due: a.due,
            items: a.items,
            lines: a.items.map(
              (id) => o.lines.find((x) => x._id === id) ?? lines.find((x) => x._id === id)!,
            ),
          });
          if (a.bill !== before.bill) {
            ensure(
              !(await ledger.findOne(
                { branchId, kind: 'rent', $or: [{ order: _id }, { rentalId: _id }] },
                { session },
              )),
              'Đã ghi sổ tiền thuê. Giữ nguyên số tiền trên đơn.',
            );
            update.amount = a.bill ?? 0;
          }
        }
        if (a.finish) Object.assign(update, { state: 'closed' });
        await db.db
          .collection('rentalReviewHistory')
          .insertOne(
            { order: _id, branchId, before, after: reviewEdit, userId: auth.user._id },
            { session },
          );
        ensure(
          (await orders.updateOne({ _id, branchId, state: o.state }, { $set: update }, { session }))
            .matchedCount,
        );
        return { _id, revision };
      }),
    );
  });
}
