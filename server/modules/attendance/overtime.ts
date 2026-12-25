import type { Express, Request } from 'express';
import type { ClientSession } from 'mongodb';
import { z } from 'zod';
import type { Database } from "../../db.js";
import type { Core } from "../../shared/core-contract.js";
import { base, isSuperAdmin } from "../../shared/business-context.js";
import { fail } from "../../security.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { protectOvertimeTime } from "./employee-time-lock.js";
import ExcelJS from 'exceljs';
import { invalidatePayrollApprovals } from "../payroll/payroll-invalidation.js";
import { calculateOvertimeAmount } from "../payroll/salary-service.js";
import { isExplicitAutomaticOvertime } from "./automatic-overtime-cleanup.js";

const id = z.uuid();
const day = z.iso.date();
const type = z.enum(['NORMAL_OT', 'WEEKEND_OT', 'HOLIDAY_OT', 'MANUAL_ADJUSTMENT']);
const branch = (req: Request, core: Core) => {
  const value = core.context(req).activeBranch;
  if (!value) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return value!;
};

// Compatibility entry points for checkout and timestamp corrections. Attendance
// evidence alone never authorizes OT; existing manual/approved records are untouched.
export async function createOvertimeCandidate(
  _db: Database,
  _attendanceId: string,
  _actorId: string,
  _session: ClientSession,
) {
  return null;
}

export const reconcileOvertimeCandidate = createOvertimeCandidate;

export function registerOvertime(app: Express, db: Database, core: Core) {
  const store = phase10Store(db);

  app.get('/api/overtime', core.guard('overtime.view'), async (req, res) => {
    const auth = core.context(req),
      branchId = branch(req, core),
      from = day.optional().parse(req.query.from),
      to = day.optional().parse(req.query.to),
      status = z
        .enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
        .optional()
        .parse(req.query.status),
      requestedEmployeeId = id.optional().parse(req.query.employeeId),
      canManage =
        auth.permissions.includes('overtime.manage') ||
        auth.permissions.includes('overtime.approve'),
      employeeId = canManage ? requestedEmployeeId : auth.user._id,
      filter = {
        branchId,
        ...(employeeId ? { employeeId } : {}),
        ...(status ? { status } : {}),
        ...(from || to
          ? { workDate: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } }
          : {}),
      },
      items = await store.overtime
        .find(filter)
        .sort({ workDate: -1, startTime: -1 })
        .limit(1000)
        .toArray(),
      employees = await db.users
        .find(
          { _id: { $in: [...new Set(items.map((item) => item.employeeId))] } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray(),
      employeeMap = new Map(employees.map((employee) => [employee._id, employee]));
    const displayedItems = await Promise.all(
      items.map(async (item) => {
        if (item.status !== 'PENDING') return item;
        const preview = await calculateOvertimeAmount(
          db,
          branchId,
          item.employeeId,
          item.workDate,
          item.totalMinutes,
        );
        return {
          ...item,
          rate: preview.rate,
          amount: preview.amount,
          calculationStatus: preview.status,
        };
      }),
    );
    res.json({
      items: displayedItems.map((item) => ({
        ...item,
        employee: employeeMap.get(item.employeeId),
      })),
      canManage,
      summary: {
        pending: items.filter((item) => item.status === 'PENDING').length,
        approvedMinutes: items
          .filter((item) => item.status === 'APPROVED')
          .reduce((sum, item) => sum + item.totalMinutes, 0),
        approvedAmount: items
          .filter((item) => item.status === 'APPROVED')
          .reduce((sum, item) => sum + (item.amount ?? 0), 0),
      },
    });
  });

  app.post('/api/overtime', core.guard('overtime.manage'), async (req, res) => {
    const data = z
        .object({
          employeeId: id,
          workDate: day,
          startTime: z.iso.datetime({ offset: true }),
          endTime: z.iso.datetime({ offset: true }),
          type,
          reason: z.string().trim().min(3).max(1000),
          note: z.string().max(1000).default(''),
          idempotencyKey: id,
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'overtime.manage', async (session, auth) => {
        const existing = await store.overtime.findOne(
          { idempotencyKey: data.idempotencyKey },
          { session },
        );
        if (existing) return existing;
        const employee = await db.users.findOne(
          {
            _id: data.employeeId,
            status: 'ACTIVE',
            $or: [{ allBranches: true }, { branchIds: branchId }],
          },
          { session },
        );
        if (!employee) fail(404, 'EMPLOYEE_NOT_FOUND', 'Không tìm thấy nhân viên tại cơ sở.');
        const startTime = new Date(data.startTime),
          endTime = new Date(data.endTime);
        if (endTime <= startTime)
          fail(400, 'INVALID_OT_RANGE', 'Giờ kết thúc phải sau giờ bắt đầu.');
        const totalMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60000);
        if (totalMinutes > 16 * 60)
          fail(400, 'OT_DURATION_EXCEEDED', 'Thời lượng OT không được vượt quá 16 giờ.');
        const rateSnapshot = await calculateOvertimeAmount(
          db,
          branchId,
          data.employeeId,
          data.workDate,
          totalMinutes,
          session,
        );
        const value = {
          ...base(auth.user._id),
          branchId,
          ...data,
          startTime,
          endTime,
          totalMinutes,
          shiftId: null,
          attendanceId: null,
          rate: rateSnapshot.rate,
          amount: rateSnapshot.amount,
          calculationStatus: rateSnapshot.status,
          salaryStructureId: null,
          salaryStructureVersion: null,
          overtimeRateApplied: null,
          approvedMinutes: null,
          approvedHours: null,
          calculatedAt: null,
          status: 'PENDING' as const,
          createdBy: auth.user._id,
          approvedBy: null,
          approvedAt: null,
          rejectedBy: null,
          rejectedAt: null,
        };
        await store.overtime.insertOne(value, { session });
        await core.record(req, session, auth.user, 'CREATE', 'overtime', value._id, null, value, [
          branchId,
        ]);
        return value;
      });
    res.status(201).json(row);
  });

  app.patch('/api/overtime/:id', core.guard('overtime.manage'), async (req, res) => {
    const data = z
        .object({
          startTime: z.iso.datetime({ offset: true }),
          endTime: z.iso.datetime({ offset: true }),
          type,
          reason: z.string().trim().min(3).max(1000),
          note: z.string().max(1000).default(''),
          version: z.number().int().positive(),
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      row = await core.mutate(req, 'overtime.manage', async (session, auth) => {
        const before = await store.overtime.findOne(
          { _id: id.parse(req.params.id), branchId, status: 'PENDING' },
          { session },
        );
        if (!before) fail(404, 'OT_NOT_PENDING', 'Không tìm thấy OT đang chờ duyệt.');
        if (isExplicitAutomaticOvertime(before!))
          fail(
            409,
            'AUTO_OT_POLICY_DISABLED',
            'Yêu cầu tự sinh đã ngừng áp dụng. Cần rà soát riêng; không chuyển thành OT thủ công.',
          );
        const startTime = new Date(data.startTime),
          endTime = new Date(data.endTime);
        if (endTime <= startTime)
          fail(400, 'INVALID_OT_RANGE', 'Giờ kết thúc phải sau giờ bắt đầu.');
        const totalMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60000),
          rateSnapshot = await calculateOvertimeAmount(
            db,
            branchId,
            before!.employeeId,
            before!.workDate,
            totalMinutes,
            session,
          );
        const after = await store.overtime.findOneAndUpdate(
          { _id: before!._id, status: 'PENDING', version: data.version },
          {
            $set: {
              ...data,
              startTime,
              endTime,
              totalMinutes,
              rate: rateSnapshot.rate,
              amount: rateSnapshot.amount,
              calculationStatus: rateSnapshot.status,
              updatedAt: new Date(),
            },
            $inc: { version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!after) fail(409, 'CONCURRENT_UPDATE', 'OT vừa được người khác cập nhật.');
        await core.record(
          req,
          session,
          auth.user,
          'UPDATE',
          'overtime',
          before!._id,
          before,
          after,
          [branchId],
        );
        return after!;
      });
    res.json(row);
  });

  app.post('/api/overtime/review', core.guard('overtime.approve'), async (req, res) => {
    const data = z
        .object({
          ids: z.array(id).min(1).max(100),
          decision: z.enum(['APPROVED', 'REJECTED']),
          reason: z.string().trim().min(3).max(1000),
          idempotencyKey: id,
        })
        .strict()
        .parse(req.body),
      branchId = branch(req, core),
      result = await core.mutate(req, 'overtime.approve', async (session, auth) => {
        const rows = await store.overtime
          .find({ _id: { $in: data.ids }, status: 'PENDING' }, { session })
          .toArray();
        if (!isSuperAdmin(auth) && rows.some((row) => row.branchId !== branchId))
          fail(403, 'BRANCH_DENIED', 'OT không thuộc chi nhánh đang làm việc.');
        if (data.decision === 'APPROVED' && rows.some(isExplicitAutomaticOvertime))
          fail(
            409,
            'AUTO_OT_POLICY_DISABLED',
            'Không duyệt OT tự sinh từ giờ ra ca. Chỉ xử lý yêu cầu OT được lập và xác nhận riêng.',
          );
        const now = new Date();
        for (const before of rows) {
          if (data.decision === 'APPROVED')
            await protectOvertimeTime(
              db,
              before.employeeId,
              before.startTime,
              before.endTime,
              session,
              before._id,
            );
          const targetBranchId = before.branchId;
          const rateSnapshot =
            data.decision === 'APPROVED'
              ? await calculateOvertimeAmount(
                  db,
                  targetBranchId,
                  before.employeeId,
                  before.workDate,
                  before.totalMinutes,
                  session,
                )
              : null;
          if (data.decision === 'APPROVED' && rateSnapshot?.status !== 'READY')
            fail(
              409,
              rateSnapshot!.status,
              rateSnapshot!.status === 'SALARY_CONFIGURATION_MISSING'
                ? 'Chưa có cấu hình lương cho nhân viên tại chi nhánh này.'
                : 'Salary Structure hiện tại chưa cấu hình đơn giá OT.',
            );
          const after = await store.overtime.findOneAndUpdate(
            { _id: before._id, status: 'PENDING', version: before.version },
            {
              $set:
                data.decision === 'APPROVED'
                  ? {
                      status: 'APPROVED',
                      approvedBy: auth.user._id,
                      approvedAt: now,
                      approvedMinutes: before.totalMinutes,
                      approvedHours: before.totalMinutes / 60,
                      salaryStructureId: rateSnapshot!.structure!._id,
                      salaryStructureVersion: rateSnapshot!.structure!.version,
                      overtimeRateApplied: rateSnapshot!.rate,
                      rate: rateSnapshot!.rate,
                      amount: rateSnapshot!.amount,
                      calculationStatus: 'READY',
                      calculatedAt: now,
                      reason: data.reason,
                      updatedAt: now,
                    }
                  : {
                      status: 'REJECTED',
                      rejectedBy: auth.user._id,
                      rejectedAt: now,
                      reason: data.reason,
                      updatedAt: now,
                    },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (!after) fail(409, 'CONCURRENT_UPDATE', 'Một OT vừa được xử lý.');
          await invalidatePayrollApprovals(
            db,
            session,
            targetBranchId,
            before.employeeId,
            before.workDate,
          );
          await core.record(
            req,
            session,
            auth.user,
            data.decision,
            'overtime',
            before._id,
            before,
            after,
            [targetBranchId],
          );
        }
        return { reviewed: rows.length, decision: data.decision };
      });
    res.json(result);
  });

  app.get('/api/overtime/export', core.guard('overtime.export'), async (req, res) => {
    const branchId = branch(req, core),
      from = day.optional().parse(req.query.from),
      to = day.optional().parse(req.query.to),
      items = await store.overtime
        .find({
          branchId,
          ...(from || to
            ? { workDate: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } }
            : {}),
        })
        .sort({ workDate: 1 })
        .toArray(),
      users = await db.users
        .find(
          { _id: { $in: [...new Set(items.map((x) => x.employeeId))] } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray(),
      names = new Map(users.map((x) => [x._id, x])),
      workbook = new ExcelJS.Workbook(),
      sheet = workbook.addWorksheet('Tăng ca');
    sheet.addRow([
      'Mã nhân viên',
      'Nhân viên',
      'Ngày',
      'Bắt đầu',
      'Kết thúc',
      'Tổng giờ',
      'Loại',
      'Đơn giá',
      'Tiền OT',
      'Trạng thái',
      'Người duyệt',
    ]);
    for (const item of items) {
      const employee = names.get(item.employeeId),
        approver = item.approvedBy
          ? await db.users.findOne({ _id: item.approvedBy }, { projection: { fullName: 1 } })
          : null;
      sheet.addRow([
        employee?.employeeCode ?? '',
        employee?.fullName ?? item.employeeId,
        item.workDate,
        item.startTime,
        item.endTime,
        item.totalMinutes / 60,
        item.type,
        item.rate,
        item.amount,
        item.status,
        approver?.fullName ?? '',
      ]);
    }
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((column) => {
      column.width = 18;
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="Tang-ca.xlsx"');
    await workbook.xlsx.write(res);
    res.end();
  });
}
