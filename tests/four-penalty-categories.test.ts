import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database } from '../server/db.js';
import { seed } from '../server/seed.js';
import { base } from '../server/shared/business-context.js';
import { attendancePenaltyPolicyInput } from '../shared/attendance-penalty.js';
import { penaltyStore, reviewPenalties } from '../server/modules/attendance/penalty-policy.js';
import { scheduledPayrollDay, type AttendanceReview } from '../server/modules/payroll/scheduled-payroll.js';
import type { Attendance, EmployeeSchedule } from '../server/shared/contracts/workforce.js';

let db: Database, mongo: MongoMemoryReplSet;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'four_penalties_synthetic').connect();
  await seed(db, 'synthetic_four', 'Synthetic-Policy-Test-42!');
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});

it.each([-1, 1.5, Infinity])('rejects invalid fixed VND %s', (amount) => {
  const input = {
    version: 0,
    effectiveFrom: '2026-10-19',
    minuteRounding: 'CEIL',
    latePenaltyEnabled: false,
    earlyLeavePenaltyEnabled: false,
    lateRules: [],
    earlyLeaveRules: [],
    active: true,
    reason: 'Synthetic test',
    missingCheckIn: { enabled: true, handling: 'MANAGER_REVIEW', explanation: '', amount },
  };
  expect(attendancePenaltyPolicyInput.safeParse(input).success).toBe(false);
});

it.each([
  ['IN', true, true, 11000, 1],
  ['OUT', true, true, 23000, 1],
  ['BOTH', true, true, 34000, 2],
  ['BOTH', false, true, 0, 0],
  ['BOTH', true, false, 0, 0],
  ['ZERO', true, true, 0, 2],
])(
  'records %s with independent fixed policy/global %s/enabled %s',
  async (kind, active, enabled, amount, count) => {
    const branchId = randomUUID(),
      employeeId = randomUUID(),
      store = penaltyStore(db);
    const policy = attendancePenaltyPolicyInput.parse({
      version: 0,
      effectiveFrom: '2026-10-19',
      minuteRounding: 'CEIL',
      latePenaltyEnabled: true,
      earlyLeavePenaltyEnabled: true,
      lateRules: [],
      earlyLeaveRules: [],
      active,
      reason: 'Synthetic four category policy',
      missingCheckIn: {
        enabled,
        handling: 'MANAGER_REVIEW',
        explanation: 'Thiếu vào',
        amount: kind === 'ZERO' ? 0 : 11000,
      },
      missingCheckOut: {
        enabled,
        handling: 'MANAGER_REVIEW',
        explanation: 'Thiếu ra',
        amount: kind === 'ZERO' ? 0 : 23000,
      },
    });
    await store.policies.insertOne({
      ...base('admin'),
      ...policy,
      branchId,
      updatedBy: 'admin',
      version: 1,
    });
    // Overnight schedule proves missing-punch handling never compares clock strings.
    const schedule: EmployeeSchedule = {
      ...base('admin'),
      branchId,
      employeeId,
      date: '2026-10-19',
      shiftId: 'CUSTOM',
      startTime: new Date('2026-10-19T22:00+07:00'),
      endTime: new Date('2026-10-20T06:00+07:00'),
      assignment: '',
      notes: '',
      status: 'SCHEDULED',
    };
    const attendance: Attendance = {
      ...base(employeeId),
      employeeId,
      branchId,
      scheduleId: schedule._id,
      date: schedule.date,
      checkInAt: kind === 'IN' || kind === 'BOTH' || kind === 'ZERO' ? null : schedule.startTime,
      checkOutAt: kind === 'OUT' || kind === 'BOTH' || kind === 'ZERO' ? null : schedule.endTime,
      status: 'PRESENT',
      source: 'SELF',
      adjustmentReason: '',
      approvedBy: null,
      idempotencyKey: randomUUID(),
    };
    const original = structuredClone(attendance),
      now = new Date('2026-10-21T00:00Z');
    const detail = scheduledPayrollDay([schedule], [attendance], [], [], now).details[0];
    const review: AttendanceReview = {
      _id: schedule._id,
      branchId,
      employeeId,
      date: schedule.date,
      signature: detail.signature,
      version: 1,
      status: 'REJECTED',
      action: 'APPLY_PENALTY',
      approvedPaidMinutes: null,
      deductionAmount: 0,
      reason: 'Manager rejected explanation, review only',
      reviewedBy: 'manager',
      reviewedAt: now,
    };
    const apply = (value = review, d = detail) =>
      db.transaction((session) =>
        reviewPenalties(db, session, value, d, [], async (action, id, before, after) => {
          await db.db
            .collection<{ _id: string; action: string; before: unknown; after: unknown }>(
              'syntheticDisciplineAudit',
            )
            .insertOne(
              { _id: `${action}:${id}:${value.version}`, action, before, after },
              { session },
            );
        }),
      );
    const result = await apply();
    expect(result).toHaveLength(count as number);
    expect(result.reduce((sum, p) => sum + (p.configuredAmount ?? 0), 0)).toBe(amount);
    expect(
      result.every(
        (p) =>
          p.amount === 0 &&
          p.financialTreatment === 'REVIEW_ONLY' &&
          p.managerDecisionRef &&
          p.auditReference,
      ),
    ).toBe(true);
    await apply();
    expect(
      await store.penalties.countDocuments({ scheduleId: schedule._id, status: 'ACTIVE' }),
    ).toBe(count);
    const processed = scheduledPayrollDay(
      [schedule],
      [attendance],
      [],
      [{ ...review, penalties: result }],
      now,
    ).details[0];
    expect(processed.exceptionResolution.blocking).toBe(false);
    expect(processed.deductionAmount).toBe(0);
    expect(processed.recognizedMinutes).toBe(0);
    expect(attendance).toEqual(original);
    // Acceptance removes active assessments; it never fabricates source timestamps.
    await apply({ ...review, version: 2, action: 'ABSENT', status: 'APPROVED' });
    expect(
      await store.penalties.countDocuments({ scheduleId: schedule._id, status: 'ACTIVE' }),
    ).toBe(0);
  },
);
