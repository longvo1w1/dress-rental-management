import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import type { Attendance, EmployeeSchedule, WorkShift } from "../../shared/contracts/workforce.js";
import { scheduledPayrollDay, type AttendanceReview } from "../payroll/scheduled-payroll.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { attendanceLifecycle } from "./attendance-lifecycle.js";

export type AttendancePayrollCorrection = {
  _id: string;
  branchId: string;
  employeeId: string;
  scheduleId: string;
  periodIds: string[];
  status: 'PENDING' | 'APPLIED';
  proposal: AttendanceReview;
  requestedBy: string;
  requestedAt: Date;
  requestHash: string;
  requestPayload: Record<string, unknown>;
  appliedBy?: string;
  appliedAt?: Date;
  appliedPeriodId?: string;
  appliedRequestHash?: string;
  deltaAmount?: number;
};

// A projection only: never write recognized times over original punch evidence.
export function resolvedAttendance(
  attendance: Attendance[],
  schedules: EmployeeSchedule[],
  shifts: WorkShift[],
  reviews: AttendanceReview[],
) {
  type Interval = Pick<
    Attendance,
    '_id' | 'employeeId' | 'branchId' | 'scheduleId' | 'checkInAt' | 'checkOutAt'
  >;
  const intervals: Interval[] = attendance.map((record) => {
    const schedule = schedules.find((s) => s._id === record.scheduleId);
    if (!schedule) return record;
    const detail = scheduledPayrollDay([schedule], attendance, shifts, reviews).details[0];
    return detail.resolution
      ? { ...record, checkInAt: detail.resolution.startAt, checkOutAt: detail.resolution.endAt }
      : record;
  });
  // Recognized work without a physical punch is still an occupied payable interval.
  // These are in-memory projections, never synthetic attendance documents.
  for (const schedule of schedules) {
    if (attendance.some((a) => a.scheduleId === schedule._id)) continue;
    const resolution = scheduledPayrollDay([schedule], attendance, shifts, reviews).details[0]
      .resolution;
    if (resolution)
      intervals.push({
        _id: `resolution:${schedule._id}`,
        employeeId: schedule.employeeId,
        branchId: schedule.branchId,
        scheduleId: schedule._id,
        checkInAt: resolution.startAt,
        checkOutAt: resolution.endAt,
      });
  }
  return intervals;
}

export async function employeeAttendanceIntervals(
  db: Database,
  employeeId: string,
  session: ClientSession,
  at = new Date(),
) {
  const store = phase10Store(db);
  const [attendance, schedules, reviews] = await Promise.all([
    store.attendance.find({ employeeId }, { session }).toArray(),
    store.schedules.find({ employeeId, status: { $ne: 'CANCELLED' } }, { session }).toArray(),
    store.attendanceReviews.find({ employeeId }, { session }).toArray(),
  ]);
  const branchIds = [...new Set(schedules.map((s) => s.branchId))];
  const [shifts, branches] = await Promise.all([
    store.shifts.find({ branchId: { $in: branchIds } }, { session }).toArray(),
    db.branches
      .find({ _id: { $in: branchIds } }, { session, projection: { timezone: 1 } })
      .toArray(),
  ]);
  return resolvedAttendance(attendance, schedules, shifts, reviews).map((interval) => {
    const raw = attendance.find((a) => a._id === interval._id);
    const schedule = schedules.find((s) => s._id === interval.scheduleId);
    return {
      ...interval,
      lifecycle: interval.checkOutAt
        ? ('COMPLETED' as const)
        : raw
          ? attendanceLifecycle(
              raw,
              schedule,
              at,
              branches.find((b) => b._id === raw.branchId)?.timezone ?? '',
            )
          : ('INVALID_ASSOCIATION' as const),
    };
  });
}
