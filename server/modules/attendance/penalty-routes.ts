import type { Express, Request } from 'express';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base } from "../../shared/business-context.js";
import { fail } from "../../security.js";
import { attendancePenaltyPolicyInput } from "../../../shared/attendance-penalty.js";
import { penaltyStore } from "./penalty-policy.js";
export function registerPenaltyPolicy(app: Express, db: Database, core: Core) {
  const store = penaltyStore(db);
  const branch = (req: Request) => {
    const value = core.context(req).activeBranch;
    if (!value) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
    return value!;
  };
  app.get(
    '/api/attendance-penalty-policy',
    core.guard('attendance_penalty.view'),
    async (req, res) => {
      const items = await store.policies
        .find({ branchId: branch(req) })
        .sort({ version: -1 })
        .toArray();
      res.json({ current: items[0] ?? null, history: items });
    },
  );
  app.post(
    '/api/attendance-penalty-policy',
    core.guard('attendance_penalty.manage'),
    async (req, res) => {
      const data = attendancePenaltyPolicyInput.parse(req.body),
        branchId = branch(req);
      const value = await core.mutate(req, 'attendance_penalty.manage', async (session, auth) => {
        await db.db
          .collection<{ _id: string; revision: number }>('attendancePenaltyPolicyLocks')
          .updateOne({ _id: branchId }, { $inc: { revision: 1 } }, { upsert: true, session });
        const before = await store.policies
          .find({ branchId }, { session })
          .sort({ version: -1 })
          .limit(1)
          .next();
        if ((before?.version ?? 0) !== data.version)
          fail(409, 'CONCURRENT_UPDATE', 'Policy vừa thay đổi. Vui lòng tải lại.');
        const after = {
          ...base(auth.user._id),
          ...data,
          branchId,
          version: data.version + 1,
          updatedBy: auth.user._id,
        };
        await store.policies.insertOne(after, { session });
        await core.record(
          req,
          session,
          auth.user,
          before ? 'ATTENDANCE_PENALTY_POLICY_UPDATE' : 'ATTENDANCE_PENALTY_POLICY_CREATE',
          'attendancePenaltyPolicy',
          after._id,
          before,
          after,
          [branchId],
        );
        return after;
      });
      res.status(201).json(value);
    },
  );
}
