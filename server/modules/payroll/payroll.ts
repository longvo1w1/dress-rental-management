import { payrollExportFilename } from "./payroll-export-filename.js";
import { calculatePayrollPreview } from "./payroll-calculation.js";
import { payrollExportTotals } from "./payroll-export-totals.js";
import {
  appendEmployeePayrollSheets,
  excelPayrollStatus,
  reserveEmployeePayrollSheets,
} from "./payroll-employee-export.js";
import { payrollHistorySnapshot, checkedPayrollHistory } from "./payroll-history.js";
import { isValidAttendanceTimeRange } from "../../../shared/attendance-time-range.js";
import { createHash } from 'node:crypto';
import type { AttendancePayrollCorrection } from "../attendance/attendance-resolution.js";
import { attendanceLifecycle } from "../attendance/attendance-lifecycle.js";
import {
  deliverPayrollNotifications,
  enqueuePayrollNotification,
} from "./payroll-notifications.js";
import { payrollBranch } from "./payroll-branch.js";
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base, isSuperAdmin, nextCode } from "../../shared/business-context.js";
import { payrollValidation, requirePayrollSource } from "./payroll-source.js";
import { protectAttendanceTime } from "../attendance/employee-time-lock.js";
import { fail } from "../../security.js";
import { postFinancial } from "../finance/service.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { detectPayrollIssues } from "./issues.js";
import ExcelJS from 'exceljs';
import {
  invalidatePayrollApprovals,
  recalculatePayrollForAttendanceDate,
} from "./payroll-invalidation.js";
import { resolveSalaryStructure, salaryBusinessDate } from "./salary-service.js";
import { deriveAttendance, attendanceDisplayState } from "../attendance/attendance-policy.js";
import { scheduledPayrollDay } from "./scheduled-payroll.js";
import {
  payrollPeriodType,
  routesToPayroll,
  monthEnd,
  editablePayrollStatuses,
} from "./payroll-routing.js";
const canFinalizePayroll = (auth: { permissions: string[] }) =>
  auth.permissions.includes('payroll.finalize');

const id = z.uuid(),
  money = z.number().int().min(0).max(1e12),
  day = z.iso.date();
const branch = payrollBranch;
const allowanceItem = z.object({
  name: z.string().trim().min(2).max(100),
  type: z.enum(['FIXED', 'PER_DAY', 'PER_SHIFT']),
  amount: money,
});
const salaryInput = z
  .object({
    employeeId: id,
    payType: z.enum(['MONTHLY', 'HOURLY', 'DAILY', 'SHIFT', 'HYBRID']),
    baseAmount: money.optional(),
    monthlySalary: money.default(0),
    hourlyRate: money.default(0),
    shiftRate: money.default(0),
    standardWorkingDays: z.number().int().min(1).max(31).default(26),
    overtimeRate: money.default(0),
    normalOvertimeMultiplier: z.number().min(1).max(10).default(1.5),
    weekendOvertimeMultiplier: z.number().min(1).max(10).default(2),
    holidayOvertimeMultiplier: z.number().min(1).max(10).default(3),
    allowances: money.default(0),
    allowanceItems: z.array(allowanceItem).max(20).default([]),
    reason: z.string().trim().min(3).max(1000),
    effectiveFrom: day,
    effectiveTo: day.nullable().default(null),
  })
  .strict()
  .superRefine((x, ctx) => {
    const rate =
      x.baseAmount ??
      (x.payType === 'MONTHLY'
        ? x.monthlySalary
        : x.payType === 'HOURLY'
          ? x.hourlyRate
          : x.payType === 'SHIFT'
            ? x.shiftRate
            : x.monthlySalary);
    if (rate < 0)
      ctx.addIssue({ code: 'custom', message: 'Mức lương không được âm.', path: ['baseAmount'] });
  });
const previousDay = (value: string) => {
  const d = new Date(`${value}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

export function registerPayroll(app: Express, db: Database, core: Core) {
  async function recordPayroll(...args: Parameters<Core['record']>) {
    if (args[4] === 'payroll') checkedPayrollHistory({ before: args[6], after: args[7] });
    return core.record(...args);
  }
  const s = phase10Store(db);
  app.get(
    '/api/payroll-periods/:id/action-validation',
    core.guard('payroll.view'),
    async (req, res) => {
      const branchId = branch(req, core);
      const period = await s.payrollPeriods.findOne({ _id: id.parse(req.params.id), branchId });
      if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'Không tìm thấy kỳ lương.');
      const result = await payrollValidation(db, period!);
      res.json({
        blockers: result.blockers,
        warnings: result.warnings,
        missingConfigCount: result.missingConfigCount,
      });
    },
  );
  app.get('/api/workforce-board', core.guard('schedules.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core),
      from = day.parse(req.query.from ?? new Date().toISOString().slice(0, 10)),
      to = day.parse(req.query.to ?? from),
      canManage = auth.permissions.includes('schedules.manage'),
      employeeScope = canManage ? {} : { employeeId: auth.user._id },
      [employees, schedules, attendance, shifts, reviews, selectedBranch] =
        await Promise.all([
          db.users
            .find(
              {
                status: 'ACTIVE',
                $or: [{ allBranches: true }, { branchIds: branchId }],
                ...(canManage ? {} : { _id: auth.user._id }),
              },
              { projection: { fullName: 1, employeeCode: 1, phone: 1 } },
            )
            .sort({ fullName: 1 })
            .toArray(),
          s.schedules
            .find({
              branchId,
              date: { $gte: from, $lte: to },
              status: { $ne: 'CANCELLED' },
              ...employeeScope,
            })
            .sort({ startTime: 1 })
            .toArray(),
          s.attendance
            .find({ branchId, date: { $gte: from, $lte: to }, ...employeeScope })
            .toArray(),
          s.shifts.find({ branchId }).sort({ startTime: 1 }).toArray(),
          s.attendanceReviews
            .find({ branchId, date: { $gte: from, $lte: to }, ...employeeScope })
            .toArray(),
          db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 } }),
        ]),
      attendanceBySchedule = new Map(attendance.map((x) => [x.scheduleId, x])),
      employeeById = new Map(employees.map((x) => [x._id, x]));
    const details = new Map(
      schedules.map((schedule) => [
        schedule._id,
        scheduledPayrollDay([schedule], attendance, shifts, reviews).details[0],
      ]),
    );
    const operational = new Map(
      schedules.map((schedule) => {
        const record = attendanceBySchedule.get(schedule._id);
        return [
          schedule._id,
          details.get(schedule._id)!.processingStatus === 'RESOLVED'
            ? 'RESOLVED'
            : record
              ? attendanceLifecycle(record, schedule, new Date(), selectedBranch?.timezone ?? '')
              : 'NOT_CHECKED_IN',
        ];
      }),
    );
    res.json({
      from,
      to,
      employees,
      shifts: shifts.filter((shift) => shift.active),
      schedules: schedules.map((x) => ({
        ...x,
        processingStatus: details.get(x._id)!.processingStatus,
        operationalStatus: operational.get(x._id),
        recognizedMinutes: details.get(x._id)!.recognizedMinutes,
        resolution: details.get(x._id)!.resolution,
        employee: employeeById.get(x.employeeId),
        actualStatus: attendanceDisplayState(x, attendanceBySchedule.get(x._id)),
        attendance: attendanceBySchedule.get(x._id) ?? null,
      })),
      summary: {
        scheduled: schedules.length,
        working: attendance.filter(
          (x) => x.checkInAt && !x.checkOutAt && operational.get(x.scheduleId) === 'ACTIVE_OPEN',
        ).length,
        late: schedules.filter((x) => {
          const a = attendanceBySchedule.get(x._id);
          return a && deriveAttendance(x, a).lateMinutes > 0;
        }).length,
        ended: schedules.filter(
          (x) =>
            details.get(x._id)!.processingStatus === 'RESOLVED' ||
            attendanceBySchedule.get(x._id)?.checkOutAt,
        ).length,
        missing: schedules.filter(
          (x) =>
            x.endTime < new Date() &&
            !attendanceBySchedule.has(x._id) &&
            details.get(x._id)!.processingStatus !== 'RESOLVED',
        ).length,
      },
    });
  });
  app.get('/api/salary-structures', core.guard('salary_structure.view'), async (req, res) => {
    const branchId = branch(req, core),
      employeeId = id.optional().parse(req.query.employeeId);
    res.json({
      items: await s.salaryStructures
        .find({ branchId, ...(employeeId ? { employeeId } : {}) })
        .sort({ effectiveFrom: -1 })
        .limit(1000)
        .toArray(),
    });
  });
  app.get(
    '/api/employees/:id/salary-profile',
    core.guard('salary_structure.view'),
    async (req, res) => {
      const branchId = branch(req, core),
        employeeId = id.parse(req.params.id),
        selectedBranch = await db.branches.findOne({ _id: branchId }),
        history = await s.salaryStructures
          .find({ branchId, employeeId })
          .sort({ effectiveFrom: -1 })
          .toArray(),
        current = await resolveSalaryStructure(db, branchId, employeeId, undefined, history),
        entries = await s.payrollEntries
          .find({ branchId, employeeId })
          .sort({ createdAt: -1 })
          .limit(24)
          .toArray(),
        periods = await s.payrollPeriods
          .find({ _id: { $in: entries.map((x) => x.periodId) } })
          .toArray(),
        periodMap = new Map(periods.map((x) => [x._id, x]));
      res.json({
        current,
        branch: selectedBranch ? { _id: selectedBranch._id, name: selectedBranch.name } : null,
        history,
        payslips: entries.map((x) => ({ ...x, period: periodMap.get(x.periodId) })),
      });
    },
  );
  app.get(
    '/api/employees/:id/salary-profile/resolve',
    core.guard('salary_structure.view'),
    async (req, res) => {
      const branchId = branch(req, core),
        employeeId = id.parse(req.params.id),
        structure = await resolveSalaryStructure(db, branchId, employeeId),
        selectedBranch = await db.branches.findOne({ _id: branchId }, { projection: { name: 1 } });
      res.json({
        branch: selectedBranch ? { _id: selectedBranch._id, name: selectedBranch.name } : null,
        structure,
      });
    },
  );
  app.post('/api/salary-structures', core.guard('salary_structure.manage'), async (req, res) => {
    const data = salaryInput.parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'salary_structure.manage', async (session, auth) => {
        const employee = await db.users.findOne(
          {
            _id: data.employeeId,
            status: 'ACTIVE',
            $or: [{ allBranches: true }, { branchIds: branchId }],
          },
          { session },
        );
        if (!employee) fail(404, 'EMPLOYEE_NOT_FOUND', 'Không tìm thấy nhân viên tại cơ sở.');
        if (data.effectiveTo && data.effectiveTo < data.effectiveFrom)
          fail(400, 'INVALID_EFFECTIVE_RANGE', 'Khoảng hiệu lực không hợp lệ.');
        const [existingStructures, selectedBranch] = await Promise.all([
            s.salaryStructures
              .find({ branchId, employeeId: data.employeeId }, { session })
              .toArray(),
            db.branches.findOne({ _id: branchId }, { projection: { timezone: 1 }, session }),
          ]),
          branchTimezone = selectedBranch?.timezone ?? 'Asia/Ho_Chi_Minh',
          future = existingStructures.find((structure) => {
            const from = salaryBusinessDate(structure.effectiveFrom, branchTimezone);
            return Boolean(from && from >= data.effectiveFrom);
          }),
          current = await resolveSalaryStructure(
            db,
            branchId,
            data.employeeId,
            session,
            existingStructures,
          );
        if (future)
          fail(
            409,
            'SALARY_PERIOD_OVERLAP',
            'Đã có cấu hình lương từ ngày hiệu lực này hoặc sau đó.',
          );
        if (current)
          await s.salaryStructures.updateOne(
            { _id: current._id },
            {
              $set: {
                active: false,
                effectiveTo: previousDay(data.effectiveFrom),
                updatedAt: new Date(),
              },
              $inc: { version: 1 },
            },
            { session },
          );
        const baseAmount =
            data.baseAmount ??
            (data.payType === 'MONTHLY'
              ? data.monthlySalary
              : data.payType === 'HOURLY'
                ? data.hourlyRate
                : data.payType === 'SHIFT'
                  ? data.shiftRate
                  : data.monthlySalary),
          value = {
            ...base(auth.user._id),
            branchId,
            ...data,
            baseAmount,
            monthlySalary: data.monthlySalary || (data.payType === 'MONTHLY' ? baseAmount : 0),
            hourlyRate: data.hourlyRate || (data.payType === 'HOURLY' ? baseAmount : 0),
            shiftRate: data.shiftRate || (data.payType === 'SHIFT' ? baseAmount : 0),
            active: true,
          };
        await s.salaryStructures.insertOne(value, { session });
        await invalidatePayrollApprovals(
          db,
          session,
          branchId,
          data.employeeId,
          data.effectiveFrom,
          data.effectiveTo ?? '9999-12-31',
        );
        await recordPayroll(
          req,
          session,
          auth.user,
          'CREATE',
          'salary_structure',
          value._id,
          current ? { ...current, baseAmount: '[REDACTED]' } : null,
          {
            ...value,
            baseAmount: '[REDACTED]',
            monthlySalary: '[REDACTED]',
            hourlyRate: '[REDACTED]',
            shiftRate: '[REDACTED]',
          },
          [branchId],
        );
        return value;
      });
    res.status(201).json(row);
  });

  app.get('/api/payroll-approval-queue', core.guard('payroll.view'), async (req, res) => {
    const auth = core.context(req);
    if (
      !auth.permissions.includes('payroll.finalize') &&
      !auth.permissions.includes('payroll.return')
    )
      fail(403, 'ADMIN_REQUIRED', 'Chỉ Admin hoặc Super Admin được xem hàng chờ chốt lương.');
    const scope =
      auth.user.allBranches ||
      (isSuperAdmin(auth) && auth.permissions.includes('payroll.cross_branch_view'))
        ? {}
        : { branchId: { $in: auth.user.branchIds } };
    const requestedBranch = req.query.branchId ? id.parse(req.query.branchId) : null;
    if (requestedBranch && 'branchId' in scope && !auth.user.branchIds.includes(requestedBranch))
      fail(403, 'BRANCH_DENIED', 'Không có quyền duyệt tại cơ sở này.');
    const periods = await s.payrollPeriods
      .find({
        ...scope,
        ...(requestedBranch ? { branchId: requestedBranch } : {}),
        status: {
          $in: [
            'SUBMITTED_TO_ADMIN',
            'SUPER_ADMIN_REVIEW',
            'MANAGER_APPROVED',
            'FINALIZED',
            'PAID',
            'LOCKED',
            'RETURNED',
            'NEEDS_CORRECTION',
          ],
        },
      })
      .sort({ managerApprovedAt: -1 })
      .toArray();
    const items = await Promise.all(
      periods.map(async (period) => {
        const entries = (await s.payrollEntries.find({ periodId: period._id }).toArray()).filter(
          (entry) => routesToPayroll(entry.payType, period),
        );
        const manager = period.managerId
          ? await db.users.findOne({ _id: period.managerId }, { projection: { fullName: 1 } })
          : null;
        return {
          ...period,
          periodType: payrollPeriodType(period),
          managerName: manager?.fullName ?? null,
          branchName:
            (await db.branches.findOne({ _id: period.branchId }, { projection: { name: 1 } }))
              ?.name ?? period.branchId,
          ...(['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW', 'MANAGER_APPROVED'].includes(
            period.status,
          )
            ? await (async () => {
                const validation = await payrollValidation(db, period);
                return {
                  warningCount: validation.warnings.length,
                  blockerCount: validation.blockers.length,
                  sourceStale: validation.blockers.some(
                    (issue) => issue.code === 'PAYROLL_RECALCULATION_REQUIRED',
                  ),
                };
              })()
            : { warningCount: 0, blockerCount: 0 }),
          employeeCount: entries.length,
          gross: entries.reduce((n, entry) => n + entry.grossPay, 0),
          net: entries.reduce((n, entry) => n + entry.netPay, 0),
          deduction: entries.reduce(
            (n, entry) =>
              n +
              entry.deductions +
              entry.advances +
              ((entry.snapshot.dailyBreakdown ?? []) as Array<{ deductionAmount?: number }>).reduce(
                (sum, day) => sum + (day.deductionAmount ?? 0),
                0,
              ),
            0,
          ),
          missingConfigCount: entries.filter((entry) => entry.payType === 'UNCONFIGURED').length,
        };
      }),
    );
    res.json({ items });
  });
  app.get('/api/payroll-periods', core.guard('payroll.view'), async (req, res) => {
    const requested = z.enum(['WEEKLY', 'MONTHLY']).optional().parse(req.query.periodType);
    const items = await s.payrollPeriods
      .find({ branchId: branch(req, core) })
      .sort({ from: -1 })
      .limit(100)
      .toArray();
    res.json({
      items: items
        .map((period) => ({ ...period, periodType: payrollPeriodType(period) }))
        .filter((period) => !requested || period.periodType === requested),
    });
  });
  app.get('/api/payslips/me', core.guard('payslip.view_self'), async (req, res) => {
    const auth = core.context(req),
      items = await s.payslips
        .find({
          employeeId: auth.user._id,
          status: { $in: ['FINALIZED', 'PAID', 'CONFIG_MISSING'] },
        })
        .sort({ publishedAt: -1 })
        .limit(100)
        .toArray();
    res.json({ items });
  });
  app.get('/api/payslips/me/:id', core.guard('payslip.view_self'), async (req, res) => {
    const auth = core.context(req),
      item = await s.payslips.findOne({
        _id: id.parse(req.params.id),
        employeeId: auth.user._id,
        status: { $in: ['FINALIZED', 'PAID', 'CONFIG_MISSING'] },
      });
    if (!item) fail(404, 'PAYSLIP_NOT_FOUND', 'Không tìm thấy phiếu lương.');
    res.json(item);
  });
  app.post('/api/payroll-periods', core.guard('payroll.calculate'), async (req, res) => {
    const data = z
        .object({
          name: z.string().trim().min(2).max(100),
          from: day,
          to: day,
          periodType: z.enum(['WEEKLY', 'MONTHLY']).optional(),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core);
    if (data.to < data.from) fail(400, 'INVALID_PERIOD', 'Ká»³ lÆ°Æ¡ng khÃ´ng há»£p lá»‡.');
    const row = await core.mutate(req, 'payroll.calculate', async (session, auth) => {
      const periodType = payrollPeriodType(data);
      if (
        periodType === 'MONTHLY' &&
        (!data.from.endsWith('-01') || data.to !== monthEnd(data.from))
      )
        fail(
          400,
          'INVALID_MONTHLY_PERIOD',
          'Kỳ tháng phải từ ngày đầu đến ngày cuối cùng của tháng.',
        );
      const value = {
        ...base(auth.user._id),
        branchId,
        code: await nextCode(db, 'payroll-period', 'PAY', session),
        ...data,
        periodType,
        status: 'DRAFT' as const,
        attendanceClosedAt: null,
        attendanceClosedBy: null,
        calculatedAt: null,
        approvedBy: null,
        approvedAt: null,
        managerId: null,
        managerApprovedAt: null,
        managerNote: '',
        finalizedBy: null,
        finalizedAt: null,
        finalAmount: null,
        lockedBy: null,
        lockedAt: null,
        paidAt: null,
      };
      await s.payrollPeriods.insertOne(value, { session });
      await recordPayroll(req, session, auth.user, 'CREATE', 'payroll', value._id, null, value, [
        branchId,
      ]);
      return value;
    });
    res.status(201).json(row);
  });
  app.get('/api/payroll-periods/:id', core.guard('payroll.view'), async (req, res) => {
    const auth = core.context(req),
      canReview = [
        'payroll.return',
        'payroll.calculate',
        'payroll.review',
        'payroll.manager_approve',
        'payroll.finalize',
      ].some((permission) => auth.permissions.includes(permission)),
      branchId = branch(req, core),
      period = await s.payrollPeriods.findOne({ _id: id.parse(req.params.id), branchId });
    if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y ká»³ lÆ°Æ¡ng.');
    const entries = (
        await s.payrollEntries
          .find({ periodId: period!._id, ...(canReview ? {} : { employeeId: auth.user._id }) })
          .toArray()
      ).filter((entry) => routesToPayroll(entry.payType, period!)),
      users = await db.users
        .find(
          { _id: { $in: entries.map((x) => x.employeeId) } },
          { projection: { fullName: 1, employeeCode: 1, roleIds: 1 } },
        )
        .toArray(),
      names = new Map(users.map((x) => [x._id, x]));
    const roles = await db.roles
      .find({ _id: { $in: users.flatMap((user) => user.roleIds ?? []) } })
      .toArray();
    const sourceValidation =
      canReview &&
      ['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW', 'MANAGER_APPROVED'].includes(period!.status)
        ? await payrollValidation(db, period!)
        : null;
    res.json({
      sourceValidation: sourceValidation
        ? { blockers: sourceValidation.blockers, warnings: sourceValidation.warnings }
        : null,
      history: canReview
        ? await db.audits
            .find({
              module: 'payroll',
              entityId: period!._id,
              action: {
                $in: [
                  'PAYROLL_SUBMITTED_TO_ADMIN',
                  'PAYROLL_MANAGER_APPROVE',
                  'PAYROLL_RETURN_FOR_CORRECTION',
                  'PAYROLL_FINALIZE',
                ],
              },
            })
            .sort({ createdAt: 1 })
            .toArray()
        : [],
      period: {
        ...period,
        branchName:
          (await db.branches.findOne({ _id: period!.branchId }, { projection: { name: 1 } }))
            ?.name ?? period!.branchId,
        periodType: payrollPeriodType(period!),
        managerName: period!.managerId
          ? (await db.users.findOne({ _id: period!.managerId }, { projection: { fullName: 1 } }))
              ?.fullName
          : null,
      },
      entries: entries.map((x) => ({
        ...x,
        employee: {
          ...names.get(x.employeeId),
          position: roles
            .filter((role) => names.get(x.employeeId)?.roleIds?.includes(role._id))
            .map((role) => role.name)
            .join(', '),
        },
      })),
      metrics: {
        totalNetPay: entries.reduce((sum, entry) => sum + entry.netPay, 0),
        employeeCount: entries.length,
        calculatedEmployeeCount: entries.filter((x) => x.payType !== 'UNCONFIGURED').length,
        missingConfigCount: entries.filter((x) => x.payType === 'UNCONFIGURED').length,
      },
    });
  });

  app.post(
    '/api/payroll-periods/:id/calculate',
    core.guard('payroll.calculate'),
    async (req, res) => {
      const branchId = branch(req, core),
        periodId = id.parse(req.params.id),
        row = await core.mutate(req, 'payroll.calculate', async (session, auth) => {
          const result = await calculatePayrollPreview(
            db,
            session,
            branchId,
            periodId,
            auth.user._id,
          );
          const period = result.before;
          const after = result.period;
          await recordPayroll(
            req,
            session,
            auth.user,
            'CALCULATE',
            'payroll',
            period!._id,
            period,
            {
              status: 'DRAFT',
              employees: result.employeeCount,
              blockingIssues: result.blockingIssues,
            },
            [branchId],
          );
          return after!;
        });
      res.json(row);
    },
  );

  app.patch('/api/payroll-entries/:id', core.guard('payroll.adjust'), async (req, res) => {
    const data = z
        .object({
          bonus: money,
          commission: money,
          deductions: money,
          advances: money,
          adjustments: z.number().int().min(-1e12).max(1e12),
          attendanceCorrectionId: z.string().min(1).max(180).optional(),
          reason: z.string().trim().min(3).max(1000),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'payroll.adjust', async (session, auth) => {
        const before = await s.payrollEntries.findOne(
          { _id: id.parse(req.params.id), branchId, status: { $in: [...editablePayrollStatuses] } },
          { session },
        );
        if (!before)
          fail(409, 'PAYROLL_ENTRY_LOCKED', 'DÃ²ng lÆ°Æ¡ng Ä‘Ã£ khÃ³a hoáº·c khÃ´ng tá»“n táº¡i.');
        const corrections = db.db.collection<AttendancePayrollCorrection>(
          'attendancePayrollCorrections',
        );
        const correction = data.attendanceCorrectionId
          ? await corrections.findOne(
              { _id: data.attendanceCorrectionId, branchId, employeeId: before!.employeeId },
              { session },
            )
          : null;
        const correctionHash = createHash('sha256').update(JSON.stringify(data)).digest('hex');
        if (data.attendanceCorrectionId) {
          if (!auth.permissions.includes('payroll.finalize'))
            fail(
              403,
              'PERMISSION_DENIED',
              'Admin có quyền chốt lương mới được áp dụng điều chỉnh kỳ đã khóa.',
            );
          if (!correction)
            fail(
              404,
              'CORRECTION_NOT_FOUND',
              'Không tìm thấy yêu cầu điều chỉnh của nhân viên tại chi nhánh này.',
            );
          if (correction!.requestedBy === auth.user._id || before!.employeeId === auth.user._id)
            fail(
              403,
              'SELF_APPROVAL_DENIED',
              'Không được tự duyệt yêu cầu điều chỉnh hoặc lương của mình.',
            );
          if (correction!.status === 'APPLIED') {
            if (
              correction!.appliedPeriodId === before!.periodId &&
              correction!.appliedRequestHash === correctionHash
            )
              return before!;
            fail(409, 'CORRECTION_ALREADY_APPLIED', 'Yêu cầu đã được áp dụng; không cộng lại.');
          }
          const target = await s.payrollPeriods.findOne(
            { _id: before!.periodId, branchId, status: 'DRAFT' },
            { session },
          );
          const originals = await s.payrollPeriods
            .find({ _id: { $in: correction!.periodIds }, branchId }, { session })
            .toArray();
          if (
            !target ||
            originals.length !== correction!.periodIds.length ||
            originals.some((p) => target.from <= p.to)
          )
            fail(
              409,
              'CORRECTION_REQUIRES_LATER_DRAFT',
              'Chọn kỳ DRAFT sau các kỳ đã khóa. Nhập chênh lệch được Admin xác minh vào tổng điều chỉnh.',
            );
          const changed = await corrections.updateOne(
            { _id: correction!._id, status: 'PENDING' },
            {
              $set: {
                status: 'APPLIED',
                appliedBy: auth.user._id,
                appliedAt: new Date(),
                appliedPeriodId: before!.periodId,
                appliedRequestHash: correctionHash,
                deltaAmount: data.adjustments - before!.adjustments,
              },
            },
            { session },
          );
          if (changed.matchedCount !== 1) fail(409, 'CONCURRENT_UPDATE', 'Yêu cầu vừa được xử lý.');
        }
        const grossPay =
            // Entry edits before finalize invalidate the period approval.
            before!.basePay +
            before!.overtimePay +
            before!.allowances +
            data.bonus +
            data.commission +
            data.adjustments,
          netPay = Math.max(
            0,
            grossPay -
              data.deductions -
              data.advances -
              (
                (before!.snapshot.dailyBreakdown ?? []) as Array<{ deductionAmount?: number }>
              ).reduce((total, row) => total + (row.deductionAmount ?? 0), 0),
          ),
          after = await s.payrollEntries.findOneAndUpdate(
            { _id: before!._id, status: before!.status, version: before!.version },
            {
              $set: {
                ...data,
                adjustmentReason: data.reason,
                ...(correction
                  ? {
                      'snapshot.attendanceCorrections': [
                        ...((before!.snapshot.attendanceCorrections ?? []) as unknown[]),
                        {
                          correctionId: correction._id,
                          scheduleId: correction.scheduleId,
                          sourcePeriodIds: correction.periodIds,
                          deltaAmount: data.adjustments - before!.adjustments,
                          approvedBy: auth.user._id,
                          approvedAt: new Date(),
                          reason: data.reason,
                          proposal: correction.proposal,
                        },
                      ],
                    }
                  : {}),
                grossPay,
                netPay,
                status: 'DRAFT',
                updatedAt: new Date(),
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
        if (!after) fail(409, 'CONCURRENT_UPDATE', 'DÃ²ng lÆ°Æ¡ng vá»«a Ä‘Æ°á»£c cáº­p nháº­t.');
        await recordPayroll(
          req,
          session,
          auth.user,
          'ADJUST',
          'payroll',
          before!._id,
          { ...before, basePay: '[REDACTED]', netPay: '[REDACTED]' },
          { ...after, reason: data.reason, basePay: '[REDACTED]', netPay: '[REDACTED]' },
          [branchId],
        );
        const unlocked = await s.payrollPeriods.updateOne(
          { _id: before!.periodId, status: { $in: [...editablePayrollStatuses] } },
          {
            $set: {
              status: 'DRAFT',
              managerId: null,
              managerApprovedAt: null,
              approvedBy: null,
              approvedAt: null,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session },
        );
        if (unlocked.matchedCount !== 1) fail(409, 'PAYROLL_LOCKED', 'Kỳ lương đã chốt hoặc khóa.');
        return after!;
      });
    res.json(row);
  });

  app.post(
    '/api/payroll-periods/:id/send-to-admin',
    core.guard('payroll.submit'),
    async (req, res) => {
      const branchId = branch(req, core);
      const result = await core.mutate(req, 'payroll.submit', async (session, auth) => {
        const period = await s.payrollPeriods.findOne(
          { _id: id.parse(req.params.id), branchId },
          { session },
        );
        if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'Không tìm thấy kỳ lương.');
        if (['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW'].includes(period!.status)) return period!;
        if (!['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'].includes(period!.status))
          fail(409, 'INVALID_PAYROLL_TRANSITION', 'Kỳ lương không thể gửi Admin.');
        await requirePayrollSource(db, period!, session);
        const now = new Date();
        const after = await s.payrollPeriods.findOneAndUpdate(
          { _id: period!._id, version: period!.version },
          {
            $set: {
              status: 'SUBMITTED_TO_ADMIN',
              managerId: auth.user._id,
              managerApprovedAt: now,
              approvedBy: auth.user._id,
              approvedAt: now,
              managerNote: String(req.body?.note ?? '').slice(0, 1000),
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'CONCURRENT_UPDATE', 'Bảng lương vừa thay đổi.');
        await s.payrollEntries.updateMany(
          { periodId: period!._id },
          { $set: { status: 'SUBMITTED_TO_ADMIN', updatedAt: now }, $inc: { version: 1 } },
          { session },
        );
        await recordPayroll(
          req,
          session,
          auth.user,
          'PAYROLL_SUBMITTED_TO_ADMIN',
          'payroll',
          period!._id,
          period,
          await payrollHistorySnapshot(db, after!, session),
          [branchId],
        );
        await enqueuePayrollNotification(
          db,
          period!._id,
          after!.version,
          'PAYROLL_SUBMITTED_TO_ADMIN',
          session,
        );
        return after!;
      });
      await deliverPayrollNotifications(db).catch(() => undefined);
      res.json(result);
    },
  );
  app.post('/api/payroll-periods/:id/submit', core.guard('payroll.review'), async (req, res) =>
    transition(req, res, 'DRAFT', 'MANAGER_REVIEW', 'PAYROLL_MANAGER_REVIEW'),
  );
  app.post(
    '/api/payroll-periods/:id/approve',
    core.guard('payroll.manager_approve'),
    async (req, res) =>
      transition(req, res, 'MANAGER_REVIEW', 'SUBMITTED_TO_ADMIN', 'PAYROLL_MANAGER_APPROVE'),
  );
  app.post(
    '/api/payroll-periods/:id/admin-review',
    core.guard('payroll.finalize'),
    async (req, res) => {
      if (!canFinalizePayroll(core.context(req)))
        fail(403, 'SUPER_ADMIN_REQUIRED', 'Chỉ Admin hoặc Super Admin được nhận kỳ lương để chốt.');
      return transition(
        req,
        res,
        'MANAGER_APPROVED',
        'SUPER_ADMIN_REVIEW',
        'PAYROLL_SUPER_ADMIN_REVIEW',
      );
    },
  );
  app.post('/api/payroll-periods/:id/lock', core.guard('payroll.lock'), async (req, res) =>
    transition(req, res, 'PAID', 'LOCKED', 'LOCK'),
  );
  function transition(
    req: Request,
    res: Response,
    from: 'DRAFT' | 'MANAGER_REVIEW' | 'MANAGER_APPROVED' | 'PAID',
    to: 'MANAGER_REVIEW' | 'SUPER_ADMIN_REVIEW' | 'SUBMITTED_TO_ADMIN' | 'LOCKED',
    action: string,
    independent = false,
  ) {
    const branchId = branch(req, core);
    return core
      .mutate(req, null, async (session, auth) => {
        const before = await s.payrollPeriods.findOne(
          { _id: id.parse(req.params.id), status: from },
          { session },
        );
        if (!before)
          fail(409, 'INVALID_PAYROLL_TRANSITION', 'Tráº¡ng thÃ¡i ká»³ lÆ°Æ¡ng khÃ´ng phÃ¹ há»£p.');
        if (before!.branchId !== branchId && !isSuperAdmin(auth))
          fail(403, 'BRANCH_DENIED', 'Kỳ lương không thuộc chi nhánh đang làm việc.');
        const targetBranchId = before!.branchId;
        if (to === 'MANAGER_REVIEW' || to === 'SUBMITTED_TO_ADMIN') {
          await requirePayrollSource(db, before!, session);
          const issues = await detectPayrollIssues(
            db,
            targetBranchId,
            before!.from,
            before!.to,
            session,
            payrollPeriodType(before!),
            new Date(),
            before!.createdSource === 'AUTOMATIC',
          );
          if (!issues.ready)
            fail(
              409,
              'PAYROLL_BLOCKING_ISSUES',
              `Còn ${issues.summary.blocking} vấn đề blocking cần xử lý.`,
            );
          if (
            issues.issues.some(
              (issue) => issue.code === 'ATTENDANCE_REVIEW_REQUIRED' && issue.state !== 'RESOLVED',
            )
          )
            fail(409, 'ATTENDANCE_REVIEW_REQUIRED', 'Còn ngoại lệ chấm công chưa được review.');
        }
        if (independent && before!.createdBy === auth.user._id && !isSuperAdmin(auth))
          fail(
            403,
            'SELF_APPROVAL_DENIED',
            'KhÃ´ng Ä‘Æ°á»£c tá»± duyá»‡t ká»³ lÆ°Æ¡ng mÃ¬nh táº¡o.',
          );
        const stamp =
          to === 'SUPER_ADMIN_REVIEW' || to === 'SUBMITTED_TO_ADMIN'
            ? {
                approvedBy: auth.user._id,
                approvedAt: new Date(),
                managerId: auth.user._id,
                managerApprovedAt: new Date(),
                managerNote: String(req.body?.note ?? '').slice(0, 1000),
              }
            : to === 'LOCKED'
              ? { lockedBy: auth.user._id, lockedAt: new Date() }
              : {};
        const after = await s.payrollPeriods.findOneAndUpdate(
          { _id: before!._id, status: from },
          { $set: { status: to, ...stamp, updatedAt: new Date() }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        await s.payrollEntries.updateMany(
          { periodId: before!._id },
          {
            $set: { status: to, updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { session },
        );
        await recordPayroll(
          req,
          session,
          auth.user,
          action,
          'payroll',
          before!._id,
          before,
          to === 'SUBMITTED_TO_ADMIN' ? await payrollHistorySnapshot(db, after!, session) : after,
          [targetBranchId],
        );
        if (to === 'SUBMITTED_TO_ADMIN')
          await enqueuePayrollNotification(db, before!._id, after!.version, action, session);
        return after!;
      })
      .then((x) => res.json(x));
  }

  app.post(
    '/api/payroll-periods/:id/return-for-correction',
    core.guard('payroll.return'),
    async (req, res) => {
      const data = z
          .object({ reason: z.string().trim().min(3).max(1000) })
          .strict()
          .parse(req.body),
        periodId = id.parse(req.params.id),
        row = await core.mutate(req, 'payroll.return', async (session, auth) => {
          const before = await s.payrollPeriods.findOne(
            {
              _id: periodId,
              branchId: branch(req, core),
              status: { $in: ['MANAGER_APPROVED', 'SUPER_ADMIN_REVIEW', 'SUBMITTED_TO_ADMIN'] },
            },
            { session },
          );
          if (!before) fail(409, 'INVALID_PAYROLL_TRANSITION', 'Kỳ lương không ở bước chờ chốt.');
          const now = new Date(),
            after = await s.payrollPeriods.findOneAndUpdate(
              { _id: periodId, version: before!.version },
              {
                $set: {
                  status: 'RETURNED',
                  returnedBy: auth.user._id,
                  returnedAt: now,
                  returnReason: data.reason,
                  updatedAt: now,
                },
                $inc: { version: 1 },
              },
              { session, returnDocument: 'after' },
            );
          await s.payrollEntries.updateMany(
            { periodId },
            { $set: { status: 'RETURNED', updatedAt: now }, $inc: { version: 1 } },
            { session },
          );
          await recordPayroll(
            req,
            session,
            auth.user,
            'PAYROLL_RETURN_FOR_CORRECTION',
            'payroll',
            periodId,
            before,
            { ...after, reason: data.reason },
            [before!.branchId],
          );
          await enqueuePayrollNotification(
            db,
            periodId,
            after!.version,
            'PAYROLL_RETURN_FOR_CORRECTION',
            session,
          );
          return after!;
        });
      await deliverPayrollNotifications(db).catch(() => undefined);
      res.json(row);
    },
  );

  app.post(
    '/api/payroll-periods/:id/resume-correction',
    core.guard('payroll.review'),
    async (req, res) => {
      const periodId = id.parse(req.params.id),
        branchId = branch(req, core),
        row = await core.mutate(req, 'payroll.review', async (session, auth) => {
          const before = await s.payrollPeriods.findOne(
            { _id: periodId, branchId, status: { $in: ['RETURNED', 'NEEDS_CORRECTION'] } },
            { session },
          );
          if (!before) fail(409, 'INVALID_PAYROLL_TRANSITION', 'Kỳ lương không cần chỉnh sửa.');
          const after = await s.payrollPeriods.findOneAndUpdate(
            { _id: periodId, version: before!.version },
            { $set: { status: 'MANAGER_REVIEW', updatedAt: new Date() }, $inc: { version: 1 } },
            { session, returnDocument: 'after' },
          );
          await s.payrollEntries.updateMany(
            { periodId },
            { $set: { status: 'MANAGER_REVIEW', updatedAt: new Date() }, $inc: { version: 1 } },
            { session },
          );
          await recordPayroll(
            req,
            session,
            auth.user,
            'PAYROLL_MANAGER_REVIEW',
            'payroll',
            periodId,
            before,
            after,
            [branchId],
          );
          return after!;
        });
      res.json(row);
    },
  );

  app.post(
    '/api/payroll-periods/:id/finalize',
    core.guard('payroll.finalize'),
    async (req, res) => {
      const data = z
          .object({ idempotencyKey: id, note: z.string().max(1000).default('') })
          .strict()
          .parse(req.body),
        branchId = branch(req, core),
        periodId = id.parse(req.params.id),
        row = await core.mutate(req, 'payroll.finalize', async (session, auth) => {
          const period = await s.payrollPeriods.findOne({ _id: periodId }, { session });
          if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'Không tìm thấy kỳ lương.');
          if (period!.branchId !== branchId && !isSuperAdmin(auth))
            fail(403, 'BRANCH_DENIED', 'Kỳ lương không thuộc chi nhánh đang làm việc.');
          const targetBranchId = period!.branchId;
          if (!canFinalizePayroll(auth))
            fail(403, 'ADMIN_REQUIRED', 'Chỉ Admin hoặc Super Admin được chốt bảng lương.');
          if (['FINALIZED', 'PAID', 'LOCKED'].includes(period!.status)) return period!;
          const currentSource = await requirePayrollSource(db, period!, session);
          if (!canFinalizePayroll(auth))
            fail(403, 'SUPER_ADMIN_REQUIRED', 'Chỉ Admin hoặc Super Admin được chốt bảng lương.');
          if (
            !['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW', 'MANAGER_APPROVED'].includes(
              period!.status,
            )
          )
            fail(
              409,
              'SUPER_ADMIN_REVIEW_REQUIRED',
              'Manager phải duyệt và gửi kỳ lương lên Admin hoặc Super Admin trước khi chốt.',
            );
          const entries = await s.payrollEntries.find({ periodId }, { session }).toArray();
          if (entries.some((entry) => !routesToPayroll(entry.payType, period!)))
            fail(
              409,
              'PAYROLL_ROUTING_REQUIRED',
              'Cần tính lại để tách đúng nhân viên lương tháng/tuần.',
            );
          if (
            payrollPeriodType(period!) === 'MONTHLY' &&
            entries.some(
              (entry) =>
                entry.payType === 'MONTHLY' &&
                entry.snapshot.monthlyBaseSource !== 'MONTHLY_SALARY_V1',
            )
          )
            fail(
              409,
              'PAYROLL_RECALCULATION_REQUIRED',
              'Cần tính lại base theo lương tháng trước khi chốt.',
            );
          for (const employeeId of [...new Set(entries.map((e) => e.employeeId))].sort())
            await db.db
              .collection<{ _id: string; revision: number }>('payrollEmployeeLocks')
              .updateOne(
                { _id: `${targetBranchId}:${employeeId}` },
                { $inc: { revision: 1 } },
                { session, upsert: true },
              );
          const overlapping = await s.payrollPeriods
            .find(
              {
                _id: { $ne: periodId },
                branchId: targetBranchId,
                from: { $lte: period!.to },
                to: { $gte: period!.from },
                status: { $in: ['FINALIZED', 'PAID', 'LOCKED'] },
              },
              { session },
            )
            .toArray();
          if (
            await s.payrollEntries.findOne(
              {
                periodId: { $in: overlapping.map((p) => p._id) },
                employeeId: { $in: entries.map((e) => e.employeeId) },
              },
              { session },
            )
          )
            fail(
              409,
              'PAYROLL_ALREADY_FINALIZED',
              'Nhân viên đã có kỳ lương chốt trùng thời gian; không ghi chi phí lần hai.',
            );
          if (!entries.length) fail(409, 'PAYROLL_EMPTY', 'Kỳ lương chưa có dữ liệu tính lương.');
          const issueCheck = await detectPayrollIssues(
            db,
            targetBranchId,
            period!.from,
            period!.to,
            session,
            payrollPeriodType(period!),
            new Date(),
            period!.createdSource === 'AUTOMATIC',
          );
          if (!issueCheck.ready)
            fail(
              409,
              'PAYROLL_BLOCKING_CRITICAL',
              `Còn ${issueCheck.summary.critical} lỗi toàn vẹn nghiêm trọng cần xử lý.`,
            );
          if (
            issueCheck.issues.some(
              (issue) => issue.code === 'ATTENDANCE_REVIEW_REQUIRED' && issue.state !== 'RESOLVED',
            )
          )
            fail(409, 'ATTENDANCE_REVIEW_REQUIRED', 'Còn ngoại lệ chấm công chưa được review.');
          if (
            entries.some((entry) =>
              (
                (entry.snapshot.dailyBreakdown ?? []) as Array<{
                  status: string;
                  baseTimeSource?: string;
                }>
              ).some(
                (row) => row.status === 'COMPLETE' && row.baseTimeSource !== 'SCHEDULED_SHIFT_V1',
              ),
            )
          )
            fail(
              409,
              'PAYROLL_RECALCULATION_REQUIRED',
              'Cần tính lại payroll theo công ca trước khi chốt.',
            );
          if (
            entries.some(
              (entry) =>
                !Number.isFinite(entry.grossPay) ||
                !Number.isFinite(entry.netPay) ||
                entry.grossPay < 0 ||
                entry.netPay < 0,
            )
          )
            fail(
              409,
              'PAYROLL_DATA_INTEGRITY_ERROR',
              'Bảng lương có tổng tiền âm hoặc không hợp lệ và không thể chốt.',
            );
          const finalAmount = entries.reduce((total, entry) => total + entry.netPay, 0),
            now = new Date();
          for (const entry of entries)
            if (entry.payType !== 'UNCONFIGURED' && entry.netPay > 0)
              await postFinancial(
                { db, session, auth },
                {
                  branchId: targetBranchId,
                  type: 'PAYROLL_EXPENSE',
                  amount: entry.netPay,
                  direction: 'OUT',
                  paymentMethod: 'ACCRUAL',
                  referenceType: 'PAYROLL',
                  referenceId: `${periodId}:${entry.employeeId}`,
                  referenceCode: period!.code,
                  employeeId: entry.employeeId,
                  transactionAt: now,
                  description: `Chi phí lương ${period!.name}`,
                  note: data.note,
                },
              );
          const after = await s.payrollPeriods.findOneAndUpdate(
            {
              _id: periodId,
              branchId: targetBranchId,
              status: period!.status,
              version: period!.version,
            },
            {
              $set: {
                status: 'FINALIZED',
                sourceSnapshot: currentSource.source,
                finalizedBy: auth.user._id,
                finalizedAt: now,
                finalAmount,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (!after) fail(409, 'CONCURRENT_UPDATE', 'Kỳ lương vừa được xử lý bởi người khác.');
          await s.payrollEntries.updateMany(
            { periodId },
            { $set: { status: 'FINALIZED', updatedAt: now }, $inc: { version: 1 } },
            { session },
          );
          for (const entry of entries) {
            const employee = await db.users.findOne(
                { _id: entry.employeeId },
                { projection: { fullName: 1, employeeCode: 1 }, session },
              ),
              payslip = {
                ...base(auth.user._id),
                branchId: targetBranchId,
                periodId,
                employeeId: entry.employeeId,
                status: (entry.payType === 'UNCONFIGURED' ? 'CONFIG_MISSING' : 'FINALIZED') as
                  'CONFIG_MISSING' | 'FINALIZED',
                publishedAt: now,
                publishedBy: auth.user._id,
                snapshot: {
                  employee,
                  period: {
                    _id: period!._id,
                    code: period!.code,
                    name: period!.name,
                    from: period!.from,
                    to: period!.to,
                  },
                  salaryStructureId: entry.salaryStructureId,
                  payType: entry.payType,
                  workedMinutes: entry.workedMinutes,
                  overtimeMinutes: entry.overtimeMinutes,
                  basePay: entry.basePay,
                  overtimePay: entry.overtimePay,
                  allowances: entry.allowances,
                  bonus: entry.bonus,
                  commission: entry.commission,
                  deductions: entry.deductions,
                  advances: entry.advances,
                  adjustments: entry.adjustments,
                  grossPay: entry.grossPay,
                  netPay: entry.netPay,
                  payrollSnapshot: entry.snapshot,
                  finalizedAt: now,
                },
              };
            await s.payslips.updateOne(
              { periodId, employeeId: entry.employeeId },
              { $setOnInsert: payslip },
              { upsert: true, session },
            );
            await db.db.collection('notifications').updateOne(
              { type: 'PAYSLIP_PUBLISHED', userId: entry.employeeId, entityId: periodId },
              {
                $setOnInsert: {
                  ...base(auth.user._id),
                  type: 'PAYSLIP_PUBLISHED',
                  userId: entry.employeeId,
                  branchId: targetBranchId,
                  entityType: 'payslip',
                  entityId: periodId,
                  title: `Bảng lương kỳ ${period!.from}–${period!.to} đã được chốt.`,
                  readAt: null,
                },
              },
              { upsert: true, session },
            );
            await recordPayroll(
              req,
              session,
              auth.user,
              'PAYSLIP_PUBLISH',
              'payslip',
              `${periodId}:${entry.employeeId}`,
              null,
              { employeeId: entry.employeeId, periodId, publishedAt: now },
              [targetBranchId],
            );
          }
          await recordPayroll(
            req,
            session,
            auth.user,
            'PAYROLL_FINALIZE',
            'payroll',
            periodId,
            period,
            {
              ...after,
              idempotencyKey: data.idempotencyKey,
              warningIssues: issueCheck.summary.warning,
              missingConfigCount: entries.filter((entry) => entry.payType === 'UNCONFIGURED')
                .length,
            },
            [targetBranchId],
          );
          await enqueuePayrollNotification(
            db,
            periodId,
            after!.version,
            'PAYROLL_FINALIZE',
            session,
          );
          return after;
        });
      await deliverPayrollNotifications(db).catch(() => undefined);
      res.json(row);
    },
  );

  app.post('/api/payroll-periods/:id/pay', core.guard('payroll.pay'), async (req, res) => {
    const data = z
        .object({
          method: z.enum(['CASH', 'BANK_TRANSFER', 'QR', 'CARD', 'OTHER']),
          idempotencyKey: id,
          note: z.string().max(1000).default(''),
          paymentReference: z.string().trim().max(200).default(''),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'payroll.pay', async (session, auth) => {
        const period = await s.payrollPeriods.findOne(
          { _id: id.parse(req.params.id), branchId, status: { $in: ['FINALIZED', 'PAID'] } },
          { session },
        );
        if (!period)
          fail(409, 'PAYROLL_NOT_LOCKED', 'Ká»³ lÆ°Æ¡ng chÆ°a khÃ³a hoáº·c khÃ´ng tá»“n táº¡i.');
        if (period!.status === 'PAID') return period!;
        if (period!.finalAmount === null || period!.finalAmount < 0)
          fail(409, 'PAYROLL_FINAL_AMOUNT_REQUIRED', 'Kỳ lương chưa có tổng tiền chốt hợp lệ.');
        if (period!.finalAmount! > 0)
          await postFinancial(
            { db, session, auth },
            {
              branchId,
              type: 'PAYROLL_PAYMENT',
              amount: period!.finalAmount!,
              direction: 'OUT',
              paymentMethod: data.method,
              referenceType: 'PAYROLL_PAYMENT',
              referenceId: period!._id,
              referenceCode: period!.code,
              description: `Thanh toán kỳ lương ${period!.name}`,
              note: data.note,
            },
          );
        // The expense was recognized exactly once at finalization. Marking it paid only
        // advances payroll state; it must not post a second P&L expense.
        await s.payrollEntries.updateMany(
          { periodId: period!._id, status: 'FINALIZED' },
          { $set: { status: 'PAID', updatedAt: new Date() }, $inc: { version: 1 } },
          { session },
        );
        await s.payslips.updateMany(
          { periodId: period!._id, status: 'FINALIZED' },
          { $set: { status: 'PAID', updatedAt: new Date() }, $inc: { version: 1 } },
          { session },
        );
        const after = await s.payrollPeriods.findOneAndUpdate(
          { _id: period!._id, status: 'FINALIZED' },
          {
            $set: {
              status: 'PAID',
              paidAt: new Date(),
              paidBy: auth.user._id,
              paymentMethod: data.method,
              paymentReference: data.paymentReference,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'PAYROLL_ALREADY_PAID', 'Ká»³ lÆ°Æ¡ng Ä‘Ã£ Ä‘Æ°á»£c thanh toÃ¡n.');
        await recordPayroll(
          req,
          session,
          auth.user,
          'PAYROLL_MARK_PAID',
          'payroll',
          period!._id,
          period,
          {
            ...after,
            total: period!.finalAmount,
            idempotencyKey: data.idempotencyKey,
          },
          [branchId],
        );
        return after;
      });
    res.json(row);
  });

  app.get('/api/reports/payroll', core.guard('reports.employee'), async (req, res) => {
    const branchId = branch(req, core),
      from = day.parse(req.query.from),
      to = day.parse(req.query.to),
      employeeId = id.optional().parse(req.query.employeeId),
      periods = await s.payrollPeriods
        .find({
          branchId,
          from: { $lte: to },
          to: { $gte: from },
          status: { $in: ['FINALIZED', 'PAID', 'LOCKED'] },
        })
        .sort({ from: 1 })
        .toArray(),
      entries = await s.payrollEntries
        .find({
          periodId: { $in: periods.map((period) => period._id) },
          ...(employeeId ? { employeeId } : {}),
        })
        .toArray(),
      revenueRows = await db.db
        .collection<{ amount: number }>('financialTransactions')
        .aggregate<{ amount: number }>([
          {
            $match: {
              branchId,
              status: 'POSTED',
              direction: 'IN',
              transactionAt: {
                $gte: new Date(`${from}T00:00:00.000Z`),
                $lt: new Date(`${to}T23:59:59.999Z`),
              },
            },
          },
          { $group: { _id: null, amount: { $sum: '$amount' } } },
        ])
        .toArray(),
      total = (field: keyof (typeof entries)[number]) =>
        entries.reduce((sum, entry) => sum + Number(entry[field] ?? 0), 0),
      netPayroll = total('netPay'),
      revenue = revenueRows[0]?.amount ?? 0;
    res.json({
      from,
      to,
      branchId,
      periodCount: periods.length,
      employeeCount: new Set(entries.map((entry) => entry.employeeId)).size,
      calculatedEmployeeCount: new Set(
        entries
          .filter((entry) => entry.payType !== 'UNCONFIGURED')
          .map((entry) => entry.employeeId),
      ).size,
      missingConfigCount: new Set(
        entries
          .filter((entry) => entry.payType === 'UNCONFIGURED')
          .map((entry) => entry.employeeId),
      ).size,
      baseSalary: total('basePay'),
      overtime: total('overtimePay'),
      allowance: total('allowances'),
      bonus: entries.reduce((sum, entry) => sum + entry.bonus + entry.commission, 0),
      deduction: entries.reduce(
        (sum, entry) =>
          sum +
          entry.deductions +
          entry.advances +
          ((entry.snapshot.dailyBreakdown ?? []) as Array<{ deductionAmount?: number }>).reduce(
            (n, row) => n + (row.deductionAmount ?? 0),
            0,
          ),
        0,
      ),
      grossPayroll: total('grossPay'),
      netPayroll,
      weeklyNetPayroll: entries
        .filter((entry) => entry.payType !== 'MONTHLY')
        .reduce((sum, entry) => sum + entry.netPay, 0),
      monthlyNetPayroll: entries
        .filter((entry) => entry.payType === 'MONTHLY')
        .reduce((sum, entry) => sum + entry.netPay, 0),
      legacyRoutingMismatchCount: entries.filter((entry) => {
        const period = periods.find((item) => item._id === entry.periodId);
        return period && !routesToPayroll(entry.payType, period);
      }).length,
      revenue,
      laborCostToRevenue: revenue > 0 ? netPayroll / revenue : null,
      overtimeToPayroll: netPayroll > 0 ? total('overtimePay') / netPayroll : null,
      periods: periods.map((period) => ({
        _id: period._id,
        code: period.code,
        name: period.name,
        from: period.from,
        to: period.to,
        status: period.status,
        periodType: payrollPeriodType(period),
        netPayroll: entries
          .filter((entry) => entry.periodId === period._id)
          .reduce((sum, entry) => sum + entry.netPay, 0),
      })),
    });
  });

  app.get('/api/payroll-periods/:id/export', core.guard('payroll.export'), async (req, res) => {
    const branchId = branch(req, core),
      period = await s.payrollPeriods.findOne({ _id: id.parse(req.params.id), branchId });
    if (!period) fail(404, 'PAYROLL_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y ká»³ lÆ°Æ¡ng.');
    const entries = (
        await s.payrollEntries
          .find({ periodId: period!._id, branchId })
          .sort({ employeeId: 1 })
          .toArray()
      ).filter((entry) => routesToPayroll(entry.payType, period!)),
      employees = await db.users
        .find(
          { _id: { $in: entries.map((x) => x.employeeId) } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray(),
      names = new Map(employees.map((x) => [x._id, x])),
      workbook = new ExcelJS.Workbook(),
      payroll = workbook.addWorksheet('Tổng bảng lương');
    reserveEmployeePayrollSheets(workbook, entries, employees);
    const dailySheet = workbook.addWorksheet('Chi tiết từng ngày'),
      overtimeSheet = workbook.addWorksheet('OT');
    payroll.addRow([
      'Mã NV',
      'Nhân viên',
      'Loại lương',
      'Công',
      'Ca',
      'Giờ',
      'Lương cơ bản',
      'OT',
      'Phụ cấp',
      'Thưởng',
      'Khấu trừ',
      'Tạm ứng',
      'TỔNG THU',
      'Thực nhận',
      'Trạng thái',
      'Manager Approved By',
      'Manager Approved At',
      'Admin Finalized By',
      'Admin Finalized At',
      'STT',
      'Kỳ lương',
      'Hoa hồng',
      'Khoản cộng/điều chỉnh khác',
      'Tổng giảm trừ (gồm tạm ứng)',
      'Bù sàn thực nhận 0',
      'Trạng thái kỳ',
      'Phạt đi trễ',
      'Phạt về sớm',
      'Phạt thiếu giờ vào',
      'Phạt thiếu giờ ra',
      'Tổng phạt kỷ luật được khấu trừ',
      'Mức cấu hình để xem xét (không khấu trừ)',
    ]);
    dailySheet.addRow([
      'Mã NV',
      'Nhân viên',
      'Ngày',
      'Trạng thái',
      'Giờ làm',
      'Salary Version',
      'Pay Type',
      'Lương cơ bản',
      'Giờ OT',
      'OT Rate',
      'Tiền OT',
      'Phụ cấp',
      'Thưởng',
      'Khấu trừ',
      'Gross',
      'Net',
      'Giờ ca',
      'Phút ca được trả',
      'Hiện diện thực tế (phút)',
      'Điều chỉnh công (phút)',
      'Chờ xác nhận công',
    ]);
    overtimeSheet.addRow([
      'Mã NV',
      'Nhân viên',
      'Ngày',
      'Giờ OT',
      'Salary Version',
      'OT Rate',
      'Tiền OT',
      'OT Record IDs',
    ]);
    const managerName = period!.managerId
        ? (await db.users.findOne({ _id: period!.managerId }, { projection: { fullName: 1 } }))
            ?.fullName
        : '',
      finalizerName = period!.finalizedBy
        ? (await db.users.findOne({ _id: period!.finalizedBy }, { projection: { fullName: 1 } }))
            ?.fullName
        : '';
    for (const [index, x] of entries.entries()) {
      const employee = names.get(x.employeeId);
      const amounts = payrollExportTotals(x);
      payroll.addRow([
        employee?.employeeCode,
        employee?.fullName,
        x.payType,
        x.paidDays,
        x.completedShifts ?? 0,
        x.workedMinutes / 60,
        x.basePay,
        x.overtimePay,
        x.allowances,
        x.bonus,
        amounts.deductions,
        x.advances,
        x.grossPay,
        x.netPay,
        excelPayrollStatus(x.status),
        managerName,
        period!.managerApprovedAt,
        finalizerName,
        period!.finalizedAt,
        index + 1,
        period!.name,
        x.commission,
        x.adjustments,
        amounts.reductions,
        amounts.netFloorAdjustment,
        excelPayrollStatus(period!.status),
        ...['LATE', 'EARLY_LEAVE', 'MISSING_CHECKIN', 'MISSING_CHECKOUT'].map((type) =>
          ((x.snapshot.dailyBreakdown ?? []) as Array<Record<string, unknown>>)
            .flatMap(
              (day: Record<string, unknown>) =>
                (day.penaltyDeductions ?? []) as Array<{ exceptionType: string; amount: number }>,
            )
            .filter((p) => p.exceptionType === type)
            .reduce((sum, p) => sum + p.amount, 0),
        ),
        ((x.snapshot.dailyBreakdown ?? []) as Array<Record<string, unknown>>)
          .flatMap(
            (day: Record<string, unknown>) =>
              (day.penaltyDeductions ?? []) as Array<{ amount: number }>,
          )
          .reduce((sum, p) => sum + p.amount, 0),
        ((x.snapshot.dailyBreakdown ?? []) as Array<Record<string, unknown>>)
          .flatMap(
            (day: Record<string, unknown>) =>
              (day.penaltyDeductions ?? []) as Array<{ configuredAmount?: number }>,
          )
          .reduce((sum, p) => sum + (p.configuredAmount ?? 0), 0),
      ]);
      const snapshot = x.snapshot as { dailyBreakdown?: Array<Record<string, unknown>> };
      for (const row of snapshot.dailyBreakdown ?? []) {
        dailySheet.addRow([
          employee?.employeeCode,
          employee?.fullName,
          row.date,
          row.status,
          Number(row.workedMinutes ?? 0) / 60,
          row.salaryStructureVersion,
          row.payType,
          row.baseAmount,
          Number(row.overtimeMinutes ?? 0) / 60,
          row.overtimeRate,
          row.overtimeAmount,
          row.allowanceAmount,
          row.bonusAmount,
          row.deductionAmount,
          row.grossAmount,
          row.netAmount,
          Number(row.scheduledMinutes ?? 0) / 60,
          row.scheduledPaidMinutes,
          row.actualPresenceMinutes,
          row.adjustmentMinutes,
          row.pendingEligibility ? 'Chờ review' : '',
        ]);
        if (Number(row.overtimeMinutes ?? 0) > 0)
          overtimeSheet.addRow([
            employee?.employeeCode,
            employee?.fullName,
            row.date,
            Number(row.overtimeMinutes) / 60,
            row.salaryStructureVersion,
            row.overtimeRate,
            row.overtimeAmount,
            Array.isArray(row.overtimeRecordIds) ? row.overtimeRecordIds.join(', ') : '',
          ]);
      }
    }
    const moneyColumns = new Map([
      [payroll, [7, 8, 9, 10, 11, 12, 13, 14, 22, 23, 24, 25, 27, 28, 29, 30, 31, 32]],
      [dailySheet, [8, 10, 11, 12, 13, 14, 15, 16]],
      [overtimeSheet, [6, 7]],
    ]);
    for (const sheet of [payroll, dailySheet, overtimeSheet]) {
      const lastData = sheet.rowCount;
      const total = sheet.addRow(['TỔNG CỘNG']);
      total.font = { bold: true };
      total.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE7F1EB' } };
      for (const col of moneyColumns.get(sheet) ?? []) {
        const letter = sheet.getColumn(col).letter;
        const cached = entries.length
          ? Array.from(
              { length: Math.max(0, lastData - 1) },
              (_, i) => sheet.getRow(i + 2).getCell(col).value,
            ).reduce<number>((sum, value) => {
              if (typeof value !== 'number') return sum;
              if (!Number.isSafeInteger(value))
                throw new Error('Payroll export requires integer VND');
              const total = Number(BigInt(sum) + BigInt(value));
              if (!Number.isSafeInteger(total))
                throw new Error('Payroll export total exceeds safe integer VND');
              return total;
            }, 0)
          : 0;
        total.getCell(col).value =
          lastData > 1 ? { formula: `SUM(${letter}2:${letter}${lastData})`, result: cached } : 0;
      }
    }
    for (const sheet of [payroll, dailySheet, overtimeSheet]) {
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173E33' } };
      sheet.columns.forEach((column) => {
        column.width = Math.min(
          42,
          Math.max(12, ...(column.values ?? []).slice(1).map((v) => String(v ?? '').length + 2)),
        );
      });
      sheet.autoFilter = { from: 'A1', to: `${sheet.getColumn(sheet.columnCount).letter}1` };
    }
    for (const sheet of [payroll, dailySheet, overtimeSheet]) {
      sheet.eachRow((row, index) => {
        if (index > 1)
          for (const col of moneyColumns.get(sheet) ?? [])
            row.getCell(col).numFmt = '#,##0 [$₫-vi-VN]';
      });
    }
    await appendEmployeePayrollSheets(workbook, db, period!, entries, employees);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${payrollExportFilename(new Date(), period!.timezone ?? (await db.branches.findOne({ _id: period!.branchId }))?.timezone ?? 'Asia/Ho_Chi_Minh')}"`,
    );
    await workbook.xlsx.write(res);
    res.end();
  });

  app.post('/api/attendance/:id/adjustments', core.guard('attendance.adjust'), async (req, res) => {
    const data = z
        .object({
          checkInAt: z.iso.datetime({ offset: true }).nullable(),
          checkOutAt: z.iso.datetime({ offset: true }).nullable(),
          reason: z.string().trim().min(3).max(1000),
        })
        .strict()
        .refine(
          (value) =>
            !value.checkInAt ||
            !value.checkOutAt ||
            new Date(value.checkOutAt) > new Date(value.checkInAt),
          { message: 'Giờ ra phải sau giờ vào.', path: ['checkOutAt'] },
        )
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'attendance.adjust', async (session, auth) => {
        const attendance = await s.attendance.findOne(
          { _id: id.parse(req.params.id), branchId },
          { session },
        );
        if (!attendance) fail(404, 'ATTENDANCE_NOT_FOUND', 'KhÃ´ng tÃ¬m tháº¥y cháº¥m cÃ´ng.');
        const value = {
          ...base(auth.user._id),
          branchId,
          attendanceId: attendance!._id,
          employeeId: attendance!.employeeId,
          requestedBy: auth.user._id,
          reason: data.reason,
          checkInAt: data.checkInAt ? new Date(data.checkInAt) : null,
          checkOutAt: data.checkOutAt ? new Date(data.checkOutAt) : null,
          status: 'PENDING' as const,
          reviewedBy: null,
          reviewedAt: null,
          comment: '',
        };
        await s.attendanceAdjustments.insertOne(value, { session });
        await recordPayroll(
          req,
          session,
          auth.user,
          'REQUEST_ADJUSTMENT',
          'attendance',
          attendance!._id,
          attendance,
          value,
          [branchId],
        );
        return value;
      });
    res.status(201).json(row);
  });
  app.post(
    '/api/attendance-adjustments/:id/review',
    core.guard('attendance.approve'),
    async (req, res) => {
      const data = z
          .object({
            decision: z.enum(['APPROVED', 'REJECTED']),
            comment: z.string().trim().max(1000).optional(),
            reason: z.string().trim().max(1000).optional(),
          })
          .strict()
          .superRefine((value, ctx) => {
            if (value.decision === 'REJECTED' && (value.reason ?? value.comment ?? '').length < 3)
              ctx.addIssue({
                code: 'custom',
                path: ['reason'],
                message: 'Bắt buộc nhập lý do từ chối.',
              });
          })
          .parse(req.body),
        branchId = branch(req, core),
        row = await core.mutate(req, 'attendance.approve', async (session, auth) => {
          const adjustmentId = id.parse(req.params.id),
            adjustment = await s.attendanceAdjustments.findOne({ _id: adjustmentId }, { session });
          if (!adjustment) fail(404, 'ADJUSTMENT_NOT_FOUND', 'Không tìm thấy yêu cầu điều chỉnh.');
          const pending = adjustment!;
          if (pending.branchId !== branchId && !isSuperAdmin(auth))
            fail(403, 'BRANCH_DENIED', 'Yêu cầu điều chỉnh không thuộc chi nhánh đang làm việc.');
          if (
            data.decision === 'APPROVED' &&
            !isValidAttendanceTimeRange(pending.checkInAt, pending.checkOutAt)
          )
            fail(
              400,
              'ATTENDANCE_RESOLUTION_REQUIRED',
              'Cần đủ giờ vào và giờ ra thực tế; giờ ra phải sau giờ vào và không ở tương lai. Nếu chỉ công nhận công, mở Quyết định công ca trong Bảng lương.',
            );
          if (pending.status !== 'PENDING')
            fail(409, 'ADJUSTMENT_ALREADY_PROCESSED', 'Yêu cầu này đã được xử lý bởi người khác.');
          if (pending.requestedBy === auth.user._id && !isSuperAdmin(auth))
            fail(403, 'SELF_APPROVAL_DENIED', 'Không được tự duyệt điều chỉnh của mình.');
          const now = new Date(),
            reviewReason = data.reason ?? data.comment ?? '',
            after = await s.attendanceAdjustments.findOneAndUpdate(
              {
                _id: pending._id,
                branchId: pending.branchId,
                status: 'PENDING',
                version: pending.version,
              },
              {
                $set: {
                  status: data.decision,
                  comment: reviewReason,
                  reviewedBy: auth.user._id,
                  reviewedAt: now,
                  updatedAt: now,
                  ...(data.decision === 'APPROVED'
                    ? {
                        approvedBy: auth.user._id,
                        approvedAt: now,
                        rejectedBy: null,
                        rejectedAt: null,
                        rejectionReason: '',
                      }
                    : {
                        rejectedBy: auth.user._id,
                        rejectedAt: now,
                        rejectionReason: reviewReason,
                        approvedBy: null,
                        approvedAt: null,
                      }),
                },
                $inc: { version: 1 },
              },
              { session, returnDocument: 'after' },
            );
          if (!after)
            fail(409, 'ADJUSTMENT_ALREADY_PROCESSED', 'Yêu cầu này đã được xử lý bởi người khác.');
          const before = await s.attendance.findOne(
            { _id: pending.attendanceId, branchId: pending.branchId },
            { session },
          );
          if (data.decision === 'APPROVED') {
            if (!before)
              fail(404, 'ATTENDANCE_NOT_FOUND', 'Không tìm thấy chấm công cần điều chỉnh.');
            const attendanceBefore = before!,
              schedule = await s.schedules.findOne(
                { _id: attendanceBefore.scheduleId },
                { session },
              ),
              derived = schedule ? deriveAttendance(schedule, pending) : null;
            if (!derived) fail(409, 'SCHEDULE_NOT_FOUND', 'Không tìm thấy ca làm việc.');
            if (pending.checkInAt)
              await protectAttendanceTime(
                db,
                attendanceBefore.employeeId,
                pending.checkInAt,
                pending.checkOutAt,
                session,
                attendanceBefore._id,
              );
            const attendanceUpdate = await s.attendance.updateOne(
              {
                _id: attendanceBefore._id,
                branchId: pending.branchId,
                version: attendanceBefore.version,
              },
              {
                $set: {
                  checkInAt: pending.checkInAt,
                  checkOutAt: pending.checkOutAt,
                  originalPunch: attendanceBefore.originalPunch ?? {
                    checkInAt: attendanceBefore.checkInAt,
                    checkOutAt: attendanceBefore.checkOutAt,
                  },
                  approvedAdjustment: {
                    id: pending._id,
                    reviewedBy: auth.user._id,
                    reviewedAt: now,
                    checkInAt: pending.checkInAt!,
                    checkOutAt: pending.checkOutAt!,
                  },
                  adjustmentReason: pending.reason,
                  approvedBy: auth.user._id,
                  ...derived!,
                  updatedAt: now,
                },
                $inc: { version: 1 },
              },
              { session },
            );
            if (attendanceUpdate.matchedCount !== 1)
              fail(409, 'ATTENDANCE_CONCURRENT_UPDATE', 'Bản ghi chấm công vừa được thay đổi.');
            await recalculatePayrollForAttendanceDate(
              db,
              session,
              pending.branchId,
              attendanceBefore.employeeId,
              attendanceBefore.date,
            );
          }
          const attendanceAfter =
            data.decision === 'APPROVED'
              ? await s.attendance.findOne({ _id: pending.attendanceId }, { session })
              : before;
          await recordPayroll(
            req,
            session,
            auth.user,
            data.decision === 'APPROVED'
              ? 'APPROVE_ATTENDANCE_ADJUSTMENT'
              : 'REJECT_ATTENDANCE_ADJUSTMENT',
            'attendance',
            pending._id,
            { adjustment: pending, attendance: before },
            {
              adjustment: after,
              attendance: attendanceAfter,
              employeeId: pending.employeeId,
              attendanceId: pending.attendanceId,
              reason: data.decision === 'APPROVED' ? pending.reason : reviewReason,
            },
            [pending.branchId],
          );
          return { adjustment: after, attendance: attendanceAfter };
        });
      res.json(row);
    },
  );
}
