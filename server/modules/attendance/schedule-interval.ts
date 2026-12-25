import { Temporal } from '@js-temporal/polyfill';
import { fail } from "../../security.js";

// Equal clocks are invalid, not an implicit 24-hour shift. Adjacent intervals are allowed.
export function scheduleInterval(
  date: string,
  startClock: string,
  endClock: string,
  timezone: string,
) {
  if (startClock === endClock)
    fail(400, 'INVALID_SHIFT_RANGE', 'Giờ bắt đầu và kết thúc phải khác nhau.');
  try {
    const day = Temporal.PlainDate.from(date);
    const endDay = endClock < startClock ? day.add({ days: 1 }) : day;
    const zoned = (day: Temporal.PlainDate, clock: string) =>
      Temporal.ZonedDateTime.from(`${day}T${clock}:00[${timezone}]`, { disambiguation: 'reject' });
    const start = new Date(zoned(day, startClock).epochMilliseconds);
    const end = new Date(zoned(endDay, endClock).epochMilliseconds);
    if (end <= start) fail(400, 'INVALID_SHIFT_RANGE', 'Khoảng giờ ca không hợp lệ.');
    if (+end - +start > 16 * 3600000)
      fail(409, 'SHIFT_HOURS_EXCEEDED', 'Ca làm vượt giới hạn 16 giờ.');
    return { start, end };
  } catch (error) {
    if (error instanceof RangeError)
      fail(
        400,
        'INVALID_SHIFT_TIMEZONE',
        'Giờ ca không tồn tại hoặc không xác định duy nhất trong timezone chi nhánh.',
      );
    throw error;
  }
}
