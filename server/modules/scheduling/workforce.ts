import { scheduleInterval } from "../attendance/schedule-interval.js";
import { enrichReviewEvidence } from "../attendance/attendance-review-evidence.js";
import { recalculateScheduleDependencies } from "../attendance/schedule-recalculation.js";
import { lockEmployeeTime } from "../attendance/employee-time-lock.js";
import { generateScheduleTasks, syncScheduleTasks } from "../internal-tasks/internal-task-service.js";
import type { Express, Request } from 'express';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base } from "../../shared/business-context.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { detectPayrollIssues } from "../payroll/issues.js";
import { payrollValidation } from "../payroll/payroll-source.js";
import { payrollPeriodType } from "../payroll/payroll-routing.js";
import { payrollBranch } from "../payroll/payroll-branch.js";
const id = z.uuid(),
  day = z.iso.date(),
  clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  branch = (r: Request, c: Core) => {
    const x = c.context(r).activeBranch;
    if (!x) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
    return x!;
  },
  input = z
    .object({
      employeeId: id,
      date: day,
      startTime: clock,
      endTime: clock,
      breakMinutes: z.number().int().min(0).max(960).default(0),
      assignment: z.string().trim().min(2).max(200),
      area: z.string().max(100).default(''),
      role: z.string().max(100).default(''),
      notes: z.string().max(2000).default(''),
    })
    .strict();
async function interval(
  db: Database,
  branchId: string,
  date: string,
  startTime: string,
  endTime: string,
) {
  const b = await db.branches.findOne({ _id: branchId });
  if (!b) fail(404, 'BRANCH_NOT_FOUND', 'Không tìm thấy cơ sở.');
  return scheduleInterval(date, startTime, endTime, b!.timezone);
}
export async function protectEmployee(
  db: Database,
  employeeId: string,
  start: Date,
  end: Date,
  session: ClientSession,
  excludeId?: string,
) {
  await lockEmployeeTime(db, employeeId, session);
  const conflict = await phase10Store(db).schedules.findOne(
    {
      _id: { $ne: excludeId ?? '' },
      employeeId,
      status: { $ne: 'CANCELLED' },
      startTime: { $lt: end },
      endTime: { $gt: start },
    },
    { session },
  );
  if (conflict) {
    const timezone =
      (await db.branches.findOne({ _id: conflict.branchId }, { session }))?.timezone ??
      'Asia/Ho_Chi_Minh';
    const overlapStart = new Date(Math.max(start.getTime(), conflict.startTime.getTime())),
      overlapEnd = new Date(Math.min(end.getTime(), conflict.endTime.getTime())),
      hm = (value: Date) =>
        value.toLocaleTimeString('vi-VN', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
    fail(
      409,
      'SCHEDULE_CONFLICT',
      `Nhân viên đã có ca ${hm(conflict.startTime)} - ${hm(conflict.endTime)}. Ca mới bị trùng từ ${hm(overlapStart)} - ${hm(overlapEnd)}.`,
    );
  }
  const leave = await db.db
    .collection<{ from: Date; to: Date; status: string }>('leaveRequests')
    .findOne(
      { employeeId, status: 'APPROVED', from: { $lt: end }, to: { $gt: start } },
      { session },
    );
  if (leave) fail(409, 'LEAVE_CONFLICT', 'Ca làm bị trùng lịch nghỉ phép đã được duyệt.');
  const store = phase10Store(db);
  const attendance = await store.attendance.findOne(
    {
      employeeId,
      scheduleId: { $ne: excludeId ?? '' },
      checkInAt: { $ne: null, $lt: end },
      checkOutAt: { $gt: start },
    },
    { session },
  );
  if (attendance) fail(409, 'ATTENDANCE_TIME_CONFLICT', 'Ca làm trùng khoảng chấm công hiện có.');
  const overtime = await store.overtime.findOne(
    { employeeId, status: 'APPROVED', startTime: { $lt: end }, endTime: { $gt: start } },
    { session },
  );
  if (overtime) fail(409, 'OVERTIME_TIME_CONFLICT', 'Ca làm trùng tăng ca đã duyệt.');
}

export async function employeeDateAvailability(
  db: Database,
  branchId: string,
  employeeId: string,
  date: string,
  session?: ClientSession,
) {
  const schedules = await phase10Store(db)
    .schedules.find({ branchId, employeeId, date, status: { $ne: 'CANCELLED' } }, { session })
    .sort({ startTime: 1 })
    .toArray();
  return {
    date,
    available: true,
    code: null,
    occupied: schedules.map((s) => ({
      scheduleId: s._id,
      startTime: s.startTime,
      endTime: s.endTime,
    })),
  };
}
export function registerWorkforceAdvanced(app: Express, db: Database, core: Core) {
  const s = phase10Store(db);
  app.post('/api/employee-schedules/quick', core.guard('schedules.manage'), async (req, res) => {
    const data = input.parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'schedules.manage', async (session, auth) => {
        if (
          !(await db.users.findOne(
            {
              _id: data.employeeId,
              status: 'ACTIVE',
              $or: [{ allBranches: true }, { branchIds: branchId }],
            },
            { session },
          ))
        )
          fail(404, 'EMPLOYEE_NOT_FOUND', 'Nhân viên không hợp lệ.');
        const { start, end } = await interval(
          db,
          branchId,
          data.date,
          data.startTime,
          data.endTime,
        );
        if ((end.getTime() - start.getTime()) / 3600000 > 16)
          fail(409, 'SHIFT_HOURS_EXCEEDED', 'Ca làm vượt giới hạn 16 giờ.');
        if (data.breakMinutes > (end.getTime() - start.getTime()) / 60000)
          fail(400, 'INVALID_BREAK', 'Break không lương vượt thời lượng ca.');
        await protectEmployee(db, data.employeeId, start, end, session);
        const x = {
          ...base(auth.user._id),
          branchId,
          employeeId: data.employeeId,
          date: data.date,
          shiftId: 'CUSTOM',
          breakMinutes: data.breakMinutes,
          startTime: start,
          endTime: end,
          assignment: [data.role, data.area, data.assignment].filter(Boolean).join(' · '),
          status: 'SCHEDULED' as const,
          notes: data.notes,
        };
        await s.schedules.insertOne(x, { session });
        await generateScheduleTasks(db, x, session);
        await core.record(req, session, auth.user, 'QUICK_CREATE', 'schedules', x._id, null, x, [
          branchId,
        ]);
        return x;
      });
    res.status(201).json(row);
  });
  app.patch('/api/employee-schedules/:id', core.guard('schedules.manage'), async (req, res) => {
    const data = z
        .object({
          startTime: clock,
          endTime: clock,
          breakMinutes: z.number().int().min(0).max(960).optional(),
          assignment: z.string().trim().min(2).max(200),
          notes: z.string().max(2000).default(''),
          version: z.number().int().positive(),
          requestId: z.uuid().optional(),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'schedules.manage', async (session, auth) => {
        const before = await s.schedules.findOne(
          { _id: id.parse(req.params.id), branchId },
          { session },
        );
        if (!before) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca.');
        await lockEmployeeTime(db, before!.employeeId, session);
        const { start, end } = await interval(
          db,
          branchId,
          before!.date,
          data.startTime,
          data.endTime,
        );
        await protectEmployee(db, before!.employeeId, start, end, session, before!._id);
        if (
          (data.breakMinutes ?? before!.breakMinutes ?? 0) >
          (end.getTime() - start.getTime()) / 60000
        )
          fail(400, 'INVALID_BREAK', 'Break không lương vượt thời lượng ca.');
        const unchanged =
          +before!.startTime === +start &&
          +before!.endTime === +end &&
          (data.breakMinutes ?? before!.breakMinutes ?? 0) === (before!.breakMinutes ?? 0) &&
          before!.assignment === data.assignment &&
          before!.notes === data.notes;
        if (before!.version !== data.version) {
          if (
            data.requestId &&
            unchanged &&
            (await db.audits.findOne(
              {
                entityId: before!._id,
                action: 'UPDATE',
                'after.scheduleEditRequestId': data.requestId,
                actorId: auth.user._id,
              },
              { session },
            ))
          )
            return before!;
          fail(409, 'CONCURRENT_UPDATE', 'Ca vừa được cập nhật.');
        }
        if (unchanged) return before!;
        const after = await s.schedules.findOneAndUpdate(
          { _id: before!._id, version: data.version },
          {
            $set: {
              startTime: start,
              endTime: end,
              ...(data.breakMinutes !== undefined ? { breakMinutes: data.breakMinutes } : {}),
              assignment: data.assignment,
              notes: data.notes,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'CONCURRENT_UPDATE', 'Ca vừa được cập nhật.');
        await syncScheduleTasks(db, after!, auth.user._id, session);
        const financialChange =
          +before!.startTime !== +start ||
          +before!.endTime !== +end ||
          (before!.breakMinutes ?? 0) !== (after!.breakMinutes ?? 0);
        const recalculation = financialChange
          ? await recalculateScheduleDependencies(db, after!._id, session)
          : null;
        const recalculatedPeriods = recalculation?.recalculatedPeriods ?? [];
        await core.record(
          req,
          session,
          auth.user,
          'UPDATE',
          'schedules',
          before!._id,
          before,
          {
            ...after,
            scheduleEditRequestId: data.requestId ?? null,
            financialChange,
            recalculatedPeriods,
            rawAttendancePreserved: true,
            attendanceDerivedChanges: recalculation?.changes ?? [],
          },
          [branchId],
        );
        return after!;
      });
    res.json(row);
  });
  app.delete('/api/employee-schedules/:id', core.guard('schedules.manage'), async (req, res) => {
    const branchId = branch(req, core),
      row = await core.mutate(req, 'schedules.manage', async (session, auth) => {
        const before = await s.schedules.findOne(
          { _id: id.parse(req.params.id), branchId },
          { session },
        );
        if (!before) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca.');
        if (await s.attendance.findOne({ scheduleId: before!._id }, { session }))
          fail(409, 'ATTENDANCE_EXISTS', 'Không thể xóa ca đã chấm công.');
        await s.schedules.deleteOne({ _id: before!._id }, { session });
        await syncScheduleTasks(db, before!, auth.user._id, session, true);
        await core.record(
          req,
          session,
          auth.user,
          'DELETE',
          'schedules',
          before!._id,
          before,
          null,
          [branchId],
        );
        return { deleted: true };
      });
    res.json(row);
  });
  app.post('/api/employee-schedules/copy', core.guard('schedules.manage'), async (req, res) => {
    const data = z
        .object({ from: day, to: day, employeeId: id.optional() })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      source = await s.schedules
        .find({
          branchId,
          date: data.from,
          status: { $ne: 'CANCELLED' },
          ...(data.employeeId ? { employeeId: data.employeeId } : {}),
        })
        .toArray(),
      created: string[] = [],
      conflicts: string[] = [];
    const timezone = (await db.branches.findOne({ _id: branchId }))!.timezone;
    for (const row of source) {
      const start = row.startTime.toLocaleTimeString('en-GB', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
        }),
        end = row.endTime.toLocaleTimeString('en-GB', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
        }),
        range = await interval(db, branchId, data.to, start, end);
      const result = await core.mutate(req, 'schedules.manage', async (session, auth) => {
        try {
          await protectEmployee(db, row.employeeId, range.start, range.end, session);
        } catch (error) {
          if (
            error instanceof Error &&
            'code' in error &&
            [
              'SCHEDULE_CONFLICT',
              'LEAVE_CONFLICT',
              'ATTENDANCE_TIME_CONFLICT',
              'OVERTIME_TIME_CONFLICT',
            ].includes(String(error.code))
          )
            return null;
          throw error;
        }
        const x = {
          ...base(auth.user._id),
          branchId,
          employeeId: row.employeeId,
          date: data.to,
          shiftId: row.shiftId,
          breakMinutes: row.breakMinutes,
          startTime: range.start,
          endTime: range.end,
          assignment: row.assignment,
          status: 'SCHEDULED' as const,
          notes: `Sao chép từ ${data.from}`,
        };
        await s.schedules.insertOne(x, { session });
        await generateScheduleTasks(db, x, session);
        await core.record(req, session, auth.user, 'COPY', 'schedules', x._id, null, x, [branchId]);
        return x._id;
      });
      if (result) created.push(result);
      else conflicts.push(row.employeeId);
    }
    res.json({ created: created.length, conflicts });
  });
  app.post(
    '/api/employee-schedules/copy-range',
    core.guard('schedules.manage'),
    async (req, res) => {
      const data = z.object({ from: day, to: day, targetFrom: day }).strict().parse(req.body),
        branchId = branch(req, core),
        source = await s.schedules
          .find({
            branchId,
            date: { $gte: data.from, $lte: data.to },
            status: { $ne: 'CANCELLED' },
          })
          .sort({ date: 1, startTime: 1 })
          .toArray(),
        offsetDays = Math.round(
          (new Date(`${data.targetFrom}T00:00:00Z`).getTime() -
            new Date(`${data.from}T00:00:00Z`).getTime()) /
            86400000,
        ),
        created: string[] = [],
        conflicts: { employeeId: string; date: string; reason: string }[] = [];
      const timezone = (await db.branches.findOne({ _id: branchId }))!.timezone;
      for (const row of source) {
        const target = new Date(`${row.date}T00:00:00Z`);
        target.setUTCDate(target.getUTCDate() + offsetDays);
        const targetDate = target.toISOString().slice(0, 10),
          start = row.startTime.toLocaleTimeString('en-GB', {
            timeZone: timezone,
            hour: '2-digit',
            minute: '2-digit',
          }),
          end = row.endTime.toLocaleTimeString('en-GB', {
            timeZone: timezone,
            hour: '2-digit',
            minute: '2-digit',
          }),
          range = await interval(db, branchId, targetDate, start, end);
        try {
          const id = await core.mutate(req, 'schedules.manage', async (session, auth) => {
            await protectEmployee(db, row.employeeId, range.start, range.end, session);
            const copy = {
              ...base(auth.user._id),
              branchId,
              employeeId: row.employeeId,
              date: targetDate,
              shiftId: row.shiftId,
              breakMinutes: row.breakMinutes,
              startTime: range.start,
              endTime: range.end,
              assignment: row.assignment,
              status: 'SCHEDULED' as const,
              notes: `Sao chép từ tuần ${data.from}–${data.to}`,
            };
            await s.schedules.insertOne(copy, { session });
            await generateScheduleTasks(db, copy, session);
            await core.record(
              req,
              session,
              auth.user,
              'BULK_COPY',
              'schedules',
              copy._id,
              null,
              copy,
              [branchId],
            );
            return copy._id;
          });
          created.push(id);
        } catch (error) {
          conflicts.push({
            employeeId: row.employeeId,
            date: targetDate,
            reason: error instanceof Error ? error.message : 'Lịch bị trùng',
          });
        }
      }
      res.status(201).json({ created: created.length, conflicts });
    },
  );
  app.post(
    '/api/employee-schedules/recurring',
    core.guard('schedules.manage'),
    async (req, res) => {
      const data = input
          .extend({ until: day, weekdays: z.array(z.number().int().min(0).max(6)).min(1) })
          .strict()
          .parse(req.body),
        branchId = branch(req, core),
        cursor = new Date(`${data.date}T00:00:00Z`),
        last = new Date(`${data.until}T00:00:00Z`),
        created: string[] = [],
        conflicts: string[] = [];
      while (cursor <= last && created.length + conflicts.length < 366) {
        const date = cursor.toISOString().slice(0, 10);
        if (data.weekdays.includes(cursor.getUTCDay())) {
          const range = await interval(db, branchId, date, data.startTime, data.endTime),
            result = await core.mutate(req, 'schedules.manage', async (session, auth) => {
              try {
                await protectEmployee(db, data.employeeId, range.start, range.end, session);
              } catch (error) {
                if (
                  error instanceof Error &&
                  'code' in error &&
                  [
                    'SCHEDULE_CONFLICT',
                    'LEAVE_CONFLICT',
                    'ATTENDANCE_TIME_CONFLICT',
                    'OVERTIME_TIME_CONFLICT',
                  ].includes(String(error.code))
                )
                  return null;
                throw error;
              }
              const x = {
                ...base(auth.user._id),
                branchId,
                employeeId: data.employeeId,
                date,
                shiftId: 'CUSTOM',
                breakMinutes: data.breakMinutes,
                startTime: range.start,
                endTime: range.end,
                assignment: [data.role, data.area, data.assignment].filter(Boolean).join(' · '),
                status: 'SCHEDULED' as const,
                notes: data.notes,
              };
              if (data.breakMinutes > (range.end.getTime() - range.start.getTime()) / 60000)
                fail(400, 'INVALID_BREAK', 'Break không lương vượt thời lượng ca.');
              await s.schedules.insertOne(x, { session });
              await generateScheduleTasks(db, x, session);
              await core.record(
                req,
                session,
                auth.user,
                'RECURRING_CREATE',
                'schedules',
                x._id,
                null,
                x,
                [branchId],
              );
              return x._id;
            });
          if (result) created.push(result);
          else conflicts.push(date);
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      res.status(201).json({ created: created.length, conflicts });
    },
  );
  app.get(
    '/api/payroll-periods/:id/attendance-check',
    core.guard('payroll.view'),
    async (req, res) => {
      const branchId = payrollBranch(req, core),
        period = await s.payrollPeriods.findOne({ _id: id.parse(req.params.id), branchId });
      if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'Không tìm thấy kỳ lương.');
      const evaluatedAt = new Date();
      const result = await detectPayrollIssues(
        db,
        branchId,
        period!.from,
        period!.to,
        undefined,
        payrollPeriodType(period!),
        evaluatedAt,
        period!.createdSource === 'AUTOMATIC',
      );
      if (!['FINALIZED', 'PAID', 'LOCKED'].includes(period!.status)) {
        const validation = await payrollValidation(db, period!);
        for (const blocker of validation.blockers) {
          if (result.issues.some((issue) => issue.code === blocker.code && issue.blocking))
            continue;
          result.issues.push({
            id: `${branchId}:${period!._id}:${blocker.code}`,
            state: 'STALE',
            blocking: true,
            code: blocker.code,
            severity: 'BLOCKING_CRITICAL',
            category: 'PAYROLL',
            employeeId: null,
            employeeName: '',
            date: null,
            entityType: 'payrollPeriod',
            entityId: period!._id,
            message: blocker.message,
            resolution:
              blocker.resolution ??
              'Kiểm tra dữ liệu nguồn và cập nhật lương dự kiến trước khi gửi.',
            sourceVersion: {
              period: period!.version,
              snapshotFingerprint: period!.sourceFingerprint ?? null,
              currentFingerprint: validation.fingerprint,
              baselineAvailable: Boolean(period!.sourceFingerprint),
            },
          });
        }
        result.ready = !result.issues.some((issue) => issue.blocking);
        result.summary.total = result.issues.length;
        result.summary.blocking = result.issues.filter((issue) => issue.blocking).length;
        result.summary.critical = result.summary.blocking;
      }
      res.json({
        evaluatedAt,
        timezone:
          (await db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 } }))
            ?.timezone ?? 'Asia/Ho_Chi_Minh',
        ...result,
        attendanceReviews: await enrichReviewEvidence(
          db,
          result.attendanceReviews.filter((item) => {
            const auth = core.context(req);
            return (
              auth.permissions.includes('payroll.review') ||
              auth.permissions.includes('payroll.adjust') ||
              item.employeeId === auth.user._id
            );
          }),
        ),
        issues: result.issues.map((issue) => ({ ...issue, payrollPeriodId: period!._id })),
      });
    },
  );
  app.post(
    '/api/payroll-periods/:id/close-attendance',
    core.guard('payroll.calculate'),
    async () => {
      fail(
        410,
        'ATTENDANCE_WORKFLOW_RETIRED',
        'Không còn bước duyệt/chốt công riêng. Kiểm tra và gửi Admin tại bảng lương.',
      );
    },
  );
}
