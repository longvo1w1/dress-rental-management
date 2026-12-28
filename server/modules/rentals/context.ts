import type { Request } from 'express';
import type { Database } from '../../db.js';
import type { Core, Authority } from '../../shared/core-contract.js';
import { activeBranch } from '../../shared/business-context.js';
import { rentalStore } from '../../infrastructure/mongodb/rentals.js';
import { fail } from '../../security.js';
import type { ClientSession } from 'mongodb';
export function ensure(ok: unknown, msg = 'Thao tác không hợp lệ'): asserts ok {
  if (!ok) fail(409, 'RENTAL_CONFLICT', msg);
}
export function storeFor(db: Database, core: Core) {
  const store = rentalStore(db);
  const branch = (req: Request) => {
    const a = core.context(req);
    return activeBranch(db, a.user, a.activeBranch);
  };
  function change<T>(
    req: Request,
    permission: string,
    action: string,
    fn: (s: ClientSession, branchId: string, auth: Authority) => Promise<T & { _id: string }>,
  ) {
    return core.mutate(req, permission, async (s, auth) => {
      const b = await activeBranch(db, auth.user, core.context(req).activeBranch, s);
      const row = await fn(s, b, auth);
      await core.record(
        req,
        s,
        auth.user,
        action,
        'rentals',
        row._id,
        null,
        {
          action,
          ...('pricing' in row && row.pricing
            ? {
                amount: 'amount' in row ? row.amount : undefined,
                pricing: row.pricing,reconciliation:'reconciliation' in row?row.reconciliation:undefined,
                tracking: 'tracking' in row ? row.tracking : undefined,
                feePaid: 'feePaid' in row ? row.feePaid : undefined,
              }
            : {}),
          ...('revision' in row ? { revision: row.revision } : {}),
        },
        [b],
      );
      return row;
    });
  }
  return { ...store, change, branch };
}
