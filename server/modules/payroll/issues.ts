import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { buildDateRange, requiresSalaryConfiguration } from "./dates.js";
import { resolveSalaryStructure } from "./salary-service.js";
import { selectSalaryStructure } from "./salary-service.js";
import { routesToPayroll, type PayrollPeriodType } from "./payroll-routing.js";
import { actualWorkedMinutes, overtimeCandidateMinutes } from "../attendance/attendance-policy.js";
import { scheduledPayrollDay } from "./scheduled-payroll.js";
import { z } from 'zod';

export type PayrollIssue = {
  id: string;
  state: 'PENDING' | 'STALE' | 'RESOLVED';
  blocking: boolean;
  code: string;
  severity: 'BLOCKING_CRITICAL' | 'WARNING' | 'INFO';
  category: 'SALARY' | 'ATTENDANCE' | 'OVERTIME' | 'LEAVE' | 'PAYROLL';
  employeeId: string | null;
  employeeName: string;
  date: string | null;
  entityType: string;
  entityId: string | null;
  message: string;
  resolution: string;
  payrollPeriodId?: string;
  sourceVersion?: Record<string, unknown>;
};

export async function detectPayrollIssues(
  db: Database,
  branchId: string,
  from: string,
  to: string,
  session?: ClientSession,
  periodType?: PayrollPeriodType,
  evaluatedAt = new Date(),
  includeMonthlyWeeklyAllocation = false,
) {
  const s = phase10Store(db),
    superAdminRole = await db.roles.findOne({ code: 'SUPER_ADMIN', isSystem: true }, { session }),
    employees = await db.users
      .find(
        {
          status: 'ACTIVE',
          ...(superAdminRole ? { roleIds: { $ne: superAdminRole._id } } : {}),
          $or: [{ allBranches: true }, { branchIds: branchId }],
        },
        { session, projection: { fullName: 1, employeeCode: 1 } },
      )
      .toArray(),
    names = new Map(employees.map((x) => [x._id, x.fullName])),
    [profiles, schedules, attendance, adjustments, overtime] = await Promise.all([
      s.salaryStructures.find({ branchId }, { session }).toArray(),
      s.schedules
        .find(
          { branchId, date: { $gte: from, $lte: to }, status: { $ne: 'CANCELLED' } },
          { session },
        )
        .toArray(),
      s.attendance.find({ branchId, date: { $gte: from, $lte: to } }, { session }).toArray(),
      s.attendanceAdjustments
        .find(
          { branchId, status: 'PENDING', createdAt: { $lte: new Date(`${to}T23:59:59.999Z`) } },
          { session },
        )
        .toArray(),
      s.overtime
        .find({ branchId, workDate: { $gte: from, $lte: to }, status: 'APPROVED' }, { session })
        .toArray(),
    ]),
    issues: PayrollIssue[] = [],
    attendanceReviews: Array<
      ReturnType<typeof scheduledPayrollDay>['details'][number] & {
        employeeId: string;
        employeeName?: string;
        employeeCode?: string;
        date: string;
        startTime: Date;
        endTime: Date;
      }
    > = [],
    issueKeys = new Set<string>(),
    push = (
      issue: Omit<PayrollIssue, 'employeeName' | 'id' | 'state' | 'blocking'> & {
        state?: PayrollIssue['state'];
      },
    ) => {
      if (
        issue.category === 'ATTENDANCE' &&
        issue.employeeId &&
        selectSalaryStructure(profiles, branchId, issue.employeeId)?.payType === 'MONTHLY'
      )
        issue = { ...issue, severity: 'INFO' };
      if (
        issue.code !== 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED' &&
        periodType &&
        issue.employeeId &&
        !routesToPayroll(
          selectSalaryStructure(profiles, branchId, issue.employeeId)?.payType ?? 'UNCONFIGURED',
          { from, to, periodType },
        )
      )
        return;
      const key = `${issue.employeeId ?? ''}:${issue.date ?? ''}:${issue.entityId ?? ''}:${issue.code}`;
      if (issueKeys.has(key)) return;
      issueKeys.add(key);
      issues.push({
        ...issue,
        id: `${branchId}:${key}`,
        state: issue.state ?? 'PENDING',
        blocking: issue.severity === 'BLOCKING_CRITICAL' && issue.state !== 'RESOLVED',
        employeeName: issue.employeeId ? (names.get(issue.employeeId) ?? 'Nhân viên') : '',
      });
    };

  if (includeMonthlyWeeklyAllocation && periodType === 'WEEKLY')
    for (const employee of employees) {
      const profile = selectSalaryStructure(profiles, branchId, employee._id);
      if (
        profile?.payType === 'MONTHLY' &&
        profile.effectiveFrom <= to &&
        (!profile.effectiveTo || profile.effectiveTo >= from)
      )
        push({
          code: 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED',
          severity: 'BLOCKING_CRITICAL',
          category: 'SALARY',
          employeeId: employee._id,
          date: null,
          entityType: 'salaryStructure',
          entityId: profile._id,
          message: 'Nhân viên hưởng lương tháng. Chưa có quy tắc phân bổ lương tháng theo tuần được duyệt.',
          resolution:
            'Mở bảng lương tháng để kiểm tra. Nếu cần tính theo tuần, quản trị viên phải phê duyệt cách phân bổ trước.',
        });
    }
  for (const employee of employees) {
    if (
      periodType &&
      !routesToPayroll(
        selectSalaryStructure(profiles, branchId, employee._id)?.payType ?? 'UNCONFIGURED',
        { from, to, periodType },
      )
    )
      continue;
    const active = profiles.filter(
      (x) =>
        x.employeeId === employee._id &&
        x.effectiveFrom <= to &&
        (!x.effectiveTo || x.effectiveTo >= from),
    );
    const payrollApplicable =
      active.length > 0 ||
      schedules.some((x) => x.employeeId === employee._id) ||
      attendance.some((x) => x.employeeId === employee._id) ||
      overtime.some((x) => x.employeeId === employee._id);
    if (!payrollApplicable) continue;
    const selected = selectSalaryStructure(profiles, branchId, employee._id);
    if (
      selected &&
      (selected.effectiveFrom > to || Boolean(selected.effectiveTo && selected.effectiveTo < from))
    )
      push({
        code: 'SALARY_EFFECTIVE_RANGE_INVALID',
        severity: 'BLOCKING_CRITICAL',
        category: 'SALARY',
        employeeId: employee._id,
        date: null,
        entityType: 'salaryStructure',
        entityId: selected._id,
        message: 'Cấu hình lương được chọn không có hiệu lực trong kỳ.',
        resolution: 'Xác minh khoảng hiệu lực; không tự dùng mức lương khác hoặc chuyển thành 0đ.',
      });
    if (
      selected?.payType === 'MONTHLY' &&
      periodType === 'MONTHLY' &&
      selected.effectiveFrom <= to &&
      (!selected.effectiveTo || selected.effectiveTo >= from) &&
      (selected.effectiveFrom > from || Boolean(selected.effectiveTo && selected.effectiveTo < to))
    )
      push({
        code: 'MONTHLY_PARTIAL_CONTRACT_PRORATION_UNCONFIGURED',
        severity: 'BLOCKING_CRITICAL',
        category: 'SALARY',
        employeeId: employee._id,
        date: null,
        entityType: 'salaryStructure',
        entityId: selected._id,
        message:
          'Hợp đồng chỉ có hiệu lực một phần của tháng. Chưa có quy tắc tính lương cho phần tháng này được duyệt.',
        resolution:
          'Kiểm tra ngày hiệu lực của hợp đồng và xác nhận cách tính lương cho những ngày được hưởng.',
      });
    for (const date of buildDateRange(from, to)) {
      const daySchedules = schedules.filter(
          (x) => x.employeeId === employee._id && x.date === date,
        ),
        dayAttendance = attendance.filter((x) => x.employeeId === employee._id && x.date === date),
        dayOvertime = overtime.filter((x) => x.employeeId === employee._id && x.workDate === date),
        scheduledMinutes = daySchedules.reduce(
          (total, row) =>
            total +
            Math.max(0, Math.round((row.endTime.getTime() - row.startTime.getTime()) / 60000)),
          0,
        ),
        actualPresenceMinutes = dayAttendance.reduce(
          (total, row) => total + (actualWorkedMinutes(row.checkInAt, row.checkOutAt) ?? 0),
          0,
        ),
        approvedOtMinutes = dayOvertime.reduce(
          (total, row) => total + (row.approvedMinutes ?? row.totalMinutes),
          0,
        ),
        requiresSalary = requiresSalaryConfiguration({
          scheduledMinutes,
          workedMinutes: actualPresenceMinutes,
          approvedOtMinutes,
          earningAdjustment: 0,
        });
      if (
        requiresSalary &&
        selected &&
        selected.effectiveFrom <= to &&
        (!selected.effectiveTo || selected.effectiveTo >= from) &&
        (selected.effectiveFrom > date ||
          Boolean(selected.effectiveTo && selected.effectiveTo < date))
      )
        push({
          code: 'SALARY_EFFECTIVE_RANGE_INVALID',
          severity: 'BLOCKING_CRITICAL',
          category: 'SALARY',
          employeeId: employee._id,
          date,
          entityType: 'salaryStructure',
          entityId: selected._id,
          message: 'Cấu hình lương được chọn không bao phủ ngày có công trong kỳ.',
          resolution: 'Xác minh cấu hình và hiệu lực cho ngày công; không tự suy đoán mức lương.',
        });
      if (requiresSalary && !(await resolveSalaryStructure(db, branchId, employee._id, session)))
        push({
          code: 'SALARY_CONFIGURATION_MISSING',
          severity: 'INFO',
          category: 'SALARY',
          employeeId: employee._id,
          date: null,
          entityType: 'employee',
          entityId: employee._id,
          message: 'Chưa cấu hình lương — đang tính 0đ.',
          resolution: 'Không chặn gửi duyệt. Cấu hình lương khi có chính sách được xác nhận.',
        });
    }
    for (let i = 0; i < profiles.length; i++) {
      const x = profiles[i];
      if (x.employeeId !== employee._id) continue;
      if (
        active.some(
          (y) =>
            y._id !== x._id &&
            y.effectiveFrom <= (x.effectiveTo ?? to) &&
            (y.effectiveTo ?? to) >= x.effectiveFrom,
        )
      )
        push({
          code: 'SALARY_PROFILE_OVERLAP',
          severity: 'BLOCKING_CRITICAL',
          category: 'SALARY',
          employeeId: employee._id,
          date: x.effectiveFrom,
          entityType: 'salaryStructure',
          entityId: x._id,
          message: 'Các cấu hình lương bị chồng khoảng hiệu lực.',
          resolution: 'Điều chỉnh ngày bắt đầu/kết thúc của lịch sử lương.',
        });
      const invalid =
        !['MONTHLY', 'HOURLY', 'DAILY', 'SHIFT', 'HYBRID'].includes(x.payType) ||
        !Number.isSafeInteger(x.version) ||
        x.version < 1 ||
        ![
          x.baseAmount,
          x.monthlySalary,
          x.hourlyRate,
          x.shiftRate,
          x.overtimeRate,
          x.allowances,
        ].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e12) ||
        !Number.isInteger(x.standardWorkingDays) ||
        x.standardWorkingDays < 1 ||
        !z.iso.date().safeParse(x.effectiveFrom).success ||
        Boolean(x.effectiveTo && !z.iso.date().safeParse(x.effectiveTo).success) ||
        Boolean(x.effectiveTo && x.effectiveTo < x.effectiveFrom);
      if (invalid)
        push({
          code: 'SALARY_DATA_INVALID',
          severity: 'BLOCKING_CRITICAL',
          category: 'SALARY',
          employeeId: employee._id,
          date: null,
          entityType: 'salaryStructure',
          entityId: x._id,
          message: 'Cấu hình lương không hợp lệ; không được tự chuyển thành 0đ.',
          resolution: 'Xác minh phiên bản, giá trị và khoảng hiệu lực cấu hình lương.',
        });
    }
  }
  const scheduleById = new Map(schedules.map((x) => [x._id, x]));
  const [shifts, reviews] = await Promise.all([
    s.shifts.find({ branchId }, { session }).toArray(),
    s.attendanceReviews.find({ branchId, date: { $gte: from, $lte: to } }, { session }).toArray(),
  ]);
  for (const schedule of schedules) {
    if (
      periodType &&
      !routesToPayroll(
        selectSalaryStructure(profiles, branchId, schedule.employeeId)?.payType ?? 'UNCONFIGURED',
        { from, to, periodType },
      )
    )
      continue;
    const detail = scheduledPayrollDay([schedule], attendance, shifts, reviews, evaluatedAt)
      .details[0];
    if (selectSalaryStructure(profiles, branchId, schedule.employeeId)?.payType === 'MONTHLY')
      detail.exceptionResolution.blocking = false;
    if (detail.exceptionResolution.visible)
      attendanceReviews.push({
        ...detail,
        employeeId: schedule.employeeId,
        employeeName: names.get(schedule.employeeId),
        employeeCode: employees.find((e) => e._id === schedule.employeeId)?.employeeCode,
        date: schedule.date,
        startTime: schedule.startTime,
        endTime: schedule.endTime,
      });
    const exceptionNames: Record<string, string> = {
      MISSING_ATTENDANCE: 'Chưa có chấm công',
      MISSING_CHECKOUT: 'Thiếu giờ ra ca',
      MISSING_CHECKIN: 'Thiếu giờ vào ca',
      LATE: 'Đi trễ',
      EARLY_LEAVE: 'Về sớm',
      DUPLICATE_ATTENDANCE: 'Trùng chấm công',
      ATTENDANCE_EXCEPTION: 'Vắng / nghỉ phép',
    };
    const exceptionText = detail.exceptions
      .map((type) => exceptionNames[type] ?? 'Ngoại lệ công cần kiểm tra')
      .join(', ');
    const changedSource = detail.staleChanges
      .map(
        (key) =>
          (
            ({
              records: 'Giờ vào/ra, trạng thái hoặc điều chỉnh chấm công đã thay đổi',
              start: 'Giờ bắt đầu ca đã thay đổi',
              end: 'Giờ kết thúc ca đã thay đổi',
              status: 'Trạng thái ca đã thay đổi',
              paidMinutes: 'Phút công theo ca đã thay đổi',
            }) as Record<string, string>
          )[key] ?? key,
      )
      .join('; ');
    if (detail.exceptionResolution.visible)
      push({
        state: detail.exceptionResolution.state,
        code: 'ATTENDANCE_REVIEW_REQUIRED',
        severity: detail.exceptionResolution.blocking ? 'BLOCKING_CRITICAL' : 'INFO',
        category: 'ATTENDANCE',
        employeeId: schedule.employeeId,
        date: schedule.date,
        entityType: 'schedule',
        entityId: schedule._id,
        sourceVersion: {
          ...detail.sourceVersions,
          review: detail.reviewVersion,
          signature: detail.signature,
          changes: detail.staleChanges,
        },
        message: detail.reviewStale
          ? `Nguồn công thay đổi — cần Manager kiểm tra: ${exceptionText || changedSource}.`
          : detail.unresolved
            ? (detail.reviewExplanation ?? `Chờ Manager xử lý: ${exceptionText}.`)
            : `Ngoại lệ đã xử lý: ${exceptionText}.`,
        resolution:
          'Chấp nhận công ca, điều chỉnh phút công, khấu trừ, xác nhận vắng hoặc nghỉ phép có lương; không sửa timestamp để tính lương.',
      });
  }
  for (const row of attendance) {
    if (
      periodType &&
      !routesToPayroll(
        selectSalaryStructure(profiles, branchId, row.employeeId)?.payType ?? 'UNCONFIGURED',
        { from, to, periodType },
      )
    )
      continue;
    if (!scheduleById.has(row.scheduleId))
      push({
        code: 'ATTENDANCE_WITHOUT_SHIFT',
        severity: 'WARNING',
        category: 'ATTENDANCE',
        employeeId: row.employeeId,
        date: row.date,
        entityType: 'attendance',
        entityId: row._id,
        message: 'Chấm công không liên kết với ca làm trong kỳ.',
        resolution: 'Gắn đúng ca hoặc hủy bản ghi sai bằng quy trình điều chỉnh.',
      });
    const schedule = scheduleById.get(row.scheduleId);
    if (
      schedule &&
      row.checkOutAt &&
      !overtime.some((ot) => ot.attendanceId === row._id) &&
      overtimeCandidateMinutes(schedule.endTime, row.checkOutAt) > 0
    )
      push({
        code: 'OVERTIME_REVIEW_REQUIRED',
        severity: 'WARNING',
        category: 'OVERTIME',
        employeeId: row.employeeId,
        date: row.date,
        entityType: 'attendance',
        entityId: row._id,
        message: 'Thời gian sau ca từ 30 phút trở lên cần review OT.',
        resolution: 'Xác nhận số phút OT được duyệt trước khi chốt lương.',
      });
  }
  for (const row of overtime)
    if (row.calculationStatus === 'OT_RATE_NOT_CONFIGURED')
      push({
        code: 'OT_RATE_NOT_CONFIGURED',
        severity: 'WARNING',
        category: 'OVERTIME',
        employeeId: row.employeeId,
        date: row.workDate,
        entityType: 'overtime',
        entityId: row._id,
        message: 'OT đã duyệt nhưng chưa có đơn giá OT.',
        resolution: 'Bổ sung overtimeRate; kỳ lương vẫn có thể tiếp tục với OT chưa tính tiền.',
      });
  for (const adjustment of adjustments.filter((a) =>
    attendance.some((row) => row._id === a.attendanceId),
  ))
    push({
      code: 'ATTENDANCE_ADJUSTMENT_PENDING',
      severity: 'BLOCKING_CRITICAL',
      category: 'ATTENDANCE',
      employeeId: adjustment.employeeId,
      date: null,
      entityType: 'attendanceAdjustment',
      entityId: adjustment._id,
      message: 'Yêu cầu điều chỉnh chấm công đang chờ duyệt.',
      resolution: 'Duyệt hoặc từ chối yêu cầu điều chỉnh.',
    });
  return {
    attendanceReviews,
    ready: !issues.some((x) => x.severity === 'BLOCKING_CRITICAL'),
    issues,
    summary: {
      total: issues.length,
      blocking: issues.filter((x) => x.severity === 'BLOCKING_CRITICAL').length,
      critical: issues.filter((x) => x.severity === 'BLOCKING_CRITICAL').length,
      warning: issues.filter((x) => x.severity === 'WARNING').length,
      info: issues.filter((x) => x.severity === 'INFO' && x.state !== 'RESOLVED').length,
      resolved: issues.filter((x) => x.state === 'RESOLVED').length,
    },
  };
}
