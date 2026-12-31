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
      const tracked = [
        'RESERVE',
        'DEPOSIT',
        'HANDOVER',
        'INSPECT',
        'REFUND',
        'RESOLVE',
        'PREPARE',
        'RESCHEDULE',
        'EXCEL_REVIEW',
        'SURCHARGE_PAYMENT',
        'RECONCILE',
      ].includes(action);
      const snapshot = async (id: string) => {
        const o = await store.orders.findOne({ _id: id, branchId: b }, { session: s });
        if (!o) return undefined;
        return {
          state: o.state,
          start: o.start,
          due: o.due,
          wear: o.wear,
          pickupTime: o.pickupTime,
          amount: o.amount,
          deposit: o.depositReceipt?.amount,
          feePaid: o.feePaid,
          prepared: o.prepared,
          returns: Object.values(o.tracking ?? {})
            .map((t) => t.actualReturnAt)
            .filter(Boolean),
          done: o.work?.filter((t) => t.doneAt).map((t) => t.id),
          revision: o.reviewEdit?.revision,
          receivedAt: o.receivedAt,
          deliveredAt: o.deliveredAt,
          resolvedAt: o.resolvedAt,
        };
      };
      const before =
        tracked && typeof req.params.id === 'string' ? await snapshot(req.params.id) : undefined;
      const row = await fn(s, b, auth);
      if (tracked) {
        const after = await snapshot(row._id);
        if (after && (action !== 'SURCHARGE_PAYMENT' || before?.feePaid !== after.feePaid)) {
          const entry = {
            userId: auth.user._id,
            employeeCode: auth.user.employeeCode,
            username: auth.user.username,
            by: auth.user.fullName,
            at: new Date().toISOString(),
            before,
            after,
            reason:
              action === 'RESCHEDULE' && typeof req.body.reason === 'string'
                ? req.body.reason
                    .trim()
                    .slice(0, 300)
                    .replace(/(?:\d[ .-]?){9,}/g, '[ẩn]')
                : undefined,
          };
          const actions = [action];
          if (action === 'RESERVE') actions.push('RENT');
          if (action !== 'DEPOSIT' && !before?.deposit && after.deposit) actions.push('DEPOSIT');
          if (action === 'HANDOVER' && 'identity' in row && row.identity) actions.push('IDENTITY');
          if (action !== 'SURCHARGE_PAYMENT' && (after.feePaid ?? 0) > (before?.feePaid ?? 0))
            actions.push('SURCHARGE_PAYMENT');
          await store.orders.updateOne(
            { _id: row._id, branchId: b },
            { $push: { activity: { $each: actions.map((action) => ({ ...entry, action })) } } },
            { session: s },
          );
        }
      }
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
                pricing:
                  typeof row.pricing === 'object' &&
                  'policy' in row.pricing &&
                  'total' in row.pricing
                    ? { policy: row.pricing.policy, total: row.pricing.total }
                    : undefined,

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
