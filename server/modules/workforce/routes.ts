import { scheduleInterval } from "../attendance/schedule-interval.js";
import { lockEmployeeTime, protectAttendanceTime } from "../attendance/employee-time-lock.js";
import { employeeAttendanceIntervals } from "../attendance/attendance-resolution.js";
import { scheduledPayrollDay } from "../payroll/scheduled-payroll.js";
import { generateScheduleTasks } from "../internal-tasks/internal-task-service.js";
import type { Express, Request } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base, isSuperAdmin, nextCode } from "../../shared/business-context.js";
import { fail, tokenHash } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { protectEmployee } from "../scheduling/workforce.js";
import { createOvertimeCandidate } from "../attendance/overtime.js";
import { earliestAllowedCheckIn, deriveAttendance } from "../attendance/attendance-policy.js";
import type { requireOnsiteNetwork } from "../attendance/network.js";
const id = z.uuid(),
  time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  branch = (req: Request, core: Core) => {
    const x = core.context(req).activeBranch;
    if (!x) fail(409, 'BRANCH_REQUIRED', 'Vui lÃ²ng chá»n cÆ¡ sá»Ÿ.');
    return x!;
  },
  page = (req: Request) => ({
    page: Math.max(1, Number(req.query.page) || 1),
    limit: Math.min(100, Math.max(1, Number(req.query.limit) || 25)),
  });
const attendanceNetwork = (req: Request) =>
  (req as Request & { attendanceNetwork?: Awaited<ReturnType<typeof requireOnsiteNetwork>> })
    .attendanceNetwork;
const shiftInput = z
  .object({
    name: z.string().trim().min(2).max(100),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{2,20}$/),
    startTime: time,
    endTime: time,
    breakMinutes: z.number().int().min(0).max(480).default(0),
    active: z.boolean().default(true),
    settings: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
const scheduleInput = z
  .object({
    employeeId: id,
    date: z.iso.date(),
    shiftId: id,
    assignment: z.string().max(500).default(''),
    notes: z.string().max(2000).default(''),
  })
  .strict();
const assetInput = z
  .object({
    name: z.string().trim().min(2).max(200),
    category: z.string().trim().min(2).max(100),
    serialNumber: z.string().trim().max(200).default(''),
    purchaseDate: z.iso.datetime({ offset: true }).nullable().default(null),
    purchaseCost: z.number().int().min(0).max(1e12).default(0),
    supplierId: id.nullable().default(null),
    warrantyUntil: z.iso.datetime({ offset: true }).nullable().default(null),
    location: z.string().max(500).default(''),

    assignedTo: id.nullable().default(null),
    notes: z.string().max(3000).default(''),
    attachments: z.array(z.url()).max(20).default([]),
  })
  .strict();
export function registerPhase10(app: Express, db: Database, core: Core) {
  const s = phase10Store(db);
  app.get('/api/work-shifts', core.guard('workforce.view'), async (req, res) =>
    res.json({
      items: await s.shifts
        .find({ branchId: branch(req, core) })
        .sort({ code: 1 })
        .toArray(),
    }),
  );
  app.post('/api/work-shifts', core.guard('workforce.manage'), async (req, res) => {
    const data = shiftInput.parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'workforce.manage', async (session, auth) => {
        const x = { ...base(auth.user._id), branchId, ...data };
        await s.shifts.insertOne(x, { session });
        await core.record(req, session, auth.user, 'CREATE', 'workforce', x._id, null, x, [
          branchId,
        ]);
        return x;
      });
    res.status(201).json(row);
  });
  app.get('/api/employee-schedules', core.guard('schedules.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core),
      from = z.iso.date().optional().parse(req.query.from),
      to = z.iso.date().optional().parse(req.query.to),
      requestedEmployeeId = id.optional().parse(req.query.employeeId),
      canManage = auth.permissions.includes('schedules.manage'),
      employeeId = canManage ? requestedEmployeeId : auth.user._id,
      p = page(req),
      filter = {
        branchId,
        ...(employeeId ? { employeeId } : {}),
        ...(from || to
          ? { date: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } }
          : {}),
      };
    res.json({
      items: await s.schedules
        .find(filter)
        .sort({ date: 1, startTime: 1 })
        .skip((p.page - 1) * p.limit)
        .limit(p.limit)
        .toArray(),
      total: await s.schedules.countDocuments(filter),
      ...p,
    });
  });
  app.post('/api/employee-schedules', core.guard('schedules.manage'), async (req, res) => {
    const data = scheduleInput.parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'schedules.manage', async (session, auth) => {
        const employee = await db.users.findOne(
            {
              _id: data.employeeId,
              status: 'ACTIVE',
              $or: [{ allBranches: true }, { branchIds: branchId }],
            },
            { session },
          ),
          shift = await s.shifts.findOne(
            { _id: data.shiftId, branchId, active: true },
            { session },
          );
        if (!employee || !shift)
          fail(400, 'INVALID_ASSIGNMENT', 'NhÃ¢n viÃªn hoáº·c ca khÃ´ng há»£p lá»‡.');
        const b = await db.branches.findOne({ _id: branchId }, { session });
        if (!b) fail(404, 'BRANCH_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y cÆ¡ sá»Ÿ.');
        const { start, end } = scheduleInterval(
          data.date,
          shift!.startTime,
          shift!.endTime,
          b!.timezone,
        );
        if (shift!.breakMinutes > (end.getTime() - start.getTime()) / 60000)
          fail(400, 'INVALID_BREAK', 'Break không lương vượt thời lượng ca.');
        await protectEmployee(db, data.employeeId, start, end, session);
        const x = {
          ...base(auth.user._id),
          branchId,
          ...data,
          startTime: start,
          endTime: end,
          breakMinutes: shift!.breakMinutes,
          status: 'SCHEDULED' as const,
        };
        await s.schedules.insertOne(x, { session });
        await generateScheduleTasks(db, x, session);
        await core.record(req, session, auth.user, 'CREATE', 'schedules', x._id, null, x, [
          branchId,
        ]);
        return x;
      });
    res.status(201).json(row);
  });
  app.post('/api/attendance/check-in', core.guard('attendance.check_in'), async (req, res) => {
    const data = z.object({ scheduleId: id, idempotencyKey: id }).strict().parse(req.body),
      row = await core.mutate(req, 'attendance.check_in', async (session, a) => {
        const old = await s.attendance.findOne(
          {
            idempotencyKey: data.idempotencyKey,
            employeeId: a.user._id,
            scheduleId: data.scheduleId,
          },
          { session },
        );
        if (old) return old;
        const schedule = await s.schedules.findOne(
          { _id: data.scheduleId, employeeId: a.user._id, status: { $nin: ['CANCELLED'] } },
          { session },
        );
        if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y lá»‹ch lÃ m viá»‡c.');
        const existing = await s.attendance.findOne({ scheduleId: schedule!._id }, { session });
        if (existing) return existing;
        const review = await s.attendanceReviews.findOne({ _id: schedule!._id }, { session });
        if (review) {
          const shifts = await s.shifts
            .find({ branchId: schedule!.branchId }, { session })
            .toArray();
          if (
            scheduledPayrollDay([schedule!], [], shifts, [review]).details[0].processingStatus ===
            'RESOLVED'
          )
            fail(
              409,
              'ATTENDANCE_ALREADY_RESOLVED',
              'Ca đã được Manager xử lý; dùng luồng điều chỉnh thay vì tạo chấm công mới.',
            );
        }
        // Serialize first check-in on the schedule. Concurrent transactions retry
        // and then return the attendance inserted by the winning transaction.
        await s.schedules.updateOne({ _id: schedule!._id }, { $inc: { version: 1 } }, { session });
        const now = new Date();
        if (now >= schedule!.endTime)
          fail(
            409,
            'CHECK_IN_WINDOW_CLOSED',
            'Ca đã kết thúc. Dùng luồng xác nhận/điều chỉnh công; không tạo check-in mới cho ca cũ.',
          );
        if (now < earliestAllowedCheckIn(schedule!.startTime)) {
          const earliest = earliestAllowedCheckIn(schedule!.startTime).toLocaleTimeString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            hour: '2-digit',
            minute: '2-digit',
          });
          fail(409, 'CHECK_IN_TOO_EARLY', `Bạn chỉ có thể vào ca từ ${earliest}.`);
        }
        const admission = await protectAttendanceTime(
          db,
          a.user._id,
          now,
          null,
          session,
          '',
          'SELF_CHECK_IN',
        );
        const x = {
          ...base(a.user._id),
          employeeId: a.user._id,
          branchId: schedule!.branchId,
          scheduleId: schedule!._id,
          date: schedule!.date,
          checkInAt: now,
          checkOutAt: null,
          ...deriveAttendance(schedule!, { checkInAt: now, checkOutAt: null }),
          source: 'SELF',
          adjustmentReason: '',
          approvedBy: null,
          idempotencyKey: data.idempotencyKey,
          historicalOpenAttendanceIds: admission.historicalOpenAttendanceIds,
        };
        await s.attendance.insertOne(x, { session });
        const network = attendanceNetwork(req);
        await core.record(
          req,
          session,
          a.user,
          'ATTENDANCE_CHECK_IN',
          'attendance',
          x._id,
          null,
          { ...x, ...admission, clientIp: network?.ip, matchedNetworkRule: network?.matchedRule },
          [x.branchId],
        );
        return x;
      });
    res.status(201).json(row);
  });
  app.post(
    '/api/attendance/:id/check-out',
    core.guard('attendance.check_out'),
    async (req, res) => {
      const key = z.object({ idempotencyKey: id }).strict().parse(req.body).idempotencyKey,
        row = await core.mutate(req, 'attendance.check_out', async (session, auth) => {
          await lockEmployeeTime(db, auth.user._id, session);
          const before = await s.attendance.findOne(
            { _id: id.parse(req.params.id), employeeId: auth.user._id },
            { session },
          );
          if (!before) fail(404, 'ATTENDANCE_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y cháº¥m cÃ´ng.');
          if (before!.checkOutAt) return before!;
          const intervals = await employeeAttendanceIntervals(db, auth.user._id, session);
          const effective = intervals.find((a) => a._id === before!._id);
          if (effective?.checkOutAt)
            fail(
              409,
              'ATTENDANCE_ALREADY_RESOLVED',
              'Ca đã được Manager xử lý công. Giữ nguyên timestamp gốc; dùng luồng điều chỉnh nếu cần.',
            );
          const schedule = await s.schedules.findOne({ _id: before!.scheduleId }, { session });
          if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca làm việc.');
          const checkOutAt = new Date();
          if (!before!.checkInAt || checkOutAt <= before!.checkInAt)
            fail(409, 'INVALID_ATTENDANCE_TIME', 'Giờ ra phải sau giờ vào.');
          // Closing an existing open interval cannot introduce an overlap. Legacy
          // conflicts need review, but must not prevent recording the actual exit.
          // Creation, manual edits and payroll retain their overlap protections.
          const conflicts = intervals.filter(
            (a) =>
              a._id !== before!._id &&
              a.checkInAt &&
              a.checkInAt < checkOutAt &&
              (!a.checkOutAt || a.checkOutAt > before!.checkInAt!),
          );
          const after = await s.attendance.findOneAndUpdate(
            { _id: before!._id, checkOutAt: null },
            {
              $set: {
                checkOutAt,
                ...deriveAttendance(schedule!, { checkInAt: before!.checkInAt, checkOutAt }),
                updatedAt: new Date(),
                idempotencyKey: key,
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (!after) fail(409, 'ALREADY_CHECKED_OUT', 'ÄÃ£ check-out.');
          await createOvertimeCandidate(db, after!._id, auth.user._id, session);
          await core.record(
            req,
            session,
            auth.user,
            'ATTENDANCE_CHECK_OUT',
            'attendance',
            before!._id,
            before,
            {
              ...after,
              conflictingAttendanceIds: conflicts.map((record) => record._id),
              clientIp: attendanceNetwork(req)?.ip,
              matchedNetworkRule: attendanceNetwork(req)?.matchedRule,
            },
            [before!.branchId],
          );
          return after!;
        });
      res.json(row);
    },
  );
  app.get('/api/staffing-board', core.guard('workforce.view'), async (req, res) => {
    const branchId = branch(req, core),
      date = String(req.query.date ?? new Date().toISOString().slice(0, 10)),
      [scheduled, attendance] = await Promise.all([
        s.schedules.find({ branchId, date, status: { $nin: ['CANCELLED'] } }).toArray(),
        s.attendance.find({ branchId, date }).toArray(),
      ]);
    res.json({
      scheduled: scheduled.length,
      present: attendance.filter((x) => x.checkInAt && !x.checkOutAt).length,
      late: attendance.filter((x) => x.status === 'LATE').length,
      absent: scheduled.length - attendance.length,
      checkedOut: attendance.filter((x) => x.checkOutAt).length,
    });
  });
  app.get('/api/assets', core.guard('assets.view'), async (req, res) => {
    const p = page(req),
      filter = {
        branchId: branch(req, core),
        ...(req.query.status
          ? {
              status: z
                .enum(['ACTIVE', 'MAINTENANCE', 'BROKEN', 'RETIRED', 'LOST'])
                .parse(req.query.status),
            }
          : {}),
      };
    res.json({
      items: await s.assets
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((p.page - 1) * p.limit)
        .limit(p.limit)
        .toArray(),
      total: await s.assets.countDocuments(filter),
      ...p,
    });
  });
  app.post('/api/assets', core.guard('assets.create'), async (req, res) => {
    const data = assetInput.parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'assets.create', async (session, auth) => {
        const x = {
          ...base(auth.user._id),
          assetCode: await nextCode(db, 'asset', 'AST', session),
          branchId,
          ...data,
          purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : null,
          warrantyUntil: data.warrantyUntil ? new Date(data.warrantyUntil) : null,
          status: 'ACTIVE' as const,
        };
        await s.assets.insertOne(x, { session });
        await core.record(req, session, auth.user, 'CREATE', 'assets', x._id, null, x, [branchId]);
        return { ...x, qrToken: tokenHash(x._id) };
      });
    res.status(201).json(row);
  });
  app.post('/api/assets/:id/status', core.guard('assets.update'), async (req, res) => {
    const data = z
        .object({
          status: z.enum(['ACTIVE', 'MAINTENANCE', 'BROKEN', 'RETIRED', 'LOST']),
          reason: z.string().trim().min(3).max(1000),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(
        req,
        data.status === 'RETIRED' ? 'assets.retire' : 'assets.update',
        async (session, auth) => {
          const before = await s.assets.findOne(
            { _id: id.parse(req.params.id), branchId },
            { session },
          );
          if (!before) fail(404, 'ASSET_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y tÃ i sáº£n.');
          const after = await s.assets.findOneAndUpdate(
            { _id: before!._id, version: before!.version },
            { $set: { status: data.status, updatedAt: new Date() }, $inc: { version: 1 } },
            { session, returnDocument: 'after' },
          );
          await core.record(
            req,
            session,
            auth.user,
            'STATUS',
            'assets',
            before!._id,
            before,
            { ...after, reason: data.reason },
            [branchId],
          );
          return after!;
        },
      );
    res.json(row);
  });
  app.get('/api/approvals', core.guard('approvals.view'), async (req, res) =>
    res.json({
      items: await s.approvals
        .find({ branchId: branch(req, core) })
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray(),
    }),
  );
  app.post('/api/approvals/:id/review', core.guard('approvals.review'), async (req, res) => {
    const data = z
        .object({
          decision: z.enum(['APPROVED', 'REJECTED']),
          comment: z.string().trim().min(3).max(2000),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'approvals.review', async (session, auth) => {
        const before = await s.approvals.findOne(
          { _id: id.parse(req.params.id), status: 'PENDING' },
          { session },
        );
        if (!before) fail(404, 'APPROVAL_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y yÃªu cáº§u chá» duyá»‡t.');
        if (before!.branchId !== branchId && !isSuperAdmin(auth))
          fail(403, 'BRANCH_DENIED', 'Yêu cầu không thuộc chi nhánh đang làm việc.');
        if (before!.requestedBy === auth.user._id && !isSuperAdmin(auth))
          fail(403, 'SELF_APPROVAL_DENIED', 'KhÃ´ng Ä‘Æ°á»£c tá»± duyá»‡t yÃªu cáº§u cá»§a mÃ¬nh.');
        const after = await s.approvals.findOneAndUpdate(
          { _id: before!._id, status: 'PENDING' },
          {
            $set: {
              status: data.decision,
              comment: data.comment,
              reviewedBy: auth.user._id,
              reviewedAt: new Date(),
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'ALREADY_REVIEWED', 'YÃªu cáº§u Ä‘Ã£ Ä‘Æ°á»£c xá»­ lÃ½.');
        await core.record(
          req,
          session,
          auth.user,
          'REVIEW',
          'approvals',
          before!._id,
          before,
          after,
          [before!.branchId],
        );
        return after!;
      });
    res.json(row);
  });
}
