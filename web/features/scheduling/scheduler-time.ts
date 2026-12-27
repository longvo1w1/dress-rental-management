import { Temporal } from '@js-temporal/polyfill';

export function timelineDay(date: string, timezone: string) {
  const day = Temporal.PlainDate.from(date);
  const start = day.toZonedDateTime(timezone).epochMilliseconds;
  const end = day.add({ days: 1 }).toZonedDateTime(timezone).epochMilliseconds;
  const position = (instant: number) => ((instant - start) / (end - start)) * 100;
  const ticks = [];
  for (let instant = start; instant <= end; instant += 30 * 60000) {
    const local = Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(timezone);
    ticks.push({
      position: position(instant),
      hour: local.hour,
      minute: local.minute,
      label: instant === end ? '24' : String(local.hour).padStart(2, '0'),
    });
  }
  return { start, end, position, ticks };
}

export function pointerClock(date: string, timezone: string, fraction: number) {
  const day = timelineDay(date, timezone);
  const minute = Math.min(
    (day.end - day.start) / 60000 - 1,
    Math.max(0, Math.floor((fraction * (day.end - day.start)) / 60000)),
  );
  const instant = Temporal.Instant.fromEpochMilliseconds(day.start + minute * 60000);
  const clock = (value: Temporal.Instant) =>
    value.toZonedDateTimeISO(timezone).toPlainTime().toString({ smallestUnit: 'minute' });
  return {
    start: clock(instant),
    end: clock(instant.add({ hours: 4 })),
    position: day.position(instant.epochMilliseconds),
  };
}

export function operatingRanges(
  date: string,
  timezone: string,
  opening?: string,
  closing?: string,
) {
  if (!opening || !closing || !/^\d{2}:\d{2}$/.test(opening) || !/^\d{2}:\d{2}$/.test(closing))
    return [];
  try {
    const day = timelineDay(date, timezone);
    const at = (clock: string) =>
      Temporal.PlainDate.from(date).toPlainDateTime(clock).toZonedDateTime(timezone)
        .epochMilliseconds;
    const start = day.position(at(opening)),
      end = day.position(at(closing));
    if (opening === closing) return []; // No inferred 24-hour policy.
    return end > start
      ? [{ left: start, width: end - start }]
      : [
          { left: 0, width: end },
          { left: start, width: 100 - start },
        ];
  } catch {
    return [];
  }
}
