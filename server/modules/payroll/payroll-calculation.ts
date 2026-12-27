import type { ClientSession } from 'mongodb';
import type { Database } from "../../db.js";
import { base } from "../../shared/business-context.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { detectPayrollIssues } from "./issues.js";
import { payrollPeriodType, routesToPayroll, editablePayrollStatuses } from "./payroll-routing.js";
import {
  calculateOvertimeAmount,
  resolveSalaryStructure,
  salaryBusinessDate,
} from "./salary-service.js";
import { buildDateRange, dailyPayrollStatus, requiresSalaryConfiguration } from "./dates.js";
import { scheduledPayrollDay } from "./scheduled-payroll.js";
import {
  allocateIntegerAmount,
  assertMoney,
  calculateHourlyAmount,
  calculateMonthlyAmount,
} from "./money.js";
import { payrollSource } from "./payroll-source.js";
export async function calculatePayrollPreview(
  db: Database,
  session: ClientSession,
  branchId: string,
  periodId: string,
  actorId: string,
  now = new Date(),
) {
  const s = phase10Store(db);
  const period = await s.payrollPeriods.findOne(
    { _id: periodId, branchId, status: { $in: [...editablePayrollStatuses] } },
    { session },
  );
  if (!period) fail(409, 'PAYROLL_LOCKED', 'Kỳ lương không cho phép tính lại.');
  const integrity = (await payrollSource(db, period!, session)).source;
  if (integrity.errors.some((error) => /OVERLAP/.test(error)))
    fail(409, 'PAYROLL_TIME_OVERLAP', 'Khoảng giờ nguồn bị trùng. Cần xử lý trước khi tính lương.');
  const issueCheck = await detectPayrollIssues(
    db,
    branchId,
    period!.from,
    period!.to,
    session,
    payrollPeriodType(period!),
    now,
    period!.createdSource === 'AUTOMATIC',
  );
  const partialContract = issueCheck.issues.find(
    (issue) => issue.code === 'MONTHLY_PARTIAL_CONTRACT_PRORATION_UNCONFIGURED' && issue.blocking,
  );
  if (partialContract) fail(409, partialContract.code, partialContract.message);
  if (
    issueCheck.issues.some(
      (issue) =>
        issue.code !== 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED' &&
        issue.category === 'SALARY' &&
        issue.blocking,
    )
  )
    fail(
      409,
      'SALARY_DATA_INVALID',
      'Cấu hình lương hỏng hoặc trùng hiệu lực; không thể tính 0 thay thế.',
    );
  const [allStructures, schedules, attendance, approvedOvertime, selectedBranch, shifts, reviews] =
    await Promise.all([
      s.salaryStructures.find({ branchId }, { session }).sort({ effectiveFrom: -1 }).toArray(),
      s.schedules
        .find(
          {
            branchId,
            date: { $gte: period!.from, $lte: period!.to },
            status: { $ne: 'CANCELLED' },
          },
          { session },
        )
        .toArray(),
      s.attendance
        .find(
          {
            branchId,
            date: { $gte: period!.from, $lte: period!.to },
          },
          { session },
        )
        .toArray(),
      s.overtime
        .find(
          {
            branchId,
            workDate: { $gte: period!.from, $lte: period!.to },
            status: 'APPROVED',
          },
          { session },
        )
        .toArray(),
      db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 } }),
      s.shifts.find({ branchId }, { session }).toArray(),
      s.attendanceReviews
        .find({ branchId, date: { $gte: period!.from, $lte: period!.to } }, { session })
        .toArray(),
    ]);
  const branchTimezone = selectedBranch?.timezone ?? 'Asia/Ho_Chi_Minh',
    requiredIds = [
      ...new Set([
        ...schedules.map((x) => x.employeeId),
        ...attendance.map((x) => x.employeeId),
        ...approvedOvertime.map((x) => x.employeeId),
        ...allStructures.map((x) => x.employeeId),
      ]),
    ];
  for (const overtime of approvedOvertime) {
    const calculation = await calculateOvertimeAmount(
      db,
      branchId,
      overtime.employeeId,
      overtime.workDate,
      overtime.approvedMinutes ?? overtime.totalMinutes,
      session,
    );
    if (calculation.status !== 'READY') continue;
    overtime.rate = calculation.rate;
    overtime.amount = calculation.amount;
    overtime.overtimeRateApplied = calculation.rate;
    overtime.salaryStructureId = calculation.structure!._id;
    overtime.salaryStructureVersion = calculation.structure!.version;
  }
  const previousEntries = await s.payrollEntries
    .find({ periodId: period!._id }, { session })
    .toArray();
  await s.payrollEntries.deleteMany({ periodId: period!._id }, { session });
  const dates = buildDateRange(period!.from, period!.to);
  const today = salaryBusinessDate(now, branchTimezone)!;
  for (const employeeId of requiredIds) {
    const routedStructure = await resolveSalaryStructure(
      db,
      branchId,
      employeeId,
      session,
      allStructures,
    );
    if (!routesToPayroll(routedStructure?.payType ?? 'UNCONFIGURED', period!)) continue;
    const previousEntry = previousEntries.find((e) => e.employeeId === employeeId);
    const employeeSchedules = schedules.filter((x) => x.employeeId === employeeId),
      employeeAttendance = attendance.filter((x) => x.employeeId === employeeId),
      complete = employeeAttendance.filter(
        (x) => x.checkInAt && x.checkOutAt && !['ABSENT', 'ON_LEAVE'].includes(x.status),
      ),
      employeeOvertime = approvedOvertime.filter((x) => x.employeeId === employeeId),
      employeeStructure = routedStructure,
      fixedAllowanceApplied = new Set<string>(),
      dailyBreakdown = await Promise.all(
        dates.map(async (date) => {
          const daySchedules = employeeSchedules
              .filter((x) => x.date === date)
              .sort((a, b) => a.startTime.getTime() - b.startTime.getTime()),
            dayAttendance = complete.filter((x) => x.date === date),
            dayOvertime = employeeOvertime.filter((x) => x.workDate === date),
            structure = employeeStructure,
            payrollMinutes = scheduledPayrollDay(
              daySchedules,
              employeeAttendance.filter((x) => x.date === date),
              shifts,
              reviews,
            ),
            actualPresenceMinutes = payrollMinutes.actualPresenceMinutes,
            regularPayableMinutes = payrollMinutes.regularPayableMinutes,
            workedMinutes = regularPayableMinutes,
            completedShifts = payrollMinutes.uniqueCompletedShifts,
            future = date > today,
            rawAttendance = employeeAttendance.filter((x) => x.date === date),
            leave = rawAttendance.some((x) => x.status === 'ON_LEAVE'),
            absent = rawAttendance.some((x) => x.status === 'ABSENT'),
            inProgress = rawAttendance.some((x) => x.checkInAt && !x.checkOutAt),
            scheduledMinutes = daySchedules.reduce(
              (total, row) =>
                total +
                Math.max(0, Math.round((row.endTime.getTime() - row.startTime.getTime()) / 60000)),
              0,
            ),
            approvedOtMinutes = dayOvertime.reduce(
              (total, row) => total + (row.approvedMinutes ?? row.totalMinutes),
              0,
            ),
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
                    schedules: daySchedules.length,
                    completedAttendance: dayAttendance.length,
                  });
          let baseAmount = 0,
            allowanceAmount = 0,
            hourlyComponent = 0,
            shiftComponent = 0;
          const monthlyComponent = 0;
          if (structure && status === 'COMPLETE') {
            const hourly =
                structure.hourlyRate ?? (structure.payType === 'HOURLY' ? structure.baseAmount : 0),
              shift =
                structure.shiftRate ?? (structure.payType === 'SHIFT' ? structure.baseAmount : 0);
            if (structure.payType === 'MONTHLY') baseAmount = 0;
            if (structure.payType === 'HOURLY') {
              hourlyComponent = calculateHourlyAmount(hourly, workedMinutes);
              baseAmount = hourlyComponent;
            }
            if (structure.payType === 'DAILY') baseAmount = structure.baseAmount;
            if (structure.payType === 'SHIFT') {
              shiftComponent = shift * completedShifts;
              baseAmount = shiftComponent;
            }
            if (structure.payType === 'HYBRID') {
              hourlyComponent = calculateHourlyAmount(hourly, workedMinutes);
              shiftComponent = shift * completedShifts;
              baseAmount = hourlyComponent + shiftComponent;
            }
            const items = structure.allowanceItems ?? [];
            allowanceAmount = items.reduce(
              (total, item) =>
                total +
                item.amount *
                  (item.type === 'PER_SHIFT' ? completedShifts : item.type === 'PER_DAY' ? 1 : 0),
              0,
            );
            if (structure.payType !== 'MONTHLY' && !fixedAllowanceApplied.has(structure._id)) {
              allowanceAmount +=
                (structure.allowances ?? 0) +
                items.filter((x) => x.type === 'FIXED').reduce((total, x) => total + x.amount, 0);
              fixedAllowanceApplied.add(structure._id);
            }
          }
          const overtimeMinutes = dayOvertime.reduce(
              (total, x) => total + (x.approvedMinutes ?? x.totalMinutes),
              0,
            ),
            overtimeAmount = dayOvertime.reduce((total, x) => total + (x.amount ?? 0), 0),
            gross = baseAmount + overtimeAmount + allowanceAmount,
            deductionAmount = payrollMinutes.deductionAmount;
          return {
            baseTimeSource: 'SCHEDULED_SHIFT_V1',
            date,
            status,
            scheduledShiftIds: daySchedules.map((x) => x._id),
            attendanceIds: payrollMinutes.attendanceIds,
            scheduledStart: daySchedules[0]?.startTime ?? null,
            scheduledEnd: daySchedules.at(-1)?.endTime ?? null,
            checkInAt: payrollMinutes.details[0]?.checkInAt ?? null,
            checkOutAt: payrollMinutes.details.at(-1)?.checkOutAt ?? null,
            scheduledMinutes,
            scheduledPaidMinutes: payrollMinutes.scheduledPaidMinutes,
            adjustmentMinutes: payrollMinutes.adjustmentMinutes,
            eligibleScheduleIds: payrollMinutes.eligibleScheduleIds,
            attendanceReview: payrollMinutes.details,
            pendingEligibility: payrollMinutes.pendingEligibility,
            actualPresenceMinutes,
            regularPayableMinutes,
            workedMinutes,
            salaryStructureId: structure?._id ?? null,
            salaryStructureVersion: structure?.version ?? null,
            payType: structure?.payType ?? null,
            monthlyComponent,
            hourlyComponent,
            shiftComponent,
            baseAmount,
            overtimeMinutes,
            overtimeRate: dayOvertime[0]?.overtimeRateApplied ?? null,
            overtimeAmount,
            allowanceAmount,
            bonusAmount: 0,
            deductionAmount,
            penaltyDeductions: payrollMinutes.details.flatMap((detail) => detail.penaltyDeductions),
            grossAmount: gross,
            netAmount: gross - deductionAmount,
            overtimeRecordIds: dayOvertime.map((x) => x._id),
          };
        }),
      ).then((rows) => {
        if (employeeStructure && ['MONTHLY', 'HYBRID'].includes(employeeStructure.payType)) {
          const payableRows =
              employeeStructure.payType === 'MONTHLY'
                ? rows
                : rows.filter((item) => item.status === 'COMPLETE'),
            monthlySalary =
              employeeStructure.monthlySalary ??
              (employeeStructure.payType === 'MONTHLY' ? employeeStructure.baseAmount : 0),
            monthlyTotal =
              employeeStructure.payType === 'MONTHLY'
                ? monthlySalary
                : calculateMonthlyAmount(
                    monthlySalary,
                    payableRows.length,
                    employeeStructure.standardWorkingDays,
                  ),
            allocations = allocateIntegerAmount(monthlyTotal, payableRows.length);
          payableRows.forEach((item, index) => {
            item.monthlyComponent = allocations[index];
            item.baseAmount += item.monthlyComponent;
            item.grossAmount += allocations[index];
            item.netAmount += allocations[index];
          });
          if (employeeStructure.payType === 'MONTHLY' && rows.length) {
            const fixed =
              (employeeStructure.allowances ?? 0) +
              (employeeStructure.allowanceItems ?? [])
                .filter((item) => item.type === 'FIXED')
                .reduce((n, item) => n + item.amount, 0);
            rows[0].allowanceAmount += fixed;
            rows[0].grossAmount += fixed;
            rows[0].netAmount += fixed;
          }
        }
        rows.forEach((item) =>
          assertMoney(
            item.baseAmount,
            item.overtimeAmount,
            item.allowanceAmount,
            item.grossAmount,
            item.netAmount,
          ),
        );
        return rows;
      }),
      workedMinutes = dailyBreakdown.reduce((total, x) => total + x.workedMinutes, 0),
      overtimeMinutes = dailyBreakdown.reduce((total, x) => total + x.overtimeMinutes, 0),
      paidDays = dailyBreakdown.filter((x) => x.status === 'COMPLETE').length,
      completedShifts = dailyBreakdown.reduce(
        (total, item) => total + item.eligibleScheduleIds.length,
        0,
      ),
      basePay = dailyBreakdown.reduce((total, x) => total + x.baseAmount, 0),
      calculatedAllowances = dailyBreakdown.reduce((total, x) => total + x.allowanceAmount, 0),
      overtimePay = dailyBreakdown.reduce((total, x) => total + x.overtimeAmount, 0),
      grossPay =
        basePay +
        overtimePay +
        calculatedAllowances +
        (previousEntry?.bonus ?? 0) +
        (previousEntry?.commission ?? 0) +
        (previousEntry?.adjustments ?? 0),
      appliedStructures = allStructures.filter(
        (x) =>
          x.employeeId === employeeId &&
          dailyBreakdown.some((day) => day.salaryStructureId === x._id),
      ),
      primaryStructure = appliedStructures[0] ?? null,
      entry = {
        ...base(actorId),
        branchId,
        periodId: period!._id,
        employeeId,
        salaryStructureId: primaryStructure?._id ?? null,
        payType: primaryStructure
          ? new Set(appliedStructures.map((x) => x.payType)).size === 1
            ? primaryStructure.payType
            : 'MIXED'
          : 'UNCONFIGURED',
        scheduledDays: new Set(employeeSchedules.map((x) => x.date)).size,
        paidDays,
        completedShifts,
        workedMinutes,
        overtimeMinutes,
        basePay,
        overtimePay,
        overtimeRecordIds: employeeOvertime.map((x) => x._id),
        allowances: calculatedAllowances,
        bonus: previousEntry?.bonus ?? 0,
        commission: previousEntry?.commission ?? 0,
        deductions: previousEntry?.deductions ?? 0,
        advances: previousEntry?.advances ?? 0,
        adjustments: previousEntry?.adjustments ?? 0,
        adjustmentReason: previousEntry?.adjustmentReason ?? '',
        grossPay,
        netPay: Math.max(
          0,
          grossPay -
            dailyBreakdown.reduce((total, row) => total + row.deductionAmount, 0) -
            (previousEntry?.deductions ?? 0) -
            (previousEntry?.advances ?? 0),
        ),
        status: 'DRAFT' as const,
        snapshot: {
          attendanceCorrections: previousEntry?.snapshot.attendanceCorrections ?? [],
          monthlyBaseSource: employeeStructure?.payType === 'MONTHLY' ? 'MONTHLY_SALARY_V1' : null,
          salaryStatus: primaryStructure ? 'READY' : 'CONFIG_MISSING',
          salarySource: primaryStructure
            ? {
                policy: 'CONFIGURED',
                id: primaryStructure._id,
                version: primaryStructure.version,
              }
            : { policy: 'MISSING_EQUALS_ZERO', baseRate: 0 },
          salaryStructures: appliedStructures.map((structure) => ({
            id: structure._id,
            version: structure.version,
            payType: structure.payType,
            baseAmount: structure.baseAmount,
            monthlySalary: structure.monthlySalary,
            hourlyRate: structure.hourlyRate,
            shiftRate: structure.shiftRate,
            standardWorkingDays: structure.standardWorkingDays,
            overtimeRate: structure.overtimeRate,
            allowances: structure.allowances,
            allowanceItems: structure.allowanceItems,
            effectiveFrom: structure.effectiveFrom,
            effectiveTo: structure.effectiveTo,
          })),
          dailyBreakdown,
          attendance: {
            ids: [
              ...new Set(
                dailyBreakdown.flatMap((row) =>
                  row.attendanceReview.filter((d) => d.eligible).flatMap((d) => d.attendanceIds),
                ),
              ),
            ],
            workedMinutes,
            paidDays,
            completedShifts,
            overtimeMinutes,
            overtimeRecordIds: employeeOvertime.map((x) => x._id),
            overtimeDetails: employeeOvertime.map((x) => ({
              id: x._id,
              type: x.type,
              minutes: x.totalMinutes,
              rate: x.rate,
              amount: x.amount,
            })),
          },
          scheduleIds: employeeSchedules.map((x) => x._id),
        },
      };
    await s.payrollEntries.insertOne(entry, { session });
  }
  const after = await s.payrollPeriods.findOneAndUpdate(
    { _id: period!._id, status: period!.status },
    {
      $set: {
        status: 'DRAFT',
        calculatedAt: now,
        updatedAt: now,
        sourceFingerprint: (await payrollSource(db, period!, session)).fingerprint,
      },
      $inc: { version: 1 },
    },
    { session, returnDocument: 'after' },
  );
  return {
    before: period!,
    period: after!,
    employeeCount: requiredIds.length,
    blockingIssues: issueCheck.summary.blocking,
  };
}
