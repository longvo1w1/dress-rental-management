import type { Express } from 'express';
import type { Database } from '../../db.js';
import type { Core } from '../../shared/core-contract.js';
import { z } from 'zod';
import { method, money, today } from '../../../shared/rentals.js';
import { storeFor } from '../rentals/context.js';
export function registerLedger(app: Express, db: Database, core: Core) {
  const { ledger, branch, change } = storeFor(db, core);
  app.get('/api/rental-ledger', core.guard('finance.view'), async (req, res) =>
    res.json(
      await ledger
        .find({ branchId: await branch(req) })
        .sort({ day: -1 })
        .toArray(),
    ),
  );
  app.post('/api/rental-ledger', async (req, res) => {
    const a = z
      .object({
        _id: z.uuid(),
        amount: money,
        kind: z.enum(['income', 'expense']),
        note: z.string().trim().min(1).max(500),
        method,
      })
      .parse(req.body);
    res.json(
      await change(req, 'finance.create_' + a.kind, 'CASH', async (session, branchId) => {
        const row = { ...a, branchId, day: today() };
        await ledger.insertOne(row, { session });
        return row;
      }),
    );
  });
}
