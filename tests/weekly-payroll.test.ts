import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database } from "../server/db";
import { seed } from "../server/seed";
import { ensureWeeklyPayrollPeriods, payrollWeek } from "../server/modules/payroll/weekly-payroll-periods";
import { phase10Store } from "../server/shared/database/workforce-store";
import { randomUUID } from 'node:crypto';

let mongo: MongoMemoryReplSet, db: Database;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'weekly_payroll').connect();
  await seed(db, 'weekly_admin', 'Synthetic-Weekly-Test-42!');
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});

it.each([
  ['2026-10-18T00:00:00+07:00', '2026-10-18', '2026-10-24'],
  ['2026-10-24T23:59:59+07:00', '2026-10-18', '2026-10-24'],
  ['2026-10-25T00:00:00+07:00', '2026-10-25', '2026-10-31'],
  ['2027-01-01T12:00:00+07:00', '2026-12-27', '2027-01-02'],
  ['2028-02-29T12:00:00+07:00', '2028-02-27', '2028-03-04'],
])('branch-local weekly boundaries %s', (instant, from, to) => {
  const week = payrollWeek(new Date(instant));
  expect(week).toMatchObject({ from, to });
  expect(week.periodEnd.getTime() - week.periodStart.getTime()).toBe(7 * 86400000);
});
it('timezone and DST use local midnight rather than fixed 168 hours', () => {
  expect(payrollWeek(new Date('2026-10-18T18:00:00Z')).from).toBe('2026-10-18');
  expect(payrollWeek(new Date('2026-10-18T18:00:00Z'), 'America/New_York').from).toBe('2026-10-18');
  const dst = payrollWeek(new Date('2026-03-08T12:00:00Z'), 'America/New_York');
  expect(dst.periodEnd.getTime() - dst.periodStart.getTime()).toBe(167 * 3600000);
});
it('creates one DRAFT per branch concurrently; retries, catches up missed weeks and never changes finalized rows', async () => {
  const now = new Date('2026-10-18T01:00:00Z');
  const first = await Promise.all([
    ensureWeeklyPayrollPeriods(db, now),
    ensureWeeklyPayrollPeriods(db, now),
  ]);
  expect(first.every((r) => r.errors.length === 0)).toBe(true);
  const branches = await db.branches.find({ active: true }).toArray();
  const store = phase10Store(db);
  expect(await store.payrollPeriods.countDocuments({ from: '2026-10-18' })).toBe(branches.length);
  const rows = await store.payrollPeriods.find({}).toArray();
  expect(
    rows.every(
      (r) =>
        r.status === 'DRAFT' &&
        r.createdSource === 'AUTOMATIC' &&
        r.periodEnd?.toISOString() === '2026-10-24T17:00:00.000Z',
    ),
  ).toBe(true);
  expect(rows[0].name).toBe('Kỳ lương 18/10–24/10/2026');
  await store.payrollPeriods.updateOne({ _id: rows[0]._id }, { $set: { status: 'FINALIZED' } });
  const sealed = await store.payrollPeriods.findOne({ _id: rows[0]._id });
  await ensureWeeklyPayrollPeriods(db, new Date('2026-11-08T01:00:00Z'));
  expect(await store.payrollPeriods.countDocuments({})).toBe(branches.length * 4);
  expect(await store.payrollPeriods.findOne({ _id: rows[0]._id })).toEqual(sealed);
  expect(await db.audits.countDocuments({ action: 'AUTOMATIC_WEEKLY_CREATE' })).toBe(
    branches.length * 4,
  );
  expect(await store.payrollEntries.countDocuments({})).toBe(0);
  expect(await store.attendance.countDocuments({})).toBe(0);
  const index = (await store.payrollPeriods.indexes()).find((i) => i.key.idempotencyKey);
  expect(index?.unique).toBe(true);
});
it('failed transaction does not advance cursor; rerun recovers without duplicates', async () => {
  const store = phase10Store(db);
  const auditsBefore = await db.audits.countDocuments({ action: 'AUTOMATIC_WEEKLY_CREATE' });
  // Fail after inserts, before commit: both period/audit and cursor must roll back.
  const transaction = db.transaction.bind(db);
  const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((fn) =>
    transaction(async (session) => {
      await fn(session);
      throw new Error('Synthetic transient outage before commit');
    }),
  );
  const failed = await ensureWeeklyPayrollPeriods(db, new Date('2026-11-15T01:00:00Z'));
  expect(failed.errors).toHaveLength(1);
  spy.mockRestore();
  expect(await db.audits.countDocuments({ action: 'AUTOMATIC_WEEKLY_CREATE' })).toBe(auditsBefore);
  expect(await store.payrollPeriods.countDocuments({ from: '2026-11-15' })).toBe(0);
  expect((await ensureWeeklyPayrollPeriods(db, new Date('2026-11-15T01:00:00Z'))).errors).toEqual(
    [],
  );
  const branches = await db.branches.countDocuments({ active: true });
  expect(await store.payrollPeriods.countDocuments({ from: '2026-11-15' })).toBe(branches);
});
it('first enablement in a new branch starts current week, existing manual period is reused unchanged', async () => {
  const branch = (await db.branches.findOne({ active: true }))!;
  const copy = {
    ...branch,
    _id: randomUUID(),
    code: `WEEK_${randomUUID().slice(0, 6).toUpperCase()}`,
    timezone: 'America/New_York',
  };
  await db.branches.insertOne(copy);
  const now = new Date('2026-11-15T01:00:00Z');
  const existing = (await phase10Store(db).payrollPeriods.findOne({ branchId: branch._id }))!;
  const manual = {
    ...existing,
    _id: randomUUID(),
    branchId: copy._id,
    code: `MANUAL_${randomUUID()}`,
    from: '2026-11-08',
    to: '2026-11-14',
    name: 'Manual period stays untouched',
    status: 'LOCKED' as const,
  };
  delete manual.idempotencyKey;
  await phase10Store(db).payrollPeriods.insertOne(manual);
  await ensureWeeklyPayrollPeriods(db, now);
  expect(await phase10Store(db).payrollPeriods.countDocuments({ branchId: copy._id })).toBe(1);
  expect(await phase10Store(db).payrollPeriods.findOne({ branchId: copy._id })).toMatchObject({
    from: '2026-11-08',
    to: '2026-11-14',
  });
  expect(await phase10Store(db).payrollPeriods.findOne({ _id: manual._id })).toEqual(manual);
});

it('two newly enabled branches receive independent automatic weeks in their own timezone', async () => {
  const template = (await db.branches.findOne({ active: true }))!;
  const branches = ['Asia/Ho_Chi_Minh', 'America/New_York'].map((timezone, index) => ({
    ...template,
    _id: randomUUID(),
    code: `TZ_${index}_${randomUUID().slice(0, 6).toUpperCase()}`,
    timezone,
  }));
  await db.branches.insertMany(branches);
  await ensureWeeklyPayrollPeriods(db, new Date('2026-11-15T01:00:00Z'));
  for (const [index, branch] of branches.entries()) {
    const rows = await phase10Store(db).payrollPeriods.find({ branchId: branch._id }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      from: index === 0 ? '2026-11-15' : '2026-11-08',
      createdSource: 'AUTOMATIC',
      status: 'DRAFT',
    });
  }
});

it('refuses to overlap a legacy Monday week; preserves its snapshot and leaves the new cursor unadvanced', async () => {
  const template = (await db.branches.findOne({ active: true }))!;
  const branch = {
    ...template,
    _id: randomUUID(),
    code: `LEGACY_${randomUUID().slice(0, 6).toUpperCase()}`,
    timezone: 'Asia/Ho_Chi_Minh',
  };
  await db.branches.insertOne(branch);
  const existing = (await phase10Store(db).payrollPeriods.findOne({}))!;
  const legacy = {
    ...existing,
    _id: randomUUID(),
    branchId: branch._id,
    code: `LEGACY_${randomUUID()}`,
    from: '2026-11-23',
    to: '2026-11-29',
    status: 'FINALIZED' as const,
  };
  delete legacy.idempotencyKey;
  await phase10Store(db).payrollPeriods.insertOne(legacy);
  const before = await phase10Store(db).payrollPeriods.findOne({ _id: legacy._id });
  const result = await ensureWeeklyPayrollPeriods(db, new Date('2026-11-24T00:00Z'));
  expect(result.errors.find((row) => row.branchId === branch._id)?.message).toContain(
    'WEEKLY_CALENDAR_CONFLICT',
  );
  expect(await phase10Store(db).payrollPeriods.findOne({ _id: legacy._id })).toEqual(before);
  expect(await phase10Store(db).payrollPeriods.countDocuments({ branchId: branch._id })).toBe(1);
  expect(
    await db.db
      .collection<{ _id: string; seq: number }>('counters')
      .findOne({ _id: `weekly-payroll-sunday-v2:${branch._id}` }),
  ).toBeNull();
});
