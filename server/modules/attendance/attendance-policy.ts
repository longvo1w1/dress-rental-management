export const attendancePolicy = Object.freeze({
  attendanceEarlyCheckInBufferMinutes: 30,
  attendanceLateCheckOutBufferMinutes: 30,
});

const minuteMs = 60_000;

export function actualWorkedMinutes(checkInAt: Date | null, checkOutAt: Date | null) {
  if (!checkInAt || !checkOutAt) return null;
  return Math.max(0, Math.floor((checkOutAt.getTime() - checkInAt.getTime()) / minuteMs));
}

// Dates are absolute instants (including +07:00 inputs); never compare local clock strings.
export function deriveAttendance(
  schedule: { startTime: Date; endTime: Date },
  attendance: { checkInAt: Date | null; checkOutAt: Date | null },
) {
  const lateMinutes = attendance.checkInAt
    ? Math.max(
        0,
        Math.floor((attendance.checkInAt.getTime() - schedule.startTime.getTime()) / minuteMs),
      )
    : 0;
  const earlyLeaveMinutes = attendance.checkOutAt
    ? Math.max(
        0,
        Math.floor((schedule.endTime.getTime() - attendance.checkOutAt.getTime()) / minuteMs),
      )
    : 0;
  const earlyCheckInMinutes = attendance.checkInAt
      ? Math.max(
          0,
          Math.floor((schedule.startTime.getTime() - attendance.checkInAt.getTime()) / minuteMs),
        )
      : 0,
    lateCheckOutMinutes = attendance.checkOutAt
      ? Math.max(
          0,
          Math.floor((attendance.checkOutAt.getTime() - schedule.endTime.getTime()) / minuteMs),
        )
      : 0,
    workedMinutes = actualWorkedMinutes(attendance.checkInAt, attendance.checkOutAt);
  return {
    lateSeconds: attendance.checkInAt
      ? Math.max(
          0,
          Math.floor((attendance.checkInAt.getTime() - schedule.startTime.getTime()) / 1000),
        )
      : 0,
    earlyLeaveSeconds: attendance.checkOutAt
      ? Math.max(
          0,
          Math.floor((schedule.endTime.getTime() - attendance.checkOutAt.getTime()) / 1000),
        )
      : 0,
    lateMinutes,
    earlyLeaveMinutes,
    earlyCheckInMinutes,
    lateCheckOutMinutes,
    workedMinutes,
    attendanceStatus:
      attendance.checkInAt && !attendance.checkOutAt
        ? ('IN_PROGRESS' as const)
        : lateMinutes > 0
          ? ('LATE' as const)
          : earlyLeaveMinutes > 0
            ? ('EARLY_LEAVE' as const)
            : ('PRESENT' as const),
    punctualityStatus: lateMinutes > 0 ? ('LATE' as const) : ('ON_TIME' as const),
    status:
      lateMinutes > 0
        ? ('LATE' as const)
        : earlyLeaveMinutes > 0
          ? ('EARLY_LEAVE' as const)
          : ('PRESENT' as const),
  };
}

export function earliestAllowedCheckIn(scheduledStart: Date) {
  return new Date(
    scheduledStart.getTime() - attendancePolicy.attendanceEarlyCheckInBufferMinutes * minuteMs,
  );
}

export function attendanceDisplayState(
  schedule: { startTime: Date; endTime: Date; status: string },
  attendance?: { checkInAt: Date | null; checkOutAt: Date | null; status: string } | null,
  now = new Date(),
) {
  if (schedule.status === 'ABSENT' || attendance?.status === 'ABSENT') return 'ABSENT';
  if (attendance?.status === 'ON_LEAVE') return 'ON_LEAVE';
  if (!attendance?.checkInAt)
    return now > schedule.endTime
      ? 'ABSENT'
      : now >= schedule.startTime
        ? 'NOT_CHECKED_IN'
        : 'SCHEDULED';
  if (!attendance.checkOutAt) return now > schedule.endTime ? 'MISSING_CHECKOUT' : 'WORKING';
  const derived = deriveAttendance(schedule, attendance);
  return derived.lateMinutes > 0
    ? 'LATE'
    : derived.earlyLeaveMinutes > 0
      ? 'EARLY_LEAVE'
      : 'COMPLETED';
}

export function overtimeCandidateStart(scheduledEnd: Date) {
  return new Date(
    scheduledEnd.getTime() + attendancePolicy.attendanceLateCheckOutBufferMinutes * minuteMs,
  );
}

// Retained API projection for older clients. Late presence is not OT approval.
export function overtimeCandidateMinutes(_scheduledEnd: Date, _checkOutAt: Date | null) {
  return 0;
}

export function regularWorkedMinutes(
  scheduledStart: Date,
  scheduledEnd: Date,
  checkInAt: Date | null,
  checkOutAt: Date | null,
) {
  // Attendance analytics only. Base payroll uses scheduledPaidMinutes(),
  // with explicit reviewed adjustments independent of these timestamps.
  if (!checkInAt || !checkOutAt) return 0;
  // Payroll works at minute precision. Seconds inside the scheduled minute must not
  // turn an on-time check-in into one missing payable minute.
  const minute = (value: Date) => Math.floor(value.getTime() / minuteMs) * minuteMs,
    start = Math.max(minute(scheduledStart), minute(checkInAt)),
    end = Math.min(minute(scheduledEnd), minute(checkOutAt));
  return Math.max(0, Math.floor((end - start) / minuteMs));
}

export function payrollMinutesForDay(
  schedules: Array<{ _id: string; startTime: Date; endTime: Date }>,
  attendance: Array<{
    _id?: string;
    scheduleId: string;
    checkInAt: Date | null;
    checkOutAt: Date | null;
  }>,
) {
  const scheduleById = new Map(schedules.map((schedule) => [schedule._id, schedule])),
    uniqueAttendance = [
      ...new Map(
        attendance
          .filter((row) => scheduleById.has(row.scheduleId))
          .sort(
            (a, b) =>
              (actualWorkedMinutes(a.checkInAt, a.checkOutAt) ?? 0) -
              (actualWorkedMinutes(b.checkInAt, b.checkOutAt) ?? 0),
          )
          .map((row) => [row.scheduleId, row]),
      ).values(),
    ];
  return uniqueAttendance.reduce(
    (total, row) => {
      total.actualPresenceMinutes += actualWorkedMinutes(row.checkInAt, row.checkOutAt) ?? 0;
      const schedule = scheduleById.get(row.scheduleId);
      if (schedule)
        total.regularPayableMinutes += regularWorkedMinutes(
          schedule.startTime,
          schedule.endTime,
          row.checkInAt,
          row.checkOutAt,
        );
      return total;
    },
    {
      actualPresenceMinutes: 0,
      regularPayableMinutes: 0,
      uniqueCompletedShifts: uniqueAttendance.length,
      attendanceIds: uniqueAttendance.map((row) => row._id).filter(Boolean) as string[],
    },
  );
}

export function attendanceTiming(
  schedule: { startTime: Date; endTime: Date },
  attendance?: { checkInAt: Date | null; checkOutAt: Date | null } | null,
) {
  const checkInAt = attendance?.checkInAt ?? null;
  const checkOutAt = attendance?.checkOutAt ?? null;
  return {
    ...deriveAttendance(schedule, { checkInAt, checkOutAt }),
    overtimeCandidateMinutes: overtimeCandidateMinutes(schedule.endTime, checkOutAt),
    ...attendancePolicy,
  };
}
