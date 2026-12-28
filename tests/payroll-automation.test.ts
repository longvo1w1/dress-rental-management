import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database } from "../server/db";
import { seed } from "../server/seed";
import { phase10Store } from "../server/shared/database/workforce-store";
import { base } from "../server/shared/business-context";
import { runPayrollAutomation } from "../server/modules/payroll/payroll-automation";
import { calculatePayrollPreview } from "../server/modules/payroll/payroll-calculation";
import { payrollSource, payrollValidation } from "../server/modules/payroll/payroll-source";
import { payrollExportFilename } from "../server/modules/payroll/payroll-export-filename";
import { payrollWeek } from "../server/modules/payroll/weekly-payroll-periods";

let mongo: MongoMemoryReplSet, db: Database;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'payroll_automation_synthetic').connect();
  await seed(db, 'automation_test_admin', 'Synthetic-Automation-Only-42!');
  const branch = (await db.branches.findOne({ active: true }))!,
    user = (await db.users.findOne({ username: 'automation_test_admin' }))!;
  await phase10Store(db).salaryStructures.insertOne({
    ...base(user._id),
    branchId: branch._id,
    employeeId: user._id,
    payType: 'HOURLY',
    baseAmount: 25000,
    monthlySalary: 0,
    hourlyRate: 25000,
    shiftRate: 0,
    overtimeRate: 0,
    standardWorkingDays: 26,
    normalOvertimeMultiplier: 1.5,
    weekendOvertimeMultiplier: 2,
    holidayOvertimeMultiplier: 3,
    reason: 'Synthetic hourly contract',
    allowances: 0,
    allowanceItems: [],
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    active: true,
  });
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});

it('uses Sunday through Saturday and branch-local export dates, including DST', () => {
  expect(payrollWeek(new Date('2026-11-07T16:59:59Z'))).toMatchObject({
    from: '2026-11-01',
    to: '2026-11-07',
  });
  expect(payrollWeek(new Date('2026-11-07T17:00:00Z'))).toMatchObject({
    from: '2026-11-08',
    to: '2026-11-14',
  });
  const dst = payrollWeek(new Date('2026-03-08T12:00Z'), 'America/New_York');
  expect(+dst.periodEnd - +dst.periodStart).toBe(167 * 3600000);
  expect(payrollExportFilename(new Date('2026-11-06T18:00Z'), 'Asia/Ho_Chi_Minh')).toBe(
    'bang_luong_07_11_2026.xlsx',
  );
  expect(payrollExportFilename(new Date('2026-11-06T18:00Z'), 'America/New_York')).toBe(
    'bang_luong_06_11_2026.xlsx',
  );
});

it('commits one daily preview under concurrency, catches up, freezes expired and submitted periods', async () => {
  const now = new Date('2026-11-01T03:00Z');
  const both = await Promise.all([runPayrollAutomation(db, now), runPayrollAutomation(db, now)]);
  expect(both.flatMap((r) => r.errors)).toEqual([]);
  const s = phase10Store(db),
    periods = await s.payrollPeriods.find({ createdSource: 'AUTOMATIC' }).toArray();
  const branchCount = await db.branches.countDocuments({ active: true });
  expect(periods).toHaveLength(branchCount);
  expect(await db.audits.countDocuments({ action: 'AUTOMATIC_DAILY_PREVIEW' })).toBe(branchCount);
  const target = periods[0];
  const entry = await s.payrollEntries.findOne({ periodId: target._id });
  expect(entry).not.toBeNull();
  await s.payrollEntries.updateOne(
    { _id: entry!._id },
    { $set: { bonus: 1234, adjustmentReason: 'Keep explicit manual bonus' } },
  );
  await runPayrollAutomation(db, new Date('2026-11-02T03:00Z'));
  if (entry)
    expect(
      await s.payrollEntries.findOne({ periodId: target._id, employeeId: entry.employeeId }),
    ).toMatchObject({ bonus: 1234 });
  await runPayrollAutomation(db, new Date('2026-11-06T03:00Z'));
  await runPayrollAutomation(db, new Date('2026-11-07T16:59:00Z'));
  expect((await s.payrollPeriods.findOne({ _id: target._id }))?.status).toBe('DRAFT');
  await s.payrollPeriods.updateOne({ _id: target._id }, { $set: { status: 'SUBMITTED_TO_ADMIN' } });
  const sealed = await s.payrollPeriods.findOne({ _id: target._id });
  const result = await runPayrollAutomation(db, new Date('2026-11-15T03:00Z'));
  expect(result.errors).toEqual([]);
  expect(await s.payrollPeriods.findOne({ _id: target._id })).toEqual(sealed);
  expect(await s.payrollPeriods.countDocuments({ createdSource: 'AUTOMATIC' })).toBe(
    branchCount * 3,
  );
  const expired = await s.payrollPeriods.findOne({ from: '2026-11-08' });
  expect(expired?.status).toBe('MANAGER_REVIEW');
  expect(expired?.calculatedAt).toBeNull(); // no invented historical preview on catch-up
  const frozen = await s.payrollPeriods.findOne({ _id: expired!._id });
  await runPayrollAutomation(db, new Date('2026-11-16T03:00Z'));
  expect(await s.payrollPeriods.findOne({ _id: expired!._id })).toEqual(frozen);
  const current = (await s.payrollPeriods.findOne({ from: '2026-11-15' }))!;
  await s.payrollPeriods.updateOne({ _id: current._id }, { $set: { status: 'FINALIZED' } });
  const finalized = await s.payrollPeriods.findOne({ _id: current._id });
  await runPayrollAutomation(db, new Date('2026-11-17T03:00Z'));
  expect(await s.payrollPeriods.findOne({ _id: current._id })).toEqual(finalized);
});

it('a failed preview rolls back its effects/checkpoint and retries after restart', async () => {
  const now = new Date('2026-11-22T03:00Z'),
    original = db.transaction.bind(db);
  const spy = vi.spyOn(db, 'transaction').mockImplementation((fn) =>
    original(async (session) => {
      const result = await fn(session);
      if (result === 'REFRESHED') throw new Error('Synthetic outage before preview commit');
      return result;
    }),
  );
  const failed = await runPayrollAutomation(db, now);
  spy.mockRestore();
  expect(failed.errors.length).toBeGreaterThan(0);
  const s = phase10Store(db),
    period = (await s.payrollPeriods.findOne({ from: '2026-11-22' }))!;
  expect(period.calculatedAt).toBeNull();
  expect(await s.payrollEntries.countDocuments({ periodId: period._id })).toBe(0);
  expect(
    await db.db.collection('payrollAutomationFailures').countDocuments({ periodId: period._id }),
  ).toBe(1);
  expect((await runPayrollAutomation(db, now)).errors).toEqual([]);
  expect((await s.payrollPeriods.findOne({ _id: period._id }))?.calculatedAt).toEqual(now);
  expect(await s.payrollEntries.countDocuments({ periodId: period._id })).toBe(1);
});

it('monthly salary without attendance or shifts remains payable; attendance changes alone do not stale its checkpoint', async () => {
  const s = phase10Store(db),
    branch = (await db.branches.findOne({ active: true }))!,
    template = (await db.users.findOne({ username: 'automation_test_admin' }))!;
  const user = {
    ...template,
    _id: base(template._id)._id,
    username: 'synthetic_monthly_employee',
    employeeCode: 'SYN_MONTHLY',
    roleIds: [(await db.roles.findOne({ code: 'MANAGER' }))!._id],
    branchIds: [branch._id],
    allBranches: false,
  };
  await db.users.insertOne(user);
  await s.salaryStructures.deleteMany({ branchId: branch._id });
  await s.salaryStructures.insertOne({
    ...base(user._id),
    branchId: branch._id,
    employeeId: user._id,
    payType: 'MONTHLY',
    baseAmount: 9000000,
    monthlySalary: 9000000,
    hourlyRate: 0,
    shiftRate: 0,
    overtimeRate: 0,
    standardWorkingDays: 26,
    normalOvertimeMultiplier: 1.5,
    weekendOvertimeMultiplier: 2,
    holidayOvertimeMultiplier: 3,
    reason: 'Synthetic approved contract',
    allowances: 100000,
    allowanceItems: [],
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    active: true,
  });
  const period = {
    ...base(user._id),
    ...payrollWeek(new Date('2026-11-02T00:00Z')),
    branchId: branch._id,
    code: 'MONTHLY_TEST',
    name: 'Synthetic month',
    from: '2026-11-01',
    to: '2026-11-30',
    periodType: 'MONTHLY' as const,
    status: 'DRAFT' as const,
    attendanceClosedAt: null,
    attendanceClosedBy: null,
    calculatedAt: null,
    approvedBy: null,
    approvedAt: null,
    managerId: null,
    managerApprovedAt: null,
    managerNote: '',
    finalizedBy: null,
    finalizedAt: null,
    finalAmount: null,
    lockedBy: null,
    lockedAt: null,
    paidAt: null,
  };
  await s.payrollPeriods.insertOne(period);
  await db.transaction((session) =>
    calculatePayrollPreview(db, session, branch._id, period._id, user._id),
  );
  const entry = await s.payrollEntries.findOne({ periodId: period._id, employeeId: user._id });
  expect(entry).toMatchObject({
    basePay: 9000000,
    allowances: 100000,
    netPay: 9100000,
    workedMinutes: 0,
  });
  const fingerprint = (await payrollSource(db, period)).fingerprint;
  await s.attendance.insertOne({
    ...base(user._id),
    employeeId: user._id,
    branchId: branch._id,
    scheduleId: 'missing-synthetic-schedule',
    date: '2026-11-02',
    checkInAt: null,
    checkOutAt: null,
    status: 'PRESENT',
    source: 'SELF',
    adjustmentReason: '',
    approvedBy: null,
    idempotencyKey: 'synthetic-missing',
  });
  expect((await payrollSource(db, period)).fingerprint).toBe(fingerprint);
  // Existing explicitly approved financial deduction is retained; an ON_LEAVE
  // punch alone is never treated as permission to invent a monthly deduction.
  await s.payrollEntries.updateOne(
    { _id: entry!._id },
    { $set: { deductions: 100000, adjustmentReason: 'Approved unpaid leave deduction' } },
  );
  await db.transaction((session) =>
    calculatePayrollPreview(db, session, branch._id, period._id, user._id),
  );
  expect(
    await s.payrollEntries.findOne({ periodId: period._id, employeeId: user._id }),
  ).toMatchObject({ basePay: 9000000, deductions: 100000, netPay: 9000000 });
  const current = (await s.payrollPeriods.findOne({ _id: period._id }))!;
  expect(
    (await payrollValidation(db, current)).blockers.filter((b) =>
      /ATTENDANCE|TIMESTAMP|SCHEDULE|CHECKPOINT|RECALCULATION/.test(b.code),
    ),
  ).toEqual([]);
  const weekly = (await s.payrollPeriods.findOne({ branchId: branch._id, periodType: 'WEEKLY' }))!;
  const allocation = (await payrollValidation(db, weekly)).blockers.find(
    (b) => b.code === 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED',
  );
  expect(allocation?.message).toContain('lương tháng theo tuần');
  expect(allocation?.resolution).toContain('Mở bảng lương tháng');
  expect(allocation?.message + ' ' + allocation?.resolution).not.toContain('?');
  const profile = (await s.salaryStructures.findOne({ employeeId: user._id }))!;
  await s.salaryStructures.updateOne(
    { _id: profile._id },
    { $set: { effectiveFrom: '2026-11-15' } },
  );
  await expect(
    db.transaction((session) =>
      calculatePayrollPreview(db, session, branch._id, period._id, user._id),
    ),
  ).rejects.toMatchObject({ code: 'MONTHLY_PARTIAL_CONTRACT_PRORATION_UNCONFIGURED' });
  await s.salaryStructures.updateOne(
    { _id: profile._id },
    { $set: { effectiveFrom: '2026-01-01' } },
  );
  await s.payrollPeriods.updateOne({ _id: period._id }, { $set: { status: 'FINALIZED' } });
  await expect(
    db.transaction((session) =>
      calculatePayrollPreview(db, session, branch._id, period._id, user._id),
    ),
  ).rejects.toMatchObject({ code: 'PAYROLL_LOCKED' });
});
