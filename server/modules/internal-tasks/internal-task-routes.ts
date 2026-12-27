import type { Express, Request } from 'express';
import { Temporal } from '@js-temporal/polyfill';
import { z } from 'zod';
import type { Filter, ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import type { Core, Authority } from "../../shared/core-contract.js";
import { base } from "../../shared/business-context.js";
import { fail, tokenHash } from "../../security.js";
import { internalTaskInput, internalTaskTemplateInput } from "../../../shared/internal-tasks.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { createDefaultTaskTemplates } from "./internal-task-defaults.js";
import type { OperationalTask } from "../../shared/contracts/workforce.js";
import {
  generateScheduleTasks,
  requiredTasksBeforeCheckout,
  taskNotification,
  taskOpenStatuses,
  lockTaskCreation,
  taskView,
} from "./internal-task-service.js";

const id = z.uuid();
function branch(req: Request, core: Core) {
  const value = core.context(req).activeBranch;
  if (!value) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return value!;
}
const manager = (auth: Authority) => auth.permissions.includes('tasks.manage');
async function employeeFor(
  db: Database,
  employeeId: string,
  branchId: string,
  session: ClientSession,
) {
  const employee = await db.users.findOne(
    { _id: employeeId, status: 'ACTIVE', $or: [{ allBranches: true }, { branchIds: branchId }] },
    { session },
  );
  if (!employee)
    fail(400, 'TASK_EMPLOYEE_INVALID', 'Nhân viên không hoạt động hoặc không thuộc cơ sở.');
  return employee!;
}
async function taskFor(db: Database, req: Request, core: Core, session?: ClientSession) {
  const auth = core.context(req);
  const task = await phase10Store(db).tasks.findOne(
    {
      _id: id.parse(req.params.id),
      branchId: branch(req, core),
      ...(manager(auth) ? {} : { assignedTo: auth.user._id }),
    },
    { session },
  );
  if (!task) fail(404, 'TASK_NOT_FOUND', 'Không tìm thấy công việc.');
  return task!;
}
export function registerInternalTasks(app: Express, db: Database, core: Core) {
  const store = phase10Store(db);
  app.get('/api/operational-tasks/notifications', core.guard('tasks.view'), async (req, res) =>
    res.json({
      items: await db.db
        .collection('notifications')
        .find({
          userId: core.context(req).user._id,
          branchId: branch(req, core),
          type: /^INTERNAL_TASK_/,
          readAt: null,
        })
        .sort({ createdAt: -1 })
        .limit(50)
        .toArray(),
    }),
  );
  app.post(
    '/api/internal-task-notifications/:id/read',
    core.guard('tasks.view'),
    async (req, res) => {
      const result = await db.db
        .collection<{
          _id: string;
          userId: string;
          branchId: string;
          type: string;
          readAt: Date | null;
        }>('notifications')
        .updateOne(
          {
            _id: id.parse(req.params.id),
            userId: core.context(req).user._id,
            branchId: branch(req, core),
            type: /^INTERNAL_TASK_/,
          },
          { $set: { readAt: new Date() } },
        );
      if (!result.matchedCount) fail(404, 'NOTIFICATION_NOT_FOUND', 'Không tìm thấy thông báo.');
      res.json({ ok: true });
    },
  );
  app.get('/api/internal-task-options', core.guard('tasks.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core);
    const [employees, roles] = await Promise.all([
      db.users
        .find({
          status: 'ACTIVE',
          ...(manager(auth) ? {} : { _id: auth.user._id }),
          $or: [{ allBranches: true }, { branchIds: branchId }],
        })
        .project({ fullName: 1, employeeCode: 1, roleIds: 1 })
        .sort({ fullName: 1 })
        .toArray(),
      db.roles.find({ active: true }).project({ name: 1, code: 1 }).sort({ name: 1 }).toArray(),
    ]);
    res.json({ employees, roles });
  });
  app.get('/api/operational-tasks', core.guard('tasks.view'), async (req, res) => {
    const auth = core.context(req),
      now = new Date();
    const employeeId = req.query.employeeId ? id.parse(req.query.employeeId) : null;
    if (employeeId && employeeId !== auth.user._id && !manager(auth))
      fail(403, 'TASK_SCOPE_DENIED', 'Chỉ được xem việc của mình.');
    const filter: Filter<OperationalTask> = {
      branchId: branch(req, core),
      ...(!manager(auth) || req.query.mine === 'true'
        ? { assignedTo: auth.user._id }
        : employeeId
          ? { assignedTo: employeeId }
          : {}),
    };
    const status = z
      .enum(['OPEN', 'PENDING', 'IN_PROGRESS', 'BLOCKED', 'OVERDUE', 'COMPLETED', 'CANCELLED'])
      .optional()
      .parse(req.query.status);
    if (status === 'OVERDUE') {
      filter.status = { $in: [...taskOpenStatuses] };
      filter.dueAt = { $lt: now };
    } else if (status) {
      filter.status = status === 'PENDING' ? { $in: ['PENDING', 'OPEN'] } : status;
      if (taskOpenStatuses.includes(status as (typeof taskOpenStatuses)[number]))
        filter.$or = [{ dueAt: null }, { dueAt: { $gte: now } }];
    }
    if (req.query.scheduleId) filter.scheduleId = id.parse(req.query.scheduleId);
    if (req.query.today === 'true') {
      const office = await db.branches.findOne({ _id: filter.branchId });
      const start = Temporal.Instant.from(now.toISOString())
        .toZonedDateTimeISO(office?.timezone ?? 'Asia/Ho_Chi_Minh')
        .startOfDay();
      const day = start.toPlainDate().toString();
      const schedules = await store.schedules
        .find({ branchId: filter.branchId, date: day, status: { $ne: 'CANCELLED' } })
        .project({ _id: 1 })
        .toArray();
      filter.$and = [
        {
          $or: [
            {
              status: { $in: [...taskOpenStatuses] },
              $or: [
                { dueAt: null },
                { dueAt: { $lt: new Date(start.add({ days: 1 }).epochMilliseconds) } },
              ],
            },
            { completedAt: { $gte: new Date(start.epochMilliseconds) } },
            { scheduleId: { $in: schedules.map((item) => item._id) } },
          ],
        },
        { createdAt: { $lte: now } },
      ];
      // Hide future shift tasks; carry unfinished/overdue tasks into today's work.
      const future = await store.schedules
        .find({
          branchId: filter.branchId,
          startTime: { $gte: new Date(start.add({ days: 1 }).epochMilliseconds) },
        })
        .project({ _id: 1 })
        .toArray();
      filter.scheduleId = { $nin: future.map((item) => item._id) };
    }
    const page = Math.max(1, Number(req.query.page) || 1),
      limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    const [items, total] = await Promise.all([
      store.tasks
        .find(filter)
        .sort({ dueAt: 1, createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      store.tasks.countDocuments(filter),
    ]);
    const people = await db.users
      .find({
        _id: {
          $in: [...new Set(items.flatMap((task) => (task.assignedTo ? [task.assignedTo] : [])))],
        },
      })
      .project({ fullName: 1 })
      .toArray();
    res.json({
      items: items.map((task) => ({
        ...taskView(task, now),
        employeeName:
          people.find((person) => person._id === task.assignedTo)?.fullName ?? 'Chưa giao',
      })),
      total,
      page,
      limit,
      serverTime: now,
    });
  });
  app.get('/api/operational-tasks/report', core.guard('tasks.manage'), async (req, res) => {
    const branchId = branch(req, core),
      office = await db.branches.findOne({ _id: branchId });
    const start = Temporal.Now.zonedDateTimeISO(
      office?.timezone ?? 'Asia/Ho_Chi_Minh',
    ).startOfDay();
    const from = req.query.from
      ? z.iso.datetime({ offset: true }).parse(req.query.from)
      : start.toInstant().toString();
    const to = req.query.to
      ? z.iso.datetime({ offset: true }).parse(req.query.to)
      : req.query.from
        ? new Date(new Date(from).getTime() + 86400000).toISOString()
        : start.add({ days: 1 }).toInstant().toString();
    if (new Date(to) <= new Date(from))
      fail(400, 'TASK_REPORT_RANGE', 'Khoảng báo cáo không hợp lệ.');
    const tasks = (
      await store.tasks
        .find({
          branchId,
          $or: [
            { assignedAt: { $gte: new Date(from), $lt: new Date(to) } },
            {
              assignedAt: { $exists: false },
              createdAt: { $gte: new Date(from), $lt: new Date(to) },
            },
            { dueAt: { $gte: new Date(from), $lt: new Date(to) } },
            { completedAt: { $gte: new Date(from), $lt: new Date(to) } },
          ],
        })
        .toArray()
    ).map((task) => taskView(task));
    const summarize = (rows: typeof tasks) => ({
      total: rows.length,
      completed: rows.filter((task) => task.status === 'COMPLETED').length,
      pending: rows.filter((task) => ['PENDING', 'OPEN', 'BLOCKED'].includes(task.status)).length,
      inProgress: rows.filter((task) => task.status === 'IN_PROGRESS').length,
      overdue: rows.filter((task) => task.status === 'OVERDUE').length,
      required: rows.filter((task) => task.required).length,
      requiredCompleted: rows.filter((task) => task.required && task.status === 'COMPLETED').length,
      completionRate: rows.length
        ? rows.filter((task) => task.status === 'COMPLETED').length / rows.length
        : 0,
    });
    const people = await db.users
      .find({ _id: { $in: tasks.flatMap((task) => (task.assignedTo ? [task.assignedTo] : [])) } })
      .project({ fullName: 1 })
      .toArray();
    res.json({
      summary: summarize(tasks),
      employees: people.map((person) => ({
        employeeId: person._id,
        fullName: person.fullName,
        ...summarize(tasks.filter((task) => task.assignedTo === person._id)),
      })),
      positions: [...new Set(tasks.map((task) => task.roleId ?? 'UNASSIGNED'))].map((roleId) => ({
        roleId,
        ...summarize(tasks.filter((task) => (task.roleId ?? 'UNASSIGNED') === roleId)),
      })),
      from,
      to,
    });
  });
  app.get('/api/operational-tasks/:id', core.guard('tasks.view'), async (req, res) => {
    const task = await taskFor(db, req, core);
    const [employee, schedule, role] = await Promise.all([
      task.assignedTo
        ? db.users.findOne({ _id: task.assignedTo }, { projection: { fullName: 1 } })
        : null,
      task.scheduleId
        ? store.schedules.findOne({ _id: task.scheduleId, branchId: task.branchId })
        : null,
      task.roleId ? db.roles.findOne({ _id: task.roleId }, { projection: { name: 1 } }) : null,
    ]);
    const actors = await db.users
      .find({ _id: { $in: [...new Set(task.history?.map((item) => item.actorId) ?? [])] } })
      .project({ fullName: 1 })
      .toArray();
    res.json({
      ...taskView(task),
      history: task.history?.map((item) => ({
        ...item,
        actorName:
          actors.find((actor) => actor._id === item.actorId)?.fullName ??
          (item.actorId === 'SYSTEM' ? 'Hệ thống' : 'Nhân viên'),
      })),
      employeeName: employee?.fullName ?? 'Chưa giao',
      schedule,
      roleName: role?.name ?? 'Giao riêng',
    });
  });
  app.post('/api/operational-tasks', core.guard('tasks.create'), async (req, res) => {
    if (!manager(core.context(req)))
      fail(403, 'TASK_MANAGER_REQUIRED', 'Quản lý mới được giao công việc.');
    const data = internalTaskInput.parse(req.body),
      branchId = branch(req, core),
      hash = tokenHash(JSON.stringify({ branchId, ...data }));
    const row = await core.mutate(req, 'tasks.create', async (session, auth) => {
      await lockTaskCreation(db, session);
      const prior = await store.tasks.findOne({ idempotencyKey: data.idempotencyKey }, { session });
      if (prior) {
        if (prior.requestHash !== hash || prior.branchId !== branchId)
          fail(409, 'IDEMPOTENCY_CONFLICT', 'Mã giao việc đã dùng với nội dung khác.');
        return prior;
      }
      await employeeFor(db, data.assignedTo, branchId, session);
      const now = new Date();
      const task: OperationalTask = {
        ...base(auth.user._id),
        ...data,
        branchId,
        dueAt: new Date(data.dueAt),
        assignedAt: now,
        assignedBy: auth.user._id,
        updatedBy: auth.user._id,
        status: 'PENDING',
        completedAt: null,
        completedBy: null,
        requestHash: hash,
        checklistItems: data.checklistItems.map((item) => ({
          ...item,
          completed: false,
          completedAt: null,
          completedBy: null,
        })),
        history: [{ action: 'TASK_ASSIGN', actorId: auth.user._id, at: now, note: data.notes }],
      };
      await store.tasks.insertOne(task, { session });
      await taskNotification(db, task, 'INTERNAL_TASK_ASSIGNED', session);
      await core.record(req, session, auth.user, 'TASK_ASSIGN', 'tasks', task._id, null, task, [
        branchId,
      ]);
      return task;
    });
    res.status(201).json(row);
  });
  app.patch('/api/operational-tasks/:id', core.guard('tasks.manage'), async (req, res) => {
    const data = z
      .object({
        version: z.number().int(),
        assignedTo: id.optional(),
        title: z.string().trim().min(2).max(200).optional(),
        description: z.string().max(5000).optional(),
        dueAt: z.iso.datetime({ offset: true }).optional(),
        priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
        notes: z.string().max(2000).optional(),
      })
      .strict()
      .parse(req.body);
    const task = await core.mutate(req, 'tasks.manage', async (session, auth) => {
      const before = await taskFor(db, req, core, session);
      if (!taskOpenStatuses.includes(before.status as (typeof taskOpenStatuses)[number]))
        fail(409, 'TASK_CLOSED', 'Công việc đã đóng.');
      if (data.assignedTo) await employeeFor(db, data.assignedTo, before.branchId, session);
      const reassigned = Boolean(data.assignedTo && data.assignedTo !== before.assignedTo),
        now = new Date();
      const { version, dueAt, ...values } = data;
      const after = await store.tasks.findOneAndUpdate(
        { _id: before._id, version },
        {
          $set: {
            ...values,
            ...(dueAt ? { dueAt: new Date(dueAt) } : {}),
            ...(reassigned ? { assignedAt: now, assignedBy: auth.user._id } : {}),
            updatedBy: auth.user._id,
            updatedAt: now,
          },
          $inc: { version: 1 },
          $push: {
            history: {
              action: reassigned ? 'TASK_REASSIGN' : 'TASK_UPDATE',
              actorId: auth.user._id,
              at: now,
              note: data.notes ?? '',
            },
          },
        },
        { session, returnDocument: 'after' },
      );
      if (!after)
        fail(409, 'CONCURRENT_UPDATE', 'Công việc vừa thay đổi. Tải lại trước khi chỉnh.');
      if (reassigned) {
        await taskNotification(db, after!, 'INTERNAL_TASK_REASSIGNED', session);
        if (before.assignedTo)
          await taskNotification(
            db,
            after!,
            'INTERNAL_TASK_REASSIGNED',
            session,
            now,
            before.assignedTo,
          );
      }
      await core.record(
        req,
        session,
        auth.user,
        reassigned ? 'TASK_REASSIGN' : 'TASK_UPDATE',
        'tasks',
        before._id,
        before,
        after,
        [before.branchId],
      );
      return after!;
    });
    res.json(taskView(task));
  });
  app.post('/api/operational-tasks/:id/transition', core.guard('tasks.view'), async (req, res) => {
    const data = z
      .object({
        status: z.enum(['IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED']),
        notes: z.string().max(2000).optional(),
        version: z.number().int().optional(),
      })
      .strict()
      .parse(req.body);
    if (data.status === 'CANCELLED' && !manager(core.context(req)))
      fail(403, 'TASK_CANCEL_DENIED', 'Quản lý mới được hủy việc.');
    const row = await core.mutate(req, null, async (session, auth) => {
      const before = await taskFor(db, req, core, session);
      if (before.status === data.status && ['COMPLETED', 'CANCELLED'].includes(before.status))
        return before;
      if (!taskOpenStatuses.includes(before.status as (typeof taskOpenStatuses)[number]))
        fail(409, 'TASK_CLOSED', 'Công việc đã đóng.');
      if (
        data.status === 'COMPLETED' &&
        before.checklistItems?.some((item) => item.required && !item.completed)
      )
        fail(409, 'CHECKLIST_INCOMPLETE', 'Hoàn thành các mục bắt buộc trước.');
      const now = new Date(),
        action =
          data.status === 'COMPLETED'
            ? 'TASK_COMPLETE'
            : data.status === 'CANCELLED'
              ? 'TASK_CANCEL'
              : 'TASK_START';
      const after = await store.tasks.findOneAndUpdate(
        { _id: before._id, version: data.version ?? before.version },
        {
          $set: {
            status: data.status,
            ...(data.notes !== undefined ? { notes: data.notes } : {}),
            completedAt: data.status === 'COMPLETED' ? now : null,
            completedBy: data.status === 'COMPLETED' ? auth.user._id : null,
            updatedAt: now,
            updatedBy: auth.user._id,
          },
          $inc: { version: 1 },
          $push: { history: { action, actorId: auth.user._id, at: now, note: data.notes ?? '' } },
        },
        { session, returnDocument: 'after' },
      );
      if (!after)
        fail(409, 'CONCURRENT_UPDATE', 'Công việc vừa thay đổi. Tải lại trước khi cập nhật.');
      if (data.status === 'COMPLETED')
        await taskNotification(
          db,
          after!,
          'INTERNAL_TASK_COMPLETED',
          session,
          now,
          before.assignedBy,
        );
      await core.record(req, session, auth.user, action, 'tasks', before._id, before, after, [
        before.branchId,
      ]);
      return after!;
    });
    res.json(taskView(row));
  });
  app.patch(
    '/api/operational-tasks/:id/checklist/:itemId',
    core.guard('tasks.view'),
    async (req, res) => {
      const data = z
        .object({ completed: z.boolean(), version: z.number().int() })
        .strict()
        .parse(req.body);
      const row = await core.mutate(req, null, async (session, auth) => {
        const before = await taskFor(db, req, core, session);
        if (!taskOpenStatuses.includes(before.status as (typeof taskOpenStatuses)[number]))
          fail(409, 'TASK_CLOSED', 'Công việc đã đóng.');
        if (!before.checklistItems?.some((item) => item.id === req.params.itemId))
          fail(404, 'CHECKLIST_ITEM_NOT_FOUND', 'Không tìm thấy mục checklist.');
        const now = new Date(),
          items = before.checklistItems!.map((item) =>
            item.id === req.params.itemId
              ? {
                  ...item,
                  completed: data.completed,
                  completedAt: data.completed ? now : null,
                  completedBy: data.completed ? auth.user._id : null,
                }
              : item,
          );
        const required = items.filter((item) => item.required),
          completed =
            required.length > 0
              ? required.every((item) => item.completed)
              : items.every((item) => item.completed);
        const action = completed ? 'TASK_COMPLETE' : 'TASK_CHECKLIST_UPDATE';
        const after = await store.tasks.findOneAndUpdate(
          { _id: before._id, version: data.version },
          {
            $set: {
              checklistItems: items,
              status: completed ? 'COMPLETED' : 'IN_PROGRESS',
              completedAt: completed ? now : null,
              completedBy: completed ? auth.user._id : null,
              updatedAt: now,
              updatedBy: auth.user._id,
            },
            $inc: { version: 1 },
            $push: {
              history: {
                action,
                actorId: auth.user._id,
                at: now,
                note: req.params.itemId as string,
              },
            },
          },
          { session, returnDocument: 'after' },
        );
        if (!after)
          fail(409, 'CONCURRENT_UPDATE', 'Checklist vừa thay đổi. Tải lại trước khi cập nhật.');
        if (completed)
          await taskNotification(
            db,
            after!,
            'INTERNAL_TASK_COMPLETED',
            session,
            now,
            before.assignedBy,
          );
        await core.record(req, session, auth.user, action, 'tasks', before._id, before, after, [
          before.branchId,
        ]);
        return after!;
      });
      res.json(taskView(row));
    },
  );
  app.get('/api/internal-task-templates', core.guard('tasks.manage'), async (req, res) =>
    res.json({
      items: await store.taskTemplates
        .find({ branchId: branch(req, core) })
        .sort({ title: 1 })
        .toArray(),
    }),
  );
  const saveTemplate = async (req: Request, update: boolean) => {
    const { version, ...body } = req.body;
    const data = internalTaskTemplateInput.parse(body),
      branchId = branch(req, core);
    return core.mutate(req, 'tasks.manage', async (session, auth) => {
      await lockTaskCreation(db, session);
      if (!(await db.roles.findOne({ _id: data.roleId, active: true }, { session })))
        fail(400, 'TASK_ROLE_INVALID', 'Vai trò không hợp lệ.');
      const before = update
        ? await store.taskTemplates.findOne({ _id: id.parse(req.params.id), branchId }, { session })
        : null;
      if (update && !before) fail(404, 'TEMPLATE_NOT_FOUND', 'Không tìm thấy mẫu.');
      const row = {
        ...(before ?? base(auth.user._id)),
        ...data,
        branchId,
        updatedAt: new Date(),
        updatedBy: auth.user._id,
        version: (before?.version ?? 0) + 1,
      };
      if (update) {
        const result = await store.taskTemplates.replaceOne(
          { _id: row._id, branchId, version: z.number().int().parse(version) },
          row,
          { session },
        );
        if (!result.modifiedCount) fail(409, 'CONCURRENT_UPDATE', 'Mẫu vừa thay đổi.');
      } else await store.taskTemplates.insertOne(row, { session });
      await core.record(
        req,
        session,
        auth.user,
        update ? 'TASK_TEMPLATE_UPDATE' : 'TASK_TEMPLATE_CREATE',
        'tasks',
        row._id,
        before,
        row,
        [branchId],
      );
      if (row.active && row.frequency === 'PER_SHIFT') {
        const schedules = await store.schedules
          .find(
            {
              branchId,
              status: { $in: ['SCHEDULED', 'CONFIRMED'] },
              endTime: { $gte: new Date() },
              startTime: { $lte: new Date(Date.now() + 7 * 86400000) },
            },
            { session },
          )
          .toArray();
        for (const schedule of schedules) await generateScheduleTasks(db, schedule, session);
      }
      return row;
    });
  };
  app.post(
    '/api/internal-task-templates/defaults',
    core.guard('tasks.manage'),
    async (req, res) => {
      const branchId = branch(req, core);
      const created = await core.mutate(req, 'tasks.manage', async (session, auth) => {
        await lockTaskCreation(db, session);
        const created = await createDefaultTaskTemplates(db, branchId, auth.user._id, session);
        for (const taskId of created)
          await core.record(
            req,
            session,
            auth.user,
            'TASK_TEMPLATE_CREATE',
            'tasks',
            taskId,
            null,
            await store.taskTemplates.findOne({ _id: taskId }, { session }),
            [branchId],
          );
        const schedules = await store.schedules
          .find(
            {
              branchId,
              status: { $in: ['SCHEDULED', 'CONFIRMED'] },
              endTime: { $gte: new Date() },
              startTime: { $lte: new Date(Date.now() + 7 * 86400000) },
            },
            { session },
          )
          .toArray();
        for (const schedule of schedules) await generateScheduleTasks(db, schedule, session);
        return created;
      });
      res.json({ created });
    },
  );
  app.post('/api/internal-task-templates', core.guard('tasks.manage'), async (req, res) =>
    res.status(201).json(await saveTemplate(req, false)),
  );
  app.put('/api/internal-task-templates/:id', core.guard('tasks.manage'), async (req, res) =>
    res.json(await saveTemplate(req, true)),
  );
  app.get(
    '/api/attendance/:id/required-tasks',
    core.guard('attendance.check_out'),
    async (req, res) => {
      const attendance = await store.attendance.findOne({
        _id: id.parse(req.params.id),
        employeeId: core.context(req).user._id,
      });
      if (!attendance) fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy chấm công.');
      res.json({
        items: await requiredTasksBeforeCheckout(
          db,
          attendance!.employeeId,
          attendance!.scheduleId,
        ),
      });
    },
  );
}
