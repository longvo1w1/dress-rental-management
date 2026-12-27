import { randomUUID } from 'node:crypto';
import type { Database } from "../../db.js";
import { defaultRoles } from "../../../shared/permissions.js";
export async function initializePhase10(db: Database) {
  const names = [
    'scheduleLocks',
    'workShifts',
    'employeeSchedules',
    'shiftRequests',
    'employeeAttendance',
    'attendanceAdjustments',
    'attendancePayrollReviews',
    'attendancePeriods',
    'attendancePenaltyPolicies',
    'attendancePenalties',
    'overtimeRecords',
    'salaryStructures',
    'payrollPeriods',
    'payrollEntries',
    'payslips',
    'operationalTasks',
    'internalTaskTemplates',
    'purchaseOrders',
    'purchaseOrderItems',
    'goodsReceipts',
    'assets',
    'maintenanceSchedules',
    'approvalRequests',
  ];
  const existing = new Set((await db.db.listCollections().toArray()).map((x) => x.name));
  for (const n of names) if (!existing.has(n)) await db.db.createCollection(n);
  const c = (n: string) => db.db.collection(n);
  await c('attendancePeriods').createIndex({ branchId: 1, from: 1, to: 1 }, { unique: true });
  await c('workShifts').createIndexes([
    { key: { branchId: 1, code: 1 }, unique: true },
    { key: { branchId: 1, active: 1 } },
  ]);
  await c('employeeSchedules').createIndexes([
    { key: { employeeId: 1, startTime: 1, endTime: 1 } },
    { key: { branchId: 1, date: 1, status: 1 } },
  ]);
  await c('shiftRequests').createIndexes([
    { key: { branchId: 1, status: 1, submittedAt: -1 } },
    { key: { employeeId: 1, weekStart: 1, status: 1 } },
    {
      key: { activeKey: 1 },
      unique: true,
      partialFilterExpression: { activeKey: { $type: 'string' } },
    },
  ]);
  await c('attendanceAdjustments').createIndexes([
    { key: { branchId: 1, status: 1, createdAt: -1 } },
    { key: { attendanceId: 1, status: 1 } },
  ]);
  await c('attendancePayrollReviews').createIndex({ branchId: 1, employeeId: 1, date: 1 });
  await c('attendancePenaltyPolicies').createIndex({ branchId: 1, version: 1 }, { unique: true });
  await c('attendancePenalties').createIndexes([
    {
      key: { activeKey: 1 },
      unique: true,
      partialFilterExpression: { activeKey: { $type: 'string' } },
    },
    { key: { branchId: 1, employeeId: 1, date: 1, status: 1 } },
  ]);
  await c('overtimeRecords').createIndexes([
    { key: { branchId: 1, workDate: -1, status: 1 } },
    { key: { employeeId: 1, workDate: -1 } },
    {
      key: { attendanceId: 1 },
      unique: true,
      partialFilterExpression: { attendanceId: { $type: 'string' } },
    },
    { key: { idempotencyKey: 1 }, unique: true },
  ]);
  await c('salaryStructures').createIndexes([
    { key: { branchId: 1, employeeId: 1, effectiveFrom: -1 } },
    { key: { employeeId: 1, active: 1 } },
  ]);
  await c('payrollPeriods').createIndexes([
    {
      key: { idempotencyKey: 1 },
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
    { key: { branchId: 1, from: 1, to: 1 }, unique: true },
    { key: { branchId: 1, status: 1 } },
  ]);
  await c('payrollEntries').createIndexes([
    { key: { periodId: 1, employeeId: 1 }, unique: true },
    { key: { branchId: 1, employeeId: 1, createdAt: -1 } },
  ]);
  await c('payslips').createIndexes([
    { key: { periodId: 1, employeeId: 1 }, unique: true },
    { key: { employeeId: 1, publishedAt: -1 } },
  ]);
  await c('payrollPeriods').updateMany(
    { status: 'ADMIN_REVIEW' },
    { $set: { status: 'SUPER_ADMIN_REVIEW' } },
  );
  await c('payrollEntries').updateMany(
    { status: 'ADMIN_REVIEW' },
    { $set: { status: 'SUPER_ADMIN_REVIEW' } },
  );
  await c('employeeAttendance').createIndexes([
    { key: { scheduleId: 1 }, unique: true },
    { key: { idempotencyKey: 1 }, unique: true },
    { key: { branchId: 1, date: 1, status: 1 } },
  ]);
  await c('operationalTasks').createIndex({ branchId: 1, status: 1, dueAt: 1 });
  await c('operationalTasks').createIndexes([
    { key: { branchId: 1, assignedTo: 1, dueAt: 1 } },
    {
      key: { generationKey: 1 },
      unique: true,
      partialFilterExpression: { generationKey: { $type: 'string' } },
    },
    {
      key: { idempotencyKey: 1 },
      unique: true,
      partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    },
  ]);
  await c('internalTaskTemplates').createIndexes([
    { key: { branchId: 1, roleId: 1, active: 1 } },
    {
      key: { branchId: 1, defaultKey: 1 },
      unique: true,
      partialFilterExpression: { defaultKey: { $type: 'string' } },
    },
  ]);
  await c('purchaseOrders').createIndexes([
    { key: { poNumber: 1 }, unique: true },
    { key: { idempotencyKey: 1 }, unique: true },
    { key: { branchId: 1, status: 1, orderDate: -1 } },
  ]);
  await c('purchaseOrderItems').createIndex({ purchaseOrderId: 1, productId: 1 }, { unique: true });
  await c('goodsReceipts').createIndexes([
    { key: { receiptNumber: 1 }, unique: true },
    { key: { idempotencyKey: 1 }, unique: true },
    { key: { purchaseOrderId: 1, receivedAt: -1 } },
  ]);
  await c('assets').createIndexes([
    { key: { assetCode: 1 }, unique: true },
    { key: { branchId: 1, status: 1 } },
    { key: { serialNumber: 1 }, unique: true, sparse: true },
  ]);
  await c('maintenanceSchedules').createIndex({ branchId: 1, active: 1, nextDueAt: 1 });
  await c('approvalRequests').createIndexes([
    { key: { branchId: 1, status: 1, createdAt: -1 } },
    { key: { entityType: 1, entityId: 1, status: 1 } },
  ]);
  for (const key of [
    'work-shift',
    'purchase-order',
    'goods-receipt',
    'asset',
    'payroll-period',
    'internal-task-writes',
  ])
    await db.db
      .collection<{ _id: string; seq: number }>('counters')
      .updateOne({ _id: key }, { $setOnInsert: { seq: 0 } }, { upsert: true });
  const prefixes = [
    'workforce.',
    'schedules.',
    'attendance.',
    'overtime.',
    'payroll.',
    'payslip.',
    'salary_structure.',
    'attendance_penalty.',
    'tasks.',
    'procurement.',
    'assets.',
    'approvals.',
    'executive.',
    'data_quality.',
  ];
  for (const grants of Object.values(defaultRoles))
    for (const code of grants.filter((p) => prefixes.some((x) => p.startsWith(x))))
      await db.db
        .collection<{ _id: string; code: string; module: string }>('permissions')
        .updateOne(
          { code },
          { $setOnInsert: { _id: randomUUID(), code, module: code.split('.')[0] } },
          { upsert: true },
        );
  for (const [code, grants] of Object.entries(defaultRoles)) {
    const add = grants.filter((p) => prefixes.some((x) => p.startsWith(x)));
    if (add.length)
      await db.roles.updateOne(
        { code, isSystem: true },
        { $addToSet: { permissions: { $each: add } } },
      );
  }
}
