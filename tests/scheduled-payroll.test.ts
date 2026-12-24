import { describe, expect, it } from 'vitest';
import {
  scheduledPayrollDay,
  scheduledPaidMinutes,
  type AttendanceReview,
} from '../server/modules/payroll/scheduled-payroll';
import type { Attendance, EmployeeSchedule } from '../server/shared/contracts/workforce';
const base=(createdBy:string)=>({_id:crypto.randomUUID(),createdBy,createdAt:new Date(),updatedAt:new Date(),version:1})
import { calculateHourlyAmount } from '../server/modules/payroll/money';

const schedule: EmployeeSchedule = {
  ...base('admin'),
  employeeId: 'employee',
  branchId: 'branch',
  date: '2026-10-10',
  shiftId: 'CUSTOM',
  startTime: new Date('2026-10-10T00:00:00Z'),
  endTime: new Date('2026-10-10T07:00:00Z'),
  assignment: 'Cashier',
  notes: '',
  status: 'SCHEDULED',
};
const record: Attendance = {
  ...base('employee'),
  employeeId: 'employee',
  branchId: 'branch',
  date: schedule.date,
  scheduleId: schedule._id,
  checkInAt: new Date('2026-10-10T00:03:24.307Z'),
  checkOutAt: new Date('2026-10-10T07:01:58.145Z'),
  status: 'LATE',
  source: 'SELF',
  adjustmentReason: '',
  approvedBy: null,
  idempotencyKey: 'key',
};
const now = new Date('2026-10-10T16:00:00Z');
const day = (records: Attendance[], reviews: AttendanceReview[] = [], s = schedule) =>
  scheduledPayrollDay([s], records, [], reviews, now);
function review(
  action: AttendanceReview['action'],
  status: AttendanceReview['status'] = 'APPROVED',
): AttendanceReview {
  return {
    _id: schedule._id,
    employeeId: 'employee',
    branchId: 'branch',
    date: schedule.date,
    signature: day([record]).details[0].signature,
    version: 1,
    status,
    action,
    approvedPaidMinutes: 390,
    deductionAmount: 1000,
    reason: 'Explicit manager decision',
    reviewedBy: 'admin',
    reviewedAt: now,
  };
}

describe('scheduled payroll source of truth', () => {
  it('keeps a stale review visible and blocking after actual checkout removes every current exception', () => {
    const open = {
      ...record,
      checkInAt: schedule.startTime,
      checkOutAt: null,
      status: 'PRESENT' as const,
    };
    const saved = { ...review('ACCEPT_ATTENDANCE'), signature: day([open]).details[0].signature };
    const closed = { ...open, checkOutAt: schedule.endTime };
    const detail = day([closed], [saved]).details[0];
    expect(detail.exceptions).toEqual([]);
    expect(detail.review).toBeNull();
    expect(detail.previousReview).toEqual(saved);
    expect(detail.exceptionResolution).toMatchObject({
      visible: true,
      blocking: true,
      state: 'STALE',
      owner: 'MANAGER',
    });
    expect(detail.unresolved).toBe(true);
    const valid = { ...saved, signature: detail.signature };
    expect(day([closed], [valid]).details[0].exceptionResolution).toMatchObject({
      visible: true,
      blocking: false,
      state: 'RESOLVED',
    });
    expect(
      scheduledPayrollDay([schedule], [open], [], [saved], new Date('2026-10-10T01:00:00Z'))
        .details[0].exceptionResolution,
    ).toMatchObject({ visible: false, blocking: false });
  });
  it('legacy accepted missing checkout is APPROVED needing explicit work confirmation, never generic pending or invented pay', () => {
    const open = { ...record, checkOutAt: null };
    const saved = {
      ...review('ACCEPT_ATTENDANCE', 'ACCEPTED'),
      signature: day([open]).details[0].signature,
    };
    const result = day([open], [saved]).details[0];
    expect(result).toMatchObject({
      reviewState: 'APPROVED',
      reviewStale: false,
      unresolved: true,
      paidMinutes: 0,
      approvalOwner: 'MANAGER',
      resolvedExceptionTypes: [],
    });
    expect(result.reviewExplanation).toContain('chưa xác nhận');
    expect(open.checkOutAt).toBeNull();
  });
  it('records resolved scope for all effective exceptions and metadata-only writes cannot stale approval', () => {
    const saved = review('ACCEPT_ATTENDANCE');
    const result = day(
      [{ ...record, version: record.version + 5, updatedAt: new Date('2027-01-01') }],
      [saved],
      { ...schedule, version: schedule.version + 3, updatedAt: new Date('2027-01-01') },
    ).details[0];
    expect(result).toMatchObject({
      reviewState: 'RESOLVED',
      unresolved: false,
      resolvedExceptionTypes: ['LATE'],
      pendingExceptionTypes: [],
      previousReview: null,
    });
    expect(day([record], [saved]).details[0].signature).toBe(result.signature);
  });
  it('real source change exposes stale history separately with exact changed field and no current decision', () => {
    const original = day([record]).details[0];
    const saved = { ...review('ACCEPT_ATTENDANCE'), sourceEvidence: original.sourceEvidence };
    const result = day([{ ...record, checkOutAt: new Date('2026-10-10T06:00:00Z') }], [saved])
      .details[0];
    expect(result).toMatchObject({
      reviewState: 'STALE',
      reviewStale: true,
      review: null,
      unresolved: true,
      staleChanges: ['records'],
      resolvedExceptionTypes: [],
    });
    expect(result.previousReview?.action).toBe('ACCEPT_ATTENDANCE');
  });
  it('pays EMP000018 full 420 minutes despite late arrival, retaining attendance evidence', () => {
    const result = day([record]);
    expect(result.regularPayableMinutes).toBe(420);
    expect(calculateHourlyAmount(17000, result.regularPayableMinutes)).toBe(119000);
    expect(result.actualPresenceMinutes).toBe(418);
    expect(result.details[0]).toMatchObject({
      lateMinutes: 3,
      exceptions: ['LATE'],
      reviewStatus: 'PENDING',
    });
  });
  it.each([
    ['early leave', '2026-10-10T00:00:00Z', '2026-10-10T06:40:00Z'],
    ['early check-in', '2026-10-09T23:30:00Z', '2026-10-10T07:00:00Z'],
    ['late checkout', '2026-10-10T00:00:00Z', '2026-10-10T08:00:00Z'],
  ])('does not change base for %s', (_name, checkInAt, checkOutAt) => {
    expect(
      day([{ ...record, checkInAt: new Date(checkInAt), checkOutAt: new Date(checkOutAt) }])
        .regularPayableMinutes,
    ).toBe(420);
  });
  it('uses configured unpaid breaks, never gaps inferred from attendance', () => {
    expect(scheduledPaidMinutes({ ...schedule, breakMinutes: 30 })).toBe(390);
    expect(day([record], [], { ...schedule, breakMinutes: 30 }).regularPayableMinutes).toBe(390);
    expect(scheduledPaidMinutes(schedule, { breakMinutes: 45 })).toBe(375);
    expect(scheduledPaidMinutes({ ...schedule, breakMinutes: 0 }, { breakMinutes: 45 })).toBe(420);
    expect(() => scheduledPaidMinutes({ ...schedule, breakMinutes: 421 })).toThrow();
  });
  it('keeps missing attendance unresolved until an explicit review, without altering raw evidence', () => {
    const pending = day([]);
    expect(pending.pendingEligibility).toBe(true);
    expect(pending.details[0].exceptions).toEqual(['MISSING_ATTENDANCE']);
    const accepted = { ...review('ACCEPT_ATTENDANCE'), signature: pending.details[0].signature };
    expect(day([], [accepted]).regularPayableMinutes).toBe(0);
    expect(day([], [accepted]).pendingEligibility).toBe(true);
    expect(
      day(
        [],
        [
          {
            ...accepted,
            resolution: {
              source: 'MANAGER_APPROVED',
              startAt: schedule.startTime,
              endAt: schedule.endTime,
              paidMinutes: 390,
              requestId: 'explicit',
            },
          },
        ],
      ).regularPayableMinutes,
    ).toBe(390);
    expect(day([], [{ ...accepted, status: 'REJECTED' }]).pendingEligibility).toBe(false);
    expect(day([], [{ ...accepted, action: 'ABSENT' }]).reviewedNoPay).toBe(true);
    expect(day([], [{ ...accepted, action: 'PAID_LEAVE' }]).regularPayableMinutes).toBe(420);
  });
  it('requires approved or waived decisions and shows time adjustment separately', () => {
    expect(day([record], [review('ACCEPT_ATTENDANCE')]).regularPayableMinutes).toBe(420);
    expect(day([record], [review('ACCEPT_ATTENDANCE', 'WAIVED')]).regularPayableMinutes).toBe(420);
    const adjusted = day([record], [review('ATTENDANCE_TIME_ADJUSTMENT')]);
    expect(adjusted.scheduledPaidMinutes).toBe(420);
    expect(adjusted.adjustmentMinutes).toBe(-30);
    expect(adjusted.regularPayableMinutes).toBe(390);
    expect(
      day([record], [review('ATTENDANCE_TIME_ADJUSTMENT', 'REJECTED')]).regularPayableMinutes,
    ).toBe(0);
    expect(day([record], [review('ACCEPT_ATTENDANCE', 'REJECTED')]).reviewedNoPay).toBe(true);
    expect(day([record], [review('DEDUCTION')]).deductionAmount).toBe(1000);
    expect(day([record], [review('DEDUCTION', 'REJECTED')]).deductionAmount).toBe(0);
    const zero = day(
      [record],
      [{ ...review('ATTENDANCE_TIME_ADJUSTMENT'), approvedPaidMinutes: 0 }],
    );
    expect(zero.reviewedNoPay).toBe(true);
  });
  it('invalidates review after evidence or shift changes and deduplicates schedules', () => {
    expect(
      day([{ ...record, checkOutAt: new Date('2026-10-10T06:40:00Z') }], [review('DEDUCTION')])
        .deductionAmount,
    ).toBe(0);
    expect(
      scheduledPayrollDay([schedule, schedule], [record], [], [], now).uniqueCompletedShifts,
    ).toBe(1);
    const duplicate = day([record, { ...record, _id: 'second' }]);
    expect(duplicate.details[0].exceptions).toContain('DUPLICATE_ATTENDANCE');
    expect(duplicate.pendingEligibility).toBe(true);
  });
  it('does not accrue a future shift or an ongoing shift', () => {
    expect(
      scheduledPayrollDay([schedule], [record], [], [], new Date('2026-10-10T06:00:00Z'))
        .regularPayableMinutes,
    ).toBe(0);
  });
  it.each(['checkInAt', 'checkOutAt'] as const)('requires a review for missing %s', (field) => {
    const result = day([{ ...record, [field]: null }]);
    expect(result.pendingEligibility).toBe(true);
    expect(result.regularPayableMinutes).toBe(0);
    const accepted = { ...review('ACCEPT_ATTENDANCE'), signature: result.details[0].signature };
    expect(day([{ ...record, [field]: null }], [accepted]).regularPayableMinutes).toBe(0);
    expect(
      day(
        [{ ...record, [field]: null }],
        [
          {
            ...accepted,
            resolution: {
              source: 'MANAGER_APPROVED',
              startAt: schedule.startTime,
              endAt: schedule.endTime,
              paidMinutes: 420,
              requestId: 'explicit',
            },
          },
        ],
      ).regularPayableMinutes,
    ).toBe(420);
  });
});
