import type { ClientSession } from 'mongodb';
import type { Database } from '../../db.js';
import { phase10Store } from '../../shared/database/workforce-store.js';
import { scheduledPayrollDay, scheduledPaidMinutes } from '../payroll/scheduled-payroll.js';
import { overlappingPairs } from './time-overlaps.js';
import { resolvedAttendance } from './attendance-resolution.js';

export async function attendanceEvidence(
  db: Database,
  branchId: string,
  from: string,
  to: string,
  session?: ClientSession,
  employeeIds?: string[],
) {
  const s = phase10Store(db),
    scope = {
      branchId,
      date: { $gte: from, $lte: to },
      ...(employeeIds ? { employeeId: { $in: employeeIds } } : {}),
    };
  const [schedules, attendance, reviews, shifts, penalties, overtime] = await Promise.all([
    s.schedules.find({ ...scope, status: { $ne: 'CANCELLED' } }, { session }).toArray(),
    s.attendance.find(scope, { session }).toArray(),
    s.attendanceReviews.find(scope, { session }).toArray(),
    s.shifts.find({ branchId }, { session }).toArray(),
    db.db.collection('attendancePenalties').find(scope, { session }).toArray(),
    s.overtime
      .find(
        {
          branchId,
          workDate: { $gte: from, $lte: to },
          status: 'APPROVED',
          ...(employeeIds ? { employeeId: { $in: employeeIds } } : {}),
        },
        { session },
      )
      .toArray(),
  ]);
  const sourceEmployeeIds = [...new Set([...schedules, ...attendance].map((x) => x.employeeId))];
  const employees = await db.users
    .find(
      { _id: { $in: sourceEmployeeIds } },
      { session, projection: { fullName: 1, branchIds: 1, allBranches: 1 } },
    )
    .toArray();
  const errors: string[] = [];
  for (const [a, b] of overlappingPairs(schedules))
    errors.push(`SCHEDULE_OVERLAP:${a._id}:${b._id}`);
  for (const [a, b] of overlappingPairs(
    resolvedAttendance(attendance, schedules, shifts, reviews)
      .filter((a) => a.checkInAt && a.checkOutAt)
      .map((a) => ({ ...a, startTime: a.checkInAt!, endTime: a.checkOutAt! })),
  ))
    errors.push(`ATTENDANCE_OVERLAP:${a._id}:${b._id}`);
  for (const [a, b] of overlappingPairs([...schedules, ...overtime]))
    errors.push(`PAYROLL_TIME_OVERLAP:${a._id}:${b._id}`);
  const validTime = (value: unknown): value is Date =>
    value instanceof Date && Number.isFinite(value.getTime());
  const seen = new Set<string>();
  for (const a of attendance) {
    const key = `${a.employeeId}:${a.scheduleId}:${a.date}`;
    if (seen.has(key)) errors.push(`DUPLICATE_ATTENDANCE:${key}`);
    seen.add(key);
    if (
      !schedules.some(
        (x) => x._id === a.scheduleId && x.employeeId === a.employeeId && x.date === a.date,
      )
    )
      errors.push(`MISSING_SCHEDULE:${a._id}`);
    if (
      (a.checkInAt && !validTime(a.checkInAt)) ||
      (a.checkOutAt && !validTime(a.checkOutAt)) ||
      (a.checkInAt && a.checkOutAt && a.checkOutAt < a.checkInAt)
    )
      errors.push(`INVALID_TIMESTAMPS:${a._id}`);
  }
  for (const employeeId of sourceEmployeeIds) {
    if (
      !employees.some(
        (x) => x._id === employeeId && (x.allBranches || x.branchIds.includes(branchId)),
      )
    )
      errors.push(`INVALID_EMPLOYEE:${employeeId}`);
  }
  for (const x of schedules) {
    if (!validTime(x.startTime) || !validTime(x.endTime) || x.endTime <= x.startTime)
      errors.push(`INVALID_SCHEDULE:${x._id}`);
    else {
      try {
        scheduledPaidMinutes(
          x,
          shifts.find((shift) => shift._id === x.shiftId),
        );
      } catch {
        errors.push(`INVALID_SCHEDULE:${x._id}`);
      }
    }
  }
  const details = schedules
    .filter((x) => !errors.includes(`INVALID_SCHEDULE:${x._id}`))
    .flatMap(
      (x) =>
        scheduledPayrollDay(
          [x],
          attendance.filter((a) => !errors.includes(`INVALID_TIMESTAMPS:${a._id}`)),
          shifts,
          reviews,
        ).details,
    );
  const unresolved = details.filter((x) => x.unresolved).length;
  return {
    schedules,
    attendance,
    reviews,
    recognized: details.map((detail) => ({
      scheduleId: detail.scheduleId,
      processingStatus: detail.processingStatus,
      paidMinutes: detail.paidMinutes,
      resolution: detail.resolution,
    })),
    shifts,
    penalties,
    overtime,
    employeeCount: sourceEmployeeIds.length,
    exceptionCount: details.filter((x) => x.exceptions.length).length,
    unresolved,
    errors,
  };
}
