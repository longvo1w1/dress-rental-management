import type ExcelJS from 'exceljs';
import type { Database } from "../../db.js";
import type { PayrollEntry, PayrollPeriod } from "../../shared/contracts/workforce.js";
import { phase10Store } from "../../shared/database/workforce-store.js";
import { payrollExportTotals } from "./payroll-export-totals.js";
import type { scheduledPayrollDay } from "./scheduled-payroll.js";

export function excelPayrollStatus(status: string) {
  return (
    (
      {
        DRAFT: 'Lương dự kiến',
        MANAGER_REVIEW: 'Chờ Manager duyệt',
        MANAGER_APPROVED: 'Manager đã duyệt',
        SUPER_ADMIN_REVIEW: 'Chờ Admin duyệt',
        SUBMITTED_TO_ADMIN: 'Đã gửi Admin',
        RETURNED: 'Đã trả lại',
        NEEDS_CORRECTION: 'Cần điều chỉnh',
        FINALIZED: 'Đã chốt',
        PAID: 'Đã thanh toán',
        LOCKED: 'Đã khóa',
      } as Record<string, string>
    )[status] ?? status
  );
}

export function employeeSheetName(name: string, index: number, used: Set<string>) {
  const clean =
    name
      .replace(/[\\/*?:[\]]/g, ' ')
      .split('')
      .filter((character) => character.charCodeAt(0) >= 32)
      .join('')
      .replace(/'/g, '')
      .trim() || 'Nhân viên';
  const prefix = `${String(index + 1).padStart(2, '0')} - `;
  let result = (prefix + clean).slice(0, 31),
    suffix = 1;
  while (used.has(result.toLocaleLowerCase('vi'))) {
    const tail = ` (${suffix++})`;
    result = (prefix + clean).slice(0, 31 - tail.length) + tail;
  }
  used.add(result.toLocaleLowerCase('vi'));
  return result;
}
type Detail = ReturnType<typeof scheduledPayrollDay>['details'][number];
export function reserveEmployeePayrollSheets(
  workbook: ExcelJS.Workbook,
  entries: PayrollEntry[],
  employees: Array<{ _id: string; fullName: string }>,
) {
  const names = new Map(employees.map((x) => [x._id, x.fullName]));
  const used = new Set(
    ['Tổng bảng lương', 'Chi tiết từng ngày', 'OT'].map((x) => x.toLocaleLowerCase('vi')),
  );
  entries.forEach((entry, index) =>
    workbook.addWorksheet(
      employeeSheetName(names.get(entry.employeeId) ?? entry.employeeId, index + 1, used),
    ),
  );
}
const dateValue = (value: unknown) => {
  if (!value) return null;
  const date = new Date(value as string);
  return Number.isFinite(+date) ? date : null;
};
export async function appendEmployeePayrollSheets(
  workbook: ExcelJS.Workbook,
  db: Database,
  period: PayrollPeriod,
  entries: PayrollEntry[],
  employees: Array<{ _id: string; fullName: string; employeeCode: string }>,
) {
  const s = phase10Store(db),
    ids = [...new Set(entries.map((x) => x.employeeId))];
  if (ids.length !== entries.length) throw new Error('Duplicate payroll employee entries');
  const [branch, schedules, attendance, shifts] = await Promise.all([
    db.branches.findOne({ _id: period.branchId }),
    s.schedules
      .find({
        branchId: period.branchId,
        employeeId: { $in: ids },
        date: { $gte: period.from, $lte: period.to },
      })
      .toArray(),
    s.attendance
      .find({
        branchId: period.branchId,
        employeeId: { $in: ids },
        date: { $gte: period.from, $lte: period.to },
      })
      .toArray(),
    s.shifts.find({ branchId: period.branchId }).toArray(),
  ]);
  const zone = period.timezone ?? branch?.timezone ?? 'Asia/Ho_Chi_Minh';
  const stamp = (value: unknown) => {
    const date = dateValue(value);
    return date
      ? new Intl.DateTimeFormat('en-GB', {
          timeZone: zone,
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23',
        }).format(date)
      : '—';
  };
  const names = new Map(employees.map((x) => [x._id, x])),
    scheduleMap = new Map(schedules.map((x) => [x._id, x])),
    shiftNames = new Map(shifts.map((x) => [x._id, x.name])),
    used = new Set(
      ['Tổng bảng lương', 'Chi tiết từng ngày', 'OT'].map((x) => x.toLocaleLowerCase('vi')),
    );
  const group = <T extends { employeeId: string }>(items: T[]) => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const rows = map.get(item.employeeId) ?? [];
      rows.push(item);
      map.set(item.employeeId, rows);
    }
    return map;
  };
  const schedulesByEmployee = group(schedules),
    attendanceByEmployee = group(attendance);
  let netTotal = 0n;
  for (const [index, entry] of entries.entries()) {
    const employee = names.get(entry.employeeId),
      name = employeeSheetName(employee?.fullName ?? entry.employeeId, index + 1, used),
      sheet = workbook.getWorksheet(name) ?? workbook.addWorksheet(name);
    sheet.addRow(['QUẢN LÝ THUÊ VÁY']);
    sheet.addRow(['CHI TIẾT BẢNG CÔNG & LƯƠNG']);
    sheet.addRow(['Nhân viên', employee?.fullName ?? 'Không còn hồ sơ nhân viên']);
    sheet.addRow(['Mã nhân viên', employee?.employeeCode ?? '—']);
    sheet.addRow(['Chi nhánh', branch?.name ?? period.branchId]);
    sheet.addRow(['Kỳ lương', `${period.name} (${period.from} – ${period.to})`]);
    sheet.addRow(['Trạng thái bảng lương', excelPayrollStatus(entry.status)]);
    sheet.addRow(['Ngày xuất báo cáo', stamp(new Date())]);
    sheet.addRow(['Múi giờ', zone]);
    sheet.addRow([]);
    sheet.addRow([
      'STT',
      'Ngày',
      'Thứ',
      'Ca làm',
      'Bắt đầu lịch',
      'Kết thúc lịch',
      'Check-in',
      'Checkout',
      'Phút công được tính',
      'Đi trễ (giây)',
      'Về sớm (giây)',
      'Trạng thái',
      'Nguồn / ghi chú',
    ]);
    const days = (entry.snapshot.dailyBreakdown ?? []) as Array<{
      date: string;
      attendanceReview?: Detail[];
    }>;
    const frozen = days.flatMap((day) =>
      (day.attendanceReview ?? []).map((detail) => ({ date: day.date, detail })),
    );
    const seenSchedules = new Set<string>(),
      seenAttendance = new Set<string>();
    let rowNumber = 0;
    const row = (
      day: string,
      scheduleId: string | null,
      detail?: Detail,
      record?: (typeof attendance)[number],
    ) => {
      const schedule = scheduleId ? scheduleMap.get(scheduleId) : undefined;
      const evidence = detail?.sourceEvidence;
      const records =
        evidence?.records ??
        (record
          ? [
              {
                id: record._id,
                in: record.checkInAt,
                out: record.checkOutAt,
                status: record.status,
              },
            ]
          : []);
      const first = records[0];
      records.forEach((a) => seenAttendance.add(a.id));
      if (scheduleId) seenSchedules.add(scheduleId);
      const start = evidence?.start ?? schedule?.startTime,
        end = evidence?.end ?? schedule?.endTime;
      const notes = [
        detail ? 'Snapshot tính lương' : 'Dữ liệu hiện tại; không suy ra công tính lương',
        detail?.resolution
          ? `Manager công nhận ${detail.resolution.paidMinutes} phút; giữ timestamp gốc`
          : '',
        detail?.approvedAdjustment ? 'Giờ đã điều chỉnh và duyệt' : '',
        records.length > 1 ? `Có ${records.length} bản ghi; cần đối chiếu trùng` : '',
        !scheduleId ? 'Không liên kết lịch' : '',
        detail?.reviewStale ? 'Nguồn tại lần tính lương cần review' : '',
      ]
        .filter(Boolean)
        .join('; ');
      const status = !first
        ? 'Chưa chấm công'
        : !first.in
          ? 'Thiếu check-in'
          : !first.out
            ? 'Chưa checkout'
            : 'Đã checkout';
      sheet.addRow([
        ++rowNumber,
        day,
        new Intl.DateTimeFormat('vi-VN', { weekday: 'long', timeZone: 'UTC' }).format(
          new Date(`${day}T12:00:00Z`),
        ),
        schedule ? (shiftNames.get(schedule.shiftId) ?? schedule.assignment) : '—',
        stamp(start),
        stamp(end),
        stamp(first?.in),
        stamp(first?.out),
        detail ? detail.recognizedMinutes : null,
        detail?.lateSeconds ?? record?.lateSeconds ?? null,
        detail?.earlyLeaveSeconds ?? record?.earlyLeaveSeconds ?? null,
        status,
        notes,
      ]);
    };
    for (const item of frozen.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        +(dateValue(a.detail.sourceEvidence?.start) ?? 0) -
          +(dateValue(b.detail.sourceEvidence?.start) ?? 0) ||
        a.detail.scheduleId.localeCompare(b.detail.scheduleId),
    ))
      row(item.date, item.detail.scheduleId, item.detail);
    // Current evidence is supporting context only. It must never replace frozen financial/work-credit values.
    const punches = attendanceByEmployee.get(entry.employeeId) ?? [];
    for (const schedule of (schedulesByEmployee.get(entry.employeeId) ?? []).sort(
      (a, b) => +a.startTime - +b.startTime,
    ))
      if (!seenSchedules.has(schedule._id)) {
        const records = punches.filter((a) => a.scheduleId === schedule._id);
        if (records.length) records.forEach((a) => row(a.date, schedule._id, undefined, a));
        else row(schedule.date, schedule._id);
      }
    for (const punch of punches)
      if (!seenAttendance.has(punch._id)) row(punch.date, null, undefined, punch);
    if (!rowNumber)
      sheet.addRow([
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'Không có bằng chứng công theo ca trong dữ liệu xuất.',
      ]);
    const lastDetail = sheet.rowCount;
    sheet.addRow([]);
    sheet.addRow(['TỔNG HỢP CÔNG & LƯƠNG']);
    const amounts = payrollExportTotals(entry);
    const summary: Array<[string, number]> = [
      [
        'Tổng số ca theo lịch',
        Array.isArray(entry.snapshot.scheduleIds)
          ? entry.snapshot.scheduleIds.length
          : seenSchedules.size,
      ],
      ['Tổng số ca hợp lệ', entry.completedShifts ?? 0],
      ['Tổng phút công hợp lệ', entry.workedMinutes],
      ['Tổng phút tăng ca được duyệt', entry.overtimeMinutes],
      ['Tổng giờ công hợp lệ', entry.workedMinutes / 60],
      ['Tổng giờ tăng ca được duyệt', entry.overtimeMinutes / 60],
      ['Lương cơ bản', entry.basePay],
      ['Tiền tăng ca', entry.overtimePay],
      ['Phụ cấp', entry.allowances],
      ['Thưởng', entry.bonus],
      ['Hoa hồng', entry.commission],
      ['Khoản cộng/điều chỉnh khác', entry.adjustments],
      ['TỔNG THU', entry.grossPay],
      ['Khấu trừ', amounts.deductions],
      ['Tạm ứng', entry.advances],
      ['Tổng giảm trừ', amounts.reductions],
      ['Bù sàn thực nhận 0', amounts.netFloorAdjustment],
      ['TỔNG LƯƠNG THỰC NHẬN / DỰ KIẾN', entry.netPay],
    ];
    for (const [label, value] of summary) {
      const added = sheet.addRow([label]);
      sheet.mergeCells(added.number, 1, added.number, 8);
      sheet.mergeCells(added.number, 9, added.number, 13);
      added.getCell(9).value = value;
      if (summary.findIndex((x) => x[0] === label) >= 6)
        added.getCell(9).numFmt = '#,##0 [$₫-vi-VN]';
      else added.getCell(9).numFmt = '0.##';
    }
    if (!Number.isSafeInteger(entry.netPay)) throw new Error('Payroll export requires integer VND');
    const exportedNet = sheet.getRow(sheet.rowCount).getCell(9).value;
    const summaryNet = workbook
      .getWorksheet('Tổng bảng lương')
      ?.getRow(index + 2)
      .getCell(14).value;
    if (exportedNet !== summaryNet) throw new Error('Employee payroll reconciliation failed');
    netTotal += BigInt(exportedNet as number);
    for (const n of [1, 2, lastDetail + 2]) sheet.mergeCells(n, 1, n, 13);
    for (let n = 3; n <= 9; n++) {
      const value = sheet.getRow(n).getCell(2).value;
      sheet.getRow(n).getCell(2).value = null;
      sheet.mergeCells(n, 1, n, 4);
      sheet.mergeCells(n, 5, n, 13);
      sheet.getRow(n).getCell(5).value = value;
    }
    sheet.columns.forEach((c, i) => {
      c.width = [7, 13, 12, 18, 24, 24, 24, 24, 16, 14, 14, 20, 55][i] ?? 15;
    });
    sheet.getRow(sheet.rowCount).font = {
      name: 'Calibri',
      bold: true,
      color: { argb: 'FF173E33' },
    };
    for (let n = lastDetail + 3; n <= sheet.rowCount; n++) {
      sheet.getRow(n).height = 23;
      sheet.getRow(n).getCell(9).alignment = { horizontal: 'right', vertical: 'middle' };
    }
    sheet.eachRow((r, n) => {
      r.alignment = { vertical: 'middle', wrapText: true };
      if ([1, 2, 11, lastDetail + 2].includes(n)) {
        r.font = { name: 'Calibri', bold: true, color: { argb: 'FFFFFFFF' } };
        r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF173E33' } };
        r.height = 30;
      } else {
        r.font = { name: 'Calibri', size: 11 };
        if (n > 11 && n <= lastDetail && n % 2 === 0)
          r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F6F3' } };
        if (n > 11 && n <= lastDetail) r.height = 48;
      }
    });
    sheet.views = [{ state: 'frozen', ySplit: 11, xSplit: 4 }];
    if (rowNumber) sheet.autoFilter = { from: 'A11', to: `M${lastDetail}` };
    sheet.pageSetup = {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '11:11',
      printArea: `A1:M${sheet.rowCount}`,
    };
    sheet.headerFooter = { oddFooter: 'THUÊ VÁY &CTrang &P / &N' };
  }
  const summarySheet = workbook.getWorksheet('Tổng bảng lương');
  const totalCell = summarySheet?.getRow(entries.length + 2).getCell(14).value;
  const expected = BigInt(
    typeof totalCell === 'object' && totalCell && 'result' in totalCell
      ? Number(totalCell.result)
      : Number(totalCell ?? 0),
  );
  if (netTotal !== expected) throw new Error('Payroll workbook reconciliation failed');
}
