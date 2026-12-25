import { Temporal } from '@js-temporal/polyfill';
import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { base } from "../../shared/business-context.js";
import { audit } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import type { EmployeeSchedule, InternalTaskTemplate, OperationalTask } from "../../shared/contracts/workforce.js";

export const taskOpenStatuses = ['OPEN', 'PENDING', 'IN_PROGRESS', 'BLOCKED', 'OVERDUE'] as const;
export async function lockTaskCreation(db: Database, session: ClientSession) {
  await db.db
    .collection<{ _id: string; seq: number }>('counters')
    .updateOne({ _id: 'internal-task-writes' }, { $inc: { seq: 1 } }, { session });
}
export function taskView(task: OperationalTask, now = new Date()) {
  return {
    ...task,
    status:
      taskOpenStatuses.includes(task.status as (typeof taskOpenStatuses)[number]) &&
      task.dueAt &&
      task.dueAt < now
        ? 'OVERDUE'
        : task.status,
  };
}
export async function taskNotification(
  db: Database,
  task: OperationalTask,
  type: string,
  session: ClientSession,
  now = new Date(),
  recipient = task.assignedTo,
) {
  if (!recipient) return;
  const title: Record<string, string> = {
    INTERNAL_TASK_ASSIGNED: 'Bạn vừa được giao việc mới',
    INTERNAL_TASK_REASSIGNED: 'Công việc vừa được phân công lại',
    INTERNAL_TASK_DUE_SOON: 'Công việc sắp đến hạn',
    INTERNAL_TASK_OVERDUE: 'Công việc quá hạn',
    INTERNAL_TASK_COMPLETED: 'Công việc đã hoàn thành',
    INTERNAL_TASK_SHIFT_ENDING: 'Còn checklist bắt buộc trước khi ra ca',
  };
  const key = `internal-task:${type}:${task._id}:${recipient}:${task.assignedAt?.toISOString() ?? task.createdAt.toISOString()}:${type === 'INTERNAL_TASK_DUE_SOON' || type === 'INTERNAL_TASK_OVERDUE' ? task.dueAt?.toISOString() : ''}`;
  await db.db.collection('notifications').updateOne(
    { dedupeKey: key },
    {
      $setOnInsert: {
        ...base('SYSTEM'),
        userId: recipient,
        branchId: task.branchId,
        type,
        title: title[type] ?? type,
        message: task.title,
        severity: type.includes('OVERDUE') || type.includes('SHIFT_ENDING') ? 'WARNING' : 'INFO',
        entityType: 'InternalTask',
        entityId: task._id,
        readAt: null,
        createdAt: now,
        metadata: { dueAt: task.dueAt, href: `/tasks?taskId=${task._id}` },
      },
    },
    { upsert: true, session },
  );
}
async function generatedAudit(
  db: Database,
  session: ClientSession,
  task: OperationalTask,
  action: string,
  before: OperationalTask | null = null,
) {
  await audit(db, session, {
    actorId: 'SYSTEM',
    actorName: 'Hệ thống',
    action,
    module: 'tasks',
    entityType: 'tasks',
    entityId: task._id,
    branchId: task.branchId,
    branchIds: [task.branchId],
    before,
    after: task,
    metadata: { templateId: task.templateId, scheduleId: task.scheduleId },
    ip: '',
    userAgent: 'internal-task-worker',
  });
}
async function generate(
  db: Database,
  template: InternalTaskTemplate,
  employeeId: string,
  scope: string,
  dueAt: Date,
  session: ClientSession,
  scheduleId: string | null,
  now: Date,
) {
  const store = phase10Store(db),
    generationKey = `${employeeId}:${scope}:${template._id}`;
  await lockTaskCreation(db, session);
  const row: OperationalTask = {
    ...base('SYSTEM'),
    branchId: template.branchId,
    title: template.title,
    description: template.description,
    type: 'INTERNAL',
    priority: template.priority,
    assignedTo: employeeId,
    assignedBy: template.updatedBy,
    assignedAt: now,
    dueAt,
    status: 'PENDING',
    templateId: template._id,
    scheduleId,
    roleId: template.roleId,
    required: template.required,
    generationKey,
    relatedEntityType: '',
    relatedEntityId: '',
    completedAt: null,
    completedBy: null,
    notes: '',
    updatedBy: 'SYSTEM',
    checklistItems: template.checklistItems.map((item) => ({
      ...item,
      completed: false,
      completedAt: null,
      completedBy: null,
    })),
    history: [{ action: 'TASK_ASSIGN', actorId: 'SYSTEM', at: now, note: 'Sinh từ mẫu checklist' }],
  };
  const result = await store.tasks.updateOne(
    { generationKey },
    { $setOnInsert: row },
    { upsert: true, session },
  );
  if (result.upsertedCount) {
    await taskNotification(db, row, 'INTERNAL_TASK_ASSIGNED', session, now);
    await generatedAudit(db, session, row, 'TASK_ASSIGN');
  }
  return result.upsertedCount;
}
export async function generateScheduleTasks(
  db: Database,
  schedule: EmployeeSchedule,
  session: ClientSession,
  now = new Date(),
) {
  if (schedule.status === 'CANCELLED' || schedule.status === 'COMPLETED' || schedule.endTime < now)
    return 0;
  const employee = await db.users.findOne(
    {
      _id: schedule.employeeId,
      status: 'ACTIVE',
      $or: [{ allBranches: true }, { branchIds: schedule.branchId }],
    },
    { session },
  );
  if (!employee) return 0;
  const templates = await phase10Store(db)
    .taskTemplates.find(
      {
        branchId: schedule.branchId,
        roleId: { $in: employee.roleIds },
        active: true,
        frequency: 'PER_SHIFT',
      },
      { session },
    )
    .toArray();
  if (!templates.length) return 0;
  const existing = await phase10Store(db)
    .tasks.find(
      {
        scheduleId: schedule._id,
        templateId: { $in: templates.map((template) => template._id) },
        assignedTo: employee._id,
      },
      { session },
    )
    .toArray();
  const missing = templates.filter(
    (template) => !existing.some((task) => task.templateId === template._id),
  );
  if (!missing.length) return 0;
  // Claim the schedule when adding tasks, so an edit/delete cannot race generation.
  const current = await phase10Store(db).schedules.findOneAndUpdate(
    { _id: schedule._id, status: { $in: ['SCHEDULED', 'CONFIRMED'] }, endTime: { $gte: now } },
    { $inc: { version: 1 } },
    { session, returnDocument: 'after' },
  );
  if (!current) return 0;
  Object.assign(schedule, current);
  schedule = current;
  let count = 0;
  for (const template of missing) {
    const anchor = template.dueAnchor === 'END' ? schedule.endTime : schedule.startTime;
    const dueAt = new Date(
      anchor.getTime() +
        (template.dueAnchor === 'END' ? -1 : 1) * template.defaultDueOffset * 60000,
    );
    count += await generate(
      db,
      template,
      employee._id,
      schedule._id,
      dueAt,
      session,
      schedule._id,
      now,
    );
  }
  return count;
}
export async function requiredTasksBeforeCheckout(
  db: Database,
  employeeId: string,
  scheduleId: string,
) {
  const schedule = await phase10Store(db).schedules.findOne({ _id: scheduleId, employeeId });
  if (!schedule) return [];
  const branch = await db.branches.findOne({ _id: schedule.branchId });
  const dayStart = new Date(
    Temporal.Instant.from(schedule.startTime.toISOString())
      .toZonedDateTimeISO(branch?.timezone ?? 'Asia/Ho_Chi_Minh')
      .startOfDay().epochMilliseconds,
  );
  return phase10Store(db)
    .tasks.find({
      branchId: schedule.branchId,
      assignedTo: employeeId,
      required: true,
      status: { $in: [...taskOpenStatuses] },
      $or: [{ scheduleId }, { dueAt: { $gte: dayStart, $lte: schedule.endTime } }],
    })
    .project<OperationalTask>({ title: 1, dueAt: 1, required: 1 })
    .toArray();
}
export async function syncScheduleTasks(
  db: Database,
  schedule: EmployeeSchedule,
  actorId: string,
  session: ClientSession,
  cancelled = false,
) {
  const store = phase10Store(db),
    now = new Date();
  const tasks = await store.tasks
    .find({ scheduleId: schedule._id, status: { $in: [...taskOpenStatuses] } }, { session })
    .toArray();
  for (const task of tasks) {
    const template = task.templateId
      ? await store.taskTemplates.findOne({ _id: task.templateId }, { session })
      : null;
    const dueAt = template
      ? new Date(
          (template.dueAnchor === 'END' ? schedule.endTime : schedule.startTime).getTime() +
            (template.dueAnchor === 'END' ? -1 : 1) * template.defaultDueOffset * 60000,
        )
      : task.dueAt;
    const action = cancelled ? 'TASK_CANCEL' : 'TASK_UPDATE';
    const after = await store.tasks.findOneAndUpdate(
      { _id: task._id, version: task.version },
      {
        $set: {
          ...(cancelled ? { status: 'CANCELLED' as const } : { dueAt }),
          updatedAt: now,
          updatedBy: actorId,
        },
        $inc: { version: 1 },
        $push: {
          history: {
            action,
            actorId,
            at: now,
            note: cancelled ? 'Ca làm bị hủy' : 'Cập nhật hạn theo ca làm',
          },
        },
      },
      { session, returnDocument: 'after' },
    );
    if (after)
      await audit(db, session, {
        actorId,
        actorName: 'Nhân sự',
        action,
        module: 'tasks',
        entityType: 'tasks',
        entityId: task._id,
        branchId: task.branchId,
        branchIds: [task.branchId],
        before: task,
        after,
        metadata: { scheduleId: schedule._id },
        ip: '',
        userAgent: 'schedule-task-sync',
      });
  }
}
export async function runInternalTaskCycle(db: Database, now = new Date()) {
  const store = phase10Store(db);
  const schedules = await store.schedules
    .find({
      status: { $in: ['SCHEDULED', 'CONFIRMED'] },
      endTime: { $gte: now },
      startTime: { $lte: new Date(now.getTime() + 7 * 86400000) },
    })
    .toArray();
  let generated = 0;
  for (const schedule of schedules)
    generated += await db.transaction((session) =>
      generateScheduleTasks(db, schedule, session, now),
    );
  const templates = await store.taskTemplates
    .find({ active: true, frequency: { $ne: 'PER_SHIFT' } })
    .toArray();
  for (const template of templates) {
    const branch = await db.branches.findOne({ _id: template.branchId, active: true });
    if (!branch) continue;
    const day = Temporal.Instant.from(now.toISOString())
      .toZonedDateTimeISO(branch.timezone)
      .toPlainDate();
    const period =
      template.frequency === 'WEEKLY'
        ? day.subtract({ days: day.dayOfWeek - 1 })
        : template.frequency === 'MONTHLY'
          ? day.with({ day: 1 })
          : day;
    if (template.frequency === 'CUSTOM' && !template.customDates.includes(day.toString())) continue;
    const employees = await db.users
      .find({
        status: 'ACTIVE',
        roleIds: template.roleId,
        $or: [{ allBranches: true }, { branchIds: template.branchId }],
      })
      .toArray();
    const start = period.toZonedDateTime({ timeZone: branch.timezone, plainTime: '00:00' });
    const end =
      template.frequency === 'WEEKLY'
        ? start.add({ weeks: 1 })
        : template.frequency === 'MONTHLY'
          ? start.add({ months: 1 })
          : start.add({ days: 1 });
    const dueAt = new Date(
      template.dueAnchor === 'END'
        ? end.epochMilliseconds - template.defaultDueOffset * 60000
        : start.epochMilliseconds + template.defaultDueOffset * 60000,
    );
    for (const employee of employees)
      generated += await db.transaction((session) =>
        generate(
          db,
          template,
          employee._id,
          `${template.frequency}:${period}`,
          dueAt,
          session,
          null,
          now,
        ),
      );
  }
  // Serialize each task with the same version guard used by staff updates.
  const open = await store.tasks.find({ status: { $in: [...taskOpenStatuses] } }).toArray();
  for (const row of open)
    await db.transaction(async (session) => {
      const task = await store.tasks.findOne(
        { _id: row._id, status: { $in: [...taskOpenStatuses] } },
        { session },
      );
      if (!task) return;
      const schedule = task.scheduleId
        ? await store.schedules.findOne({ _id: task.scheduleId }, { session })
        : null;
      if (task.scheduleId && (!schedule || schedule.status === 'CANCELLED')) {
        const after = await store.tasks.findOneAndUpdate(
          { _id: task._id, version: task.version },
          {
            $set: { status: 'CANCELLED', updatedAt: now, updatedBy: 'SYSTEM' },
            $inc: { version: 1 },
            $push: {
              history: { action: 'TASK_CANCEL', actorId: 'SYSTEM', at: now, note: 'Ca làm đã hủy' },
            },
          },
          { session, returnDocument: 'after' },
        );
        if (after) await generatedAudit(db, session, after, 'TASK_CANCEL', task);
        return;
      }
      // Claim a write before sending reminders so completion/reassignment cannot race.
      await store.tasks.updateOne(
        { _id: task._id, version: task.version },
        { $inc: { version: 1 } },
        { session },
      );
      if (task.dueAt && task.dueAt <= now)
        await taskNotification(db, task, 'INTERNAL_TASK_OVERDUE', session, now);
      else if (task.dueAt && task.dueAt.getTime() - now.getTime() <= 30 * 60000)
        await taskNotification(db, task, 'INTERNAL_TASK_DUE_SOON', session, now);
      if (
        task.required &&
        schedule &&
        schedule.endTime.getTime() - now.getTime() <= 15 * 60000 &&
        schedule.endTime > now
      )
        await taskNotification(db, task, 'INTERNAL_TASK_SHIFT_ENDING', session, now);
    });
  return { generated };
}
