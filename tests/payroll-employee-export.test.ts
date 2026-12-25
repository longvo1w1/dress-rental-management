import { expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import {
  appendEmployeePayrollSheets,
  employeeSheetName,
  excelPayrollStatus,
  reserveEmployeePayrollSheets,
} from "../server/modules/payroll/payroll-employee-export";
import { scheduledPayrollDay } from "../server/modules/payroll/scheduled-payroll";
import type {
  Attendance,
  EmployeeSchedule,
  PayrollEntry,
  PayrollPeriod,
} from "../server/shared/contracts/workforce";
import type { Database } from "../server/db";

it.each([
  ['DRAFT', 'Lương dự kiến'],
  ['MANAGER_REVIEW', 'Chờ Manager duyệt'],
  ['MANAGER_APPROVED', 'Manager đã duyệt'],
  ['FINALIZED', 'Đã chốt'],
  ['LOCKED', 'Đã khóa'],
  ['PAID', 'Đã thanh toán'],
])('maps real payroll status %s only in Excel', (raw, label) =>
  expect(excelPayrollStatus(raw)).toBe(label),
);
it('keeps Vietnamese and handles invalid, identical, truncated and empty names deterministically', () => {
  const names = [
    'Nguyễn Văn An',
    'Nguyễn Văn An',
    "[]:*?/\\'",
    'Nguyễn Thị '.repeat(20),
    'Nguyễn Thị '.repeat(20),
    '',
  ];
  const make = () => {
    const used = new Set<string>();
    return names.map((name, i) => employeeSheetName(name, i, used));
  };
  const result = make();
  expect(result).toEqual(make());
  expect(new Set(result).size).toBe(names.length);
  expect(result[0]).toContain('Nguyễn Văn An');
  for (const name of result) {
    expect(name.length).toBeLessThanOrEqual(31);
    expect(name).not.toMatch(/[\\/*?:[\]]/);
  }
  const used = new Set<string>();
  expect(employeeSheetName('Trùng', 0, used)).not.toBe(employeeSheetName('Trùng', 0, used));
});

async function fixture(variants: string[]) {
  const period = {
    _id: 'period',
    branchId: 'branch',
    from: '2026-10-19',
    to: '2026-10-25',
    name: 'Kỳ tổng hợp mẫu',
    status: 'DRAFT',
    timezone: 'Asia/Ho_Chi_Minh',
  } as PayrollPeriod;
  const schedules: EmployeeSchedule[] = [],
    attendance: Attendance[] = [],
    entries: PayrollEntry[] = [],
    employees: Array<{ _id: string; fullName: string; employeeCode: string }> = [];
  variants.forEach((variant, index) => {
    const employeeId = `employee-${index}`;
    employees.push({
      _id: employeeId,
      fullName: 'Nguyễn Nhân Viên Mẫu Trùng Tên Rất Dài',
      employeeCode: `TEST${index}`,
    });
    const schedule = {
      _id: `schedule-${index}`,
      employeeId,
      branchId: 'branch',
      date: '2026-10-19',
      shiftId: 'shift',
      assignment: 'Ca mẫu',
      version: 1,
      status: 'SCHEDULED',
      breakMinutes: 0,
      startTime: new Date('2026-10-19T09:00:00+07:00'),
      endTime: new Date('2026-10-19T13:00:00+07:00'),
    } as EmployeeSchedule;
    const punch = {
      _id: `punch-${index}`,
      employeeId,
      branchId: 'branch',
      date: schedule.date,
      scheduleId: schedule._id,
      version: 1,
      status: 'PRESENT',
      checkInAt: schedule.startTime,
      checkOutAt: schedule.endTime,
    } as Attendance;
    if (variant === 'overnight') {
      schedule.startTime = new Date('2026-10-19T22:00:00+07:00');
      schedule.endTime = new Date('2026-10-20T06:00:00+07:00');
      punch.checkInAt = schedule.startTime;
      punch.checkOutAt = schedule.endTime;
    }
    if (variant === 'late') punch.checkInAt = new Date(+schedule.startTime + 521000);
    if (variant === 'early-in') punch.checkInAt = new Date(+schedule.startTime - 900000);
    if (variant === 'early-out') punch.checkOutAt = new Date(+schedule.endTime - 1800000);
    if (variant === 'missing-out' || variant === 'resolution') punch.checkOutAt = null;
    if (variant === 'missing-in') punch.checkInAt = null;
    if (variant === 'adjusted') {
      punch.originalPunch = { checkInAt: new Date(+schedule.startTime + 600000), checkOutAt: null };
      punch.approvedBy = 'manager';
      punch.approvedAdjustment = {
        id: 'adjustment',
        reviewedBy: 'manager',
        reviewedAt: new Date(),
        checkInAt: schedule.startTime,
        checkOutAt: schedule.endTime,
      };
    }
    const hasSchedule = !['orphan', 'empty'].includes(variant),
      hasPunch = !['no-attendance', 'empty'].includes(variant);
    if (hasSchedule) schedules.push(schedule);
    if (hasPunch) attendance.push(punch);
    const details = hasSchedule
      ? scheduledPayrollDay([schedule], hasPunch ? [punch] : [], [], []).details
      : [];
    if (variant === 'resolution') {
      details[0].resolution = {
        source: 'MANAGER_APPROVED',
        startAt: schedule.startTime,
        endAt: schedule.endTime,
        paidMinutes: 240,
        requestId: 'approved',
      };
      details[0].recognizedMinutes = 240;
    }
    entries.push({
      employeeId,
      branchId: 'branch',
      periodId: 'period',
      status: 'DRAFT',
      workedMinutes: details.reduce((sum, d) => sum + d.recognizedMinutes, 0),
      completedShifts: details.filter((d) => d.recognizedMinutes > 0).length,
      overtimeMinutes: variant === 'overnight' ? 60 : 0,
      basePay: 100001,
      overtimePay: 0,
      allowances: 1,
      bonus: 0,
      commission: 0,
      adjustments: 0,
      deductions: 0,
      advances: 0,
      grossPay: 100002,
      netPay: 100002,
      snapshot: {
        scheduleIds: hasSchedule ? [schedule._id] : [],
        dailyBreakdown: [{ date: schedule.date, attendanceReview: details }],
      },
    } as unknown as PayrollEntry);
  });
  const queries: Array<{ name: string; query: unknown }> = [];
  const collections: Record<string, unknown[]> = {
    employeeSchedules: schedules,
    employeeAttendance: attendance,
    workShifts: [{ _id: 'shift', name: 'Ca mẫu' }],
  };
  const db = {
    branches: {
      findOne: async () => ({ _id: 'branch', name: 'Chi nhánh mẫu', timezone: 'Asia/Ho_Chi_Minh' }),
    },
    db: {
      collection: (name: string) => ({
        find: (query: unknown) => {
          queries.push({ name, query });
          return { toArray: async () => collections[name] ?? [] };
        },
      }),
    },
  } as unknown as Database;
  const w = new ExcelJS.Workbook(),
    summary = w.addWorksheet('Tổng bảng lương');
  summary.addRow(['Mã NV']);
  entries.forEach((x) => {
    summary.addRow([]).getCell(14).value = x.netPay;
  });
  const total = summary.addRow([]);
  total.getCell(14).value = {
    formula: `SUM(N2:N${entries.length + 1})`,
    result: entries.reduce((n, e) => n + e.netPay, 0),
  };
  reserveEmployeePayrollSheets(w, entries, employees);
  await appendEmployeePayrollSheets(w, db, period, entries, employees);
  return { w, entries, queries, schedules, attendance };
}
it('exports effective frozen evidence, missing punches, seconds, overnight, orphan and empty employees without inventing work', async () => {
  const variants = [
    'complete',
    'missing-out',
    'missing-in',
    'late',
    'early-in',
    'early-out',
    'overnight',
    'adjusted',
    'resolution',
    'orphan',
    'no-attendance',
    'empty',
  ];
  const { w, entries, queries, attendance } = await fixture(variants);
  const sheet = (variant: string) => w.worksheets[variants.indexOf(variant) + 1];
  expect(w.worksheets).toHaveLength(13);
  expect(sheet('missing-out').getCell('H12').value).toBe('—');
  expect(sheet('missing-out').getCell('I12').value).toBe(0);
  expect(sheet('missing-in').getCell('G12').value).toBe('—');
  expect(sheet('late').getCell('G12').value).toContain('09:08:41');
  expect(sheet('late').getCell('J12').value).toBe(521);
  expect(sheet('early-in').getCell('G12').value).toContain('08:45:00');
  expect(sheet('early-out').getCell('K12').value).toBe(1800);
  expect(sheet('overnight').getCell('E12').value).toContain('19/10/2026, 22:00');
  expect(sheet('overnight').getCell('F12').value).toContain('20/10/2026, 06:00');
  expect(sheet('adjusted').getCell('M12').value).toContain('điều chỉnh');
  expect(sheet('resolution').getCell('H12').value).toBe('—');
  expect(sheet('resolution').getCell('I12').value).toBe(240);
  expect(attendance[8].checkOutAt).toBeNull();
  expect(sheet('orphan').getCell('M12').value).toContain('Không liên kết lịch');
  expect(sheet('orphan').getCell('I12').value).toBeNull();
  expect(sheet('no-attendance').getCell('L12').value).toBe('Chưa chấm công');
  expect(sheet('empty').getCell('M12').value).toContain('Không có bằng chứng');
  expect(queries).toHaveLength(3);
  queries.forEach((q) => expect(q.query).toMatchObject({ branchId: 'branch' }));
  expect(
    w.worksheets.slice(1).reduce((n, s) => n + Number(s.getRow(s.rowCount).getCell(9).value), 0),
  ).toBe(entries.reduce((n, e) => n + e.netPay, 0));
  const saved = await w.xlsx.writeBuffer(),
    reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(saved);
  expect(reopened.worksheets).toHaveLength(13);
  expect(JSON.stringify(reopened.model)).not.toContain('AM/PM');
});
it('uses constant bulk query count for 250 employees and unique sheets', async () => {
  const start = performance.now(),
    { w, queries } = await fixture(Array(250).fill('complete'));
  expect(w.worksheets).toHaveLength(251);
  expect(queries).toHaveLength(3);
  expect(new Set(w.worksheets.map((s) => s.name)).size).toBe(251);
  const buffer = await w.xlsx.writeBuffer();
  expect(buffer.byteLength).toBeGreaterThan(10000);
  expect(performance.now() - start).toBeLessThan(15000);
});
