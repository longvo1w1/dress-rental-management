import { attendanceEvidence } from './evidence.js';
export { attendanceEvidence } from './evidence.js';
import { payrollSource } from "../payroll/payroll-source.js";
import { payrollBranch } from "../payroll/payroll-branch.js";
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";

export type AttendancePeriod = {
  _id: string;
  branchId: string;
  from: string;
  to: string;
  status: 'DRAFT' | 'MANAGER_REVIEW' | 'SUBMITTED_TO_ADMIN' | 'RETURNED' | 'FINALIZED';
  version: number;
  createdAt: Date;
  updatedAt: Date;
  submittedBy?: string;
  submittedAt?: Date;
  finalizedBy?: string;
  finalizedAt?: Date;
  reason?: string;
  snapshot?: Awaited<ReturnType<typeof attendanceEvidence>>;
};
export const attendancePeriods = (db: Database) =>
  db.db.collection<AttendancePeriod>('attendancePeriods');

// Payroll finalization and source writes share branch locks in the same transaction.
// Historical AttendancePeriod approvals are preserved, but no longer lock sources.
export function attendanceWorkflowCore(db: Database, core: Core): Core {
  return {
    ...core,
    mutate: (req, permission, fn) =>
      core.mutate(req, permission, async (session, auth) => {
        const path = req.path;
        const sourceWrite =
          /^\/api\/(attendance|attendance-adjustments|employee-schedules|shift-requests|overtime)(?:\/|$)/.test(
            path,
          );
        const payrollWrite = /^\/api\/(payroll-periods|payroll-entries)(?:\/|$)/.test(path);
        const configWrite =
          /^\/api\/(work-shifts|salary-structures)(?:\/|$)/.test(path) ||
          /^\/api\/employees\/[^/]+\/salary-profile/.test(path);
        const periodWrite = path.startsWith('/api/attendance-periods');
        if (!sourceWrite && !periodWrite && !payrollWrite && !configWrite) return fn(session, auth);
        let branchId =
          payrollWrite ||
          /^\/api\/salary-structures(?:\/|$)/.test(path) ||
          /^\/api\/employees\/[^/]+\/salary-profile/.test(path)
            ? payrollBranch(req, core)
            : core.context(req).activeBranch;
        if (!branchId) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn chi nhánh.');
        if (payrollWrite && typeof req.params.id === 'string') {
          const store = phase10Store(db);
          const entry = path.startsWith('/api/payroll-entries/')
            ? await store.payrollEntries.findOne({ _id: req.params.id }, { session })
            : null;
          const period = await store.payrollPeriods.findOne(
            { _id: entry?.periodId ?? req.params.id },
            { session },
          );
          if (period) branchId = period.branchId;
        }
        await db.db
          .collection<{ _id: string; revision: number }>('attendanceWorkflowLocks')
          .updateOne({ _id: branchId! }, { $inc: { revision: 1 } }, { upsert: true, session });
        if (sourceWrite) {
          const dates: string[] = [];
          const branches = new Set([branchId!]);
          const affectedEmployees = new Set<string>();
          if (typeof req.body?.employeeId === 'string') affectedEmployees.add(req.body.employeeId);
          for (const key of [
            'date',
            'workDate',
            'from',
            'to',
            'fromDate',
            'toDate',
            'weekStart',
            'until',
          ]) {
            if (typeof req.body?.[key] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body[key]))
              dates.push(req.body[key]);
          }
          if (path.endsWith('/copy')) dates.splice(0, dates.length, req.body.to);
          if (path.endsWith('/copy-range')) {
            const end = new Date(`${req.body.targetFrom}T00:00:00Z`);
            end.setUTCDate(
              end.getUTCDate() + (Date.parse(req.body.to) - Date.parse(req.body.from)) / 86400000,
            );
            dates.splice(0, dates.length, req.body.targetFrom, end.toISOString().slice(0, 10));
          }
          const ids = [
            req.params.id,
            req.body?.scheduleId,
            req.body?.attendanceId,
            req.body?.id,
            ...(Array.isArray(req.body?.ids) ? req.body.ids : []),
          ].filter((x): x is string => typeof x === 'string');
          for (const name of [
            'employeeSchedules',
            'employeeAttendance',
            'attendanceAdjustments',
            'shiftRequests',
            'overtimeRecords',
          ]) {
            const rows = await db.db
              .collection<{
                _id: string;
                date?: string;
                workDate?: string;
                weekStart?: string;
                attendanceId?: string;
                branchId?: string;
                employeeId?: string;
              }>(name)
              .find({ _id: { $in: ids } }, { session })
              .toArray();
            for (const row of rows) {
              if (row.branchId) branches.add(row.branchId);
              if (row.employeeId) affectedEmployees.add(row.employeeId);
              if (row.date ?? row.workDate ?? row.weekStart)
                dates.push((row.date ?? row.workDate ?? row.weekStart)!);
              if (row.attendanceId) {
                const a = await phase10Store(db).attendance.findOne(
                  { _id: row.attendanceId },
                  { session },
                );
                if (!a) fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy bản ghi chấm công.');
                dates.push(a!.date);
              }
              if (row.weekStart) {
                const end = new Date(`${row.weekStart}T00:00:00Z`);
                end.setUTCDate(end.getUTCDate() + 6);
                dates.push(end.toISOString().slice(0, 10));
              }
            }
          }
          if (req.body?.weekStart) {
            const end = new Date(`${req.body.weekStart}T00:00:00Z`);
            end.setUTCDate(end.getUTCDate() + 6);
            dates.push(end.toISOString().slice(0, 10));
          }
          dates.sort();
          for (const target of [...branches].sort()) {
            if (target !== branchId)
              await db.db
                .collection<{ _id: string; revision: number }>('attendanceWorkflowLocks')
                .updateOne({ _id: target }, { $inc: { revision: 1 } }, { upsert: true, session });
          }
          const sealed = await phase10Store(db)
            .payrollPeriods.find(
              {
                branchId: { $in: [...branches] },
                status: { $in: ['FINALIZED', 'PAID', 'LOCKED'] },
                ...(dates.length ? { from: { $lte: dates.at(-1)! }, to: { $gte: dates[0] } } : {}),
              },
              { session },
            )
            .toArray();
          const sealedEntry = await phase10Store(db).payrollEntries.findOne(
            {
              periodId: { $in: sealed.map((p) => p._id) },
              ...(affectedEmployees.size ? { employeeId: { $in: [...affectedEmployees] } } : {}),
            },
            { session },
          );
          if (sealedEntry && !path.endsWith('/payroll-review'))
            fail(
              409,
              'ATTENDANCE_LOCKED_BY_PAYROLL',
              'Dữ liệu nguồn thuộc kỳ lương đã chốt. Dùng luồng điều chỉnh lương để xử lý.',
            );
          const mutable = await phase10Store(db)
            .payrollPeriods.find(
              {
                branchId: { $in: [...branches] },
                status: { $in: ['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'] },
                ...(dates.length ? { from: { $lte: dates.at(-1)! }, to: { $gte: dates[0] } } : {}),
              },
              { session },
            )
            .toArray();
          // Compare the existing source contract under the same branch lock/session.
          // Unknown employee mapping retains conservative invalidation.
          const before = new Map<string, string>();
          if (affectedEmployees.size) {
            for (const period of mutable) {
              const source = await payrollSource(db, period, session);
              if (!source.source.errors.length) before.set(period._id, source.fingerprint);
            }
          }
          const result = await fn(session, auth);
          const periodIds: string[] = [];
          for (const period of mutable) {
            const previous = before.get(period._id);
            if (!previous) {
              periodIds.push(period._id);
              continue;
            }
            const after = await payrollSource(db, period, session);
            if (after.source.errors.length || previous !== after.fingerprint)
              periodIds.push(period._id);
          }
          if (periodIds.length) {
            await phase10Store(db).payrollPeriods.updateMany(
              { _id: { $in: periodIds } },
              {
                $set: {
                  status: 'DRAFT',
                  sourceFingerprint: null,
                  approvedBy: null,
                  approvedAt: null,
                  managerId: null,
                  managerApprovedAt: null,
                  updatedAt: new Date(),
                },
                $inc: { version: 1 },
              },
              { session },
            );
            await phase10Store(db).payrollEntries.updateMany(
              { periodId: { $in: periodIds } },
              { $set: { status: 'DRAFT', updatedAt: new Date() }, $inc: { version: 1 } },
              { session },
            );
          }
          return result;
        }
        return fn(session, auth);
      }),
  };
}



export function registerAttendancePeriods(app: Express, db: Database, core: Core) {
  const collection = attendancePeriods(db);
  const branch = (req: Parameters<Core['context']>[0]) => {
    const value = core.context(req).activeBranch;
    if (!value) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn chi nhánh.');
    return value!;
  };
  app.get('/api/attendance-periods', core.guard('attendance.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req);
    const items = await collection.find({ branchId }).sort({ from: -1 }).toArray();
    const canManage = auth.permissions.includes('payroll.review');
    const branchRow = await db.branches.findOne({ _id: branchId });
    res.json({
      items: canManage
        ? await Promise.all(
            items.map(async (row) => {
              const { snapshot, ...item } = row;
              const evidence =
                snapshot ?? (await attendanceEvidence(db, branchId, row.from, row.to));
              const sender = row.submittedBy
                ? await db.users.findOne({ _id: row.submittedBy }, { projection: { fullName: 1 } })
                : null;
              return {
                ...item,
                branchName: branchRow?.name ?? branchId,
                submittedByName: sender?.fullName,
                employeeCount: evidence.employeeCount,
                exceptionCount: evidence.exceptionCount,
              };
            }),
          )
        : items.map((x) => ({ _id: x._id, from: x.from, to: x.to, status: x.status })),
    });
  });
  app.get('/api/attendance-periods/:id', core.guard('attendance.view'), async (req, res) => {
    const row = await collection.findOne({
      _id: z.uuid().parse(req.params.id),
      branchId: branch(req),
    });
    if (!row) fail(404, 'NOT_FOUND', 'Không tìm thấy bảng công.');
    if (!core.context(req).permissions.includes('payroll.review')) {
      const source =
        row!.snapshot ?? (await attendanceEvidence(db, row!.branchId, row!.from, row!.to));
      return res.json({
        period: { _id: row!._id, from: row!.from, to: row!.to, status: row!.status },
        attendance: source.attendance.filter((x) => x.employeeId === core.context(req).user._id),
      });
    }
    res.json({
      period: row,
      evidence: row!.snapshot ?? (await attendanceEvidence(db, row!.branchId, row!.from, row!.to)),
    });
  });
  app.post('/api/attendance-periods', core.guard('payroll.review'), async (req, res) => {
    const data = z.object({ from: z.iso.date(), to: z.iso.date() }).strict().parse(req.body);
    if (data.from > data.to || (Date.parse(data.to) - Date.parse(data.from)) / 86400000 > 6)
      fail(400, 'INVALID_PERIOD', 'Bảng công tối đa 7 ngày.');
    const branchId = branch(req);
    const result = await core.mutate(req, 'payroll.review', async (session, auth) => {
      if (
        await collection.findOne(
          { branchId, from: { $lte: data.to }, to: { $gte: data.from } },
          { session },
        )
      )
        fail(409, 'OVERLAPPING_PERIOD', 'Kỳ công bị trùng.');
      const row: AttendancePeriod = {
        _id: randomUUID(),
        branchId,
        ...data,
        status: 'DRAFT',
        version: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      await collection.insertOne(row, { session });
      await core.record(
        req,
        session,
        auth.user,
        'ATTENDANCE_PERIOD_CREATED',
        'attendance',
        row._id,
        null,
        row,
        [branchId],
      );
      return row;
    });
    res.status(201).json(result);
  });
  app.post('/api/attendance-periods/:id/:action', core.guard('payroll.review'), async () => {
    fail(
      410,
      'ATTENDANCE_WORKFLOW_RETIRED',
      'Không còn bước duyệt/chốt công riêng. Kiểm tra và gửi Admin tại bảng lương.',
    );
  });
}
