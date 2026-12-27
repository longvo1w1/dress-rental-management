import { describe, expect, it } from 'vitest';
import {
  allocateIntegerAmount,
  calculateHourlyAmount,
  calculateMonthlyAmount,
} from "../server/modules/payroll/money.js";
import { payrollMinutesForDay } from "../server/modules/attendance/attendance-policy.js";

describe('payroll integer precision', () => {
  it('allocates a monthly remainder without losing one VND', () => {
    const expected = calculateMonthlyAmount(4_151_333, 26, 26),
      daily = allocateIntegerAmount(expected, 26);
    expect(expected).toBe(4_151_333);
    expect(daily.reduce((sum, amount) => sum + amount, 0)).toBe(expected);
    expect(new Set(daily)).toEqual(new Set([159_666, 159_667]));
  });

  it('uses integer fractional arithmetic for hourly and overtime amounts', () => {
    expect(calculateHourlyAmount(50_000, 1)).toBe(833);
    expect(calculateHourlyAmount(50_000, 30)).toBe(25_000);
  });

  it('caps regular pay at the shift while preserving actual presence', () => {
    const schedule = {
        _id: 'shift-1',
        startTime: new Date('2026-10-08T03:30:00.000Z'),
        endTime: new Date('2026-10-08T11:30:00.000Z'),
      },
      attendance = {
        _id: 'attendance-1',
        scheduleId: schedule._id,
        checkInAt: new Date('2026-10-08T03:30:00.000Z'),
        checkOutAt: new Date('2026-10-08T11:31:00.000Z'),
      },
      result = payrollMinutesForDay([schedule], [attendance]);
    expect(result.actualPresenceMinutes).toBe(481);
    expect(result.regularPayableMinutes).toBe(480);
    expect(result.uniqueCompletedShifts).toBe(1);
  });

  it('does not count duplicate attendance as a second paid shift', () => {
    const schedule = {
        _id: 'shift-1',
        startTime: new Date('2026-10-08T03:30:00.000Z'),
        endTime: new Date('2026-10-08T11:30:00.000Z'),
      },
      result = payrollMinutesForDay(
        [schedule],
        [
          {
            _id: 'short',
            scheduleId: schedule._id,
            checkInAt: schedule.startTime,
            checkOutAt: new Date('2026-10-08T07:30:00.000Z'),
          },
          {
            _id: 'complete',
            scheduleId: schedule._id,
            checkInAt: schedule.startTime,
            checkOutAt: schedule.endTime,
          },
        ],
      );
    expect(result.uniqueCompletedShifts).toBe(1);
    expect(result.regularPayableMinutes).toBe(480);
    expect(result.attendanceIds).toEqual(['complete']);
  });
});
