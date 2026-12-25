import { expect, it } from 'vitest';
import {
  attendanceLifecycle,
  overlapsLiveAttendanceClaim,
} from "../server/modules/attendance/attendance-lifecycle";
import type { Attendance, EmployeeSchedule } from "../server/shared/contracts/workforce";
import { base } from "../server/shared/business-context";

const schedule: EmployeeSchedule = {
  ...base('manager'),
  employeeId: 'employee',
  branchId: 'branch',
  date: '2026-10-10',
  shiftId: 'CUSTOM',
  startTime: new Date('2026-10-10T07:00:00Z'),
  endTime: new Date('2026-10-10T15:00:00Z'),
  assignment: 'Test',
  status: 'SCHEDULED',
  notes: '',
};
const record: Attendance = {
  ...base('employee'),
  employeeId: 'employee',
  branchId: 'branch',
  scheduleId: schedule._id,
  date: schedule.date,
  checkInAt: new Date('2026-10-10T07:00:15.968Z'),
  checkOutAt: null,
  status: 'PRESENT',
  source: 'SELF',
  adjustmentReason: '',
  approvedBy: null,
  idempotencyKey: 'test',
};

it.each([
  ['2026-10-10T08:00:00Z', 'ACTIVE_OPEN'],
  ['2026-10-10T15:29:59Z', 'ACTIVE_OPEN'],
  ['2026-10-10T15:30:00Z', 'OPEN_REVIEW_REQUIRED'],
  ['2026-10-10T16:59:59Z', 'OPEN_REVIEW_REQUIRED'],
  ['2026-10-10T17:00:00Z', 'HISTORICAL_OPEN'],
  ['2026-10-15T22:58:11.204Z', 'HISTORICAL_OPEN'],
])('classifies operational state at %s without modifying evidence', (at, expected) => {
  const before = structuredClone(record);
  expect(attendanceLifecycle(record, schedule, new Date(at), 'Asia/Ho_Chi_Minh')).toBe(expected);
  expect(record).toEqual(before);
});

it('uses the end business date, preserving overnight and late checkout on the ending day', () => {
  const overnight = {
    ...schedule,
    date: '2026-10-15',
    startTime: new Date('2026-10-15T15:00:00Z'),
    endTime: new Date('2026-10-15T23:00:00Z'),
  };
  const open = { ...record, date: overnight.date, checkInAt: overnight.startTime };
  expect(
    attendanceLifecycle(open, overnight, new Date('2026-10-15T22:58:00Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('ACTIVE_OPEN');
  expect(
    attendanceLifecycle(open, overnight, new Date('2026-10-15T23:45:00Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('OPEN_REVIEW_REQUIRED');
  expect(
    attendanceLifecycle(open, overnight, new Date('2026-10-16T17:00:00Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('HISTORICAL_OPEN');
});

it('uses branch timezone rather than UTC or the runtime machine timezone', () => {
  const shift = {
    ...schedule,
    date: '2026-10-15',
    startTime: new Date('2026-10-15T07:00:00Z'),
    endTime: new Date('2026-10-15T15:00:00Z'),
  };
  const open = { ...record, date: shift.date, checkInAt: shift.startTime };
  const at = new Date('2026-10-16T01:00:00Z');
  expect(attendanceLifecycle(open, shift, at, 'Asia/Ho_Chi_Minh')).toBe('HISTORICAL_OPEN');
  expect(attendanceLifecycle(open, shift, at, 'America/New_York')).toBe('OPEN_REVIEW_REQUIRED');
});

it.each([
  undefined,
  { ...schedule, employeeId: 'other' },
  { ...schedule, branchId: 'other' },
  { ...schedule, date: '2026-10-09' },
  { ...schedule, endTime: new Date('2026-10-10T06:00:00Z') },
])('fails closed for missing or invalid shift association', (shift) => {
  expect(
    attendanceLifecycle(record, shift, new Date('2026-10-16T00:00:00Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('INVALID_ASSOCIATION');
});

it('does not release a newly recorded punch incorrectly attached to an old schedule', () => {
  expect(
    attendanceLifecycle(
      { ...record, checkInAt: new Date('2026-10-16T00:00:00Z') },
      schedule,
      new Date('2026-10-16T01:00:00Z'),
      'Asia/Ho_Chi_Minh',
    ),
  ).toBe('INVALID_ASSOCIATION');
});

it('bounds a same-day open punch at branch midnight even when checkout grace extends beyond it', () => {
  const late = { ...schedule, endTime: new Date('2026-10-10T16:59:00Z') };
  const before = structuredClone(record);
  expect(
    attendanceLifecycle(record, late, new Date('2026-10-10T16:59:59.999Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('ACTIVE_OPEN');
  const lifecycle = attendanceLifecycle(
    record,
    late,
    new Date('2026-10-10T17:00:00Z'),
    'Asia/Ho_Chi_Minh',
  );
  expect(lifecycle).toBe('HISTORICAL_OPEN');
  expect(
    overlapsLiveAttendanceClaim({ ...record, lifecycle }, new Date('2026-10-10T17:00:00Z'), null),
  ).toBe(false);
  expect(record).toEqual(before);
});

it('does not cut overnight work at the source-day midnight and expires at midnight after its ending day', () => {
  const overnight = {
    ...schedule,
    startTime: new Date('2026-10-10T15:00:00Z'),
    endTime: new Date('2026-10-10T23:00:00Z'),
  };
  const open = { ...record, checkInAt: overnight.startTime };
  for (const at of ['2026-10-10T17:00:00Z', '2026-10-10T22:59:59Z']) {
    const lifecycle = attendanceLifecycle(open, overnight, new Date(at), 'Asia/Ho_Chi_Minh');
    expect(lifecycle).toBe('ACTIVE_OPEN');
    expect(overlapsLiveAttendanceClaim({ ...open, lifecycle }, new Date(at), null)).toBe(true);
  }
  expect(
    attendanceLifecycle(open, overnight, new Date('2026-10-11T16:59:59.999Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('OPEN_REVIEW_REQUIRED');
  expect(
    attendanceLifecycle(open, overnight, new Date('2026-10-11T17:00:00Z'), 'Asia/Ho_Chi_Minh'),
  ).toBe('HISTORICAL_OPEN');
});

it('uses half-open intervals for completed work; expiry never exempts real completed overlap', () => {
  const start = new Date('2026-10-10T07:00:00Z'),
    end = new Date('2026-10-10T11:00:00Z');
  const completed = { checkInAt: start, checkOutAt: end, lifecycle: 'COMPLETED' as const };
  expect(overlapsLiveAttendanceClaim(completed, end, null)).toBe(false);
  expect(overlapsLiveAttendanceClaim(completed, new Date(+end - 1), null)).toBe(true);
});
