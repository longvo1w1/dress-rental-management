import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database } from '../server/db.js';
import { seed } from '../server/seed.js';
import { base } from '../server/shared/business-context.js';
import { phase10Store } from '../server/shared/database/workforce-store.js';
import { cleanupAutomaticOvertime } from '../server/modules/attendance/automatic-overtime-cleanup.js';
import type { OvertimeRecord } from '../server/shared/contracts/workforce.js';

let mongo: MongoMemoryReplSet, db: Database;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'automatic_ot_cleanup_synthetic').connect();
  await seed(db, 'synthetic_cleanup', 'Synthetic-Cleanup-Password-42!');
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});

async function candidate(branchId: string) {
  const employeeId = randomUUID(),
    attendanceId = randomUUID(),
    shiftId = randomUUID();
  const row: OvertimeRecord = {
    ...base(employeeId),
    branchId,
    employeeId,
    workDate: '2026-10-19',
    shiftId,
    attendanceId,
    startTime: new Date('2026-10-19T13:30Z'),
    endTime: new Date('2026-10-19T14:30Z'),
    totalMinutes: 60,
    type: 'NORMAL_OT',
    rate: 25000,
    amount: 25000,
    calculationStatus: 'READY',
    salaryStructureId: null,
    salaryStructureVersion: null,
    overtimeRateApplied: null,
    approvedMinutes: null,
    approvedHours: null,
    calculatedAt: null,
    status: 'PENDING',
    note: 'Tự động phát hiện từ giờ check-out.',
    reason: 'Làm việc sau giờ kết thúc ca.',
    createdBy: employeeId,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    idempotencyKey: `attendance:${attendanceId}`,
  };
  await phase10Store(db).overtime.insertOne(row);
  await phase10Store(db).attendance.insertOne({
    ...base(employeeId),
    _id: attendanceId,
    employeeId,
    branchId,
    scheduleId: shiftId,
    date: row.workDate,
    checkInAt: new Date('2026-10-19T06:00Z'),
    checkOutAt: row.endTime,
    status: 'PRESENT',
    source: 'SELF',
    adjustmentReason: '',
    approvedBy: null,
    idempotencyKey: randomUUID(),
  });
  return row;
}

it('dry-run inventories provenance; only eligible pending auto rows cancel atomically; retry is idempotent', async () => {
  const branchId = randomUUID(),
    eligible = await candidate(branchId),
    manual = await candidate(branchId),
    approved = await candidate(branchId);
  const store = phase10Store(db);
  await store.overtime.updateOne(
    { _id: manual._id },
    { $set: { note: 'Manually requested', idempotencyKey: randomUUID() } },
  );
  await store.overtime.updateOne(
    { _id: approved._id },
    { $set: { status: 'APPROVED', approvedBy: 'synthetic-manager', approvedAt: new Date() } },
  );
  const before = await store.overtime.find({ branchId }).toArray();
  const attendanceBefore = await store.attendance.find({ branchId }).toArray();
  const options = { actorId: 'synthetic-admin', branchId };
  const preview = await cleanupAutomaticOvertime(db, options);
  expect(preview).toMatchObject({ mode: 'dry-run', total: 3, eligible: 1, changed: 0, skipped: 2 });
  expect(await store.overtime.find({ branchId }).toArray()).toEqual(before);
  const result = await cleanupAutomaticOvertime(db, { ...options, execute: true });
  expect(result.changed).toBe(1);
  expect(await store.overtime.findOne({ _id: eligible._id })).toMatchObject({
    status: 'CANCELLED',
    reason: 'AUTO_OT_POLICY_DISABLED',
  });
  for (const row of before.filter((r) => r._id !== eligible._id))
    expect(await store.overtime.findOne({ _id: row._id })).toEqual(row);
  expect(await store.attendance.find({ branchId }).toArray()).toEqual(attendanceBefore);
  expect((await cleanupAutomaticOvertime(db, { ...options, execute: true })).changed).toBe(0);
  const audits = await db.audits
    .find({ action: 'AUTO_OT_POLICY_DISABLED', entityId: eligible._id })
    .toArray();
  expect(audits).toHaveLength(1);
  expect(audits[0].metadata.correlationId).toBe(result.correlationId);
});

it('audit failure rolls back; concurrent workers cancel only once', async () => {
  const branchId = randomUUID(),
    row = await candidate(branchId),
    options = { actorId: 'synthetic-admin', branchId, execute: true };
  const transaction = db.transaction.bind(db);
  const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((fn) =>
    transaction(async (session) => {
      await fn(session);
      throw new Error('Synthetic audit outage');
    }),
  );
  await expect(cleanupAutomaticOvertime(db, options)).rejects.toThrow('Synthetic audit outage');
  spy.mockRestore();
  expect(await phase10Store(db).overtime.findOne({ _id: row._id })).toEqual(row);
  const results = await Promise.all([
    cleanupAutomaticOvertime(db, options),
    cleanupAutomaticOvertime(db, options),
  ]);
  expect(results.reduce((sum, r) => sum + r.changed, 0)).toBe(1);
  expect(
    await db.audits.countDocuments({ action: 'AUTO_OT_POLICY_DISABLED', entityId: row._id }),
  ).toBe(1);
});

it('skips finalized periods, payroll-linked and ambiguous source records without changing history', async () => {
  const branchId = randomUUID(),
    protectedRow = await candidate(branchId);
  await db.db
    .collection<{ _id: string; [key: string]: unknown }>('payrollPeriods')
    .insertOne({
      ...base('synthetic-admin'),
      branchId,
      code: `SYNTHETIC_${randomUUID()}`,
      name: 'Protected synthetic period',
      from: '2026-10-19',
      to: '2026-10-25',
      status: 'FINALIZED',
    });
  const sealedBefore = await db.db
    .collection<{ _id: string; [key: string]: unknown }>('payrollPeriods')
    .findOne({ branchId });
  const protectedResult = await cleanupAutomaticOvertime(db, {
    actorId: 'synthetic-admin',
    branchId,
    execute: true,
  });
  expect(protectedResult.results[0].reason).toBe('PROTECTED_PAYROLL_PERIOD');
  expect(await phase10Store(db).overtime.findOne({ _id: protectedRow._id })).toEqual(protectedRow);
  expect(
    await db.db
      .collection<{ _id: string; [key: string]: unknown }>('payrollPeriods')
      .findOne({ branchId }),
  ).toEqual(sealedBefore);
  const linkedBranch = randomUUID(),
    linked = await candidate(linkedBranch);
  await db.db
    .collection<{ _id: string; [key: string]: unknown }>('payrollEntries')
    .insertOne({
      ...base('synthetic-admin'),
      periodId: randomUUID(),
      branchId: linkedBranch,
      employeeId: linked.employeeId,
      overtimeRecordIds: [linked._id],
      status: 'DRAFT',
    });
  expect(
    (await cleanupAutomaticOvertime(db, { actorId: 'synthetic-admin', branchId: linkedBranch }))
      .results[0].reason,
  ).toBe('LINKED_PAYROLL_ENTRY');
});
