import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { deriveAttendance } from "./attendance-policy.js";
import { recalculatePayrollForAttendanceDate } from "../payroll/payroll-invalidation.js";
import { scheduledPayrollDay } from "../payroll/scheduled-payroll.js";
import { fail } from "../../security.js";

// Caller owns the branch/employee locks and payroll-seal guard. All writes share its transaction.
export async function recalculateScheduleDependencies(
  db: Database,
  scheduleId: string,
  session: ClientSession,
) {
  const s = phase10Store(db);
  const schedule = await s.schedules.findOne({ _id: scheduleId }, { session });
  if (!schedule) fail(404, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca.');
  const records = await s.attendance.find({ scheduleId }, { session }).toArray();
  if (
    records.length > 1 ||
    records.some(
      (a) =>
        a.employeeId !== schedule!.employeeId ||
        a.branchId !== schedule!.branchId ||
        a.date !== schedule!.date,
    )
  )
    fail(
      409,
      'ATTENDANCE_SOURCE_CONFLICT',
      'Liên kết chấm công không hợp lệ; cần kiểm tra trước khi sửa ca.',
    );
  const changes = [];
  for (const row of records) {
    // Absence/leave are explicit business decisions, not clock-derived states.
    if (!row.checkInAt || ['ABSENT', 'ON_LEAVE'].includes(row.status)) continue;
    const derived = deriveAttendance(schedule!, row);
    if (
      Object.entries(derived).every(
        ([key, value]) => (row as unknown as Record<string, unknown>)[key] === value,
      )
    )
      continue;
    const updated = await s.attendance.findOneAndUpdate(
      {
        _id: row._id,
        version: row.version,
        scheduleId,
        checkInAt: row.checkInAt,
        checkOutAt: row.checkOutAt,
      },
      { $set: { ...derived, updatedAt: new Date() }, $inc: { version: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!updated)
      fail(
        409,
        'ATTENDANCE_CONCURRENT_UPDATE',
        'Chấm công vừa thay đổi. Tải lại trước khi sửa ca.',
      );
    changes.push({
      attendanceId: row._id,
      before: {
        ...Object.fromEntries(
          Object.keys(derived).map((k) => [
            k,
            (row as unknown as Record<string, unknown>)[k] ?? null,
          ]),
        ),
        version: row.version,
      },
      after: { ...derived, version: updated!.version },
      actualTimestampsPreserved: true,
    });
  }
  const recalculatedPeriods = await recalculatePayrollForAttendanceDate(
    db,
    session,
    schedule!.branchId,
    schedule!.employeeId,
    schedule!.date,
  );
  const [attendance, shifts, reviews] = await Promise.all([
    s.attendance.find({ scheduleId }, { session }).toArray(),
    s.shifts.find({ branchId: schedule!.branchId }, { session }).toArray(),
    s.attendanceReviews.find({ _id: scheduleId }, { session }).toArray(),
  ]);
  const detail = scheduledPayrollDay([schedule!], attendance, shifts, reviews).details[0];
  return { changes, recalculatedPeriods, detail };
}
