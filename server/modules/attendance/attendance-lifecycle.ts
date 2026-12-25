import type { Attendance, EmployeeSchedule } from "../../shared/contracts/workforce.js";
import { attendancePolicy } from "./attendance-policy.js";

export type AttendanceLifecycle =
  'COMPLETED' | 'ACTIVE_OPEN' | 'OPEN_REVIEW_REQUIRED' | 'HISTORICAL_OPEN' | 'INVALID_ASSOCIATION';

export function overlapsLiveAttendanceClaim(
  interval: {
    checkInAt: Date | null;
    checkOutAt: Date | null;
    lifecycle: AttendanceLifecycle;
  },
  start: Date,
  end: Date | null,
) {
  return (
    interval.lifecycle !== 'HISTORICAL_OPEN' &&
    Boolean(
      interval.checkInAt &&
      (!end || interval.checkInAt < end) &&
      (!interval.checkOutAt || interval.checkOutAt > start),
    )
  );
}

// Operational admission is not a payroll decision or an inferred checkout.
// An unresolved prior-business-day punch remains review-required financially,
// but is not evidence that somebody is still working six days later.
export function attendanceLifecycle(
  record: Pick<
    Attendance,
    'employeeId' | 'branchId' | 'scheduleId' | 'date' | 'checkInAt' | 'checkOutAt'
  >,
  schedule: EmployeeSchedule | undefined,
  now: Date,
  timezone: string,
): AttendanceLifecycle {
  if (record.checkOutAt) return 'COMPLETED';
  if (
    !schedule ||
    !record.checkInAt ||
    schedule.employeeId !== record.employeeId ||
    schedule.branchId !== record.branchId ||
    schedule._id !== record.scheduleId ||
    schedule.date !== record.date ||
    !Number.isFinite(+schedule.endTime) ||
    !Number.isFinite(+record.checkInAt) ||
    record.checkInAt >= schedule.endTime ||
    schedule.endTime <= schedule.startTime ||
    record.checkInAt > now
  )
    return 'INVALID_ASSOCIATION';
  try {
    const businessDate = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
    const endBusinessDate = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(
      schedule.endTime,
    );
    // Local midnight after the scheduled end date bounds conflict detection only.
    // It is not a checkout or a source of payable hours; approval is independent.
    // Test this before grace so a same-day shift never spills into the next day.
    if (endBusinessDate < businessDate) return 'HISTORICAL_OPEN';
    const admissionEnd =
      +schedule.endTime + attendancePolicy.attendanceLateCheckOutBufferMinutes * 60000;
    return +now < admissionEnd ? 'ACTIVE_OPEN' : 'OPEN_REVIEW_REQUIRED';
  } catch {
    return 'INVALID_ASSOCIATION';
  }
}
