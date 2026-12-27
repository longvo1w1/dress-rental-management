import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import request from 'supertest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database, type User, type Branch } from "../server/db";
import { createApp } from "../server/app";
import { seed } from "../server/seed";
import { configSchema } from "../server/config";
import { phase10Store } from "../server/shared/database/workforce-store";
import { scheduledPayrollDay } from "../server/modules/payroll/scheduled-payroll";
import { attendanceEvidence } from "../server/modules/attendance/attendance-periods";
import { base } from "../server/shared/business-context";
import type { BranchNetworkPolicy } from "../server/modules/attendance/network";
import { protectAttendanceTime } from "../server/modules/attendance/employee-time-lock";
import { mkdirSync, writeFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { deriveAttendance } from "../server/modules/attendance/attendance-policy";
import { detectPayrollIssues } from "../server/modules/payroll/issues";

let mongo: MongoMemoryReplSet,
  db: Database,
  app: ReturnType<typeof createApp>,
  branch: Branch,
  root: User;
type Agent = ReturnType<typeof request.agent>;
let manager: Agent, owner: Agent;
const password = 'Multi-Shift-Test-Only-42!',
  origin = 'http://127.0.0.1:5173';
const headers = {
  Origin: origin,
  'X-Requested-With': '79sports',
  'X-Forwarded-For': '125.235.237.123',
};

it('readiness and review share stale-without-current-exceptions state; no invisible blockers before or after calculation and approval', async () => {
  const f = await fixture('2027-03-10');
  const store = phase10Store(db);
  await calculate(f);
  const original: Array<{ id: string; checkInAt: string; checkOutAt: string }> = [];
  for (const [index, start, reviewAt, end] of [
    [0, '06:00', '10:05', '10:10'],
    [1, '14:00', '18:05', '18:10'],
  ] as const) {
    const row = await punch(f.user, f.shifts[index]._id, start, f.day);
    await at(reviewAt, f.day);
    const body = await resolutionBody(f, index);
    await store.attendanceReviews.insertOne({
      _id: f.shifts[index]._id,
      branchId: branch._id,
      employeeId: f.user._id,
      date: f.day,
      signature: body.signature,
      version: 1,
      status: 'ACCEPTED',
      action: 'ACCEPT_ATTENDANCE',
      approvedPaidMinutes: null,
      deductionAmount: 0,
      reason: 'Synthetic legacy presence review',
      reviewedBy: root._id,
      reviewedAt: new Date(),
    });
    const closed = await punch(f.user, f.shifts[index]._id, end, f.day, row._id);
    original.push({ id: row._id, checkInAt: closed.checkInAt, checkOutAt: closed.checkOutAt });
  }
  const read = async () => {
    const reviews = (
      await manager
        .get(`/api/payroll-periods/${f.period._id}/attendance-reviews`)
        .set(headers)
        .expect(200)
    ).body;
    const readiness = (
      await manager
        .get(`/api/payroll-periods/${f.period._id}/attendance-check`)
        .set(headers)
        .expect(200)
    ).body;
    const pending = reviews.items.filter(
      (r: { exceptionResolution: { blocking: boolean } }) => r.exceptionResolution.blocking,
    );
    const blockers = readiness.issues.filter(
      (i: { code: string; blocking: boolean }) =>
        i.code === 'ATTENDANCE_REVIEW_REQUIRED' && i.blocking,
    );
    expect(
      readiness.attendanceReviews
        .filter(
          (r: { exceptionResolution: { blocking: boolean } }) => r.exceptionResolution.blocking,
        )
        .map((r: { scheduleId: string }) => r.scheduleId)
        .sort(),
    ).toEqual(pending.map((r: { scheduleId: string }) => r.scheduleId).sort());
    expect(pending.map((r: { scheduleId: string }) => r.scheduleId).sort()).toEqual(
      blockers.map((i: { entityId: string }) => i.entityId).sort(),
    );
    return { reviews, readiness, pending };
  };
  const before = await read();
  expect(before.readiness.summary.blocking).toBe(3);
  expect(before.pending).toHaveLength(2);
  for (const item of before.pending)
    expect(item).toMatchObject({
      exceptions: [],
      review: null,
      reviewStale: true,
      previousReview: { status: 'ACCEPTED' },
      exceptionResolution: { state: 'STALE', blocking: true, visible: true },
    });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(409);
  await calculate(f);
  expect((await read()).readiness.summary.blocking).toBe(2);
  for (const shift of f.shifts) await accept(f, shift._id);
  expect((await read()).pending).toHaveLength(0);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
  const final = await read();
  expect(final.readiness.summary.blocking).toBe(0);
  expect(final.reviews.items).toHaveLength(2);
  expect(
    final.reviews.items.every(
      (r: { exceptionResolution: { state: string } }) => r.exceptionResolution.state === 'RESOLVED',
    ),
  ).toBe(true);
  await calculate(f);
  expect((await read()).pending).toHaveLength(0);
  expect(
    await store.payrollEntries.countDocuments({ periodId: f.period._id, employeeId: f.user._id }),
  ).toBe(1);
  for (const raw of original) {
    const current = (await store.attendance.findOne({ _id: raw.id }))!;
    expect(current.checkInAt!.toISOString()).toBe(raw.checkInAt);
    expect(current.checkOutAt!.toISOString()).toBe(raw.checkOutAt);
  }
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
});

it('payroll review reconciliation: missing salary is zero INFO; pending/stale block send; resolve, return, resend and concurrent finalize preserve one official snapshot', async () => {
  const f = await fixture('2027-02-01', [['06:00', '10:00']]);
  const store = phase10Store(db);
  await store.salaryStructures.deleteMany({ employeeId: f.user._id });
  const punchRecord = await punch(f.user, f.shifts[0]._id, '06:15', f.day);
  await at('11:00', f.day);
  const pending = await detectPayrollIssues(db, branch._id, f.day, f.day);
  const issue = pending.issues.filter((i) => i.entityId === f.shifts[0]._id);
  expect(issue).toHaveLength(1);
  expect(issue[0]).toMatchObject({ state: 'PENDING', blocking: true });
  expect(
    pending.issues.find((i) => i.employeeId === f.user._id && i.category === 'SALARY'),
  ).toMatchObject({ severity: 'INFO', blocking: false });
  const zero = await calculate(f);
  const diagnostics = await manager
    .get(`/api/payroll-periods/${f.period._id}/attendance-check`)
    .set(headers)
    .expect(200);
  expect(
    diagnostics.body.issues.find((i: { entityId: string }) => i.entityId === f.shifts[0]._id),
  ).toMatchObject({
    payrollPeriodId: f.period._id,
    employeeId: f.user._id,
    sourceVersion: { schedule: expect.any(Number), signature: expect.any(String) },
  });
  expect(zero).toMatchObject({
    basePay: 0,
    netPay: 0,
    payType: 'UNCONFIGURED',
    snapshot: { salarySource: { policy: 'MISSING_EQUALS_ZERO' } },
  });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(409);
  const before = await store.attendance.findOne({ _id: punchRecord._id });
  const sc = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const d = scheduledPayrollDay([sc], [before!], [], []).details[0];
  const decision = await post(manager, `/employee-schedules/${sc._id}/payroll-review`, {
    signature: d.signature,
    version: d.reviewVersion,
    action: 'ACCEPT_ATTENDANCE',
    status: 'APPROVED',
    confirmScheduledWork: true,
    reason: 'Manager explicitly confirms full scheduled work',
  }).expect(200);
  expect(decision.body.resolvedExceptionTypes.sort()).toEqual(['LATE', 'MISSING_CHECKOUT']);
  const savedDecision = (await store.attendanceReviews.findOne({ _id: sc._id }))!;
  const effective = scheduledPayrollDay([sc], [before!], [], [savedDecision]).details[0];
  expect(effective.reviewStale).toBe(false);
  const resolved = await detectPayrollIssues(db, branch._id, f.day, f.day);
  expect(resolved.issues.find((i) => i.id === issue[0].id)).toMatchObject({
    state: 'RESOLVED',
    blocking: false,
  });
  expect(resolved.ready).toBe(true);
  expect(await store.attendance.findOne({ _id: punchRecord._id })).toEqual({
    ...before,
    version: before!.version + 1,
  });
  expect(await calculate(f)).toMatchObject({ workedMinutes: 240, basePay: 0, netPay: 0 });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
  const admin = (await actor('SUPER_ADMIN')).agent;
  await post(admin, `/payroll-periods/${f.period._id}/return-for-correction`, {
    reason: 'Synthetic return for verified review',
  }).expect(200);
  await store.attendance.updateOne(
    { _id: punchRecord._id },
    { $set: { checkInAt: new Date(`${f.day}T06:20:00+07:00`) } },
  );
  const stale = await detectPayrollIssues(db, branch._id, f.day, f.day);
  expect(stale.issues.find((i) => i.id === issue[0].id)).toMatchObject({
    state: 'STALE',
    blocking: true,
  });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(409);
  await accept(f, f.shifts[0]._id);
  await calculate(f);
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
  const outcomes = await Promise.all(
    [1, 2].map(() =>
      post(admin, `/payroll-periods/${f.period._id}/finalize`, { idempotencyKey: randomUUID() }),
    ),
  );
  expect(outcomes.map((r) => r.status)).toEqual([200, 200]);
  expect(
    await store.payslips.countDocuments({ periodId: f.period._id, employeeId: f.user._id }),
  ).toBe(1);
  expect(
    await store.payrollEntries.countDocuments({ periodId: f.period._id, employeeId: f.user._id }),
  ).toBe(1);
  const sealed = await store.payrollEntries.findOne({
    periodId: f.period._id,
    employeeId: f.user._id,
  });
  await store.attendance.updateOne({ _id: punchRecord._id }, { $set: { status: 'LATE' } });
  expect(await store.payrollEntries.findOne({ _id: sealed!._id })).toEqual(sealed);
});

it('corrupt salary blocks calculation; explicit configured zero is valid; future shifts are not missing attendance issues', async () => {
  const f = await fixture('2027-02-02', [['06:00', '10:00']]);
  const store = phase10Store(db);
  expect(
    (await detectPayrollIssues(db, branch._id, f.day, f.day)).issues.filter(
      (i) => i.category === 'ATTENDANCE',
    ),
  ).toHaveLength(0);
  await store.salaryStructures.updateMany({ employeeId: f.user._id }, { $set: { hourlyRate: -1 } });
  const denied = await post(manager, `/payroll-periods/${f.period._id}/calculate`, {}).expect(409);
  expect(denied.body.error.code).toBe('SALARY_DATA_INVALID');
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { hourlyRate: 0, baseAmount: 0 } },
  );
  expect(
    (await detectPayrollIssues(db, branch._id, f.day, f.day)).issues.filter(
      (i) => i.employeeId === f.user._id && i.category === 'SALARY',
    ),
  ).toHaveLength(0);
  expect(await calculate(f)).toMatchObject({ basePay: 0 });
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { effectiveFrom: '2099-01-01' } },
  );
  expect(
    (await post(manager, `/payroll-periods/${f.period._id}/calculate`, {}).expect(409)).body.error
      .code,
  ).toBe('SALARY_DATA_INVALID');
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { effectiveFrom: f.day } },
  );
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { effectiveFrom: '2027-02-03' } },
  );
  expect(
    (await detectPayrollIssues(db, branch._id, f.day, '2027-02-03')).issues.find(
      (i) => i.code === 'SALARY_EFFECTIVE_RANGE_INVALID' && i.date === f.day,
    ),
  ).toMatchObject({ blocking: true });
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { effectiveFrom: f.day } },
  );
  const { user } = await actor();
  await post(owner, '/salary-structures', {
    employeeId: user._id,
    payType: 'HOURLY',
    hourlyRate: 0,
    effectiveFrom: f.day,
    reason: 'Explicit configured zero, not missing data',
  }).expect(201);
});

it('nonblocking OT-rate warning permits send without guessing an OT rate', async () => {
  const f = await fixture('2027-02-04', [['06:00', '10:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await punch(f.user, f.shifts[0]._id, '10:00', f.day, a._id);
  await at('12:00', f.day);
  const store = phase10Store(db);
  await store.salaryStructures.updateMany(
    { employeeId: f.user._id },
    { $set: { overtimeRate: 0 } },
  );
  const salary = (await store.salaryStructures.findOne({ employeeId: f.user._id }))!;
  await store.overtime.insertOne({
    ...base(root._id),
    employeeId: f.user._id,
    branchId: branch._id,
    workDate: f.day,
    shiftId: f.shifts[0]._id,
    attendanceId: a._id,
    startTime: new Date(`${f.day}T10:00:00+07:00`),
    endTime: new Date(`${f.day}T11:00:00+07:00`),
    totalMinutes: 60,
    type: 'NORMAL_OT',
    rate: null,
    amount: null,
    calculationStatus: 'OT_RATE_NOT_CONFIGURED',
    salaryStructureId: salary._id,
    salaryStructureVersion: salary.version,
    overtimeRateApplied: null,
    approvedMinutes: 60,
    approvedHours: 1,
    calculatedAt: new Date(),
    status: 'APPROVED',
    note: 'Synthetic OT warning',
    reason: 'Approved time, rate not configured',
    approvedBy: root._id,
    approvedAt: new Date(),
    rejectedBy: null,
    rejectedAt: null,
    idempotencyKey: randomUUID(),
  });
  const entry = await calculate(f);
  expect(entry).toMatchObject({ basePay: 100000, overtimePay: 0 });
  const check = await detectPayrollIssues(db, branch._id, f.day, f.day);
  expect(check.issues.find((i) => i.code === 'OT_RATE_NOT_CONFIGURED')).toMatchObject({
    severity: 'WARNING',
    blocking: false,
  });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
});
const post = (agent: Agent, path: string, body: object) =>
  agent.post(`/api${path}`).set(headers).send(body);
async function actor(roleCode = 'STAFF') {
  const role = (await db.roles.findOne({ code: roleCode }))!;
  const user = {
    ...root,
    _id: randomUUID(),
    username: randomUUID(),
    employeeCode: randomUUID(),
    roleIds: [role._id],
    branchIds: [branch._id],
    allBranches: false,
    forcePasswordChange: false,
  };
  await db.users.insertOne(user);
  const agent = request.agent(app);
  await post(agent, '/auth/login', { username: user.username, password }).expect(200);
  return { user, agent };
}
const quick = (
  employeeId: string,
  date: string,
  startTime: string,
  endTime: string,
  assignment = 'Host sÃ¢n',
) =>
  post(manager, '/employee-schedules/quick', { employeeId, date, startTime, endTime, assignment });
beforeAll(async () => {
  // Fake application dates do not advance the mongod process clock. Its TTL monitor would
  // nondeterministically delete historical synthetic sessions mid-test. Application expiry
  // checks remain enabled; only this disposable replica's background TTL sweeper is paused.
  mongo = await MongoMemoryReplSet.create({
    replSet: {
      count: 1,
      storageEngine: 'wiredTiger',
      args: ['--setParameter', 'ttlMonitorEnabled=false'],
    },
  });
  db = await new Database(mongo.getUri(), 'two_shift_payroll_e2e').connect();
  await seed(db, 'multishift_admin', password);
  root = (await db.users.findOne({ username: 'multishift_admin' }))!;
  branch = (await db.branches.findOne({ code: 'CT01' }))!;
  app = createApp(
    db,
    configSchema.parse({
      MONGODB_URI: mongo.getUri(),
      FRONTEND_URL: origin,
      NODE_ENV: 'test',
      LOGIN_LIMIT: 100,
      TRUST_PROXY: 1,
    }),
  );
  await db.db.collection<BranchNetworkPolicy>('branchNetworkPolicies').insertOne({
    ...base(root._id),
    branchId: branch._id,
    enabled: true,
    allowedPublicIps: ['125.235.237.123'],
    allowedCidrs: [],
    updatedBy: root._id,
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-10-12T05:00:00+07:00'));
  manager = (await actor('MANAGER')).agent;
  owner = (await actor('OWNER')).agent;
});
afterAll(async () => {
  vi.useRealTimers();
  await db?.client.close();
  await mongo?.stop();
});

const at = async (clock: string, day = '2026-10-12') => {
  vi.setSystemTime(new Date(`${day}T${clock}:00+07:00`));
  // Existing session expiry remains real policy: sign in again at each simulated time.
  manager = (await actor('MANAGER')).agent;
  owner = (await actor('OWNER')).agent;
};
const signIn = async (user: User) => {
  const agent = request.agent(app);
  await post(agent, '/auth/login', { username: user.username, password }).expect(200);
  return agent;
};
const evidence: Record<string, unknown> = {};
const persist = () => {
  mkdirSync('artifacts/payroll-e2e', { recursive: true });
  writeFileSync('artifacts/payroll-e2e/executed-workflow.json', JSON.stringify(evidence, null, 2));
};
async function fixture(
  day: string,
  slots = [
    ['06:00', '10:00'],
    ['14:00', '18:00'],
  ],
) {
  await at('05:00', day);
  const { user } = await actor();
  await post(owner, '/salary-structures', {
    employeeId: user._id,
    payType: 'HOURLY',
    hourlyRate: 25000,
    overtimeRate: 37500,
    effectiveFrom: day,
    reason: 'Isolated two shift QA',
  }).expect(201);
  const shifts = [];
  for (const [start, end] of slots)
    shifts.push((await quick(user._id, day, start, end).expect(201)).body);
  const period = (
    await post(manager, '/payroll-periods', {
      name: `QA two shifts ${day}`,
      from: day,
      to: day,
      periodType: 'WEEKLY',
    }).expect(201)
  ).body;
  return { user, shifts, period, day };
}
async function punch(
  user: User,
  scheduleId: string,
  clock: string,
  day: string,
  checkoutId?: string,
) {
  await at(clock, day);
  const agent = await signIn(user);
  return (
    await post(agent, checkoutId ? `/attendance/${checkoutId}/check-out` : '/attendance/check-in', {
      ...(checkoutId ? {} : { scheduleId }),
      idempotencyKey: randomUUID(),
    }).expect(checkoutId ? 200 : 201)
  ).body;
}
async function calculate(f: Awaited<ReturnType<typeof fixture>>) {
  await post(manager, `/payroll-periods/${f.period._id}/calculate`, {}).expect(200);
  const detail = (await manager.get(`/api/payroll-periods/${f.period._id}`).expect(200)).body;
  return detail.entries.find((e: { employeeId: string }) => e.employeeId === f.user._id);
}
async function accept(f: Awaited<ReturnType<typeof fixture>>, shiftId: string, minutes?: number) {
  const store = phase10Store(db),
    schedule = (await store.schedules.findOne({ _id: shiftId }))!;
  const detail = scheduledPayrollDay(
    [schedule],
    await store.attendance.find({ scheduleId: shiftId }).toArray(),
    [],
    await store.attendanceReviews.find({ _id: shiftId }).toArray(),
  ).details[0];
  await post(owner, `/employee-schedules/${shiftId}/payroll-review`, {
    version: detail.reviewVersion,
    signature: detail.signature,
    status: 'APPROVED',
    action: minutes === undefined ? 'ACCEPT_ATTENDANCE' : 'ATTENDANCE_TIME_ADJUSTMENT',
    ...(minutes === undefined ? {} : { approvedPaidMinutes: minutes }),
    ...(detail.exceptions.some((e) =>
      ['MISSING_ATTENDANCE', 'MISSING_CHECKIN', 'MISSING_CHECKOUT'].includes(e),
    )
      ? {
          resolution: {
            startAt: schedule.startTime.toISOString(),
            endAt: schedule.endTime.toISOString(),
            paidMinutes: minutes ?? detail.scheduledPaidMinutes,
          },
        }
      : {}),
    reason: 'Reviewed source evidence in isolated QA',
  }).expect(200);
}

it('four-category amendment: missing both punches has one assessment per category, no wage deduction; replay and acceptance reconcile', async () => {
  const f = await fixture('2028-04-03', [
    ['06:00', '10:00'],
    ['14:00', '18:00'],
  ]);
  await at('19:00', f.day);
  const current = (await owner.get('/api/attendance-penalty-policy').expect(200)).body.current;
  await post(owner, '/attendance-penalty-policy', {
    version: current?.version ?? 0,
    effectiveFrom: f.day,
    minuteRounding: 'CEIL',
    active: true,
    latePenaltyEnabled: false,
    earlyLeavePenaltyEnabled: false,
    lateRules: [],
    earlyLeaveRules: [],
    missingCheckIn: {
      enabled: true,
      amount: 11000,
      handling: 'MANAGER_REVIEW',
      explanation: 'Thiếu giờ vào',
    },
    missingCheckOut: {
      enabled: true,
      amount: 23000,
      handling: 'MANAGER_REVIEW',
      explanation: 'Thiếu giờ ra',
    },
    reason: 'Synthetic configured assessments only',
  }).expect(201);
  const store = phase10Store(db);
  for (const shift of f.shifts) {
    const schedule = (await store.schedules.findOne({ _id: shift._id }))!;
    const detail = scheduledPayrollDay([schedule], [], [], []).details[0];
    const body = {
      version: detail.reviewVersion,
      signature: detail.signature,
      status: 'REJECTED',
      action: 'APPLY_PENALTY',
      reason: 'Manager rejects explanation; no financial posting',
      requestId: randomUUID(),
    };
    await post(owner, `/employee-schedules/${shift._id}/payroll-review`, body).expect(200);
    await post(owner, `/employee-schedules/${shift._id}/payroll-review`, body).expect(200);
  }
  expect(await store.attendance.countDocuments({ employeeId: f.user._id })).toBe(0);
  const assessments = await db.db
    .collection('attendancePenalties')
    .find({ employeeId: f.user._id, status: 'ACTIVE' })
    .toArray();
  expect(assessments).toHaveLength(4);
  expect(assessments.reduce((sum, p) => sum + p.configuredAmount, 0)).toBe(68000);
  expect(assessments.every((p) => p.amount === 0 && p.financialTreatment === 'REVIEW_ONLY')).toBe(
    true,
  );
  expect(await calculate(f)).toMatchObject({ basePay: 0, netPay: 0, workedMinutes: 0 });
  await calculate(f);
  expect(
    await store.payrollEntries.countDocuments({ employeeId: f.user._id, periodId: f.period._id }),
  ).toBe(1);
  for (const shift of f.shifts) await accept(f, shift._id);
  expect(await calculate(f)).toMatchObject({ basePay: 200000, netPay: 200000, workedMinutes: 480 });
  expect(
    await db.db
      .collection('attendancePenalties')
      .countDocuments({ employeeId: f.user._id, status: 'ACTIVE' }),
  ).toBe(0);
  expect(await store.attendance.countDocuments({ employeeId: f.user._id })).toBe(0);
});

it.each([
  ['2027-09-06', '10:01'],
  ['2027-09-13', '10:30'],
  ['2027-09-20', '13:00'],
])('late actual checkout on %s at %s never creates OT or extra pay', async (day, checkout) => {
  const f = await fixture(day, [['06:00', '10:00']]);
  const record = await punch(f.user, f.shifts[0]._id, '06:00', day);
  await punch(f.user, f.shifts[0]._id, checkout, day, record._id);
  const store = phase10Store(db);
  expect(await store.overtime.countDocuments({ employeeId: f.user._id })).toBe(0);
  expect((await store.attendance.findOne({ _id: record._id }))?.checkOutAt).toEqual(
    new Date(`${day}T${checkout}:00+07:00`),
  );
  await accept(f, f.shifts[0]._id);
  const result = await calculate(f);
  expect(result).toMatchObject({
    workedMinutes: 240,
    basePay: 100000,
    overtimeMinutes: 0,
    overtimePay: 0,
  });
});

it('executes two real self-attendance shifts through approval, payroll, repeat calculation and employee payslip with no salary payment', async () => {
  const f = await fixture('2026-10-12');
  const first = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await punch(f.user, f.shifts[0]._id, '10:00', f.day, first._id);
  expect(await phase10Store(db).attendance.countDocuments({ scheduleId: f.shifts[1]._id })).toBe(0);
  const partial = await calculate(f);
  expect(partial).toMatchObject({ workedMinutes: 240, completedShifts: 1, basePay: 100000 });
  const second = await punch(f.user, f.shifts[1]._id, '14:00', f.day);
  await punch(f.user, f.shifts[1]._id, '18:00', f.day, second._id);
  await at('19:00', f.day);
  const timesheet = (
    await manager
      .get(`/api/attendance?from=${f.day}&to=${f.day}&employeeId=${f.user._id}`)
      .expect(200)
  ).body;
  expect(timesheet.items).toHaveLength(2);
  expect(
    timesheet.items.reduce(
      (n: number, r: { timing: { workedMinutes: number } }) => n + r.timing.workedMinutes,
      0,
    ),
  ).toBe(480);
  for (const shift of f.shifts) await accept(f, shift._id);
  const entry = await calculate(f);
  expect(entry).toMatchObject({
    workedMinutes: 480,
    completedShifts: 2,
    basePay: 200000,
    overtimePay: 0,
    allowances: 0,
    bonus: 0,
    deductions: 0,
    advances: 0,
    adjustments: 0,
    grossPay: 200000,
    netPay: 200000,
  });
  const repeated = await calculate(f);
  expect(repeated.basePay).toBe(entry.basePay);
  expect(
    await phase10Store(db).payrollEntries.countDocuments({
      periodId: f.period._id,
      employeeId: f.user._id,
    }),
  ).toBe(1);
  const source = await attendanceEvidence(db, branch._id, f.day, f.day);
  expect(
    source.attendance
      .filter((a) => a.employeeId === f.user._id)
      .map((a) => a.scheduleId)
      .sort(),
  ).toEqual(f.shifts.map((s) => s._id).sort());
  expect(
    await db.db.collection('financialTransactions').countDocuments({ referenceType: 'PAYROLL' }),
  ).toBe(0);
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
  const admin = (await actor('SUPER_ADMIN')).agent;
  const finalized = await post(admin, `/payroll-periods/${f.period._id}/finalize`, {
    idempotencyKey: randomUUID(),
  }).expect(200);
  expect(finalized.body.status).toBe('FINALIZED');
  const employee = await signIn(f.user);
  const slips = (await employee.get('/api/payslips/me').expect(200)).body.items;
  const slip = slips.find((s: { periodId: string }) => s.periodId === f.period._id);
  expect(slip.snapshot).toMatchObject({
    workedMinutes: 480,
    basePay: 200000,
    grossPay: 200000,
    netPay: 200000,
  });
  await employee.get(`/api/payslips/me/${slip._id}`).expect(200);
  expect(slip.snapshot.payrollSnapshot.scheduleIds.sort()).toEqual(
    f.shifts.map((s) => s._id).sort(),
  );
  expect(slip.snapshot.payrollSnapshot.attendance.ids.sort()).toEqual(
    [first._id, second._id].sort(),
  );
  const finance = await db.db
    .collection('financialTransactions')
    .find({ referenceType: 'PAYROLL' })
    .toArray();
  expect(finance).toHaveLength(1);
  expect(finance[0]).toMatchObject({
    type: 'PAYROLL_EXPENSE',
    paymentMethod: 'ACCRUAL',
    amount: 200000,
  });
  expect(
    await db.db.collection('financialTransactions').countDocuments({ type: 'PAYROLL_PAYMENT' }),
  ).toBe(0);
  const frozen = await phase10Store(db).payrollEntries.findOne({
    periodId: f.period._id,
    employeeId: f.user._id,
  });
  await post(manager, `/attendance/${first._id}/check-out-time`, {
    time: `${f.day}T09:30:00+07:00`,
    reason: 'Must reject finalized source',
  }).expect(409);
  await post(manager, `/payroll-periods/${f.period._id}/calculate`, {}).expect(409);
  expect(await phase10Store(db).payrollEntries.findOne({ _id: frozen!._id })).toEqual(frozen);
  evidence.main = {
    employeeId: f.user._id,
    branchId: branch._id,
    schedules: f.shifts,
    attendance: source.attendance.filter((a) => a.employeeId === f.user._id),
    timesheetMinutes: 480,
    reviews: await phase10Store(db).attendanceReviews.find({ employeeId: f.user._id }).toArray(),
    entry: frozen,
    payslip: slip,
    finance: finance.map((x) => ({
      type: x.type,
      amount: x.amount,
      paymentMethod: x.paymentMethod,
    })),
    stages: {
      schedule: 2,
      attendance: 2,
      timesheetHours: 8,
      approval: 'review each schedule -> SUBMITTED_TO_ADMIN -> FINALIZED',
      payroll: 200000,
      payslip: 200000,
    },
    noPayment: true,
  };
  persist();
});

it.each([
  { day: '2026-10-13', name: 'late 15', in2: '14:15', out1: '10:00', actual: 465, adjusted: 225 },
  { day: '2026-10-14', name: 'early 30', in2: '14:00', out1: '09:30', actual: 450, adjusted: 210 },
])(
  'reviews $name per schedule, retains scheduled-pay policy and accepts explicit adjustments',
  async (c) => {
    const f = await fixture(c.day);
    const a = await punch(f.user, f.shifts[0]._id, '06:00', c.day);
    await punch(f.user, f.shifts[0]._id, c.out1, c.day, a._id);
    const b = await punch(f.user, f.shifts[1]._id, c.in2, c.day);
    await punch(f.user, f.shifts[1]._id, '18:00', c.day, b._id);
    await at('19:00', c.day);
    const entry = await calculate(f);
    expect(entry.basePay).toBe(200000); // Existing scheduled-pay policy; no automatic timestamp deduction.
    const rows = (
      await manager
        .get(`/api/attendance?from=${c.day}&to=${c.day}&employeeId=${f.user._id}`)
        .expect(200)
    ).body.items;
    expect(
      rows.reduce(
        (n: number, r: { timing: { workedMinutes: number } }) => n + r.timing.workedMinutes,
        0,
      ),
    ).toBe(c.actual);
    expect(
      (await manager.get(`/api/payroll-periods/${f.period._id}/attendance-reviews`).expect(200))
        .body.items,
    ).toHaveLength(1);
    await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(409);
    const shift = f.shifts[c.name === 'late 15' ? 1 : 0];
    await accept(f, shift._id, c.adjusted);
    const adjusted = await calculate(f);
    expect(adjusted.workedMinutes).toBe(c.actual);
    expect(adjusted.basePay).toBe(Math.round((c.actual * 25000) / 60));
    const attendance = c.name === 'late 15' ? b : a;
    await post(
      manager,
      `/attendance/${attendance._id}/${c.name === 'late 15' ? 'check-in-time' : 'check-out-time'}`,
      {
        time: `${c.day}T${c.name === 'late 15' ? '14:00' : '10:00'}:00+07:00`,
        reason: 'Reviewed correction before finalization',
      },
    ).expect(200);
    expect((await calculate(f)).basePay).toBe(200000);
    evidence[c.name] = {
      actualMinutes: c.actual,
      scheduledBaseBeforeReview: entry.basePay,
      explicitlyAdjustedBase: adjusted.basePay,
      correctedBase: 200000,
    };
    persist();
  },
);

it('supports adjacent shifts, duplicate/concurrent check-ins and independent checkout', async () => {
  const f = await fixture('2026-10-15', [
    ['06:00', '10:00'],
    ['10:00', '14:00'],
  ]);
  await at('06:00', f.day);
  const employee = await signIn(f.user),
    key = randomUUID();
  const responses = await Promise.all([
    post(employee, '/attendance/check-in', { scheduleId: f.shifts[0]._id, idempotencyKey: key }),
    post(employee, '/attendance/check-in', {
      scheduleId: f.shifts[0]._id,
      idempotencyKey: randomUUID(),
    }),
  ]);
  expect(responses.map((r) => r.status)).toEqual([201, 201]);
  expect(responses[0].body._id).toBe(responses[1].body._id);
  await punch(f.user, f.shifts[0]._id, '10:00', f.day, responses[0].body._id);
  const second = await punch(f.user, f.shifts[1]._id, '10:00', f.day);
  await punch(f.user, f.shifts[1]._id, '14:00', f.day, second._id);
  await at('15:00', f.day);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
  evidence.adjacentConcurrent = {
    attendance: 2,
    minutes: 480,
    basePay: 200000,
    duplicateIdsEqual: true,
  };
  persist();
});

it('attributes overnight attendance to its source day once and enforces branch scope', async () => {
  const f = await fixture('2026-10-16', [['22:00', '06:00']]);
  const record = await punch(f.user, f.shifts[0]._id, '22:00', f.day);
  await punch(f.user, f.shifts[0]._id, '06:00', '2026-10-17', record._id);
  await at('07:00', '2026-10-17');
  expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
  const secondBranch = {
    ...branch,
    _id: randomUUID(),
    code: 'QA_SECOND',
    name: 'Isolated QA branch',
  };
  await db.branches.insertOne(secondBranch);
  const adminUser = (await actor('SUPER_ADMIN')).user;
  await db.users.updateOne({ _id: adminUser._id }, { $set: { branchIds: [secondBranch._id] } });
  const secondManager = await signIn(adminUser);
  await secondManager
    .put('/api/auth/active-branch')
    .set(headers)
    .send({ branchId: secondBranch._id })
    .expect(200);
  await secondManager.get(`/api/payroll-periods/${f.period._id}`).expect(404);
  await secondManager
    .post(`/api/attendance/${record._id}/check-out-time`)
    .set(headers)
    .send({ time: '2026-10-17T06:30:00+07:00', reason: 'Foreign branch blocked' })
    .expect(404);
  evidence.overnightBranch = {
    sourceDay: f.day,
    minutes: 480,
    basePay: 200000,
    foreignBranchRead: 404,
    foreignBranchWrite: 404,
  };
  persist();
});

it.each(['open', 'completed'] as const)(
  'closes the current punch despite a legacy %s overlap, preserves history and keeps payroll overlap protection',
  async (legacyState) => {
    const f = await fixture(legacyState === 'open' ? '2026-10-20' : '2026-10-21', [
      ['06:00', '10:00'],
    ]);
    const current = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
    const store = phase10Store(db);
    const schedule = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
    const raw = (await store.attendance.findOne({ _id: current._id }))!;
    // Synthetic legacy data bypasses today's check-in guard to reproduce production history.
    const legacySchedule = {
      ...schedule,
      ...base(root._id),
      startTime: new Date(+schedule.startTime - 2 * 3600000),
      endTime: schedule.startTime,
    };
    await store.schedules.insertOne(legacySchedule);
    const legacy = {
      ...raw,
      ...base(root._id),
      scheduleId: legacySchedule._id,
      checkInAt: new Date(+schedule.startTime - 3600000),
      checkOutAt: legacyState === 'open' ? null : new Date(+schedule.startTime + 3600000),
      idempotencyKey: randomUUID(),
    };
    await store.attendance.insertOne(legacy);
    const legacyBefore = await store.attendance.findOne({ _id: legacy._id });
    await at('10:00', f.day);
    const employee = await signIn(f.user);
    const closes = await Promise.all([
      post(employee, `/attendance/${current._id}/check-out`, { idempotencyKey: randomUUID() }),
      post(employee, `/attendance/${current._id}/check-out`, { idempotencyKey: randomUUID() }),
    ]);
    expect(closes.map((r) => r.status)).toEqual([200, 200]);
    const result = closes[0].body;
    expect(closes[1].body.checkOutAt).toBe(result.checkOutAt);
    expect(result.checkOutAt).toBe(`${f.day}T03:00:00.000Z`);
    expect(result.checkInAt).toBe(current.checkInAt);
    expect(await store.attendance.findOne({ _id: legacy._id })).toEqual(legacyBefore);
    const replay = await Promise.all([
      post(employee, `/attendance/${current._id}/check-out`, { idempotencyKey: randomUUID() }),
      post(employee, `/attendance/${current._id}/check-out`, { idempotencyKey: randomUUID() }),
    ]);
    expect(replay.map((r) => r.status)).toEqual([200, 200]);
    expect(replay.every((r) => r.body.checkOutAt === result.checkOutAt)).toBe(true);
    const audit = await db.audits.findOne({
      entityId: current._id,
      action: 'ATTENDANCE_CHECK_OUT',
    });
    expect(
      (audit?.after as { conflictingAttendanceIds: string[] }).conflictingAttendanceIds,
    ).toContain(legacy._id);
    expect(
      await db.audits.countDocuments({ entityId: current._id, action: 'ATTENDANCE_CHECK_OUT' }),
    ).toBe(1);
    const source = await attendanceEvidence(db, branch._id, f.day, f.day);
    expect(source.errors.some((error) => error.startsWith('SCHEDULE_OVERLAP'))).toBe(false);
    if (legacyState === 'completed') {
      expect(source.errors.some((error) => /ATTENDANCE_OVERLAP/.test(error))).toBe(true);
      const rejected = await post(manager, `/payroll-periods/${f.period._id}/calculate`, {}).expect(
        409,
      );
      expect(rejected.body.error.code).toBe('PAYROLL_TIME_OVERLAP');
    } else {
      // Unfinished legacy work is not silently converted into paid work.
      expect(await calculate(f)).toMatchObject({
        completedShifts: 1,
        workedMinutes: 240,
        basePay: 100000,
      });
    }
  },
);

it('denies an owner accepting their own incomplete shift', async () => {
  const f = await fixture('2026-10-22', [['06:00', '10:00']]);
  const record = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('19:00', f.day);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 0, basePay: 0 });
  const role = (await db.roles.findOne({ code: 'OWNER' }))!;
  await db.users.updateOne({ _id: f.user._id }, { $set: { roleIds: [role._id] } });
  const reviewer = await signIn(f.user);
  const store = phase10Store(db),
    schedule = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const detail = scheduledPayrollDay(
    [schedule],
    await store.attendance.find({ scheduleId: schedule._id }).toArray(),
    [],
    [],
  ).details[0];
  expect(detail.exceptions).toContain('MISSING_CHECKOUT');
  await post(reviewer, `/employee-schedules/${schedule._id}/payroll-review`, {
    version: 0,
    signature: detail.signature,
    status: 'APPROVED',
    action: 'ACCEPT_ATTENDANCE',
    reason: 'Synthetic audit reproduction only',
  }).expect(403);
  const entry = await calculate(f);
  expect(entry).toMatchObject({ workedMinutes: 0, completedShifts: 0, basePay: 0 });
  expect((await store.attendance.findOne({ _id: record._id }))!.checkOutAt).toBeNull();
  expect(await store.attendanceReviews.findOne({ _id: schedule._id })).toBeNull();
});

it('EMP000011 structure: approved prior-day missing checkout conflicts with the current punch, completed days do not; hotfix closes only the current record', async () => {
  const day = '2026-10-15';
  await at('05:00', day);
  const { user } = await actor();
  const shift = (await quick(user._id, day, '12:00', '20:00').expect(201)).body;
  const f = { user, shifts: [shift], day, period: null };
  await at('11:56', f.day);
  vi.setSystemTime(new Date('2026-10-15T04:56:23.825Z'));
  const employee = await signIn(f.user);
  const current = (
    await post(employee, '/attendance/check-in', {
      scheduleId: f.shifts[0]._id,
      idempotencyKey: randomUUID(),
    }).expect(201)
  ).body;
  const store = phase10Store(db);
  const schedule = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const raw = (await store.attendance.findOne({ _id: current._id }))!;
  const oldSchedule = {
    ...schedule,
    ...base(root._id),
    date: '2026-10-10',
    startTime: new Date('2026-10-10T07:00:00Z'),
    endTime: new Date('2026-10-10T15:00:00Z'),
  };
  await store.schedules.insertOne(oldSchedule);
  const old = {
    ...raw,
    ...base(root._id),
    date: oldSchedule.date,
    scheduleId: oldSchedule._id,
    checkInAt: new Date('2026-10-10T07:00:15.968Z'),
    checkOutAt: null,
    idempotencyKey: randomUUID(),
  };
  await store.attendance.insertOne(old);
  // Preserve the legacy presence-only approval shape as an investigation fixture.
  const oldDetail = scheduledPayrollDay([oldSchedule], [old], [], []).details[0];
  await store.attendanceReviews.insertOne({
    _id: oldSchedule._id,
    branchId: branch._id,
    employeeId: user._id,
    date: oldSchedule.date,
    signature: oldDetail.signature,
    version: 1,
    status: 'APPROVED',
    action: 'ACCEPT_ATTENDANCE',
    approvedPaidMinutes: null,
    deductionAmount: 0,
    reason: 'Legacy presence approval',
    reviewedBy: root._id,
    reviewedAt: new Date(),
  });
  const completedSchedule = {
    ...schedule,
    ...base(root._id),
    date: '2026-10-14',
    startTime: new Date('2026-10-14T06:00:00Z'),
    endTime: new Date('2026-10-14T14:00:00Z'),
  };
  await store.schedules.insertOne(completedSchedule);
  const completed = {
    ...raw,
    ...base(root._id),
    date: completedSchedule.date,
    scheduleId: completedSchedule._id,
    checkInAt: new Date('2026-10-14T05:59:38.277Z'),
    checkOutAt: new Date('2026-10-14T14:25:50.930Z'),
    idempotencyKey: randomUUID(),
  };
  await store.attendance.insertOne(completed);
  const oldBefore = await store.attendance.findOne({ _id: old._id });
  const completedBefore = await store.attendance.findOne({ _id: completed._id });
  await at('21:15', f.day);
  vi.setSystemTime(new Date('2026-10-15T14:15:59.416Z'));
  // Evaluate the exact old guard independently without modifying application code.
  const conflicts = await store.attendance
    .find({
      _id: { $ne: current._id },
      employeeId: f.user._id,
      checkInAt: { $ne: null, $lt: new Date() },
      $or: [{ checkOutAt: null }, { checkOutAt: { $gt: raw.checkInAt! } }],
    })
    .toArray();
  expect(conflicts.map((a) => a._id)).toEqual([old._id]);
  await expect(
    db.transaction((session) =>
      protectAttendanceTime(db, f.user._id, raw.checkInAt!, new Date(), session, current._id),
    ),
  ).resolves.toEqual({ historicalOpenAttendanceIds: [] });
  const actualEmployee = await signIn(f.user);
  const out = (
    await post(actualEmployee, `/attendance/${current._id}/check-out`, {
      idempotencyKey: randomUUID(),
    }).expect(200)
  ).body;
  expect(out.checkInAt).toBe('2026-10-15T04:56:23.825Z');
  expect(out.checkOutAt).toBe('2026-10-15T14:15:59.416Z');
  expect(await store.attendance.findOne({ _id: old._id })).toEqual(oldBefore);
  expect(await store.attendance.findOne({ _id: completed._id })).toEqual(completedBefore);
  const audit = await db.audits.findOne({ entityId: current._id, action: 'ATTENDANCE_CHECK_OUT' });
  expect((audit!.after as { conflictingAttendanceIds: string[] }).conflictingAttendanceIds).toEqual(
    [old._id],
  );
});

async function resolutionBody(f: Awaited<ReturnType<typeof fixture>>, index = 0, minutes?: number) {
  const store = phase10Store(db);
  const schedule = (await store.schedules.findOne({ _id: f.shifts[index]._id }))!;
  const detail = scheduledPayrollDay(
    [schedule],
    await store.attendance.find({ scheduleId: schedule._id }).toArray(),
    [],
    await store.attendanceReviews.find({ _id: schedule._id }).toArray(),
  ).details[0];
  return {
    version: detail.reviewVersion,
    signature: detail.signature,
    requestId: randomUUID(),
    status: 'APPROVED',
    action: 'ACCEPT_ATTENDANCE',
    reason: 'Manager verified recognized work and unpaid breaks',
    resolution: {
      startAt: schedule.startTime.toISOString(),
      endAt: schedule.endTime.toISOString(),
      paidMinutes: minutes ?? detail.scheduledPaidMinutes,
    },
  };
}

it('missing checkout requires explicit recognition; approval atomically updates timesheet and existing draft without altering punches; replay is idempotent', async () => {
  const f = await fixture('2026-11-01', [['06:00', '10:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 0, basePay: 0 });
  const body = await resolutionBody(f, 0, 210);
  const { resolution: _, ...presenceOnly } = body;
  const missing = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    presenceOnly,
  ).expect(400);
  expect(missing.body.error.code).toBe('ATTENDANCE_RESOLUTION_REQUIRED');
  const before = await phase10Store(db).attendance.findOne({ _id: a._id });
  const first = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    body,
  ).expect(200);
  const entry = await phase10Store(db).payrollEntries.findOne({
    periodId: f.period._id,
    employeeId: f.user._id,
  });
  expect(entry).toMatchObject({ workedMinutes: 210, basePay: 87500, completedShifts: 1 });
  expect(entry!.snapshot.attendance).toMatchObject({ workedMinutes: 210, ids: [a._id] });
  const raw = (await phase10Store(db).attendance.findOne({ _id: a._id }))!;
  expect(raw.checkInAt).toEqual(before!.checkInAt);
  expect(raw.checkOutAt).toBeNull();
  expect(first.body.resolution).toMatchObject({ source: 'MANAGER_APPROVED', paidMinutes: 210 });
  const board = await manager
    .get(`/api/attendance?from=${f.day}&to=${f.day}&employeeId=${f.user._id}`)
    .expect(200);
  expect(board.body.items[0]).toMatchObject({ status: 'RESOLVED', recognizedMinutes: 210 });
  expect(board.body.summary.issues).toBe(0);
  const single = await manager.get(`/api/attendance/${a._id}`).expect(200);
  expect(single.body).toMatchObject({ processingStatus: 'RESOLVED', recognizedMinutes: 210 });
  const workforce = await manager.get(`/api/workforce-board?from=${f.day}&to=${f.day}`).expect(200);
  expect(
    workforce.body.schedules.find((s: { _id: string }) => s._id === f.shifts[0]._id),
  ).toMatchObject({ processingStatus: 'RESOLVED', recognizedMinutes: 210 });
  expect(workforce.body.summary.working).toBe(0);
  const check = await manager
    .get(`/api/payroll-periods/${f.period._id}/attendance-check`)
    .expect(200);
  expect(
    check.body.issues.filter(
      (i: { employeeId: string; code: string; state: string }) =>
        i.employeeId === f.user._id &&
        i.state !== 'RESOLVED' &&
        ['MISSING_CHECK_OUT', 'MISSING_CHECK_IN', 'ATTENDANCE_REVIEW_REQUIRED'].includes(i.code),
    ),
  ).toHaveLength(0);
  const exported = await manager
    .get(`/api/attendance/export?from=${f.day}&to=${f.day}&employeeId=${f.user._id}`)
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    })
    .expect(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(exported.body);
  const row = workbook.worksheets[0].getRow(2);
  expect(row.getCell(6).value).toBeNull(); // No fabricated checkout in the exported evidence.
  expect(row.getCell(7).value).toBe(0);
  expect(row.getCell(11).value).toBe('Đã xử lý công');
  expect(row.getCell(12).value).toBe(3.5);
  expect(row.getCell(13).value).toBe('MANAGER_APPROVED');
  const evidence = await attendanceEvidence(db, branch._id, f.day, f.day);
  expect(evidence.recognized.find((r) => r.scheduleId === f.shifts[0]._id)).toMatchObject({
    paidMinutes: 210,
    processingStatus: 'RESOLVED',
  });
  expect(
    (await post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body).expect(200))
      .body,
  ).toEqual(first.body);
  expect(await phase10Store(db).payrollEntries.findOne({ _id: entry!._id })).toEqual(entry);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 210, basePay: 87500 });
  expect(
    await phase10Store(db).payrollEntries.countDocuments({
      periodId: f.period._id,
      employeeId: f.user._id,
    }),
  ).toBe(1);
  expect(
    await db.audits.countDocuments({
      entityId: f.shifts[0]._id,
      action: 'ATTENDANCE_EXCEPTION_ACCEPT',
    }),
  ).toBe(1);
});

it('two approved same-day shifts pay independently and an approved open punch does not block next check-in/checkout', async () => {
  const f = await fixture('2026-11-02');
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    await resolutionBody(f),
  ).expect(200);
  const b = await punch(f.user, f.shifts[1]._id, '14:00', f.day);
  await punch(f.user, f.shifts[1]._id, '18:00', f.day, b._id);
  await at('19:00', f.day);
  await accept(f, f.shifts[1]._id);
  expect(await calculate(f)).toMatchObject({
    workedMinutes: 480,
    completedShifts: 2,
    basePay: 200000,
  });
  expect((await phase10Store(db).attendance.findOne({ _id: a._id }))!.checkOutAt).toBeNull();
  const employee = await signIn(f.user);
  expect(
    (
      await post(employee, `/attendance/${a._id}/check-out`, {
        idempotencyKey: randomUUID(),
      }).expect(409)
    ).body.error.code,
  ).toBe('ATTENDANCE_ALREADY_RESOLVED');
});

it('overlapping completed attendance blocks recognition before any review or payroll change', async () => {
  const f = await fixture('2026-11-03', [['06:00', '10:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  const raw = (await phase10Store(db).attendance.findOne({ _id: a._id }))!;
  await phase10Store(db).attendance.insertOne({
    ...raw,
    ...base(root._id),
    scheduleId: randomUUID(),
    checkInAt: new Date(`${f.day}T09:00:00+07:00`),
    checkOutAt: new Date(`${f.day}T11:00:00+07:00`),
    idempotencyKey: randomUUID(),
  });
  await at('12:00', f.day);
  const result = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    await resolutionBody(f),
  ).expect(409);
  expect(result.body.error.code).toBe('ATTENDANCE_RESOLUTION_OVERLAP');
  expect(await phase10Store(db).attendanceReviews.findOne({ _id: f.shifts[0]._id })).toBeNull();
});

it.each(['HOURLY', 'DAILY', 'SHIFT'] as const)(
  'manager rejection excludes completed attendance from %s pay',
  async (payType) => {
    const day = { HOURLY: '2026-11-04', DAILY: '2026-11-14', SHIFT: '2026-11-15' }[payType];
    const f = await fixture(day, [['06:00', '10:00']]);
    await phase10Store(db).salaryStructures.updateMany(
      { employeeId: f.user._id },
      { $set: { payType, baseAmount: 100000, shiftRate: 100000 } },
    );
    const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
    await punch(f.user, f.shifts[0]._id, '10:00', f.day, a._id);
    await at('11:00', f.day);
    const { resolution: _, ...body } = await resolutionBody(f);
    await post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, {
      ...body,
      status: 'REJECTED',
    }).expect(200);
    expect(await calculate(f)).toMatchObject({ workedMinutes: 0, basePay: 0 });
  },
);

it('locked payroll queues an idempotent correction and preserves payroll, payslip and raw attendance', async () => {
  const f = await fixture('2026-11-05', [['06:00', '10:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  const entry = await calculate(f);
  const store = phase10Store(db);
  await store.payrollPeriods.updateOne({ _id: f.period._id }, { $set: { status: 'LOCKED' } });
  await store.payrollEntries.updateOne({ _id: entry._id }, { $set: { status: 'LOCKED' } });
  const historicalSlip = {
    ...base(root._id),
    branchId: branch._id,
    periodId: f.period._id,
    employeeId: f.user._id,
    status: 'FINALIZED' as const,
    publishedAt: new Date(),
    publishedBy: root._id,
    snapshot: { workedMinutes: entry.workedMinutes, basePay: entry.basePay, netPay: entry.netPay },
  };
  await store.payslips.insertOne(historicalSlip);
  const frozenSlip = await store.payslips.findOne({ _id: historicalSlip._id });
  const frozen = await store.payrollEntries.findOne({ _id: entry._id });
  const raw = await store.attendance.findOne({ _id: a._id });
  const body = await resolutionBody(f);
  const result = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    body,
  ).expect(200);
  expect(result.body.status).toBe('PENDING_CORRECTION');
  await post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body).expect(200);
  expect(
    await db.db
      .collection('attendancePayrollCorrections')
      .countDocuments({ scheduleId: f.shifts[0]._id }),
  ).toBe(1);
  const queue = await manager.get('/api/attendance-payroll-corrections').expect(200);
  expect(
    queue.body.items.some((r: { scheduleId: string }) => r.scheduleId === f.shifts[0]._id),
  ).toBe(true);
  expect(await store.payrollEntries.findOne({ _id: entry._id })).toEqual(frozen);
  expect(await store.attendance.findOne({ _id: a._id })).toEqual(raw);
  expect(await store.attendanceReviews.findOne({ _id: f.shifts[0]._id })).toBeNull();
  // Admin applies an explicitly verified delta through the existing payroll edit workflow.
  const target = (
    await post(manager, '/payroll-periods', {
      name: 'Later draft correction QA',
      from: '2026-11-09',
      to: '2026-11-09',
      periodType: 'WEEKLY',
    }).expect(201)
  ).body;
  await post(manager, `/payroll-periods/${target._id}/calculate`, {}).expect(200);
  const nextEntry = (await store.payrollEntries.findOne({
    periodId: target._id,
    employeeId: f.user._id,
  }))!;
  const edit = {
    bonus: 0,
    commission: 0,
    deductions: 0,
    advances: 0,
    adjustments: 100000,
    attendanceCorrectionId: result.body.correctionId,
    reason: 'Admin independently verified 240 minutes at configured hourly rate',
  };
  const admin = (await actor('SUPER_ADMIN')).agent;
  const patch = () => admin.patch(`/api/payroll-entries/${nextEntry._id}`).set(headers).send(edit);
  expect((await patch()).status).toBe(200);
  expect((await patch()).status).toBe(200);
  expect(await store.payrollEntries.findOne({ _id: nextEntry._id })).toMatchObject({
    adjustments: 100000,
    netPay: 100000,
  });
  expect(
    await db.db
      .collection('attendancePayrollCorrections')
      .findOne({ _id: result.body.correctionId }),
  ).toMatchObject({ status: 'APPLIED', deltaAmount: 100000 });
  await post(manager, `/payroll-periods/${target._id}/calculate`, {}).expect(200);
  const rebuilt = (await store.payrollEntries.findOne({
    periodId: target._id,
    employeeId: f.user._id,
  }))!;
  expect(rebuilt).toMatchObject({ adjustments: 100000, netPay: 100000 });
  expect(rebuilt.snapshot.attendanceCorrections).toHaveLength(1);
  expect(await store.payrollEntries.findOne({ _id: entry._id })).toEqual(frozen);
  expect(await store.payslips.findOne({ _id: historicalSlip._id })).toEqual(frozenSlip);
});

it('overnight recognition uses absolute timestamps, excludes breaks and leaves OT separate', async () => {
  const f = await fixture('2026-11-06', [['22:00', '06:00']]);
  await phase10Store(db).schedules.updateOne(
    { _id: f.shifts[0]._id },
    { $set: { breakMinutes: 60 } },
  );
  await punch(f.user, f.shifts[0]._id, '22:00', f.day);
  await at('07:00', '2026-11-07');
  await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    await resolutionBody(f, 0, 420),
  ).expect(200);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 420, basePay: 175000, overtimePay: 0 });
});

it('concurrent identical manager approvals commit once', async () => {
  const f = await fixture('2026-11-08', [['06:00', '10:00']]);
  await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  await calculate(f);
  const body = await resolutionBody(f);
  const results = await Promise.all([
    post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body),
    post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body),
  ]);
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(
    await db.audits.countDocuments({
      entityId: f.shifts[0]._id,
      action: 'ATTENDANCE_EXCEPTION_ACCEPT',
    }),
  ).toBe(1);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 240, basePay: 100000 });
});

it('EMP000011 synthetic: legacy approved missing checkout needs explicit resolution, preserves original 15 seconds and unblocks later day', async () => {
  const f = await fixture('2026-11-10', [['14:00', '22:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '14:00', f.day);
  const store = phase10Store(db);
  const checkInAt = new Date(`${f.day}T14:00:15.968+07:00`);
  await store.attendance.updateOne({ _id: a._id }, { $set: { checkInAt } });
  await at('23:00', f.day);
  const body = await resolutionBody(f);
  await store.attendanceReviews.insertOne({
    _id: f.shifts[0]._id,
    branchId: branch._id,
    employeeId: f.user._id,
    date: f.day,
    signature: body.signature,
    version: 1,
    status: 'APPROVED',
    action: 'ACCEPT_ATTENDANCE',
    approvedPaidMinutes: null,
    deductionAmount: 0,
    reason: 'Legacy approval',
    reviewedBy: root._id,
    reviewedAt: new Date(),
  });
  expect(await calculate(f)).toMatchObject({ workedMinutes: 0, basePay: 0 });
  const supplement = {
    ...(await resolutionBody(f)),
    action: 'ACCEPT_ATTENDANCE',
    confirmScheduledWork: true,
    resolution: undefined,
    approvedPaidMinutes: null,
    requestId: randomUUID(),
  };
  const results = await Promise.all(
    [1, 2].map(() =>
      post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, supplement),
    ),
  );
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(await store.attendanceReviews.findOne({ _id: f.shifts[0]._id })).toMatchObject({
    approvedPaidMinutes: 480,
    resolution: { source: 'MANAGER_APPROVED', paidMinutes: 480 },
  });
  expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
  expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
  const issues = await detectPayrollIssues(db, branch._id, f.day, f.day);
  expect(
    issues.issues.filter((i) => i.entityId === f.shifts[0]._id).every((i) => !i.blocking),
  ).toBe(true);
  expect(
    await store.payrollEntries.countDocuments({ periodId: f.period._id, employeeId: f.user._id }),
  ).toBe(1);
  const raw = (await store.attendance.findOne({ _id: a._id }))!;
  expect(raw.checkInAt).toEqual(checkInAt);
  expect(raw.checkOutAt).toBeNull();
  await at('05:00', '2026-11-11');
  const next = (await quick(f.user._id, '2026-11-11', '06:00', '10:00').expect(201)).body;
  const b = await punch(f.user, next._id, '06:00', '2026-11-11');
  await punch(f.user, next._id, '10:00', '2026-11-11', b._id);
});

it('failed draft synchronization rolls back approval and audit', async () => {
  const f = await fixture('2026-11-12', [['06:00', '10:00']]);
  await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  const entry = await calculate(f);
  await phase10Store(db).payrollEntries.updateOne(
    { _id: entry._id },
    { $set: { 'snapshot.dailyBreakdown': [] } },
  );
  const result = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    await resolutionBody(f),
  ).expect(409);
  expect(result.body.error.code).toBe('PAYROLL_RECALCULATION_REQUIRED');
  expect(await phase10Store(db).attendanceReviews.findOne({ _id: f.shifts[0]._id })).toBeNull();
  expect(
    await db.audits.countDocuments({
      entityId: f.shifts[0]._id,
      action: 'ATTENDANCE_EXCEPTION_ACCEPT',
    }),
  ).toBe(0);
});

it('different concurrent approvals have one winner; employee and foreign-branch approvals are denied', async () => {
  const f = await fixture('2026-11-13', [['06:00', '10:00']]);
  await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  const body = await resolutionBody(f);
  const employee = await signIn(f.user);
  await post(employee, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body).expect(403);
  const schedule = (await phase10Store(db).schedules.findOne({ _id: f.shifts[0]._id }))!;
  const foreign = { ...schedule, _id: randomUUID(), branchId: randomUUID() };
  await phase10Store(db).schedules.insertOne(foreign);
  await post(manager, `/employee-schedules/${foreign._id}/payroll-review`, body).expect(404);
  const outcomes = await Promise.all([
    post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body),
    post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, {
      ...body,
      requestId: randomUUID(),
      resolution: { ...body.resolution, paidMinutes: 210 },
    }),
  ]);
  expect(outcomes.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await db.audits.countDocuments({
      entityId: f.shifts[0]._id,
      action: 'ATTENDANCE_EXCEPTION_ACCEPT',
    }),
  ).toBe(1);
});

it('approved timestamp adjustment preserves original punch, resolves timesheet and updates draft; incomplete adjustment cannot be approved', async () => {
  const f = await fixture('2026-11-16', [['06:00', '10:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('11:00', f.day);
  await calculate(f);
  const invalid = (
    await post(owner, `/attendance/${a._id}/adjustments`, {
      checkInAt: `${f.day}T06:00:00+07:00`,
      checkOutAt: null,
      reason: 'Incomplete proposed correction',
    }).expect(201)
  ).body;
  await post(manager, `/attendance-adjustments/${invalid._id}/review`, {
    decision: 'APPROVED',
  }).expect(400);
  expect((await phase10Store(db).attendanceAdjustments.findOne({ _id: invalid._id }))!.status).toBe(
    'PENDING',
  );
  const blocked = await post(
    manager,
    `/employee-schedules/${f.shifts[0]._id}/payroll-review`,
    await resolutionBody(f),
  ).expect(409);
  expect(blocked.body.error.code).toBe('ATTENDANCE_ADJUSTMENT_PENDING');
  await post(manager, `/attendance-adjustments/${invalid._id}/review`, {
    decision: 'REJECTED',
    reason: 'Requires confirmed complete interval',
  }).expect(200);
  const valid = (
    await post(owner, `/attendance/${a._id}/adjustments`, {
      checkInAt: `${f.day}T06:00:00+07:00`,
      checkOutAt: `${f.day}T10:00:00+07:00`,
      reason: 'Verified correction with original evidence retained',
    }).expect(201)
  ).body;
  await post(manager, `/attendance-adjustments/${valid._id}/review`, {
    decision: 'APPROVED',
  }).expect(200);
  const raw = (await phase10Store(db).attendance.findOne({ _id: a._id }))!;
  expect(raw.originalPunch).toEqual({ checkInAt: new Date(a.checkInAt), checkOutAt: null });
  expect(raw.approvedAdjustment?.id).toBe(valid._id);
  const board = await manager
    .get(`/api/attendance?from=${f.day}&to=${f.day}&employeeId=${f.user._id}`)
    .expect(200);
  expect(board.body.items[0]).toMatchObject({ status: 'RESOLVED', recognizedMinutes: 240 });
  expect(board.body.summary.issues).toBe(0);
  expect(
    await phase10Store(db).payrollEntries.findOne({
      periodId: f.period._id,
      employeeId: f.user._id,
    }),
  ).toMatchObject({ workedMinutes: 240, basePay: 100000 });
});

it.each(['checkInAt', 'checkOutAt'] as const)(
  'cannot approve a timestamp request missing %s, but work credit remains a separate valid path',
  async (missing) => {
    const f = await fixture(missing === 'checkInAt' ? '2027-04-01' : '2027-04-02', [
      ['06:00', '10:00'],
    ]);
    const attendance = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
    await at('11:00', f.day);
    await calculate(f);
    await post(owner, `/attendance/${attendance._id}/adjustments`, {
      checkInAt: `${f.day}T10:00:00+07:00`,
      checkOutAt: `${f.day}T06:00:00+07:00`,
      reason: 'Synthetic reversed interval',
    }).expect(400);
    const request = (
      await post(owner, `/attendance/${attendance._id}/adjustments`, {
        checkInAt: missing === 'checkInAt' ? null : `${f.day}T06:00:00+07:00`,
        checkOutAt: missing === 'checkOutAt' ? null : `${f.day}T10:00:00+07:00`,
        reason: 'Legacy incomplete timestamp proposal',
      }).expect(201)
    ).body;
    const rejected = await post(manager, `/attendance-adjustments/${request._id}/review`, {
      decision: 'APPROVED',
    }).expect(400);
    expect(rejected.body.error.code).toBe('ATTENDANCE_RESOLUTION_REQUIRED');
    expect(
      (await phase10Store(db).attendance.findOne({ _id: attendance._id }))!.checkOutAt,
    ).toBeNull();
    await post(manager, `/attendance-adjustments/${request._id}/review`, {
      decision: 'REJECTED',
      reason: 'No verified interval; handle work credit independently',
    }).expect(200);
    const body = {
      ...(await resolutionBody(f)),
      action: 'ACCEPT_ATTENDANCE',
      confirmScheduledWork: true,
      resolution: undefined,
      approvedPaidMinutes: null,
      requestId: randomUUID(),
    };
    const responses = await Promise.all(
      [1, 2].map(() =>
        post(manager, `/employee-schedules/${f.shifts[0]._id}/payroll-review`, body),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200]);
    expect(await calculate(f)).toMatchObject({ workedMinutes: 240, basePay: 100000 });
    expect(await calculate(f)).toMatchObject({ workedMinutes: 240, basePay: 100000 });
    const store = phase10Store(db);
    expect((await store.attendance.findOne({ _id: attendance._id }))!.checkOutAt).toBeNull();
    expect(await store.attendanceReviews.countDocuments({ _id: f.shifts[0]._id })).toBe(1);
    expect(
      await store.payrollEntries.countDocuments({ periodId: f.period._id, employeeId: f.user._id }),
    ).toBe(1);
    const issues = await detectPayrollIssues(db, branch._id, f.day, f.day);
    expect(issues.issues.filter((i) => i.entityId === f.shifts[0]._id && i.blocking)).toEqual([]);
    await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
  },
);

it.each([
  { oldDay: '2026-10-10', approved: true, start: '07:00:00Z', end: '15:00:00Z' },
  { oldDay: '2026-10-10', approved: false, start: '07:00:00Z', end: '15:00:00Z' },
  { oldDay: '2026-10-15', approved: false, start: '09:00:00Z', end: '13:00:00Z' },
])(
  '16 October admission ignores ended OPEN scope without inventing pay: %j',
  async ({ oldDay, approved, start, end }) => {
    await at('05:00', '2026-10-16');
    const { user } = await actor();
    await post(owner, '/salary-structures', {
      employeeId: user._id,
      payType: 'HOURLY',
      hourlyRate: 25000,
      overtimeRate: 37500,
      effectiveFrom: '2026-10-01',
      reason: 'Synthetic incident hourly policy',
    }).expect(201);
    const shift = (await quick(user._id, '2026-10-16', '06:00', '14:00').expect(201)).body;
    const store = phase10Store(db);
    const currentSchedule = (await store.schedules.findOne({ _id: shift._id }))!;
    const oldSchedule = {
      ...currentSchedule,
      ...base(root._id),
      date: oldDay,
      startTime: new Date(`${oldDay}T${start}`),
      endTime: new Date(`${oldDay}T${end}`),
    };
    await store.schedules.insertOne(oldSchedule);
    const old = {
      ...base(user._id),
      employeeId: user._id,
      branchId: branch._id,
      scheduleId: oldSchedule._id,
      date: oldSchedule.date,
      checkInAt: new Date(+oldSchedule.startTime + 15968),
      checkOutAt: null,
      status: 'PRESENT' as const,
      source: 'SELF',
      adjustmentReason: '',
      approvedBy: null,
      idempotencyKey: randomUUID(),
    };
    await store.attendance.insertOne(old);
    const signature = scheduledPayrollDay([oldSchedule], [old], [], []).details[0].signature;
    const review = {
      _id: oldSchedule._id,
      branchId: branch._id,
      employeeId: user._id,
      date: old.date,
      signature,
      version: 1,
      status: 'APPROVED' as const,
      action: 'ACCEPT_ATTENDANCE' as const,
      approvedPaidMinutes: null,
      deductionAmount: 0,
      reason: 'Legacy presence-only approval',
      reviewedBy: root._id,
      reviewedAt: new Date('2026-10-10T17:10:37.088Z'),
    };
    if (approved) await store.attendanceReviews.insertOne(review);
    await at('05:58', '2026-10-16');
    vi.setSystemTime(new Date('2026-10-15T22:58:11.204Z'));
    // Exact deployed 6bcef8ef predicate independently proves which historical row matches.
    const deployedConflicts = await store.attendance
      .find({
        employeeId: user._id,
        checkInAt: { $ne: null },
        $or: [{ checkOutAt: null }, { checkOutAt: { $gt: new Date() } }],
      })
      .toArray();
    expect(deployedConflicts.map((a) => a._id)).toEqual([old._id]);
    const oldBefore = await store.attendance.findOne({ _id: old._id });
    // The same domain bound applies to manual/time-edit validation, not only self admission.
    await expect(
      db.transaction((session) =>
        protectAttendanceTime(db, user._id, new Date(), new Date('2026-10-16T07:00:00Z'), session),
      ),
    ).resolves.toEqual({ historicalOpenAttendanceIds: [] });
    const employee = await signIn(user);
    const key = randomUUID();
    const response = await post(employee, '/attendance/check-in', {
      scheduleId: shift._id,
      idempotencyKey: key,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const attendance = response.body;
    await Promise.all(
      [key, randomUUID()].map((idempotencyKey) =>
        post(employee, '/attendance/check-in', {
          scheduleId: shift._id,
          idempotencyKey,
        }).expect(201),
      ),
    );
    expect(await store.attendance.countDocuments({ scheduleId: shift._id })).toBe(1);
    expect(await store.attendance.findOne({ _id: old._id })).toEqual(oldBefore);
    expect(await store.attendanceReviews.findOne({ _id: oldSchedule._id })).toEqual(
      approved ? review : null,
    );
    const audit = await db.audits.findOne({
      entityId: attendance._id,
      action: 'ATTENDANCE_CHECK_IN',
    });
    expect(
      (audit!.after as { historicalOpenAttendanceIds: string[] }).historicalOpenAttendanceIds,
    ).toEqual([old._id]);
    expect(
      scheduledPayrollDay([oldSchedule], [old], [], approved ? [review] : []).regularPayableMinutes,
    ).toBe(0);
    const board = (
      await manager
        .get(`/api/attendance?from=${oldDay}&to=${oldDay}&employeeId=${user._id}`)
        .expect(200)
    ).body;
    const oldRow = board.items.find(
      (r: { schedule: { _id: string } }) => r.schedule._id === oldSchedule._id,
    );
    expect(oldRow.operationalStatus).toBe('HISTORICAL_OPEN');
    expect(oldRow.status).toBe('MISSING_CHECKOUT');
    expect(board.summary.working).toBe(0);
    const period =
      (await store.payrollPeriods.findOne({
        branchId: branch._id,
        from: '2026-10-16',
        to: '2026-10-16',
      })) ??
      (
        await post(manager, '/payroll-periods', {
          name: 'Incident isolated 16 October',
          from: '2026-10-16',
          to: '2026-10-16',
          periodType: 'WEEKLY',
        }).expect(201)
      ).body;
    const f = { user, shifts: [shift], day: '2026-10-16', period };
    expect(await calculate(f)).toMatchObject({ workedMinutes: 0, basePay: 0 });
    await punch(user, shift._id, '14:00', f.day, attendance._id);
    await accept(f, shift._id);
    expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
    expect(await calculate(f)).toMatchObject({ workedMinutes: 480, basePay: 200000 });
    expect(
      await store.payrollEntries.countDocuments({ employeeId: user._id, periodId: period._id }),
    ).toBe(1);
    expect(await store.attendance.findOne({ _id: old._id })).toEqual(oldBefore);
  },
);

it('active and same-day unresolved work still blocks another check-in, with request-correlated safe diagnostics', async () => {
  const f = await fixture('2026-12-17');
  const first = await punch(f.user, f.shifts[0]._id, '06:00', f.day);
  await at('14:00', f.day);
  const employee = await signIn(f.user);
  const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const key = randomUUID();
    const denied = await post(employee, '/attendance/check-in', {
      scheduleId: f.shifts[1]._id,
      idempotencyKey: key,
    }).expect(409);
    expect(denied.body.error).toMatchObject({
      code: 'ATTENDANCE_TIME_CONFLICT',
      details: {
        conflictingAttendanceIds: [first._id],
        lifecycle: 'OPEN_REVIEW_REQUIRED',
      },
    });
    const emitted = logs.mock.calls
      .map(([s]) => JSON.parse(String(s)))
      .find((s) => s.requestId === denied.headers['x-request-id']);
    expect(emitted).toMatchObject({
      path: '/api/attendance/check-in',
      status: 409,
      scheduleId: f.shifts[1]._id,
      error: { code: 'ATTENDANCE_TIME_CONFLICT' },
    });
    expect(JSON.stringify(emitted)).not.toContain(key);
    expect(JSON.stringify(emitted)).not.toContain(password);
  } finally {
    logs.mockRestore();
  }
  await punch(f.user, f.shifts[0]._id, '14:05', f.day, first._id);
  const second = await punch(f.user, f.shifts[1]._id, '14:05', f.day);
  expect(second._id).not.toBe(first._id);
});

it('overnight work stays blocking through the ending day until actual checkout, including after the checkout grace', async () => {
  const f = await fixture('2026-12-18', [['22:00', '06:00']]);
  const first = await punch(f.user, f.shifts[0]._id, '22:00', f.day);
  const next = (await quick(f.user._id, '2026-12-19', '06:00', '10:00').expect(201)).body;
  for (const time of ['06:00', '07:00']) {
    await at(time, '2026-12-19');
    const employee = await signIn(f.user);
    const denied = await post(employee, '/attendance/check-in', {
      scheduleId: next._id,
      idempotencyKey: randomUUID(),
    }).expect(409);
    expect(denied.body.error.details.lifecycle).toBe(
      time === '06:00' ? 'ACTIVE_OPEN' : 'OPEN_REVIEW_REQUIRED',
    );
  }
  await punch(f.user, f.shifts[0]._id, '07:00', '2026-12-19', first._id);
  await punch(f.user, next._id, '07:00', '2026-12-19');
});

it('self check-in enforces early and ended windows while permitting a late arrival inside the shift', async () => {
  const f = await fixture('2026-12-20', [['06:00', '10:00']]);
  await at('05:29', f.day);
  let employee = await signIn(f.user);
  expect(
    (
      await post(employee, '/attendance/check-in', {
        scheduleId: f.shifts[0]._id,
        idempotencyKey: randomUUID(),
      }).expect(409)
    ).body.error.code,
  ).toBe('CHECK_IN_TOO_EARLY');
  await punch(f.user, f.shifts[0]._id, '09:59', f.day);
  const expired = await fixture('2026-12-21', [['06:00', '10:00']]);
  await at('10:00', expired.day);
  employee = await signIn(expired.user);
  expect(
    (
      await post(employee, '/attendance/check-in', {
        scheduleId: expired.shifts[0]._id,
        idempotencyKey: randomUUID(),
      }).expect(409)
    ).body.error.code,
  ).toBe('CHECK_IN_WINDOW_CLOSED');
  expect(
    await phase10Store(db).attendance.countDocuments({ scheduleId: expired.shifts[0]._id }),
  ).toBe(0);
});

it.each(['COMPLETED_OVERLAP', 'ORPHAN_OPEN'] as const)(
  'does not bypass %s as historical work',
  async (kind) => {
    const day = kind === 'COMPLETED_OVERLAP' ? '2026-12-22' : '2026-12-23';
    const f = await fixture(day, [['06:00', '10:00']]);
    const store = phase10Store(db);
    const current = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
    const older = {
      ...current,
      ...base(root._id),
      date: '2026-12-16',
      startTime: new Date('2026-12-16T00:00:00Z'),
      endTime: new Date('2026-12-16T04:00:00Z'),
    };
    if (kind !== 'ORPHAN_OPEN') await store.schedules.insertOne(older);
    const record = {
      ...base(f.user._id),
      employeeId: f.user._id,
      branchId: branch._id,
      scheduleId: older._id,
      date: older.date,
      checkInAt: older.startTime,
      checkOutAt: kind === 'COMPLETED_OVERLAP' ? new Date(`${day}T07:00:00+07:00`) : null,
      status: 'PRESENT' as const,
      source: 'SELF',
      adjustmentReason: '',
      approvedBy: null,
      idempotencyKey: randomUUID(),
    };
    await store.attendance.insertOne(record);
    await at('06:00', day);
    const employee = await signIn(f.user);
    const denied = await post(employee, '/attendance/check-in', {
      scheduleId: current._id,
      idempotencyKey: randomUUID(),
    }).expect(409);
    expect(denied.body.error.details.conflictingAttendanceIds).toContain(record._id);
  },
);

it('controlled post-check-in schedule edits preserve raw punches, invalidate only financial review evidence, replay once and protect finalized payroll', async () => {
  const f = await fixture('2027-05-14', [
    ['16:30', '20:30'],
    ['22:00', '23:00'],
  ]);
  const a = await punch(f.user, f.shifts[0]._id, '16:30', f.day);
  await at('21:00', f.day);
  await calculate(f);
  await accept(f, f.shifts[0]._id);
  const store = phase10Store(db);
  const raw = await store.attendance.findOne({ _id: a._id });
  const patch = async (body: object) =>
    manager.patch(`/api/employee-schedules/${f.shifts[0]._id}`).set(headers).send(body);
  let current = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const originalReview = (await store.attendanceReviews.findOne({ _id: current._id }))!;
  const notes = {
    version: current.version,
    startTime: '16:30',
    endTime: '20:30',
    assignment: 'Changed position',
    notes: 'Metadata only',
    requestId: randomUUID(),
  };
  expect((await patch(notes)).status).toBe(200);
  current = (await store.schedules.findOne({ _id: current._id }))!;
  expect(scheduledPayrollDay([current], [raw!], [], [originalReview]).details[0].reviewStale).toBe(
    false,
  );
  const body = {
    version: current.version,
    startTime: '17:00',
    endTime: '21:00',
    assignment: 'Changed position',
    notes: 'EMP000009 equivalent correction',
    requestId: randomUUID(),
  };
  const outcomes = await Promise.all([patch(body), patch(body)]);
  expect(outcomes.map((r) => r.status)).toEqual([200, 200]);
  current = (await store.schedules.findOne({ _id: current._id }))!;
  expect(current.startTime.toISOString()).toBe('2027-05-14T10:00:00.000Z');
  expect(current.endTime.toISOString()).toBe('2027-05-14T14:00:00.000Z');
  const refreshed = (await store.attendance.findOne({ _id: a._id }))!;
  expect(refreshed).toMatchObject(deriveAttendance(current, raw!));
  expect(refreshed.checkInAt).toEqual(raw!.checkInAt);
  expect(refreshed.checkOutAt).toEqual(raw!.checkOutAt);
  const allowed = new Set([
    ...Object.keys(deriveAttendance(current, raw!)),
    'version',
    'updatedAt',
  ]);
  for (const key of Object.keys(raw!))
    if (!allowed.has(key))
      expect((refreshed as unknown as Record<string, unknown>)[key]).toEqual(
        (raw as unknown as Record<string, unknown>)[key],
      );
  expect(await store.attendance.countDocuments({ scheduleId: current._id })).toBe(1);
  expect(
    await db.audits.countDocuments({
      entityId: current._id,
      action: 'UPDATE',
      'after.scheduleEditRequestId': body.requestId,
    }),
  ).toBe(1);
  expect(scheduledPayrollDay([current], [raw!], [], [originalReview]).details[0]).toMatchObject({
    reviewStale: true,
    paidMinutes: 0,
  });
  expect(
    (
      await patch({
        ...body,
        version: current.version,
        startTime: '17:00',
        endTime: '22:30',
        requestId: randomUUID(),
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await patch({
        ...body,
        version: current.version,
        employeeId: randomUUID(),
        requestId: randomUUID(),
      })
    ).status,
  ).toBe(400);
  await at('23:30', f.day);
  // Other unworked shift is explicitly decided absent, never credited automatically.
  const sc2 = (await store.schedules.findOne({ _id: f.shifts[1]._id }))!;
  const d2 = scheduledPayrollDay([sc2], [], [], []).details[0];
  await post(manager, `/employee-schedules/${sc2._id}/payroll-review`, {
    version: d2.reviewVersion,
    signature: d2.signature,
    status: 'APPROVED',
    action: 'ABSENT',
    reason: 'Synthetic confirmed absence',
  }).expect(200);
  await accept(f, current._id);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 240, basePay: 100000 });
  const finalizedRaw = await store.attendance.findOne({ _id: a._id });
  await post(manager, `/payroll-periods/${f.period._id}/send-to-admin`, {}).expect(200);
  const admin = (await actor('SUPER_ADMIN')).agent;
  await post(admin, `/payroll-periods/${f.period._id}/finalize`, {
    idempotencyKey: randomUUID(),
  }).expect(200);
  current = (await store.schedules.findOne({ _id: current._id }))!;
  expect(
    (
      await patch({
        ...body,
        version: current.version,
        startTime: '17:30',
        requestId: randomUUID(),
      })
    ).status,
  ).toBe(409);
  expect(await store.attendance.findOne({ _id: a._id })).toEqual(finalizedRaw);
});

it('open overnight schedule edits extend and shorten safely; competing edits, branch and role restrictions preserve ownership', async () => {
  const f = await fixture('2027-05-18', [['22:00', '06:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '22:00', f.day);
  const store = phase10Store(db),
    raw = (await store.attendance.findOne({ _id: a._id }))!;
  let current = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const patch = (agent: Agent, target: string, body: object) =>
    agent.patch(`/api/employee-schedules/${target}`).set(headers).send(body);
  for (const [startTime, endTime] of [
    ['22:00', '07:00'],
    ['23:00', '06:00'],
    ['21:30', '06:30'],
  ]) {
    const body = {
      version: current.version,
      startTime,
      endTime,
      assignment: 'Overnight corrected plan',
      notes: 'Preserve real punch',
      requestId: randomUUID(),
    };
    expect((await patch(manager, current._id, body)).status).toBe(200);
    current = (await store.schedules.findOne({ _id: current._id }))!;
    const refreshed = (await store.attendance.findOne({ _id: a._id }))!;
    expect(refreshed).toMatchObject(deriveAttendance(current, raw!));
    expect(refreshed.checkInAt).toEqual(raw!.checkInAt);
    expect(refreshed.checkOutAt).toEqual(raw!.checkOutAt);
    const allowed = new Set([
      ...Object.keys(deriveAttendance(current, raw!)),
      'version',
      'updatedAt',
    ]);
    for (const key of Object.keys(raw!))
      if (!allowed.has(key))
        expect((refreshed as unknown as Record<string, unknown>)[key]).toEqual(
          (raw as unknown as Record<string, unknown>)[key],
        );
    expect(current.endTime.toISOString()).toBe(
      `2027-05-${endTime === '07:00' ? '19T00:00' : endTime === '06:00' ? '18T23:00' : '18T23:30'}:00.000Z`,
    );
  }
  const body = {
    version: current.version,
    startTime: '22:00',
    endTime: '06:00',
    assignment: 'Concurrent plan',
    notes: 'Version guard',
    requestId: randomUUID(),
  };
  const employee = await signIn(f.user);
  expect((await patch(employee, current._id, body)).status).toBe(403);
  const foreign = { ...current, _id: randomUUID(), branchId: randomUUID() };
  await store.schedules.insertOne(foreign);
  expect((await patch(manager, foreign._id, body)).status).toBe(404);
  await store.schedules.deleteOne({ _id: foreign._id }); // remove only the synthetic foreign-branch probe before overlap/concurrency assertions
  const results = await Promise.all([
    patch(manager, current._id, body),
    patch(manager, current._id, { ...body, startTime: '22:30', requestId: randomUUID() }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  current = (await store.schedules.findOne({ _id: current._id }))!;
  const refreshed = (await store.attendance.findOne({ _id: a._id }))!;
  expect(refreshed).toMatchObject(deriveAttendance(current, raw!));
  expect(refreshed.checkInAt).toEqual(raw!.checkInAt);
  expect(refreshed.checkOutAt).toEqual(raw!.checkOutAt);
  const allowed = new Set([
    ...Object.keys(deriveAttendance(current, raw!)),
    'version',
    'updatedAt',
  ]);
  for (const key of Object.keys(raw!))
    if (!allowed.has(key))
      expect((refreshed as unknown as Record<string, unknown>)[key]).toEqual(
        (raw as unknown as Record<string, unknown>)[key],
      );
  expect(await store.attendance.countDocuments({ scheduleId: current._id })).toBe(1);
});

it('schedule recalculation persists fresh late/early timing for completed punches and audits only derived changes', async () => {
  const f = await fixture('2027-05-22', [['16:00', '20:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '16:00', f.day);
  await punch(f.user, f.shifts[0]._id, '20:00', f.day, a._id);
  const store = phase10Store(db);
  const original = (await store.attendance.findOne({ _id: a._id }))!;
  let sc = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  for (const [startTime, endTime, late, early] of [
    ['15:30', '20:30', 30, 30],
    ['16:30', '19:30', 0, 0],
  ] as const) {
    const requestId = randomUUID();
    const r = await manager.patch(`/api/employee-schedules/${sc._id}`).set(headers).send({
      version: sc.version,
      startTime,
      endTime,
      requestId,
      assignment: sc.assignment,
      notes: sc.notes,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    sc = (await store.schedules.findOne({ _id: sc._id }))!;
    const updated = (await store.attendance.findOne({ _id: a._id }))!;
    expect(updated).toMatchObject({
      lateMinutes: late,
      earlyLeaveMinutes: early,
      workedMinutes: 240,
    });
    expect(updated.checkInAt).toEqual(original.checkInAt);
    expect(updated.checkOutAt).toEqual(original.checkOutAt);
    const audit = await db.audits.findOne({
      entityId: sc._id,
      'after.scheduleEditRequestId': requestId,
    });
    expect((audit!.after as Record<string, unknown>).attendanceDerivedChanges).toHaveLength(1);
  }
});

it.each([
  ['ACTUAL', 180],
  ['SCHEDULED', 360],
  ['CUSTOM', 120],
  ['ABSENT', 0],
  ['PAID_LEAVE', 360],
] as const)(
  'single-step %s decision credits %i minutes while preserving a 180-minute actual punch',
  async (basis, expected) => {
    const index = ['ACTUAL', 'SCHEDULED', 'CUSTOM', 'ABSENT', 'PAID_LEAVE'].indexOf(basis);
    const f = await fixture(`2027-06-0${index + 2}`, [['16:00', '22:00']]);
    const punchIn = await punch(f.user, f.shifts[0]._id, '16:00', f.day);
    await punch(f.user, f.shifts[0]._id, '19:00', f.day, punchIn._id);
    await at('22:01', f.day);
    await calculate(f);
    const store = phase10Store(db),
      sc = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
    const raw = (await store.attendance.findOne({ _id: punchIn._id }))!;
    const d = scheduledPayrollDay([sc], [raw], [], []).details[0];
    const body = {
      version: 0,
      signature: d.signature,
      status: 'APPROVED',
      requestId: randomUUID(),
      reason: 'Synthetic evidence reviewed; explicit recognized work',
      action:
        basis === 'CUSTOM'
          ? 'ATTENDANCE_TIME_ADJUSTMENT'
          : ['ABSENT', 'PAID_LEAVE'].includes(basis)
            ? basis
            : 'ACCEPT_ATTENDANCE',
      ...(['ACTUAL', 'SCHEDULED'].includes(basis) ? { workCreditBasis: basis } : {}),
      ...(basis === 'CUSTOM'
        ? {
            approvedPaidMinutes: 120,
            resolution: {
              startAt: raw.checkInAt!.toISOString(),
              endAt: raw.checkOutAt!.toISOString(),
              paidMinutes: 120,
            },
          }
        : {}),
    };
    const response = await post(
      manager,
      `/employee-schedules/${sc._id}/payroll-review`,
      body,
    ).expect(200);
    expect(response.body.approvedPaidMinutes).toBe(expected);
    const next = (await store.attendance.findOne({ _id: raw._id }))!;
    expect(next.checkInAt).toEqual(raw.checkInAt);
    expect(next.checkOutAt).toEqual(raw.checkOutAt);
    expect(next.workedMinutes).toBe(180);
    const saved = (await store.attendanceReviews.findOne({ _id: sc._id }))!;
    const detail = scheduledPayrollDay([sc], [next], [], [saved]).details[0];
    expect(detail).toMatchObject({
      processingStatus: 'RESOLVED',
      paidMinutes: expected,
      actualPresenceMinutes: 180,
    });
    expect(detail.exceptionResolution.blocking).toBe(false);
    await post(manager, `/employee-schedules/${sc._id}/payroll-review`, body).expect(200);
    expect(await store.attendanceReviews.countDocuments({ _id: sc._id })).toBe(1);
    expect(await calculate(f)).toMatchObject({
      workedMinutes: expected,
      basePay: (expected * 25000) / 60,
    });
  },
);

it('review-only assigned role can recognize actual work without payroll.adjust; custom minutes, self-review and foreign branch remain protected', async () => {
  const f = await fixture('2027-06-10', [['16:00', '22:00']]);
  const a = await punch(f.user, f.shifts[0]._id, '16:00', f.day);
  await punch(f.user, f.shifts[0]._id, '19:00', f.day, a._id);
  await at('22:01', f.day);
  await calculate(f);
  const template = (await db.roles.findOne({ code: 'MANAGER' }))!;
  const role = {
    ...template,
    _id: randomUUID(),
    code: 'QA_REVIEW_' + randomUUID().slice(0, 8).toUpperCase(),
    isSystem: false,
    permissions: ['payroll.view', 'payroll.review'],
  };
  await db.roles.insertOne(role);
  const { user } = await actor();
  await db.users.updateOne({ _id: user._id }, { $set: { roleIds: [role._id] } });
  const reviewer = await signIn({ ...user, roleIds: [role._id] });
  const store = phase10Store(db),
    sc = (await store.schedules.findOne({ _id: f.shifts[0]._id }))!;
  const raw = (await store.attendance.findOne({ _id: a._id }))!;
  const d = scheduledPayrollDay([sc], [raw], [], []).details[0];
  const body = {
    version: 0,
    signature: d.signature,
    status: 'APPROVED',
    action: 'ACCEPT_ATTENDANCE',
    workCreditBasis: 'ACTUAL',
    requestId: randomUUID(),
    reason: 'Actual completed interval independently verified',
  };
  await reviewer
    .get(`/api/payroll-periods/${f.period._id}/attendance-reviews`)
    .set(headers)
    .expect(200);
  await post(reviewer, `/employee-schedules/${sc._id}/payroll-review`, {
    ...body,
    action: 'ATTENDANCE_TIME_ADJUSTMENT',
    workCreditBasis: undefined,
    approvedPaidMinutes: 120,
  }).expect(403);
  const foreign = { ...sc, _id: randomUUID(), branchId: randomUUID() };
  await store.schedules.insertOne(foreign);
  await post(reviewer, `/employee-schedules/${foreign._id}/payroll-review`, body).expect(404);
  await store.schedules.deleteOne({ _id: foreign._id });
  await db.users.updateOne({ _id: f.user._id }, { $set: { roleIds: [role._id] } });
  const self = await signIn({ ...f.user, roleIds: [role._id] });
  await post(self, `/employee-schedules/${sc._id}/payroll-review`, body).expect(403);
  const results = await Promise.all([
    post(reviewer, `/employee-schedules/${sc._id}/payroll-review`, body),
    post(reviewer, `/employee-schedules/${sc._id}/payroll-review`, body),
  ]);
  expect(results.map((r) => r.status)).toEqual([200, 200]);
  expect(await store.attendanceReviews.countDocuments({ _id: sc._id })).toBe(1);
  expect(
    await db.audits.countDocuments({ entityId: sc._id, action: 'ATTENDANCE_EXCEPTION_ACCEPT' }),
  ).toBe(1);
  expect(await calculate(f)).toMatchObject({ workedMinutes: 180, basePay: 75000 });
});
