import { expect, it } from 'vitest';
import { isValidAttendanceTimeRange } from "../shared/attendance-time-range";
const now = new Date('2026-10-16T12:00:00Z');
it.each([
  [null, '2026-10-15T10:00:00Z', false],
  ['2026-10-15T06:00:00Z', null, false],
  ['invalid', '2026-10-15T10:00:00Z', false],
  [new Date(NaN), now, false],
  ['2026-10-15T10:00:00Z', '2026-10-15T06:00:00Z', false],
  [now, now, false],
  ['2026-10-16T06:00:00Z', '2026-10-17T10:00:00Z', false],
  ['2026-10-15T06:00:00Z', '2026-10-15T10:00:00Z', true],
  ['2026-10-15T22:00:00+07:00', '2026-10-16T06:00:00+07:00', true],
] as const)('actual correction range %s to %s => %s', (start, end, valid) => {
  expect(isValidAttendanceTimeRange(start, end, now)).toBe(valid);
});
