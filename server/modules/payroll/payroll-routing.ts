export type PayrollPeriodType = 'WEEKLY' | 'MONTHLY';
export function monthEnd(from: string) {
  const date = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}
export function payrollPeriodType(period: {
  periodType?: PayrollPeriodType;
  from: string;
  to: string;
}): PayrollPeriodType {
  return (
    period.periodType ??
    (period.from.endsWith('-01') && period.to === monthEnd(period.from) ? 'MONTHLY' : 'WEEKLY')
  );
}
export function routesToPayroll(
  payType: string,
  period: { periodType?: PayrollPeriodType; from: string; to: string },
) {
  return (payType === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY') === payrollPeriodType(period);
}
export const editablePayrollStatuses = [
  'DRAFT',
  'MANAGER_REVIEW',
  'NEEDS_CORRECTION',
  'RETURNED',
] as const;
