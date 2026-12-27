import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { protectAttendanceTime } from "./employee-time-lock.js";
import { base } from "../../shared/business-context.js";
import {
  attendancePolicy,
  attendanceTiming,
  deriveAttendance,
  attendanceDisplayState,
} from "./attendance-policy.js";
import { recalculatePayrollForAttendanceDate } from "../payroll/payroll-invalidation.js";
import { reconcileOvertimeCandidate } from "./overtime.js";
import { scheduledPayrollDay } from "../payroll/scheduled-payroll.js";
import { attendanceLifecycle } from "./attendance-lifecycle.js";

const day = z.iso.date();
const branch = (req: Request, core: Core) => {
  const value = core.context(req).activeBranch;
  if (!value) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return value!;
};

const state = attendanceDisplayState;

export function registerAttendance(app: Express, db: Database, core: Core) {
  const s = phase10Store(db);
  const editTime = (field: 'checkInAt' | 'checkOutAt') => async (req: Request, res: Response) => {
    const data = z
        .object({
          time: z.iso.datetime({ offset: true }),
          reason: z.string().trim().min(3).max(1000),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      attendanceId = z.uuid().parse(req.params.id),
      row = await core.mutate(req, 'attendance.adjust', async (session, auth) => {
        const before = await s.attendance.findOne({ _id: attendanceId, branchId }, { session });
        if (!before) fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy bản ghi chấm công.');
        const locked = await s.payrollPeriods.findOne(
          {
            branchId,
            from: { $lte: before!.date },
            to: { $gte: before!.date },
            status: { $in: ['FINALIZED', 'PAID', 'LOCKED'] },
          },
          { session },
        );
        if (
          locked &&
          (await s.payrollEntries.findOne(
            { periodId: locked._id, employeeId: before!.employeeId },
            { session },
          ))
        )
          fail(
            409,
            'ATTENDANCE_LOCKED_BY_PAYROLL',
            'Chấm công thuộc kỳ lương đã khóa. Hãy mở lại kỳ lương hoặc dùng luồng điều chỉnh.',
          );
        const schedule = await s.schedules.findOne(
          { _id: before!.scheduleId, branchId },
          { session },
        );
        if (!schedule) fail(409, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca làm việc.');
        const value = new Date(data.time),
          checkInAt = field === 'checkInAt' ? value : before!.checkInAt,
          checkOutAt = field === 'checkOutAt' ? value : before!.checkOutAt;
        if (checkInAt && checkOutAt && checkInAt >= checkOutAt)
          fail(400, 'INVALID_ATTENDANCE_RANGE', 'Giờ vào phải trước giờ ra.');
        if (checkInAt)
          await protectAttendanceTime(
            db,
            before!.employeeId,
            checkInAt,
            checkOutAt,
            session,
            before!._id,
          );
        const after = await s.attendance.findOneAndUpdate(
          { _id: before!._id, branchId, version: before!.version },
          {
            $set: {
              [field]: value,
              ...deriveAttendance(schedule!, { checkInAt, checkOutAt }),
              adjustmentReason: data.reason,
              approvedBy: auth.user._id,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after)
          fail(409, 'ATTENDANCE_CONCURRENT_UPDATE', 'Bản ghi chấm công vừa được thay đổi.');
        await reconcileOvertimeCandidate(db, attendanceId, auth.user._id, session);
        const recalculatedPeriods = await recalculatePayrollForAttendanceDate(
          db,
          session,
          branchId,
          before!.employeeId,
          before!.date,
        );
        await core.record(
          req,
          session,
          auth.user,
          field === 'checkInAt' ? 'ATTENDANCE_CHECKIN_EDIT' : 'ATTENDANCE_CHECKOUT_EDIT',
          'attendance',
          attendanceId,
          { [field]: before![field] },
          {
            [field]: after![field],
            employeeId: before!.employeeId,
            branchId,
            reason: data.reason,
            recalculatedPeriods,
          },
          [branchId],
        );
        return after!;
      });
    res.json(row);
  };

  app.post(
    '/api/attendance/:id/check-in-time',
    core.guard('attendance.adjust'),
    editTime('checkInAt'),
  );
  app.post(
    '/api/attendance/:id/check-out-time',
    core.guard('attendance.adjust'),
    editTime('checkOutAt'),
  );
  app.post('/api/attendance/manual', core.guard('attendance.adjust'), async (req, res) => {
    const data = z
        .object({
          scheduleId: z.uuid(),
          checkInAt: z.iso.datetime({ offset: true }),
          checkOutAt: z.iso.datetime({ offset: true }),
          reason: z.string().trim().min(3).max(1000),
          idempotencyKey: z.uuid(),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'attendance.adjust', async (session, auth) => {
        const existing = await s.attendance.findOne(
          { idempotencyKey: data.idempotencyKey },
          { session },
        );
        if (existing) return existing;
        const schedule = await s.schedules.findOne(
          { _id: data.scheduleId, branchId, status: { $ne: 'CANCELLED' } },
          { session },
        );
        if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca làm việc.');
        if (await s.attendance.findOne({ scheduleId: data.scheduleId }, { session }))
          fail(409, 'ATTENDANCE_EXISTS', 'Ca đã có chấm công.');
        const checkInAt = new Date(data.checkInAt),
          checkOutAt = new Date(data.checkOutAt);
        if (checkOutAt <= checkInAt)
          fail(400, 'INVALID_ATTENDANCE_RANGE', 'Giờ ra phải sau giờ vào.');
        await protectAttendanceTime(db, schedule!.employeeId, checkInAt, checkOutAt, session);
        const value = {
          ...base(auth.user._id),
          employeeId: schedule!.employeeId,
          branchId,
          scheduleId: schedule!._id,
          date: schedule!.date,
          checkInAt,
          checkOutAt,
          ...deriveAttendance(schedule!, { checkInAt, checkOutAt }),
          source: 'MANUAL',
          adjustmentReason: data.reason,
          approvedBy: auth.user._id,
          idempotencyKey: data.idempotencyKey,
        };
        await s.attendance.insertOne(value, { session });
        await core.record(
          req,
          session,
          auth.user,
          'MANUAL_CREATE',
          'attendance',
          value._id,
          null,
          value,
          [branchId],
        );
        return value;
      });
    res.status(201).json(row);
  });
  app.get('/api/attendance', core.guard('attendance.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core),
      from = day.parse(req.query.from),
      to = day.parse(req.query.to),
      requestedEmployeeId = z.uuid().optional().parse(req.query.employeeId),
      canManage =
        auth.permissions.includes('attendance.adjust') ||
        auth.permissions.includes('attendance.approve'),
      employeeId = canManage ? requestedEmployeeId : auth.user._id,
      wanted = z.string().trim().optional().parse(req.query.status),
      [schedules, attendance, adjustments, shifts, reviews, selectedBranch] = await Promise.all([
        s.schedules
          .find({
            branchId,
            date: { $gte: from, $lte: to },
            status: { $ne: 'CANCELLED' },
            ...(employeeId ? { employeeId } : {}),
          })
          .sort({ date: -1, startTime: 1 })
          .toArray(),
        s.attendance
          .find({ branchId, date: { $gte: from, $lte: to }, ...(employeeId ? { employeeId } : {}) })
          .toArray(),
        s.attendanceAdjustments.find({ branchId, status: 'PENDING' }).toArray(),
        s.shifts.find({ branchId }).toArray(),
        s.attendanceReviews
          .find({ branchId, date: { $gte: from, $lte: to }, ...(employeeId ? { employeeId } : {}) })
          .toArray(),
        db.branches.findOne({ _id: branchId }, { projection: { name: 1, timezone: 1 } }),
      ]),
      employeeIds = [...new Set(schedules.map((x) => x.employeeId))],
      users = await db.users
        .find({ _id: { $in: employeeIds } }, { projection: { fullName: 1, employeeCode: 1 } })
        .toArray(),
      userMap = new Map(users.map((x) => [x._id, x])),
      attendanceMap = new Map(attendance.map((x) => [x.scheduleId, x])),
      pendingMap = new Map(adjustments.map((x) => [x.attendanceId, x])),
      all = schedules.map((schedule) => {
        const record = attendanceMap.get(schedule._id) ?? null;
        const detail = scheduledPayrollDay(
          [schedule],
          attendance.filter((row) => row.scheduleId === schedule._id),
          shifts,
          reviews,
        ).details[0];
        return {
          schedule,
          attendance: record,
          employee: userMap.get(schedule.employeeId),
          status: detail.processingStatus === 'RESOLVED' ? 'RESOLVED' : state(schedule, record),
          processingStatus: detail.processingStatus,
          actualStatus: state(schedule, record),
          operationalStatus:
            detail.processingStatus === 'RESOLVED'
              ? 'RESOLVED'
              : record
                ? attendanceLifecycle(record, schedule, new Date(), selectedBranch?.timezone ?? '')
                : 'NOT_CHECKED_IN',
          recognizedMinutes: detail.recognizedMinutes,
          resolution: detail.resolution,
          timing: attendanceTiming(schedule, record),
          payrollExceptionStatus: detail.exceptions.length ? detail.exceptionStatus : null,
          payrollPenaltyApplied: detail.penaltyDeductions.some((penalty) => penalty.amount > 0),
          adjustment: record ? (pendingMap.get(record._id) ?? null) : null,
        };
      }),
      items = wanted ? all.filter((x) => x.status === wanted) : all,
      summary = {
        scheduled: all.length,
        working: all.filter(
          (x) => ['WORKING', 'LATE'].includes(x.status) && !x.attendance?.checkOutAt,
        ).length,
        completed: all.filter(
          (x) =>
            x.status === 'RESOLVED' ||
            (['COMPLETED', 'EARLY_LEAVE', 'LATE'].includes(x.status) && x.attendance?.checkOutAt),
        ).length,
        late: all.filter((x) => x.timing.lateMinutes > 0).length,
        absent: all.filter((x) => x.status === 'ABSENT').length,
        issues: all.filter(
          (x) =>
            ['NOT_CHECKED_IN', 'MISSING_CHECKOUT', 'EARLY_LEAVE', 'ABSENT'].includes(x.status) ||
            x.adjustment,
        ).length,
      };
    res.json({
      items,
      summary,
      policy: attendancePolicy,
      serverTime: new Date().toISOString(),
      branchName: selectedBranch?.name ?? 'Chi nhánh',
    });
  });

  app.get('/api/attendance/:id', core.guard('attendance.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core),
      id = z.uuid().parse(req.params.id),
      canManage =
        auth.permissions.includes('attendance.adjust') ||
        auth.permissions.includes('attendance.approve'),
      record = await s.attendance.findOne({
        _id: id,
        branchId,
        ...(canManage ? {} : { employeeId: auth.user._id }),
      });
    if (!record) fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy bản ghi chấm công.');
    const [schedule, employee, adjustments] = await Promise.all([
      s.schedules.findOne({ _id: record!.scheduleId, branchId }),
      db.users.findOne(
        { _id: record!.employeeId },
        { projection: { fullName: 1, employeeCode: 1 } },
      ),
      s.attendanceAdjustments
        .find({ attendanceId: id, branchId })
        .sort({ createdAt: -1 })
        .toArray(),
    ]);
    const [shifts, reviews] = await Promise.all([
      s.shifts.find({ branchId }).toArray(),
      s.attendanceReviews.find({ _id: record!.scheduleId, branchId }).toArray(),
    ]);
    const detail = schedule
      ? scheduledPayrollDay([schedule], [record!], shifts, reviews).details[0]
      : null;
    res.json({
      attendance: record,
      schedule,
      employee,
      adjustments,
      processingStatus: detail?.processingStatus ?? 'PENDING',
      recognizedMinutes: detail?.recognizedMinutes ?? 0,
      resolution: detail?.resolution ?? null,
      timing: schedule ? attendanceTiming(schedule, record) : null,
      policy: attendancePolicy,
    });
  });
}
