import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { z } from 'zod';
import { defaultCategories, type Category } from '../../../shared/rentals.js';
import { storeFor, ensure } from './context.js';
import type { ClientSession } from 'mongodb';
export function categoryRoutes(app: Express, db: Database, core: Core) {
  const { branch, change, products } = storeFor(db, core);
  const store = db.db.collection<{ _id: string; rows: Category[] }>('wardrobeCategories');
  async function list(id: string, session?: ClientSession) {
    const rows = (await store.findOne({ _id: id }, { session }))?.rows ?? defaultCategories;
    return [
      ...rows,
      ...defaultCategories.filter(
        (x) =>
          ['Nón', 'Trang sức'].includes(x._id) &&
          !rows.some((r) => r._id === x._id || r.name === x.name),
      ),
    ];
  }
  app.get('/api/wardrobe/categories', core.guard('rentals.view'), async (req, res) =>
    res.json(await list(await branch(req))),
  );
  app.post('/api/wardrobe/categories', async (req, res) =>
    res.json(
      await change(req, 'settings.update', 'CATEGORY', async (session, branchId) => {
        const rows = await list(branchId, session);
        const input = z
          .object({
            _id: z.string().optional(),
            name: z.string().trim().min(1).max(70),
            main: z.boolean(),
            active: z.boolean(),
          })
          .parse(req.body);
        const old = rows.find((c) => c._id === input._id);
        ensure(!input._id || old);
        ensure(
          !rows.some(
            (c) => c._id !== input._id && c.name.toLowerCase() === input.name.toLowerCase(),
          ),
          'Tên danh mục đã tồn tại',
        );
        const row = { ...input, _id: old?._id ?? randomUUID() };
        if (old) {
          if (old.main !== row.main)
            ensure(
              !(await products.findOne({ branchId, category: old.name }, { session })),
              'Không đổi nhóm khi đã có sản phẩm',
            );
          await products.updateMany(
            { branchId, category: old.name },
            { $set: { category: row.name, main: row.main } },
            { session },
          );
        }
        await store.updateOne(
          { _id: branchId },
          { $set: { rows: [...rows.filter((x) => x._id !== row._id), row] } },
          { upsert: true, session },
        );
        return row;
      }),
    ),
  );
  return list;
}
