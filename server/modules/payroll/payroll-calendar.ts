import { Temporal } from '@js-temporal/polyfill';
export function payrollWeek(now: Date, timezone = 'Asia/Ho_Chi_Minh') {
  const date = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(timezone).toPlainDate();
  const sunday = date.subtract({ days: date.dayOfWeek % 7 });
  return weeklyPeriod(sunday.toString(), timezone);
}
export function weeklyPeriod(from: string, timezone: string) {
  const sunday = Temporal.PlainDate.from(from);
  if (sunday.dayOfWeek !== 7) throw new Error('Weekly payroll start must be Sunday');
  const next = sunday.add({ days: 7 }),
    saturday = next.subtract({ days: 1 });
  const timestamp = (date: Temporal.PlainDate) =>
    new Date(
      Number(date.toZonedDateTime({ timeZone: timezone, plainTime: '00:00' }).epochMilliseconds),
    );
  const label = (date: Temporal.PlainDate) =>
    `${String(date.day).padStart(2, '0')}/${String(date.month).padStart(2, '0')}`;
  return {
    from,
    to: saturday.toString(),
    periodStart: timestamp(sunday),
    periodEnd: timestamp(next),
    timezone,
    name: `Kỳ lương ${label(sunday)}${sunday.year !== saturday.year ? `/${sunday.year}` : ''}–${label(saturday)}/${saturday.year}`,
  };
}

export function payrollMonth(now: Date, timezone = 'Asia/Ho_Chi_Minh') {
  const date = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(timezone).toPlainDate();
  return monthlyPeriod(`${date.year}-${String(date.month).padStart(2, '0')}-01`, timezone);
}

export function monthlyPeriod(from: string, timezone: string) {
  const first = Temporal.PlainDate.from(from);
  if (first.day !== 1) throw new Error('Monthly payroll start must be the first day of month');
  const next = first.add({ months: 1 });
  const last = next.subtract({ days: 1 });
  const timestamp = (date: Temporal.PlainDate) =>
    new Date(
      Number(date.toZonedDateTime({ timeZone: timezone, plainTime: '00:00' }).epochMilliseconds),
    );
  return {
    from,
    to: last.toString(),
    periodStart: timestamp(first),
    periodEnd: timestamp(next),
    timezone,
    name: `Kỳ lương tháng ${String(first.month).padStart(2, '0')}/${first.year}`,
  };
}

