import { scheduleInterval } from "../attendance/schedule-interval.js";
import { generateScheduleTasks } from "../internal-tasks/internal-task-service.js";
import type { Express, Request } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base, isSuperAdmin } from "../../shared/business-context.js";
import { canAccessBranch, fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { employeeDateAvailability, protectEmployee } from "./workforce.js";

const id = z.uuid();
const day = z.iso.date();
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const item = z
  .object({
    date: day,
    startTime: clock,
    endTime: clock,
    role: z.string().trim().max(100).default(''),
    department: z.string().trim().max(100).default(''),
    location: z.string().trim().max(100).default(''),
    note: z.string().trim().max(1000).default(''),
  })
  .strict();
const input = z
  .object({
    employeeId: id.optional(),
    weekStart: day,
    requestedShifts: z.array(item).min(1).max(21),
    note: z.string().trim().max(2000).default(''),
  })
  .strict();

function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function activeBranch(req: Request, core: Core) {
  const branchId = core.context(req).activeBranch;
  if (!branchId) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return branchId!;
}

async function intervals(
  db: Database,
  branchId: string,
  weekStart: string,
  shifts: z.infer<typeof item>[],
) {
  const weekEnd = addDays(weekStart, 6);
  const branch = await db.branches.findOne({ _id: branchId, active: true });
  if (!branch) fail(404, 'BRANCH_NOT_FOUND', 'Không tìm thấy cơ sở.');
  const result = shifts.map((shift) => {
    if (shift.date < weekStart || shift.date > weekEnd)
      fail(400, 'SHIFT_OUTSIDE_WEEK', `Ca ngày ${shift.date} nằm ngoài tuần đã chọn.`);
    const { start, end } = scheduleInterval(
      shift.date,
      shift.startTime,
      shift.endTime,
      branch!.timezone,
    );
    return { shift, start, end };
  });
  for (let i = 0; i < result.length; i++)
    for (let j = i + 1; j < result.length; j++)
      if (result[i].start < result[j].end && result[i].end > result[j].start)
        fail(
          409,
          'SHIFT_REQUEST_CONFLICT',
          `${result[i].shift.date} ${result[i].shift.startTime}–${result[i].shift.endTime} trùng một ca khác trong yêu cầu.`,
        );
  return { weekEnd, result };
}

async function assertRequestedDatesAvailable(
  db: Database,
  branchId: string,
  employeeId: string,
  shifts: z.infer<typeof item>[],
  session?: import('mongodb').ClientSession,
) {
  if (!session) throw new Error('Schedule validation requires a transaction');
  const branch = await db.branches.findOne({ _id: branchId }, { session });
  if (!branch) fail(404, 'BRANCH_NOT_FOUND', 'Branch not found');
  for (const shift of shifts) {
    const range = scheduleInterval(shift.date, shift.startTime, shift.endTime, branch!.timezone);
    await protectEmployee(db, employeeId, range.start, range.end, session);
  }
}

export function registerShiftRequests(app: Express, db: Database, core: Core) {
  const store = phase10Store(db);

  app.get('/api/shift-requests', core.guard('schedules.view'), async (req, res) => {
    const auth = core.context(req),
      manager = auth.permissions.includes('schedules.manage'),
      superAdmin = isSuperAdmin(auth);
    const branchId = auth.activeBranch;
    const filter = manager
      ? superAdmin
        ? {}
        : { branchId: activeBranch(req, core) }
      : { employeeId: auth.user._id, ...(branchId ? { branchId } : {}) };
    const items = await store.shiftRequests
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(500)
      .toArray();
    const users = await db.users
      .find(
        { _id: { $in: [...new Set(items.map((x) => x.employeeId))] } },
        { projection: { fullName: 1, employeeCode: 1 } },
      )
      .toArray();
    const names = new Map(users.map((x) => [x._id, x]));
    res.json({
      items: items.map((x) => ({ ...x, employee: names.get(x.employeeId) })),
      pending: items.filter((x) => x.status === 'SUBMITTED').length,
    });
  });

  app.get('/api/shift-requests/availability', core.guard('schedules.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = activeBranch(req, core);
    const requestedEmployeeId = id.optional().parse(req.query.employeeId);
    if (
      requestedEmployeeId &&
      !auth.permissions.includes('schedules.manage') &&
      requestedEmployeeId !== auth.user._id
    )
      fail(403, 'EMPLOYEE_SCOPE_DENIED', 'Nhân viên chỉ được xem lịch của chính mình.');
    const employeeId = auth.permissions.includes('schedules.manage')
      ? (requestedEmployeeId ?? auth.user._id)
      : auth.user._id;
    const weekStart = day.parse(req.query.weekStart);
    const dates = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
    res.json({
      employeeId,
      weekStart,
      weekEnd: dates[6],
      days: await Promise.all(
        dates.map((date) => employeeDateAvailability(db, branchId, employeeId, date)),
      ),
    });
  });

  app.post('/api/shift-requests', core.guard('schedules.view'), async (req, res) => {
    const data = input.parse(req.body),
      branchId = activeBranch(req, core),
      auth = core.context(req);
    if (data.employeeId && data.employeeId !== auth.user._id)
      fail(403, 'EMPLOYEE_SCOPE_DENIED', 'Nhân viên chỉ được đăng ký lịch cho chính mình.');
    const checked = await intervals(db, branchId, data.weekStart, data.requestedShifts);
    const row = await core.mutate(req, null, async (session, actor) => {
      if (!canAccessBranch(actor.user, branchId))
        fail(403, 'BRANCH_DENIED', 'Bạn không thuộc cơ sở này.');
      if (
        await store.shiftRequests.findOne(
          {
            employeeId: actor.user._id,
            branchId,
            weekStart: data.weekStart,
            status: { $in: ['DRAFT', 'SUBMITTED'] },
          },
          { session },
        )
      )
        fail(409, 'ACTIVE_WEEKLY_REQUEST_EXISTS', 'Tuần này đã có đăng ký đang hoạt động.');
      await assertRequestedDatesAvailable(
        db,
        branchId,
        actor.user._id,
        data.requestedShifts,
        session,
      );
      const value = {
        ...base(actor.user._id),
        employeeId: actor.user._id,
        branchId,
        weekStart: data.weekStart,
        weekEnd: checked.weekEnd,
        requestedShifts: data.requestedShifts,
        status: 'DRAFT' as const,
        note: data.note,
        submittedAt: null,
        submittedBy: null,
        reviewedBy: null,
        reviewedAt: null,
        rejectionReason: '',
        activeKey: `${actor.user._id}:${branchId}:${data.weekStart}`,
      };
      await store.shiftRequests.insertOne(value, { session });
      await core.record(
        req,
        session,
        actor.user,
        'SHIFT_REQUEST_CREATE',
        'shift_requests',
        value._id,
        null,
        value,
        [branchId],
      );
      return value;
    });
    res.status(201).json(row);
  });

  app.patch('/api/shift-requests/:id', core.guard('schedules.view'), async (req, res) => {
    const data = input
      .omit({ employeeId: true })
      .extend({ version: z.number().int().positive() })
      .parse(req.body);
    const branchId = activeBranch(req, core);
    const checked = await intervals(db, branchId, data.weekStart, data.requestedShifts);
    const row = await core.mutate(req, null, async (session, actor) => {
      const before = (await store.shiftRequests.findOne(
        {
          _id: id.parse(req.params.id),
          employeeId: actor.user._id,
          branchId,
          status: 'DRAFT',
          version: data.version,
        },
        { session },
      ))!;
      if (!before) fail(409, 'SHIFT_REQUEST_NOT_EDITABLE', 'Chỉ có thể sửa đăng ký nháp hiện tại.');
      await assertRequestedDatesAvailable(
        db,
        branchId,
        actor.user._id,
        data.requestedShifts,
        session,
      );
      const after = await store.shiftRequests.findOneAndUpdate(
        { _id: before._id, status: 'DRAFT', version: data.version },
        {
          $set: {
            ...data,
            weekEnd: checked.weekEnd,
            activeKey: `${actor.user._id}:${branchId}:${data.weekStart}`,
            updatedAt: new Date(),
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!after) fail(409, 'CONCURRENT_UPDATE', 'Đăng ký vừa được cập nhật.');
      await core.record(
        req,
        session,
        actor.user,
        'SHIFT_REQUEST_CREATE',
        'shift_requests',
        before._id,
        before,
        after,
        [branchId],
      );
      return after;
    });
    res.json(row);
  });

  app.post('/api/shift-requests/:id/submit', core.guard('schedules.view'), async (req, res) => {
    const branchId = activeBranch(req, core);
    const row = await core.mutate(req, null, async (session, actor) => {
      const before = (await store.shiftRequests.findOne(
        { _id: id.parse(req.params.id), employeeId: actor.user._id, branchId, status: 'DRAFT' },
        { session },
      ))!;
      if (!before) fail(409, 'SHIFT_REQUEST_NOT_DRAFT', 'Đăng ký không còn ở trạng thái nháp.');
      await assertRequestedDatesAvailable(
        db,
        branchId,
        actor.user._id,
        before.requestedShifts,
        session,
      );
      const now = new Date();
      const after = await store.shiftRequests.findOneAndUpdate(
        { _id: before._id, status: 'DRAFT' },
        {
          $set: {
            status: 'SUBMITTED',
            submittedAt: now,
            submittedBy: actor.user._id,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!after) fail(409, 'CONCURRENT_UPDATE', 'Đăng ký vừa được cập nhật.');
      await core.record(
        req,
        session,
        actor.user,
        'SHIFT_REQUEST_SUBMIT',
        'shift_requests',
        before._id,
        before,
        after,
        [branchId],
      );
      return after;
    });
    res.json(row);
  });

  app.post('/api/shift-requests/:id/cancel', core.guard('schedules.view'), async (req, res) => {
    const branchId = activeBranch(req, core);
    const row = await core.mutate(req, null, async (session, actor) => {
      const before = (await store.shiftRequests.findOne(
        {
          _id: id.parse(req.params.id),
          employeeId: actor.user._id,
          branchId,
          status: { $in: ['DRAFT', 'SUBMITTED'] },
        },
        { session },
      ))!;
      if (!before) fail(409, 'SHIFT_REQUEST_NOT_CANCELLABLE', 'Không thể hủy đăng ký này.');
      const after = await store.shiftRequests.findOneAndUpdate(
        { _id: before._id, status: before.status },
        {
          $set: { status: 'CANCELLED', activeKey: null, updatedAt: new Date() },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!after) fail(409, 'CONCURRENT_UPDATE', 'Đăng ký vừa được cập nhật.');
      await core.record(
        req,
        session,
        actor.user,
        'SHIFT_REQUEST_CANCEL',
        'shift_requests',
        before._id,
        before,
        after,
        [branchId],
      );
      return after;
    });
    res.json(row);
  });

  app.post('/api/shift-requests/:id/review', core.guard('schedules.manage'), async (req, res) => {
    const data = z
      .object({
        decision: z.enum(['APPROVED', 'REJECTED']),
        reason: z.string().trim().max(1000).default(''),
      })
      .strict()
      .parse(req.body);
    if (data.decision === 'REJECTED' && data.reason.length < 3)
      fail(400, 'REJECTION_REASON_REQUIRED', 'Bắt buộc nhập lý do từ chối.');
    const row = await core.mutate(req, 'schedules.manage', async (session, actor) => {
      const before = (await store.shiftRequests.findOne(
        { _id: id.parse(req.params.id) },
        { session },
      ))!;
      if (!before) fail(404, 'SHIFT_REQUEST_NOT_FOUND', 'Không tìm thấy yêu cầu lịch làm.');
      if (
        !isSuperAdmin(actor) &&
        (!canAccessBranch(actor.user, before.branchId) ||
          core.context(req).activeBranch !== before.branchId)
      )
        fail(403, 'BRANCH_DENIED', 'Yêu cầu không thuộc cơ sở đang quản lý.');
      if (before.status === 'APPROVED' && data.decision === 'APPROVED') return before;
      if (before.status !== 'SUBMITTED')
        fail(409, 'SHIFT_REQUEST_NOT_SUBMITTED', 'Yêu cầu không còn chờ duyệt.');
      if (
        !(await db.users.findOne(
          {
            _id: before.employeeId,
            status: 'ACTIVE',
            $or: [{ allBranches: true }, { branchIds: before.branchId }],
          },
          { session },
        ))
      )
        fail(409, 'EMPLOYEE_BRANCH_MISMATCH', 'Nhân viên không còn thuộc chi nhánh của yêu cầu.');
      const now = new Date();
      if (data.decision === 'REJECTED') {
        const after = await store.shiftRequests.findOneAndUpdate(
          { _id: before._id, status: 'SUBMITTED' },
          {
            $set: {
              status: 'REJECTED',
              activeKey: null,
              reviewedBy: actor.user._id,
              reviewedAt: now,
              rejectionReason: data.reason,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'CONCURRENT_UPDATE', 'Yêu cầu vừa được xử lý.');
        await core.record(
          req,
          session,
          actor.user,
          'SHIFT_REQUEST_REJECT',
          'shift_requests',
          before._id,
          before,
          { ...after, reason: data.reason },
          [before.branchId],
        );
        return after;
      }
      const checked = await intervals(
        db,
        before.branchId,
        before.weekStart,
        before.requestedShifts,
      );
      await assertRequestedDatesAvailable(
        db,
        before.branchId,
        before.employeeId,
        before.requestedShifts,
        session,
      );
      for (const entry of checked.result)
        await protectEmployee(db, before.employeeId, entry.start, entry.end, session);
      const schedules = checked.result.map(({ shift, start, end }) => ({
        ...base(actor.user._id),
        branchId: before.branchId,
        employeeId: before.employeeId,
        date: shift.date,
        shiftId: `REQUEST:${before._id}`,
        breakMinutes: 0,
        startTime: start,
        endTime: end,
        assignment:
          [shift.role, shift.department, shift.location].filter(Boolean).join(' · ') ||
          'Ca đăng ký',
        status: 'SCHEDULED' as const,
        notes: shift.note,
      }));
      if (schedules.length) {
        await store.schedules.insertMany(schedules, { session });
        for (const schedule of schedules) await generateScheduleTasks(db, schedule, session);
      }
      const after = await store.shiftRequests.findOneAndUpdate(
        { _id: before._id, status: 'SUBMITTED' },
        {
          $set: {
            status: 'APPROVED',
            activeKey: null,
            reviewedBy: actor.user._id,
            reviewedAt: now,
            rejectionReason: '',
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session, returnDocument: 'after' },
      );
      if (!after) fail(409, 'CONCURRENT_UPDATE', 'Yêu cầu vừa được xử lý.');
      await core.record(
        req,
        session,
        actor.user,
        'SHIFT_REQUEST_APPROVE',
        'shift_requests',
        before._id,
        before,
        { request: after, scheduleIds: schedules.map((x) => x._id) },
        [before.branchId],
      );
      return after;
    });
    res.json(row);
  });
}
