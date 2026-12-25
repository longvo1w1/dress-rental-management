import { describe, expect, it } from 'vitest';
import { buildDateRange, dailyPayrollStatus, requiresSalaryConfiguration } from "../server/modules/payroll/dates";

describe('payroll date spine', () => {
  it('includes every calendar day in the pay period', () => {
    expect(buildDateRange('2026-10-05', '2026-10-11')).toEqual([
      '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08',
      '2026-10-09', '2026-10-10', '2026-10-11',
    ]);
  });
  it('keeps missing attendance, missing salary, complete and off dates explicit', () => {
    const base = { future: false, requiresSalary: true, hasSalary: true, leave: false, absent: false, inProgress: false };
    expect(dailyPayrollStatus({ ...base, schedules: 1, completedAttendance: 0 })).toBe('ATTENDANCE_INCOMPLETE');
    expect(dailyPayrollStatus({ ...base, schedules: 1, completedAttendance: 1 })).toBe('COMPLETE');
    expect(dailyPayrollStatus({ ...base, hasSalary: false, schedules: 1, completedAttendance: 0 })).toBe('SALARY_CONFIGURATION_MISSING');
    expect(dailyPayrollStatus({ ...base, requiresSalary: false, hasSalary: false, schedules: 0, completedAttendance: 0 })).toBe('OFF');
  });
  it('requires salary only on payable days', () => {
    expect(requiresSalaryConfiguration({ scheduledMinutes: 0, workedMinutes: 0, approvedOtMinutes: 0, earningAdjustment: 0 })).toBe(false);
    expect(requiresSalaryConfiguration({ scheduledMinutes: 60, workedMinutes: 0, approvedOtMinutes: 0, earningAdjustment: 0 })).toBe(true);
    expect(requiresSalaryConfiguration({ scheduledMinutes: 0, workedMinutes: 0, approvedOtMinutes: 30, earningAdjustment: 0 })).toBe(true);
  });
});
