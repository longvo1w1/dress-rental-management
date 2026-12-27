import { createHash } from 'node:crypto';
import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { attendanceEvidence } from "../attendance/evidence.js";
import { detectPayrollIssues } from "./issues.js";
import { payrollPeriodType, routesToPayroll } from "./payroll-routing.js";
import { selectSalaryStructure } from "./salary-service.js";
import type { PayrollPeriod } from "../../shared/contracts/workforce.js";
import { scheduledPayrollDay } from "./scheduled-payroll.js";

function stable(value: unknown): unknown {
  if (value instanceof Date)
    return Number.isFinite(value.getTime()) ? value.toISOString() : 'INVALID_DATE';
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, stable(v)]),
    );
  return value;
}
export async function payrollSource(db: Database, period: PayrollPeriod, session?: ClientSession) {
  const s = phase10Store(db);
  const structures = await s.salaryStructures
    .find({ branchId: period.branchId }, { session })
    .toArray();
  const raw = await attendanceEvidence(db, period.branchId, period.from, period.to, session);
  const ids = [
    ...new Set(
      [...structures, ...raw.schedules, ...raw.attendance, ...raw.overtime].map(
        (x) => x.employeeId,
      ),
    ),
  ].filter((employeeId) =>
    routesToPayroll(
      selectSalaryStructure(structures, period.branchId, employeeId)?.payType ?? 'UNCONFIGURED',
      period,
    ),
  );
  const evidence = await attendanceEvidence(
    db,
    period.branchId,
    period.from,
    period.to,
    session,
    ids.filter((employeeId) => {
      const profile = selectSalaryStructure(structures, period.branchId, employeeId);
      return (
        profile?.payType !== 'MONTHLY' ||
        profile.allowanceItems?.some((item) => item.type !== 'FIXED' && item.amount > 0) ||
        raw.reviews.some((review) => review.employeeId === employeeId && review.deductionAmount > 0)
      );
    }),
  );
  const employees = await db.users
    .find(
      { _id: { $in: ids } },
      {
        session,
        projection: {
          _id: 1,
          employeeCode: 1,
          fullName: 1,
          status: 1,
          branchIds: 1,
          allBranches: 1,
        },
      },
    )
    .toArray();
  const adjustments = await s.attendanceAdjustments
    .find({ branchId: period.branchId, employeeId: { $in: ids } }, { session })
    .toArray();
  const source = {
    ...evidence,
    shifts: evidence.shifts.filter((shift) =>
      evidence.schedules.some((schedule) => schedule.shiftId === shift._id),
    ),
    monthlyOvertime: raw.overtime.filter(
      (row) =>
        ids.includes(row.employeeId) &&
        selectSalaryStructure(structures, period.branchId, row.employeeId)?.payType === 'MONTHLY',
    ),
    monthlyDecisions: raw.reviews.filter(
      (review) =>
        ids.includes(review.employeeId) &&
        selectSalaryStructure(structures, period.branchId, review.employeeId)?.payType ===
          'MONTHLY',
    ),
    structures: structures.filter((x) => ids.includes(x.employeeId)),
    employees,
    adjustments,
    eligibility: evidence.errors.length
      ? []
      : scheduledPayrollDay(
          evidence.schedules,
          evidence.attendance,
          evidence.shifts,
          evidence.reviews,
        ).details.map((x) => ({
          scheduleId: x.scheduleId,
          eligible: x.eligible,
          paidMinutes: x.paidMinutes,
          unresolved: x.unresolved,
        })),
  };
  // Sort document arrays by identity; fingerprint the source, never approval-period status.
  const sorted = Object.fromEntries(
    Object.entries(source)
      .filter(([key]) => !['employeeCount', 'exceptionCount', 'unresolved', 'errors'].includes(key))
      .map(([key, value]) => [
        key,
        Array.isArray(value)
          ? [...value].sort((a, b) =>
              String(
                (a as { _id?: unknown; scheduleId?: unknown })._id ??
                  (a as { scheduleId?: unknown }).scheduleId,
              ).localeCompare(
                String(
                  (b as { _id?: unknown; scheduleId?: unknown })._id ??
                    (b as { scheduleId?: unknown }).scheduleId,
                ),
              ),
            )
          : value,
      ]),
  );
  return {
    source,
    fingerprint: createHash('sha256')
      .update(JSON.stringify(stable(sorted)))
      .digest('hex'),
  };
}
export async function payrollValidation(
  db: Database,
  period: PayrollPeriod,
  session?: ClientSession,
) {
  const { source, fingerprint } = await payrollSource(db, period, session);
  const issues = source.errors.length
    ? { issues: [] }
    : await detectPayrollIssues(
        db,
        period.branchId,
        period.from,
        period.to,
        session,
        payrollPeriodType(period),
        new Date(),
        period.createdSource === 'AUTOMATIC',
      );
  const blockers: Array<{
    code: string;
    message: string;
    employeeName?: string;
    resolution?: string;
  }> = issues.issues.filter(
    (x) =>
      x.state !== 'RESOLVED' &&
      (x.severity === 'BLOCKING_CRITICAL' || x.code === 'ATTENDANCE_REVIEW_REQUIRED'),
  );
  const warnings = issues.issues.filter((x) => x.state !== 'RESOLVED' && x.severity === 'WARNING');
  const errorLabels: Record<string, string> = {
    DUPLICATE_ATTENDANCE: 'Chấm công trùng chưa xử lý.',
    MISSING_SCHEDULE: 'Chấm công liên kết ca không hợp lệ.',
    INVALID_EMPLOYEE: 'Tham chiếu nhân viên không hợp lệ.',
    INVALID_TIMESTAMPS: 'Thời gian chấm công không hợp lệ.',
    INVALID_SCHEDULE: 'Ca làm không hợp lệ.',
  };
  for (const error of source.errors)
    blockers.push({
      code: error.split(':')[0],
      message: errorLabels[error.split(':')[0]] ?? 'Dữ liệu nguồn không hợp lệ.',
    });
  const entries = await phase10Store(db)
    .payrollEntries.find({ periodId: period._id }, { session })
    .toArray();
  if (!entries.length)
    blockers.push({ code: 'PAYROLL_EMPTY', message: 'Kỳ lương chưa có dữ liệu tính lương.' });
  if (period.sourceFingerprint !== fingerprint)
    blockers.push({
      code: 'PAYROLL_RECALCULATION_REQUIRED',
      message: period.sourceFingerprint
        ? 'Dữ liệu nguồn đã thay đổi. Cập nhật lương dự kiến trước khi gửi hoặc chốt.'
        : 'Kỳ lương chưa có checkpoint nguồn hợp lệ. Tính lại lương dự kiến trước khi gửi hoặc chốt.',
      resolution:
        'Tính lại lương dự kiến từ nguồn hợp lệ, rồi kiểm tra lại blocking; không tự duyệt lại công.',
    });
  for (const entry of entries) {
    const employee = source.employees.find((e) => e._id === entry.employeeId);
    if (
      !employee ||
      employee.status !== 'ACTIVE' ||
      (!employee.allBranches && !employee.branchIds.includes(period.branchId))
    )
      blockers.push({ code: 'EMPLOYEE_INVALID', message: 'Tham chiếu nhân viên không hợp lệ.' });
    const gross =
      entry.basePay +
      entry.overtimePay +
      entry.allowances +
      entry.bonus +
      entry.commission +
      entry.adjustments;
    const deduction = (
      (entry.snapshot.dailyBreakdown ?? []) as Array<{ deductionAmount?: number }>
    ).reduce((n, d) => n + (d.deductionAmount ?? 0), 0);
    if (
      ![
        entry.basePay,
        entry.overtimePay,
        entry.allowances,
        entry.bonus,
        entry.commission,
        entry.deductions,
        entry.advances,
        entry.grossPay,
        entry.netPay,
      ].every((x) => Number.isSafeInteger(x) && x >= 0) ||
      !Number.isSafeInteger(entry.adjustments) ||
      entry.grossPay !== gross ||
      entry.netPay !== Math.max(0, gross - entry.deductions - entry.advances - deduction)
    )
      blockers.push({
        code: 'PAYROLL_TOTAL_MISMATCH',
        message: 'Tổng lương không khớp các thành phần; cần tính lại.',
        employeeName: employee?.fullName,
      });
    if (!routesToPayroll(entry.payType, period))
      blockers.push({
        code: 'PAYROLL_ROUTING_REQUIRED',
        message: 'Cần tính lại để tách đúng lương tuần/tháng.',
      });
  }
  return {
    blockers,
    warnings,
    missingConfigCount: entries.filter((x) => x.payType === 'UNCONFIGURED').length,
    source,
    fingerprint,
  };
}
export async function requirePayrollSource(
  db: Database,
  period: PayrollPeriod,
  session: ClientSession,
) {
  const result = await payrollValidation(db, period, session);
  if (result.blockers.length)
    fail(409, result.blockers[0].code, result.blockers.map((x) => x.message).join(' '));
  return result;
}
