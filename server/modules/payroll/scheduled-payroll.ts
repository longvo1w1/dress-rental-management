import { createHash } from 'node:crypto';
import type { Attendance, EmployeeSchedule, WorkShift } from '../../shared/contracts/workforce.js';
import { actualWorkedMinutes, deriveAttendance } from '../attendance/attendance-policy.js';
import { overlappingPairs } from '../attendance/time-overlaps.js';
import { fail } from '../../security.js';
import { penaltyMinutes, type AttendancePenalty } from '../attendance/penalty-policy.js';

export type AttendanceReview = {
  workCreditBasis?: 'ACTUAL' | 'SCHEDULED';
  sourceVersions?: { schedule: number; attendance: Array<{ id: string; version: number }> };
  resolvedExceptionTypes?: string[];
  sourceEvidence?: {
    start: Date;
    end: Date;
    status: string;
    paidMinutes: number;
    records: Array<{
      id: string;
      in: Date | null;
      out: Date | null;
      status: string;
      approvedAdjustment?: string;
    }>;
  };
  resolution?: {
    source: 'MANAGER_APPROVED';
    startAt: Date;
    endAt: Date;
    paidMinutes: number;
    requestId: string;
  };
  requestHash?: string;
  _id: string;
  branchId: string;
  employeeId: string;
  date: string;
  signature: string;
  version: number;
  status: 'PENDING' | 'APPROVED' | 'ACCEPTED' | 'REJECTED' | 'WAIVED';
  action:
    | 'ACCEPT_ATTENDANCE'
    | 'ATTENDANCE_TIME_ADJUSTMENT'
    | 'DEDUCTION'
    | 'ABSENT'
    | 'PAID_LEAVE'
    | 'APPLY_PENALTY';
  penalties?: AttendancePenalty[];
  approvedPaidMinutes: number | null;
  deductionAmount: number;
  reason: string;
  reviewedBy: string;
  reviewedAt: Date;
};

export function scheduledPaidMinutes(
  schedule: Pick<EmployeeSchedule, 'startTime' | 'endTime' | 'breakMinutes'>,
  shift?: Pick<WorkShift, 'breakMinutes'>,
) {
  const duration = Math.max(
    0,
    Math.round((schedule.endTime.getTime() - schedule.startTime.getTime()) / 60000),
  );
  const unpaidBreak = schedule.breakMinutes ?? shift?.breakMinutes ?? 0;
  if (!Number.isSafeInteger(unpaidBreak) || unpaidBreak < 0 || unpaidBreak > duration)
    throw new Error('Invalid unpaid break configuration');
  return duration - unpaidBreak;
}

export function scheduledPayrollDay(
  schedules: EmployeeSchedule[],
  attendance: Attendance[],
  shifts: WorkShift[],
  reviews: AttendanceReview[],
  now = new Date(),
) {
  const uniqueSchedules = [
    ...new Map(schedules.filter((s) => s.status !== 'CANCELLED').map((s) => [s._id, s])).values(),
  ];
  if (overlappingPairs(uniqueSchedules).length)
    fail(
      409,
      'PAYROLL_SCHEDULE_OVERLAP',
      'Ca làm trùng nhau. Cần xử lý dữ liệu nguồn trước khi tính lương.',
    );
  const details = uniqueSchedules.map((schedule) => {
    const records = attendance
      .filter(
        (a) =>
          a.scheduleId === schedule._id &&
          a.employeeId === schedule.employeeId &&
          a.branchId === schedule.branchId &&
          a.date === schedule.date,
      )
      .sort((a, b) => a._id.localeCompare(b._id));
    const record = records[0];
    const scheduledMinutes = Math.max(
      0,
      Math.round((schedule.endTime.getTime() - schedule.startTime.getTime()) / 60000),
    );
    const paidMinutes = scheduledPaidMinutes(
      schedule,
      shifts.find((s) => s._id === schedule.shiftId),
    );
    const sourceEvidence = {
      start: schedule.startTime,
      end: schedule.endTime,
      status: schedule.status,
      paidMinutes,
      records: records.map((a) => ({
        id: a._id,
        in: a.checkInAt,
        out: a.checkOutAt,
        status: a.status,
        ...(a.approvedAdjustment ? { approvedAdjustment: a.approvedAdjustment.id } : {}),
      })),
    };
    const signature = createHash('sha256')
      .update(
        JSON.stringify({
          id: schedule._id,
          start: schedule.startTime,
          end: schedule.endTime,
          status: schedule.status,
          paidMinutes,
          records: records.map((a) => ({
            id: a._id,
            in: a.checkInAt,
            out: a.checkOutAt,
            status: a.status,
            approvedAdjustment: a.approvedAdjustment?.id,
          })),
        }),
      )
      .digest('hex');
    const saved = reviews.find(
      (r) =>
        r._id === schedule._id &&
        r.employeeId === schedule.employeeId &&
        r.branchId === schedule.branchId &&
        r.date === schedule.date,
    );
    const review = saved?.signature === signature ? saved : undefined;
    const ended = schedule.endTime <= now;
    const exceptions: string[] = [];
    if (ended && !record) exceptions.push('MISSING_ATTENDANCE');
    if (ended && record && !record.checkInAt) exceptions.push('MISSING_CHECKIN');
    if (ended && record && !record.checkOutAt) exceptions.push('MISSING_CHECKOUT');
    if (records.length > 1) exceptions.push('DUPLICATE_ATTENDANCE');
    const derived = record ? deriveAttendance(schedule, record) : null;
    if (record?.checkInAt && record.checkInAt > schedule.startTime) exceptions.push('LATE');
    if (record?.checkOutAt && record.checkOutAt < schedule.endTime) exceptions.push('EARLY_LEAVE');
    if (
      ended &&
      (schedule.status === 'ABSENT' || (record && ['ABSENT', 'ON_LEAVE'].includes(record.status)))
    )
      exceptions.push('ATTENDANCE_EXCEPTION');
    const resolution = review?.resolution;
    const approvedStatus =
      review?.status === 'APPROVED' || review?.status === 'ACCEPTED' || review?.status === 'WAIVED';
    const penalized = review?.status === 'REJECTED' && review.action === 'APPLY_PENALTY';
    const complete =
      Boolean(
        record?.checkInAt && record?.checkOutAt && !['ABSENT', 'ON_LEAVE'].includes(record.status),
      ) && schedule.status !== 'ABSENT';
    const approvedAdjustment = Boolean(
      complete &&
      record?.approvedAdjustment &&
      record.approvedBy === record.approvedAdjustment.reviewedBy &&
      +record.checkInAt! === +record.approvedAdjustment.checkInAt &&
      +record.checkOutAt! === +record.approvedAdjustment.checkOutAt,
    );
    const missing = exceptions.some((e) =>
      [
        'MISSING_ATTENDANCE',
        'MISSING_CHECKIN',
        'MISSING_CHECKOUT',
        'ATTENDANCE_EXCEPTION',
        'DUPLICATE_ATTENDANCE',
      ].includes(e),
    );
    const validResolution = Boolean(
      approvedStatus &&
      records.length <= 1 &&
      resolution?.source === 'MANAGER_APPROVED' &&
      resolution.startAt instanceof Date &&
      resolution.endAt instanceof Date &&
      resolution.startAt >= schedule.startTime &&
      resolution.endAt <= schedule.endTime &&
      resolution.endAt > resolution.startAt &&
      Number.isSafeInteger(resolution.paidMinutes) &&
      resolution.paidMinutes >= 0 &&
      resolution.paidMinutes <= paidMinutes &&
      resolution.paidMinutes <= Math.floor((+resolution.endAt - +resolution.startAt) / 60000),
    );
    // Legacy presence-only approvals cannot invent a missing end timestamp.
    const approved =
      approvedStatus &&
      (!missing ||
        validResolution ||
        review?.action === 'ABSENT' ||
        review?.action === 'PAID_LEAVE');
    const rejected = review?.status === 'REJECTED' && !penalized;
    const eligible =
      ended && !rejected && (approved ? review!.action !== 'ABSENT' : complete && !missing);
    const payableMinutes = eligible
      ? validResolution
        ? resolution!.paidMinutes
        : approved && review?.action === 'ATTENDANCE_TIME_ADJUSTMENT'
          ? review.approvedPaidMinutes!
          : paidMinutes
      : 0;
    // One exception lifecycle for list visibility, KPI, readiness, calculation and submit.
    // A stale review may have no current punch exception after a genuine checkout.
    const exceptionResolved = Boolean(approved || rejected || approvedAdjustment || penalized);
    const exceptionResolution = {
      visible: ended && Boolean(exceptions.length || saved),
      blocking: ended && Boolean(exceptions.length || (saved && !review)) && !exceptionResolved,
      state: (saved && !review ? 'STALE' : exceptionResolved ? 'RESOLVED' : 'PENDING') as
        'STALE' | 'RESOLVED' | 'PENDING',
      owner: 'MANAGER' as const,
    };
    return {
      exceptionResolution,
      scheduleId: schedule._id,
      signature,
      reviewVersion: saved?.version ?? 0,
      scheduledMinutes,
      scheduledPaidMinutes: paidMinutes,
      paidMinutes: payableMinutes,
      breakMinutes: scheduledMinutes - paidMinutes,
      eligible,
      resolution: validResolution ? resolution! : null,
      processingStatus:
        approved || rejected || approvedAdjustment
          ? 'RESOLVED'
          : complete
            ? 'COMPLETED'
            : 'PENDING',
      approvedAdjustment: approvedAdjustment ? record!.approvedAdjustment! : null,
      recognizedMinutes: eligible ? payableMinutes : 0,
      adjustmentMinutes: eligible ? payableMinutes - paidMinutes : 0,
      deductionAmount:
        (eligible && approved && review?.action === 'DEDUCTION' ? review.deductionAmount : 0) +
        (penalized ? (review.penalties ?? []).reduce((n, p) => n + p.amount, 0) : 0),
      penaltyDeductions: penalized ? (review.penalties ?? []) : [],
      sourceEvidence,
      sourceVersions: {
        schedule: schedule.version,
        attendance: records.map((a) => ({ id: a._id, version: a.version })),
      },
      previousReview: saved && !review ? saved : null,
      reviewState:
        saved && !review
          ? 'STALE'
          : approved || rejected || approvedAdjustment
            ? 'RESOLVED'
            : approvedStatus
              ? 'APPROVED'
              : 'PENDING',
      approvalOwner: 'MANAGER',
      reviewExplanation:
        saved && !review
          ? 'Nguồn công ảnh hưởng quyết định đã thay đổi. Manager cần kiểm tra và duyệt lại.'
          : approvedStatus && missing && !validResolution
            ? 'Quyết định hiện diện đã được lưu nhưng chưa xác nhận khoảng giờ/phút công. Manager xác nhận công hoặc vắng để hoàn tất; không cần Admin duyệt lại ngoại lệ.'
            : !ended
              ? 'Ca chưa kết thúc; chưa đến hạn xử lý ngoại lệ.'
              : null,
      resolvedExceptionTypes:
        approved || rejected || approvedAdjustment
          ? (review?.resolvedExceptionTypes ?? exceptions)
          : [],
      pendingExceptionTypes: approved || rejected || approvedAdjustment ? [] : exceptions,
      staleChanges:
        saved && !review
          ? saved.sourceEvidence
            ? Object.keys(sourceEvidence).filter(
                (key) =>
                  JSON.stringify(sourceEvidence[key as keyof typeof sourceEvidence]) !==
                  JSON.stringify(saved.sourceEvidence![key as keyof typeof sourceEvidence]),
              )
            : ['Nguồn cũ chưa lưu chi tiết; không thể xác định trường thay đổi từ signature']
          : [],
      reviewStale: Boolean(saved && !review),
      review: review ?? null,
      reviewStatus: review?.status ?? 'PENDING',
      exceptionStatus:
        penalized || rejected
          ? 'REJECTED'
          : approved || approvedAdjustment
            ? 'ACCEPTED'
            : 'PENDING_REVIEW',
      exceptions,
      unresolved: exceptionResolution.blocking,
      attendanceIds: records.map((a) => a._id),
      actualPresenceMinutes: record
        ? (actualWorkedMinutes(record.checkInAt, record.checkOutAt) ?? 0)
        : 0,
      lateMinutes: derived?.lateMinutes ?? 0,
      lateSeconds: derived?.lateSeconds ?? 0,
      latePenaltyMinutes: record?.checkInAt
        ? penaltyMinutes(record.checkInAt.getTime() - schedule.startTime.getTime())
        : 0,
      earlyLeavePenaltyMinutes: record?.checkOutAt
        ? penaltyMinutes(schedule.endTime.getTime() - record.checkOutAt.getTime())
        : 0,
      earlyLeaveSeconds: derived?.earlyLeaveSeconds ?? 0,
      earlyLeaveMinutes: derived?.earlyLeaveMinutes ?? 0,
      checkInAt: record?.checkInAt ?? null,
      checkOutAt: record?.checkOutAt ?? null,
    };
  });
  const sum = (
    key:
      | 'scheduledMinutes'
      | 'scheduledPaidMinutes'
      | 'paidMinutes'
      | 'actualPresenceMinutes'
      | 'adjustmentMinutes'
      | 'deductionAmount',
  ) => details.reduce((n, d) => n + d[key], 0);
  return {
    details,
    scheduledMinutes: sum('scheduledMinutes'),
    scheduledPaidMinutes: sum('scheduledPaidMinutes'),
    regularPayableMinutes: sum('paidMinutes'),
    actualPresenceMinutes: sum('actualPresenceMinutes'),
    adjustmentMinutes: sum('adjustmentMinutes'),
    deductionAmount: sum('deductionAmount'),
    uniqueCompletedShifts: details.filter((d) => d.eligible && d.paidMinutes > 0).length,
    eligibleScheduleIds: details
      .filter((d) => d.eligible && d.paidMinutes > 0)
      .map((d) => d.scheduleId),
    reviewedNoPay:
      details.length > 0 &&
      details.every((d) => !d.eligible || d.paidMinutes === 0) &&
      details.every((d) => d.review && d.processingStatus === 'RESOLVED') &&
      details.every(
        (d) =>
          (d.review?.status === 'REJECTED' && d.review.action !== 'APPLY_PENALTY') ||
          d.review?.action === 'ABSENT' ||
          d.resolution?.paidMinutes === 0 ||
          (d.review?.action === 'ATTENDANCE_TIME_ADJUSTMENT' && d.paidMinutes === 0),
      ),
    attendanceIds: details.flatMap((d) => d.attendanceIds),
    pendingEligibility: details.some((d) => d.unresolved && !d.eligible),
  };
}
