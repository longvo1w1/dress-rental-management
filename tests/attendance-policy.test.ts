import { describe, expect, it } from 'vitest';
import {
  attendancePolicy,
  attendanceDisplayState,
  deriveAttendance,
  attendanceTiming,
  actualWorkedMinutes,
  earliestAllowedCheckIn,
  overtimeCandidateMinutes,
  regularWorkedMinutes,
  payrollMinutesForDay,
} from '../server/modules/attendance/attendance-policy';

describe('attendance buffer policy', () => {
  it('uses raw check-in and check-out as worked-time source of truth', () => {
    expect(actualWorkedMinutes(at('15:58'), at('20:12'))).toBe(254);
    expect(actualWorkedMinutes(at('16:00'), null)).toBeNull();
  });
  it.each([
    ['10:00:00', 0],
    ['10:29:00', 0],
    ['10:30:00', 0],
    ['10:30:18', 0],
    ['10:31:00', 1],
    ['11:00:00', 30],
  ])('derives Vietnam check-in %s as %i late minutes', (time, minutes) => {
    const schedule = {
      startTime: new Date('2035-01-01T03:30:00Z'),
      endTime: new Date('2035-01-01T18:30:00+07:00'),
    };
    const checkInAt = new Date(`2035-01-01T${time}+07:00`);
    expect(checkInAt >= earliestAllowedCheckIn(schedule.startTime)).toBe(true);
    expect(deriveAttendance(schedule, { checkInAt, checkOutAt: null })).toMatchObject({
      lateMinutes: minutes,
      punctualityStatus: minutes > 0 ? 'LATE' : 'ON_TIME',
      status: minutes > 0 ? 'LATE' : 'PRESENT',
    });
  });
  const start = new Date('2035-01-01T16:00:00.000Z');
  const end = new Date('2035-01-01T20:00:00.000Z');
  const at = (time: string) => new Date(`2035-01-01T${time}:00.000Z`);

  it('uses one 30 minute backend policy for early check-in and late checkout', () => {
    expect(attendancePolicy).toEqual({
      attendanceEarlyCheckInBufferMinutes: 30,
      attendanceLateCheckOutBufferMinutes: 30,
    });
    expect(earliestAllowedCheckIn(start)).toEqual(at('15:30'));
    expect(at('15:29') < earliestAllowedCheckIn(start)).toBe(true);
    expect(at('15:30') < earliestAllowedCheckIn(start)).toBe(false);
    expect(at('15:45') < earliestAllowedCheckIn(start)).toBe(false);
  });

  it.each([
    ['20:29', 0],
    ['20:30', 0],
    ['20:31', 0],
    ['21:00', 0],
    ['21:30', 0],
  ])('calculates checkout %s as %i candidate OT minutes', (time, expected) => {
    expect(overtimeCandidateMinutes(end, at(time))).toBe(expected);
  });

  it('does not pay early arrival or the late checkout buffer as regular work', () => {
    expect(regularWorkedMinutes(start, end, at('15:30'), at('20:30'))).toBe(240);
    expect(
      attendanceTiming(
        { startTime: start, endTime: end },
        {
          checkInAt: at('15:40'),
          checkOutAt: at('20:45'),
        },
      ),
    ).toMatchObject({
      earlyCheckInMinutes: 20,
      lateCheckOutMinutes: 45,
      overtimeCandidateMinutes: 0,
    });
  });

  it.each([
    ['10:00', '18:30', 480, 510],
    ['10:10', '18:45', 480, 515],
    ['10:45', '18:30', 465, 465],
    ['10:30', '18:00', 450, 450],
    ['10:00', '19:30', 480, 570],
  ])(
    'uses the official 10:30-18:30 shift for payroll: %s-%s',
    (checkIn, checkOut, payable, presence) => {
      const schedule = { _id: 'shift-1', startTime: at('10:30'), endTime: at('18:30') },
        result = payrollMinutesForDay(
          [schedule],
          [{ scheduleId: schedule._id, checkInAt: at(checkIn), checkOutAt: at(checkOut) }],
        );
      expect(result).toMatchObject({
        regularPayableMinutes: payable,
        actualPresenceMinutes: presence,
      });
    },
  );

  it('keeps approved OT separate from regular payable minutes', () => {
    const schedule = { _id: 'shift-1', startTime: at('10:30'), endTime: at('18:30') },
      attendance = { scheduleId: schedule._id, checkInAt: at('10:00'), checkOutAt: at('19:30') };
    expect(payrollMinutesForDay([schedule], [attendance]).regularPayableMinutes).toBe(480);
    expect(overtimeCandidateMinutes(schedule.endTime, attendance.checkOutAt)).toBe(0);
  });
});

describe('schedule-dependent actual attendance projection', () => {
  const at = (time: string) => new Date(`2035-01-01T${time}:00+07:00`);
  const plan = { startTime: at('17:00'), endTime: at('21:00'), status: 'SCHEDULED' };
  it.each([
    ['16:00', null, 'SCHEDULED'],
    ['18:00', null, 'NOT_CHECKED_IN'],
    ['22:00', null, 'ABSENT'],
    ['18:00', { checkInAt: at('16:30'), checkOutAt: null, status: 'LATE' }, 'WORKING'],
    ['22:00', { checkInAt: at('16:30'), checkOutAt: null, status: 'LATE' }, 'MISSING_CHECKOUT'],
    ['22:00', { checkInAt: at('17:00'), checkOutAt: at('21:00'), status: 'LATE' }, 'COMPLETED'],
    ['22:00', { checkInAt: at('17:15'), checkOutAt: at('21:00'), status: 'PRESENT' }, 'LATE'],
    [
      '22:00',
      { checkInAt: at('17:00'), checkOutAt: at('20:30'), status: 'PRESENT' },
      'EARLY_LEAVE',
    ],
  ])('%s derives %s as %s from current schedule', (now, attendance, expected) => {
    expect(attendanceDisplayState(plan, attendance, at(now))).toBe(expected);
  });
  it('recomputes timing after plan changes without altering actual timestamps', () => {
    const raw = { checkInAt: at('17:15'), checkOutAt: at('20:30') };
    const before = structuredClone(raw);
    expect(deriveAttendance(plan, raw)).toMatchObject({
      lateMinutes: 15,
      earlyLeaveMinutes: 30,
      workedMinutes: 195,
    });
    expect(deriveAttendance({ startTime: at('17:30'), endTime: at('20:00') }, raw)).toMatchObject({
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      earlyCheckInMinutes: 15,
      lateCheckOutMinutes: 30,
      workedMinutes: 195,
    });
    expect(raw).toEqual(before);
  });
  it('keeps overnight actual work active across midnight', () => {
    const overnight = {
      startTime: at('22:00'),
      endTime: new Date('2035-01-02T06:00:00+07:00'),
      status: 'SCHEDULED',
    };
    const raw = { checkInAt: at('22:00'), checkOutAt: null, status: 'PRESENT' };
    expect(attendanceDisplayState(overnight, raw, new Date('2035-01-02T01:00:00+07:00'))).toBe(
      'WORKING',
    );
    expect(attendanceDisplayState(overnight, raw, new Date('2035-01-02T07:00:00+07:00'))).toBe(
      'MISSING_CHECKOUT',
    );
  });
});
