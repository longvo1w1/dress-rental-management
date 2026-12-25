import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { conditions, date, product } from '../../../shared/rentals.js';
import { storeFor, ensure } from './context.js';
export function catalog(app: Express, db: Database, core: Core) {
  const { products, change, branch, busy } = storeFor(db, core);
  app.get('/api/wardrobe', core.guard('rentals.view'), async (req, res) => {
    const branchId = await branch(req);
    const all = await products.find({ branchId }).sort({ code: 1 }).toArray();
    if (!req.query.start) return res.json(all);
    const start = date.parse(req.query.start),
      due = date.parse(req.query.due);
    ensure(start <= due);
    const unavailable = await busy(branchId, start, due);
    res.json(all.filter((p) => !unavailable.includes(p._id) && p.condition === 'Sẵn sàng'));
  });
  app.post('/api/wardrobe', async (req, res) =>
    res.json(
      await change(req, 'rentals.catalog', 'CREATE', async (session, branchId) => {
        const row = { ...product.parse(req.body), _id: randomUUID(), branchId, images: [] };
        await products.insertOne(row, { session });
        return row;
      }),
    ),
  );
  app.patch('/api/wardrobe/:id', async (req, res) =>
    res.json(
      await change(req, 'rentals.catalog', 'UPDATE', async (session, branchId) => {
        const _id = z.uuid().parse(req.params.id);
        const row = await products.findOne({ _id, branchId }, { session });
        ensure(row);
        if (req.body.cover) {
          ensure(row.images.includes(req.body.cover));
          row.images = [req.body.cover, ...row.images.filter((id) => id !== req.body.cover)];
        } else row.condition = z.enum(conditions).parse(req.body.condition);
        await products.replaceOne({ _id }, row, { session });
        return row;
      }),
    ),
  );
}
