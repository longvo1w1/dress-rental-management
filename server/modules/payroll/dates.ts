export function buildDateRange(startDate: string, endDate: string) {
  const dates: string[] = [], cursor = new Date(`${startDate}T00:00:00.000Z`), end = new Date(`${endDate}T00:00:00.000Z`);
  for (; cursor <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) dates.push(cursor.toISOString().slice(0, 10));
  return dates;
}

export function requiresSalaryConfiguration(context: {
  scheduledMinutes: number;
  workedMinutes: number;
  approvedOtMinutes: number;
  earningAdjustment: number;
}) {
  return context.scheduledMinutes > 0 || context.workedMinutes > 0 ||
    context.approvedOtMinutes > 0 || context.earningAdjustment !== 0;
}

export function dailyPayrollStatus(input: { future: boolean; requiresSalary: boolean; hasSalary: boolean; leave: boolean; absent: boolean; inProgress: boolean; schedules: number; completedAttendance: number }) {
  if (input.future) return 'FUTURE';
  if (input.leave) return 'LEAVE';
  if (input.absent) return 'ABSENT';
  if (input.requiresSalary && !input.hasSalary) return 'SALARY_CONFIGURATION_MISSING';
  if (input.inProgress) return 'IN_PROGRESS';
  if (input.schedules > 0 && input.completedAttendance === 0) return 'ATTENDANCE_INCOMPLETE';
  if (input.schedules === 0 && input.completedAttendance === 0) return 'OFF';
  return 'COMPLETE';
}
