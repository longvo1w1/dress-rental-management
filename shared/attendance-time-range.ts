// A real timestamp correction must be bounded. Work-credit decisions use their own policy.
export function isValidAttendanceTimeRange(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
  now = new Date(),
) {
  if (!start || !end) return false;
  const from = start instanceof Date ? +start : Date.parse(start);
  const to = end instanceof Date ? +end : Date.parse(end);
  return Number.isFinite(from) && Number.isFinite(to) && to > from && to <= +now;
}
