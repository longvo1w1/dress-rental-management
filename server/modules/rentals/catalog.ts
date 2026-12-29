import { classify, rentalGroup } from '../../../shared/pricing/types.js';
import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { categoryRoutes } from './categories.js';
import { conditions, date, product, note, type Product } from '../../../shared/rentals.js';
import { storeFor, ensure } from './context.js';
export function catalog(app: Express, db: Database, core: Core) {
  const categories = categoryRoutes(app, db, core);
  const { products, orders, change, branch, busy } = storeFor(db, core);
  app.get('/api/wardrobe', core.guard('rentals.view'), async (req, res) => {
    const branchId = await branch(req);
    const filter = req.query.start ? { branchId, condition: 'Sẵn sàng' as const } : { branchId };
    // Resolve shared photos only from products eligible for this view.
    const all = await products.find(filter).sort({ code: 1 }).toArray();
    for (const p of all) p.pricingType = rentalGroup(p);
    const byId = new Map(all.map((p) => [p._id, p]));
    if (!core.context(req).permissions.includes('rentals.catalog'))
      for (const p of all) delete p.cost;
    for (const p of all)
      if (!p.images.length && p.modelId && p.modelId !== p._id) {
        const first = byId.get(p.modelId);
        if (first?.images.length) Object.assign(p, { modelImages: first.images });
      }
    if (!req.query.start) return res.json(all);
    const start = date.parse(req.query.start),
      due = date.parse(req.query.due);
    ensure(start <= due);
    const unavailable = await busy(branchId, start, due);
    res.json(all.filter((p) => !unavailable.includes(p._id)));
  });
  app.post('/api/wardrobe', async (req, res) =>
    res.json(
      await change(req, 'rentals.catalog', 'CREATE', async (session, branchId) => {
        const _id = z.uuid().optional().parse(req.body.id) ?? randomUUID();
        const values = product.parse({
          ...req.body,
          code:
            z.string().optional().parse(req.body.code)?.trim() ||
            'SP-' + _id.slice(0, 8).toUpperCase(),
        });
        values.pricingType ??= classify(values.category);
        const previous = await products.findOne({ _id, branchId }, { session });
        if (previous) {
          ensure(
            Object.entries(values).every(
              ([key, value]) => previous[key as keyof Product] === value,
            ),
            'Mã yêu cầu đã sử dụng',
          );
          return previous;
        }
        const category = (await categories(branchId, session)).find(
          (c) => c.name === values.category && c.active,
        );
        ensure(category, 'Danh mục đã ngừng sử dụng');
        const quantity = z.number().int().min(1).max(100).default(1);
        const variants = z
          .array(z.object({ size: note, color: note, quantity }))
          .max(50)
          .default([])
          .parse(req.body.variants);
        const rows: Product[] = [];
        for (const variant of [
          { size: values.size, color: values.color, quantity: quantity.parse(req.body.quantity) },
          ...variants,
        ]) {
          for (let i = 0; i < variant.quantity; i++) {
            ensure(rows.length < 100, 'Tối đa 100 chiếc mỗi lần tạo');
            const code = rows.length
              ? values.code + '-' + String(rows.length + 1).padStart(2, '0')
              : values.code;
            ensure(code.length <= 60, 'Mã quá dài');
            rows.push({
              ...values,
              code,
              size: variant.size,
              color: variant.color,
              main: category.main,
              modelId: _id,
              _id: rows.length ? randomUUID() : _id,
              branchId,
              images: [],
            });
          }
        }
        await products.insertMany(rows, { session });
        return rows[0];
      }),
    ),
  );
  app.patch('/api/wardrobe/:id', async (req, res) =>
    res.json(
      await change(req, 'rentals.catalog', 'UPDATE', async (session, branchId) => {
        const _id = z.uuid().parse(req.params.id);
        const row = await products.findOne({ _id, branchId }, { session });
        ensure(row);
        const before = row.condition;
        if (req.body.cover) {
          ensure(row.images.includes(req.body.cover));
          row.images = [req.body.cover, ...row.images.filter((id) => id !== req.body.cover)];
        } else if (req.body.images) {
          const images = z.array(z.uuid()).parse(req.body.images);
          ensure(
            images.length === row.images.length &&
              new Set(images).size === images.length &&
              images.every((id) => row.images.includes(id)),
            'Danh sách ảnh đã thay đổi. Vui lòng tải lại.',
          );
          row.images = images;
        } else if (req.body.product) {
          const fields = product.parse(req.body.product);
          const category = (await categories(branchId, session)).find(
            (c) => c.name === fields.category && (c.active || row.category === fields.category),
          );
          ensure(category, 'Danh mục không hợp lệ');
          if (fields.category !== row.category)
            ensure(
              !(await orders.findOne(
                { branchId, items: _id, state: { $in: ['out', 'reserved'] } },
                { session },
              )),
              'Đang có lịch thuê',
            );
          Object.assign(row, fields, { main: category.main });
        } else row.condition = z.enum(conditions).parse(req.body.condition);
        if (before !== row.condition) {
          ensure(
            !(await orders.findOne(
              { branchId, items: _id, state: 'out', ['results.' + _id]: { $exists: false } },
              { session },
            )),
            'Sản phẩm đang cho thuê',
          );
          if (row.condition === 'Ngừng cho thuê')
            ensure(
              !(await orders.findOne({ branchId, items: _id, state: 'reserved' }, { session })),
              'Sản phẩm đang có lịch đặt',
            );
          (row.history ??= []).push({
            condition: row.condition,
            by: core.context(req).user._id,
            at: new Date().toISOString(),
          });
        }
        await products.replaceOne({ _id, branchId }, row, { session });
        return row;
      }),
    ),
  );
}
