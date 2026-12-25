import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, it, expect } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Database } from "../server/db";
import { seed } from "../server/seed";
import { createApp } from "../server/app";
import { configSchema } from "../server/config";
import { base } from "../server/shared/business-context";
import { phase10Store } from "../server/shared/database/workforce-store";
import type { PayrollEntry } from "../server/shared/contracts/workforce";
import { payrollExportTotals } from "../server/modules/payroll/payroll-export-totals";
import { scheduledPayrollDay } from "../server/modules/payroll/scheduled-payroll";
import type { EmployeeSchedule, Attendance } from "../server/shared/contracts/workforce";

let mongo: MongoMemoryReplSet,
  db: Database,
  app: ReturnType<typeof createApp>,
  manager: ReturnType<typeof request.agent>,
  branchId: string,
  employeeId: string;
const password = 'Synthetic-Excel-Only-42!',
  headers = { Origin: 'http://127.0.0.1:5173', 'X-Requested-With': '79sports' };
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  db = await new Database(mongo.getUri(), 'payroll_excel').connect();
  await seed(db, 'excel_admin', password);
  const root = (await db.users.findOne({ username: 'excel_admin' }))!;
  branchId = (await db.branches.findOne({ code: 'CT01' }))!._id;
  const role = (await db.roles.findOne({ code: 'MANAGER' }))!;
  employeeId = randomUUID();
  await db.users.insertOne({
    ...root,
    _id: employeeId,
    username: 'excel_manager',
    employeeCode: 'SYNTHETIC001',
    fullName: 'Nhân viên mẫu',
    roleIds: [role._id],
    allBranches: false,
    branchIds: [branchId],
    forcePasswordChange: false,
  });
  app = createApp(
    db,
    configSchema.parse({
      MONGODB_URI: mongo.getUri(),
      FRONTEND_URL: headers.Origin,
      NODE_ENV: 'test',
    }),
  );
  manager = request.agent(app);
  await manager
    .post('/api/auth/login')
    .set(headers)
    .send({ username: 'excel_manager', password })
    .expect(200);
});
afterAll(async () => {
  await db?.client.close();
  await mongo?.stop();
});

it('exports engine gross, all components, reductions once and totals with integer VND; export never changes sealed data', async () => {
  const period = (
    await manager
      .post('/api/payroll-periods')
      .set(headers)
      .send({
        name: 'Kỳ lương 19/10–25/10/2026',
        from: '2026-10-19',
        to: '2026-10-25',
        periodType: 'WEEKLY',
      })
      .expect(201)
  ).body;
  const row: PayrollEntry = {
    ...base(employeeId),
    branchId,
    periodId: period._id,
    employeeId,
    salaryStructureId: null,
    payType: 'HOURLY',
    scheduledDays: 1,
    paidDays: 1,
    completedShifts: 2,
    workedMinutes: 480,
    overtimeMinutes: 60,
    basePay: 200001,
    overtimePay: 37501,
    overtimeRecordIds: [],
    allowances: 10001,
    bonus: 5001,
    commission: 3001,
    adjustments: 2001,
    deductions: 1001,
    advances: 20001,
    grossPay: 257506,
    netPay: 236003,
    status: 'DRAFT',
    snapshot: {
      dailyBreakdown: [
        {
          date: '2026-10-19',
          status: 'PRESENT',
          workedMinutes: 480,
          baseAmount: 200001,
          overtimeMinutes: 60,
          overtimeAmount: 37501,
          allowanceAmount: 10001,
          bonusAmount: 0,
          deductionAmount: 501,
          penaltyDeductions: [
            {
              exceptionType: 'MISSING_CHECKIN',
              amount: 0,
              configuredAmount: 11000,
              financialTreatment: 'REVIEW_ONLY',
            },
            {
              exceptionType: 'MISSING_CHECKOUT',
              amount: 0,
              configuredAmount: 23000,
              financialTreatment: 'REVIEW_ONLY',
            },
          ],
          grossAmount: 247503,
          netAmount: 247002,
        },
      ],
    },
  };
  const schedules: EmployeeSchedule[] = [6, 14].map((hour) => ({
    ...base(employeeId),
    employeeId,
    branchId,
    date: '2026-10-19',
    shiftId: 'CUSTOM',
    startTime: new Date(`2026-10-19T${String(hour).padStart(2, '0')}:00:00+07:00`),
    endTime: new Date(`2026-10-19T${String(hour + 4).padStart(2, '0')}:00:00+07:00`),
    assignment: `Ca ${hour}`,
    status: 'SCHEDULED',
    notes: '',
    breakMinutes: 0,
  }));
  const punches: Attendance[] = schedules.map((schedule) => ({
    ...base(employeeId),
    branchId,
    employeeId,
    scheduleId: schedule._id,
    date: schedule.date,
    checkInAt: schedule.startTime,
    checkOutAt: schedule.endTime,
    status: 'PRESENT',
    source: 'SELF',
    adjustmentReason: '',
    approvedBy: null,
    idempotencyKey: randomUUID(),
  }));
  await phase10Store(db).schedules.insertMany(schedules);
  await phase10Store(db).attendance.insertMany(punches);
  (row.snapshot.dailyBreakdown as Array<Record<string, unknown>>)[0].attendanceReview =
    scheduledPayrollDay(schedules, punches, [], []).details;
  await phase10Store(db).payrollEntries.insertOne(row);
  const secondId = randomUUID();
  const employee = (await db.users.findOne({ _id: employeeId }))!;
  await db.users.insertOne({
    ...employee,
    _id: secondId,
    employeeCode: 'SYNTHETIC002',
    username: 'excel_second',
    fullName: 'Nhân viên mẫu 2',
  });
  await phase10Store(db).payrollEntries.insertOne({
    ...row,
    _id: randomUUID(),
    employeeId: secondId,
    snapshot: {
      ...row.snapshot,
      dailyBreakdown: (row.snapshot.dailyBreakdown as Array<Record<string, unknown>>).map(
        (day) => ({ ...day, attendanceReview: [] }),
      ),
    },
  });
  await phase10Store(db).payrollEntries.insertOne({
    ...row,
    _id: randomUUID(),
    employeeId: randomUUID(),
    branchId: randomUUID(),
  });
  const totals = payrollExportTotals(row);
  expect(totals).toMatchObject({
    gross: 257506,
    reductions: 21503,
    deductions: 1502,
    netFloorAdjustment: 0,
  });
  expect(totals.gross - totals.reductions).toBe(row.netPay);
  const get = async () => {
    const response = await manager
      .get(`/api/payroll-periods/${period._id}/export`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(response.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(response.headers['content-disposition']).toMatch(/bang_luong_\d{2}_\d{2}_\d{4}\.xlsx/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.body);
    return { workbook, buffer: response.body as Buffer };
  };
  const { workbook, buffer } = await get();
  expect(await phase10Store(db).attendance.find({ employeeId }).toArray()).toEqual(punches);
  expect(await phase10Store(db).payrollEntries.findOne({ _id: row._id })).toEqual(row);
  const sheet = workbook.getWorksheet('Tổng bảng lương')!;
  const headersRow = sheet.getRow(1).values as string[];
  const col = (label: string) => headersRow.indexOf(label);
  expect(col('TỔNG THU')).toBe(13);
  expect(col('Tạm ứng')).toBe(12);
  expect(sheet.getRow(2).getCell(col('Phạt thiếu giờ vào')).value).toBe(0);
  expect(sheet.getRow(2).getCell(col('Phạt thiếu giờ ra')).value).toBe(0);
  expect(sheet.getRow(2).getCell(col('Mức cấu hình để xem xét (không khấu trừ)')).value).toBe(
    34000,
  );
  expect(sheet.getRow(2).getCell(col('TỔNG THU')).value).toBe(row.grossPay);
  expect(sheet.getRow(2).getCell(col('Tổng giảm trừ (gồm tạm ứng)')).value).toBe(21503);
  expect(sheet.getRow(2).getCell(col('Khoản cộng/điều chỉnh khác')).value).toBe(2001);
  expect(sheet.getRow(4).getCell(13).value).toEqual({ formula: 'SUM(M2:M3)', result: 515012 });
  expect(sheet.getRow(4).getCell(1).value).toBe('TỔNG CỘNG');
  expect(sheet.getRow(4).getCell(14).value).toEqual({ formula: 'SUM(N2:N3)', result: 472006 });
  expect(sheet.getRow(2).getCell(13).numFmt).toContain('#,##0');
  expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  expect(sheet.autoFilter).toBeTruthy();
  expect(workbook.worksheets).toHaveLength(5);
  expect(sheet.getRow(2).getCell(col('Trạng thái')).value).toBe('Lương dự kiến');
  expect(sheet.getRow(2).getCell(col('Trạng thái kỳ')).value).toBe('Lương dự kiến');
  expect((await phase10Store(db).payrollPeriods.findOne({ _id: period._id }))?.status).toBe(
    'DRAFT',
  );
  const details = workbook.worksheets.slice(1, 3);
  const firstEmployee = details.find((s) => s.getCell('E4').value === 'SYNTHETIC001')!;
  expect(firstEmployee.getRow(12).getCell(9).value).toBe(240);
  expect(firstEmployee.getRow(13).getCell(9).value).toBe(240);
  expect(details.reduce((sum, s) => sum + Number(s.getRow(s.rowCount).getCell(9).value), 0)).toBe(
    472006,
  );
  expect(new Set(workbook.worksheets.map((s) => s.name)).size).toBe(5);
  expect(details[0].pageSetup.printTitlesRow).toBe('11:11');
  const originalColumns = [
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
    'Thực nhận',
    'Trạng thái',
    'Manager Approved By',
    'Admin Finalized By',
  ];
  for (const name of originalColumns) expect(headersRow).toContain(name);
  mkdirSync('.local/weekly-payroll', { recursive: true });
  writeFileSync('.local/weekly-payroll/payroll-synthetic.xlsx', buffer);
  await phase10Store(db).payrollPeriods.updateOne(
    { _id: period._id },
    { $set: { status: 'FINALIZED' } },
  );
  await phase10Store(db).payrollEntries.updateOne(
    { _id: row._id },
    { $set: { status: 'FINALIZED' } },
  );
  const before = await phase10Store(db).payrollEntries.findOne({ _id: row._id });
  await get();
  expect(await phase10Store(db).payrollEntries.findOne({ _id: row._id })).toEqual(before);
  await phase10Store(db).payrollPeriods.updateOne(
    { _id: period._id },
    { $set: { status: 'LOCKED' } },
  );
  const lockedPeriod = await phase10Store(db).payrollPeriods.findOne({ _id: period._id });
  await get();
  expect(await phase10Store(db).payrollPeriods.findOne({ _id: period._id })).toEqual(lockedPeriod);
  expect(await phase10Store(db).payrollEntries.findOne({ _id: row._id })).toEqual(before);
  const employeeRole = (await db.roles.findOne({ code: 'STAFF' }))!;
  const restrictedId = randomUUID();
  await db.users.insertOne({
    ...employee,
    _id: restrictedId,
    username: 'excel_restricted',
    employeeCode: 'SYNTHETIC-HOST',
    roleIds: [employeeRole._id],
  });
  const restricted = request.agent(app);
  await restricted
    .post('/api/auth/login')
    .set(headers)
    .send({ username: 'excel_restricted', password })
    .expect(200);
  await restricted.get(`/api/payroll-periods/${period._id}/export`).expect(403);
  await request(app).get(`/api/payroll-periods/${period._id}/export`).expect(401);
  await phase10Store(db).payrollPeriods.updateOne(
    { _id: period._id },
    { $set: { branchId: randomUUID() } },
  );
  await manager.get(`/api/payroll-periods/${period._id}/export`).expect(404);
});
it('net floor and negative adjustments retain existing engine semantics without double deductions', () => {
  const row = {
    grossPay: 1000,
    deductions: 2000,
    advances: 500,
    snapshot: {},
    adjustments: -100,
  } as PayrollEntry;
  expect(payrollExportTotals(row)).toMatchObject({
    gross: 1000,
    reductions: 2500,
    netFloorAdjustment: 1500,
  });
  expect(() => payrollExportTotals({ ...row, advances: 0.5 })).toThrow('integer VND');
});
