import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { dailyPayrollStatus, requiresSalaryConfiguration } from "./dates.js";
import { resolveSalaryStructure, salaryBusinessDate } from "./salary-service.js";
import { scheduledPayrollDay } from "./scheduled-payroll.js";
import { allocateIntegerAmount, calculateHourlyAmount, calculateMonthlyAmount } from "./money.js";
import { assertMoney } from "./money.js";
import { payrollPeriodType, routesToPayroll } from "./payroll-routing.js";
import { fail } from "../../security.js";

type DailyPayrollRow = {
  baseTimeSource?: string;
  scheduledPaidMinutes?: number;
  adjustmentMinutes?: number;
  attendanceReview?: ReturnType<typeof scheduledPayrollDay>['details'];
  pendingEligibility?: boolean;
  penaltyDeductions?: import("../attendance/penalty-policy.js").AttendancePenalty[];
  date: string;
  status: string;
  workedMinutes: number;
  actualPresenceMinutes?: number;
  regularPayableMinutes?: number;
  scheduledMinutes?: number;
  scheduledStart?: Date | null;
  scheduledEnd?: Date | null;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  baseAmount: number;
  overtimeAmount: number;
  allowanceAmount: number;
  bonusAmount: number;
  deductionAmount: number;
  grossAmount: number;
  netAmount: number;
  salaryStructureId: string | null;
  salaryStructureVersion: number | null;
  payType: string | null;
  monthlyComponent?: number;
  hourlyComponent?: number;
  shiftComponent?: number;
  attendanceIds?: string[];
  eligibleScheduleIds?: string[];
};

export async function invalidatePayrollApprovals(
  db: Database,
  session: ClientSession,
  branchId: string,
  employeeId: string,
  from: string,
  to = from,
) {
  const store = phase10Store(db),
    periods = await store.payrollPeriods
      .find(
        {
          branchId,
          from: { $lte: to },
          to: { $gte: from },
          status: {
            $in: ['MANAGER_REVIEW'],
          },
        },
        { session },
      )
      .toArray();
  if (!periods.length) return [];
  const entries = await store.payrollEntries
    .find({ periodId: { $in: periods.map((period) => period._id) }, employeeId }, { session })
    .toArray();
  const ids = periods
      .filter((period) =>
        entries.some(
          (entry) => entry.periodId === period._id && routesToPayroll(entry.payType, period),
        ),
      )
      .map((period) => period._id),
    now = new Date();
  if (!ids.length) return [];
  await store.payrollPeriods.updateMany(
    { _id: { $in: ids } },
    {
      $set: {
        status: 'DRAFT',
        approvedBy: null,
        approvedAt: null,
        managerId: null,
        managerApprovedAt: null,
        managerNote: '',
        updatedAt: now,
      },
      $inc: { version: 1 },
    },
    { session },
  );
  await store.payrollEntries.updateMany(
    { periodId: { $in: ids }, employeeId },
    { $set: { status: 'DRAFT', updatedAt: now }, $inc: { version: 1 } },
    { session },
  );
  return ids;
}

export async function recalculatePayrollForAttendanceDate(
  db: Database,
  session: ClientSession,
  branchId: string,
  employeeId: string,
  date: string,
) {
  const store = phase10Store(db),
    periods = await store.payrollPeriods
      .find(
        {
          branchId,
          from: { $lte: date },
          to: { $gte: date },
          status: {
            $in: ['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'],
          },
        },
        { session },
      )
      .toArray();
  if (!periods.length) return [];
  await invalidatePayrollApprovals(db, session, branchId, employeeId, date);
  const [schedules, attendance, overtime, selectedBranch, shifts, reviews] = await Promise.all([
      store.schedules
        .find({ branchId, employeeId, date, status: { $ne: 'CANCELLED' } }, { session })
        .sort({ startTime: 1 })
        .toArray(),
      store.attendance.find({ branchId, employeeId, date }, { session }).toArray(),
      store.overtime
        .find({ branchId, employeeId, workDate: date, status: 'APPROVED' }, { session })
        .toArray(),
      db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 }, session }),
      store.shifts.find({ branchId }, { session }).toArray(),
      store.attendanceReviews.find({ branchId, employeeId, date }, { session }).toArray(),
    ]),
    complete = attendance.filter(
      (row) => row.checkInAt && row.checkOutAt && !['ABSENT', 'ON_LEAVE'].includes(row.status),
    ),
    payrollMinutes = scheduledPayrollDay(schedules, attendance, shifts, reviews),
    actualPresenceMinutes = payrollMinutes.actualPresenceMinutes,
    regularPayableMinutes = payrollMinutes.regularPayableMinutes,
    workedMinutes = regularPayableMinutes,
    scheduledMinutes = schedules.reduce(
      (total, row) =>
        total + Math.max(0, Math.round((row.endTime.getTime() - row.startTime.getTime()) / 60000)),
      0,
    ),
    approvedOtMinutes = overtime.reduce(
      (total, row) => total + (row.approvedMinutes ?? row.totalMinutes),
      0,
    ),
    structure = await resolveSalaryStructure(db, branchId, employeeId, session),
    future = date > salaryBusinessDate(new Date(), selectedBranch?.timezone ?? 'Asia/Ho_Chi_Minh')!,
    leave = attendance.some((row) => row.status === 'ON_LEAVE'),
    absent = attendance.some((row) => row.status === 'ABSENT'),
    inProgress = attendance.some((row) => row.checkInAt && !row.checkOutAt),
    requiresSalary = requiresSalaryConfiguration({
      scheduledMinutes,
      workedMinutes,
      approvedOtMinutes,
      earningAdjustment: 0,
    }),
    status = payrollMinutes.reviewedNoPay
      ? 'ABSENT'
      : payrollMinutes.uniqueCompletedShifts > 0 && structure
        ? 'COMPLETE'
        : dailyPayrollStatus({
            future,
            requiresSalary,
            hasSalary: Boolean(structure),
            leave,
            absent,
            inProgress,
            schedules: schedules.length,
            completedAttendance: complete.length,
          });
  for (const period of periods) {
    if (!routesToPayroll(structure?.payType ?? 'UNCONFIGURED', period)) continue;
    const entry = await store.payrollEntries.findOne(
      { periodId: period._id, employeeId },
      { session },
    );
    if (!entry) continue;
    const snapshot = entry.snapshot as { dailyBreakdown?: DailyPayrollRow[] },
      rows = snapshot.dailyBreakdown ?? [],
      index = rows.findIndex((row) => row.date === date);
    if (index < 0)
      fail(
        409,
        'PAYROLL_RECALCULATION_REQUIRED',
        'Dòng lương thiếu ngày công; tính lại kỳ lương trước khi duyệt.',
      );
    const previous = rows[index];
    let baseAmount = 0,
      hourlyComponent = 0,
      shiftComponent = 0;
    const monthlyComponent = 0;
    if (structure && status === 'COMPLETE') {
      const hourly =
          structure.hourlyRate ?? (structure.payType === 'HOURLY' ? structure.baseAmount : 0),
        shift = structure.shiftRate ?? (structure.payType === 'SHIFT' ? structure.baseAmount : 0);
      if (structure.payType === 'MONTHLY') baseAmount = 0;
      if (structure.payType === 'HOURLY') {
        hourlyComponent = calculateHourlyAmount(hourly, workedMinutes);
        baseAmount = hourlyComponent;
      }
      if (structure.payType === 'DAILY') baseAmount = structure.baseAmount;
      if (structure.payType === 'SHIFT') {
        shiftComponent = shift * payrollMinutes.uniqueCompletedShifts;
        baseAmount = shiftComponent;
      }
      if (structure.payType === 'HYBRID') {
        hourlyComponent = calculateHourlyAmount(hourly, workedMinutes);
        shiftComponent = shift * payrollMinutes.uniqueCompletedShifts;
        baseAmount = hourlyComponent + shiftComponent;
      }
    }
    const grossAmount =
      baseAmount + previous.overtimeAmount + previous.allowanceAmount + previous.bonusAmount;
    rows[index] = {
      ...previous,
      baseTimeSource: 'SCHEDULED_SHIFT_V1',
      status,
      scheduledStart: schedules[0]?.startTime ?? null,
      scheduledEnd: schedules.at(-1)?.endTime ?? null,
      checkInAt: attendance[0]?.checkInAt ?? null,
      checkOutAt: attendance.at(-1)?.checkOutAt ?? null,
      scheduledMinutes,
      scheduledPaidMinutes: payrollMinutes.scheduledPaidMinutes,
      adjustmentMinutes: payrollMinutes.adjustmentMinutes,
      attendanceReview: payrollMinutes.details,
      pendingEligibility: payrollMinutes.pendingEligibility,
      eligibleScheduleIds: payrollMinutes.eligibleScheduleIds,
      deductionAmount: payrollMinutes.deductionAmount,
      penaltyDeductions: payrollMinutes.details.flatMap((detail) => detail.penaltyDeductions),
      actualPresenceMinutes,
      regularPayableMinutes,
      workedMinutes,
      attendanceIds: payrollMinutes.attendanceIds,
      monthlyComponent,
      hourlyComponent,
      shiftComponent,
      baseAmount,
      grossAmount,
      netAmount: grossAmount - payrollMinutes.deductionAmount,
      salaryStructureId: structure?._id ?? null,
      salaryStructureVersion: structure?.version ?? null,
      payType: structure?.payType ?? null,
    };
    if (structure && ['MONTHLY', 'HYBRID'].includes(structure.payType)) {
      const payableRows =
          structure.payType === 'MONTHLY' && payrollPeriodType(period) === 'MONTHLY'
            ? rows
            : rows.filter((row) => row.status === 'COMPLETE'),
        monthly =
          structure.monthlySalary ?? (structure.payType === 'MONTHLY' ? structure.baseAmount : 0),
        total =
          structure.payType === 'MONTHLY' && payrollPeriodType(period) === 'MONTHLY'
            ? monthly
            : calculateMonthlyAmount(monthly, payableRows.length, structure.standardWorkingDays),
        allocations = allocateIntegerAmount(total, payableRows.length);
      payableRows.forEach((row, allocationIndex) => {
        row.monthlyComponent = allocations[allocationIndex];
        row.baseAmount =
          row.monthlyComponent + Number(row.hourlyComponent ?? 0) + Number(row.shiftComponent ?? 0);
        row.grossAmount =
          row.baseAmount + row.overtimeAmount + row.allowanceAmount + row.bonusAmount;
        row.netAmount = row.grossAmount - row.deductionAmount;
      });
    }
    const appliedAllowance = new Set<string>();
    const salaryProfiles = await store.salaryStructures
      .find(
        {
          _id: {
            $in: rows.flatMap((row) => (row.salaryStructureId ? [row.salaryStructureId] : [])),
          },
        },
        { session },
      )
      .toArray();
    for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
      const profile = salaryProfiles.find((p) => p._id === row.salaryStructureId);
      row.allowanceAmount = 0;
      if (profile && (row.status === 'COMPLETE' || profile.payType === 'MONTHLY')) {
        const items = profile.allowanceItems ?? [];
        row.allowanceAmount = items.reduce(
          (n, item) =>
            n +
            item.amount *
              (row.status !== 'COMPLETE'
                ? 0
                : item.type === 'PER_SHIFT'
                  ? (row.eligibleScheduleIds?.length ?? row.attendanceIds?.length ?? 0)
                  : item.type === 'PER_DAY'
                    ? 1
                    : 0),
          0,
        );
        if (!appliedAllowance.has(profile._id)) {
          row.allowanceAmount +=
            (profile.allowances ?? 0) +
            items.filter((i) => i.type === 'FIXED').reduce((n, i) => n + i.amount, 0);
          appliedAllowance.add(profile._id);
        }
      }
      row.grossAmount = row.baseAmount + row.overtimeAmount + row.allowanceAmount + row.bonusAmount;
      row.netAmount = row.grossAmount - row.deductionAmount;
      assertMoney(
        row.baseAmount,
        row.overtimeAmount,
        row.allowanceAmount,
        row.deductionAmount,
        row.grossAmount,
        row.netAmount,
      );
    }
    const basePay = rows.reduce((total, row) => total + row.baseAmount, 0),
      totalWorkedMinutes = rows.reduce((total, row) => total + row.workedMinutes, 0),
      paidDays = rows.filter((row) => row.status === 'COMPLETE').length,
      completedShifts = rows.reduce(
        (total, row) => total + (row.eligibleScheduleIds?.length ?? row.attendanceIds?.length ?? 0),
        0,
      ),
      grossPay =
        rows.reduce((total, row) => total + row.grossAmount, 0) +
        entry.bonus +
        entry.commission +
        entry.adjustments,
      netPay =
        grossPay -
        rows.reduce((total, row) => total + row.deductionAmount, 0) -
        entry.deductions -
        entry.advances;
    const updated = await store.payrollEntries.updateOne(
      { _id: entry._id, version: entry.version },
      {
        $set: {
          basePay,
          workedMinutes: totalWorkedMinutes,
          paidDays,
          completedShifts,
          allowances: rows.reduce((total, row) => total + row.allowanceAmount, 0),
          grossPay,
          netPay: Math.max(0, netPay),
          status: 'DRAFT',
          'snapshot.dailyBreakdown': rows,
          'snapshot.attendance.workedMinutes': totalWorkedMinutes,
          'snapshot.attendance.paidDays': paidDays,
          'snapshot.attendance.completedShifts': completedShifts,
          'snapshot.attendance.ids': [
            ...new Set(
              rows.flatMap((row) =>
                (row.attendanceReview ?? [])
                  .filter((d) => d.eligible)
                  .flatMap((d) => d.attendanceIds),
              ),
            ),
          ],
          ...(structure?.payType === 'MONTHLY'
            ? { 'snapshot.monthlyBaseSource': 'MONTHLY_SALARY_V1' }
            : {}),
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { session },
    );
    if (updated.matchedCount !== 1)
      fail(409, 'PAYROLL_CONCURRENT_UPDATE', 'Dòng lương vừa thay đổi; duyệt lại sau khi tải mới.');
  }
  return periods.map((period) => period._id);
}
