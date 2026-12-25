import ExcelJS from 'exceljs';
import { actualWorkedMinutes, overtimeCandidateMinutes } from "../../attendance/attendance-policy.js";
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { Database } from "../../../db.js";
import type { Core } from "../../../shared/core-contract.js";
import { fail } from "../../../security.js";
import { phase10Store } from "../../../shared/database/workforce-store.js";
import { scheduledPayrollDay } from "../../payroll/scheduled-payroll.js";
const day = z.iso.date();
const branch = (r: Request, c: Core) => {
  const x = c.context(r).activeBranch;
  if (!x) fail(409, 'BRANCH_REQUIRED', 'Vui lòng chọn cơ sở.');
  return x!;
};
function format(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173E33' } };
  sheet.columns.forEach(
    (c) =>
      (c.width = Math.min(
        42,
        Math.max(12, ...(c.values ?? []).slice(1).map((v) => String(v ?? '').length + 2)),
      )),
  );
}
async function send(res: Response, w: ExcelJS.Workbook, file: string) {
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
  const ascii = file
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '-');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`,
  );
  await w.xlsx.write(res);
  res.end();
}
export function registerWorkforceExports(app: Express, db: Database, core: Core) {
  const s = phase10Store(db);
  app.get('/api/workforce/export', core.guard('schedules.export'), async (req, res) => {
    const branchId = branch(req, core),
      from = day.parse(req.query.from),
      to = day.parse(req.query.to),
      employeeId = z.uuid().optional().parse(req.query.employeeId),
      assignment = typeof req.query.assignment === 'string' ? req.query.assignment.trim() : '',
      rows = await s.schedules
        .find({
          branchId,
          date: { $gte: from, $lte: to },
          status: { $ne: 'CANCELLED' },
          ...(employeeId ? { employeeId } : {}),
          ...(assignment ? { assignment: { $regex: assignment, $options: 'i' } } : {}),
        })
        .sort({ date: 1, startTime: 1 })
        .toArray(),
      users = await db.users
        .find(
          { _id: { $in: rows.map((x) => x.employeeId) } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray(),
      names = new Map(users.map((x) => [x._id, x])),
      b = await db.branches.findOne({ _id: branchId }),
      w = new ExcelJS.Workbook(),
      detail = w.addWorksheet('Lịch làm việc'),
      summary = w.addWorksheet('Tổng hợp'),
      totals = new Map<string, { shifts: number; minutes: number; days: Set<string> }>();
    detail.addRow([
      'Mã nhân viên',
      'Tên nhân viên',
      'Ngày',
      'Thứ',
      'Giờ bắt đầu',
      'Giờ kết thúc',
      'Tổng giờ dự kiến',
      'Vai trò',
      'Khu vực',
      'Phân công',
      'Cơ sở',
      'Ghi chú',
      'Trạng thái',
    ]);
    for (const x of rows) {
      const p = names.get(x.employeeId),
        minutes = Math.max(0, (x.endTime.getTime() - x.startTime.getTime()) / 60000),
        t = totals.get(x.employeeId) ?? { shifts: 0, minutes: 0, days: new Set<string>() };
      t.shifts++;
      t.minutes += minutes;
      t.days.add(x.date);
      totals.set(x.employeeId, t);
      const [role = '', area = '', ...assignmentParts] = x.assignment.split(' · ');
      detail.addRow([
        p?.employeeCode,
        p?.fullName,
        x.date,
        new Intl.DateTimeFormat('vi-VN', { weekday: 'long', timeZone: b?.timezone }).format(
          new Date(`${x.date}T12:00:00Z`),
        ),
        x.startTime,
        x.endTime,
        minutes / 60,
        role,
        area,
        assignmentParts.join(' · ') || x.assignment,
        b?.name,
        x.notes,
        (
          {
            SCHEDULED: 'Có lịch',
            CONFIRMED: 'Đã xác nhận',
            COMPLETED: 'Hoàn thành',
            ABSENT: 'Vắng',
            CANCELLED: 'Đã hủy',
          } as Record<string, string>
        )[x.status] ?? x.status,
      ]);
    }
    summary.addRow([
      'Mã nhân viên',
      'Tên nhân viên',
      'Tổng số ca',
      'Tổng giờ dự kiến',
      'Số ngày làm',
    ]);
    for (const [e, t] of totals) {
      const p = names.get(e);
      summary.addRow([p?.employeeCode, p?.fullName, t.shifts, t.minutes / 60, t.days.size]);
    }
    format(detail);
    format(summary);
    await send(res, w, `Lịch làm việc ${from} đến ${to}.xlsx`);
  });
  app.get('/api/attendance/export', core.guard('attendance.export'), async (req, res) => {
    const branchId = branch(req, core),
      from = day.parse(req.query.from),
      to = day.parse(req.query.to),
      employeeId = z.uuid().optional().parse(req.query.employeeId),
      schedules = await s.schedules
        .find({
          branchId,
          date: { $gte: from, $lte: to },
          status: { $ne: 'CANCELLED' },
          ...(employeeId ? { employeeId } : {}),
        })
        .sort({ date: 1, startTime: 1 })
        .toArray(),
      rows = await s.attendance
        .find({ scheduleId: { $in: schedules.map((x) => x._id) } })
        .toArray(),
      attendanceBySchedule = new Map(rows.map((x) => [x.scheduleId, x])),
      reviews = await s.attendanceReviews
        .find({ branchId, date: { $gte: from, $lte: to } })
        .toArray(),
      shifts = await s.shifts.find({ branchId }).toArray(),
      users = await db.users
        .find(
          { _id: { $in: schedules.map((x) => x.employeeId) } },
          { projection: { fullName: 1, employeeCode: 1 } },
        )
        .toArray(),
      names = new Map(users.map((x) => [x._id, x])),
      w = new ExcelJS.Workbook(),
      sheet = w.addWorksheet('Chấm công');
    sheet.addRow([
      'Mã nhân viên',
      'Nhân viên',
      'Ngày',
      'Ca',
      'Check-in',
      'Check-out',
      'Giờ thực tế',
      'Đi trễ (phút)',
      'Về sớm (phút)',
      'OT candidate (phút)',
      'Trạng thái',
      'Giờ công được công nhận',
      'Nguồn công',
    ]);
    for (const sc of schedules) {
      const detail = scheduledPayrollDay([sc], rows, shifts, reviews).details[0];
      const x = attendanceBySchedule.get(sc._id),
        p = names.get(sc.employeeId),
        actual = x ? (actualWorkedMinutes(x.checkInAt, x.checkOutAt) ?? 0) / 60 : 0,
        late = x?.checkInAt
          ? Math.max(0, Math.round((x.checkInAt.getTime() - sc.startTime.getTime()) / 60000))
          : 0,
        early = x?.checkOutAt
          ? Math.max(0, Math.round((sc.endTime.getTime() - x.checkOutAt.getTime()) / 60000))
          : 0,
        ot = overtimeCandidateMinutes(sc.endTime, x?.checkOutAt ?? null),
        operationalStatus = !x
          ? Date.now() > sc.endTime.getTime()
            ? 'Vắng'
            : Date.now() > sc.startTime.getTime()
              ? 'Chưa vào ca'
              : 'Có lịch'
          : !x.checkOutAt
            ? Date.now() > sc.endTime.getTime()
              ? 'Thiếu giờ ra'
              : x.status === 'LATE'
                ? 'Đi trễ'
                : 'Đang làm'
            : x.checkOutAt < sc.endTime
              ? 'Về sớm'
              : x.status === 'LATE'
                ? 'Đi trễ'
                : 'Hoàn thành';
      sheet.addRow([
        p?.employeeCode,
        p?.fullName,
        sc.date,
        sc.assignment,
        x?.checkInAt,
        x?.checkOutAt,
        actual,
        late,
        early,
        ot,
        detail.processingStatus === 'RESOLVED' ? 'Đã xử lý công' : operationalStatus,
        detail.recognizedMinutes / 60,
        !detail.eligible
          ? detail.processingStatus === 'RESOLVED'
            ? 'RESOLVED_NO_PAY'
            : 'PENDING'
          : detail.resolution
            ? 'MANAGER_APPROVED'
            : detail.approvedAdjustment
              ? 'APPROVED_ADJUSTMENT'
              : detail.review?.action === 'PAID_LEAVE'
                ? 'PAID_LEAVE'
                : 'COMPLETED_ATTENDANCE',
      ]);
    }
    format(sheet);
    await send(res, w, `cham-cong-${from}-${to}.xlsx`);
  });
}
