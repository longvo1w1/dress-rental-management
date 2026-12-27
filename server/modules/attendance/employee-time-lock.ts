import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { fail } from "../../security.js";
import { employeeAttendanceIntervals } from "./attendance-resolution.js";
import { overlapsLiveAttendanceClaim } from "./attendance-lifecycle.js";

export async function lockEmployeeTime(db: Database, employeeId: string, session: ClientSession) {
  await db.db
    .collection<{ _id: string; revision: number; updatedAt: Date }>('scheduleLocks')
    .updateOne(
      { _id: employeeId },
      { $inc: { revision: 1 }, $set: { updatedAt: new Date() } },
      { upsert: true, session },
    );
}

// Every attendance writer uses the employee lock, including manual edits and cross-branch records.
export async function protectAttendanceTime(
  db: Database,
  employeeId: string,
  start: Date,
  end: Date | null,
  session: ClientSession,
  excludeId = '',
  purpose: 'TIME_EDIT' | 'SELF_CHECK_IN' = 'TIME_EDIT',
) {
  await lockEmployeeTime(db, employeeId, session);
  const intervals = await employeeAttendanceIntervals(db, employeeId, session, start);
  const historical =
    purpose === 'SELF_CHECK_IN' ? intervals.filter((a) => a.lifecycle === 'HISTORICAL_OPEN') : [];
  const conflict = intervals.find(
    (a) => a._id !== excludeId && overlapsLiveAttendanceClaim(a, start, end),
  );
  if (conflict)
    fail(
      409,
      'ATTENDANCE_TIME_CONFLICT',
      'Khoảng chấm công trùng một ca khác. Hãy ra ca hiện tại trước khi vào ca tiếp theo.',
      {
        conflictingAttendanceIds: [conflict._id],
        scheduleId: conflict.scheduleId,
        lifecycle: conflict.lifecycle,
      },
    );
  return { historicalOpenAttendanceIds: historical.map((a) => a._id) };
}

// Prevent approving OT on top of another shift/approved OT; never silently reduce historical pay.
export async function protectOvertimeTime(
  db: Database,
  employeeId: string,
  start: Date,
  end: Date,
  session: ClientSession,
  excludeId = '',
) {
  await lockEmployeeTime(db, employeeId, session);
  const store = phase10Store(db);
  const shift = await store.schedules.findOne(
    { employeeId, status: { $ne: 'CANCELLED' }, startTime: { $lt: end }, endTime: { $gt: start } },
    { session },
  );
  const overtime = await store.overtime.findOne(
    {
      _id: { $ne: excludeId },
      employeeId,
      status: 'APPROVED',
      startTime: { $lt: end },
      endTime: { $gt: start },
    },
    { session },
  );
  if (shift || overtime)
    fail(409, 'OVERTIME_TIME_CONFLICT', 'Khoảng tăng ca trùng ca làm hoặc tăng ca đã duyệt.');
}
