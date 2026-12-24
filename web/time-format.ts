// Presentation only: callers retain their existing timezone and date fields.
export function formatTime24(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = {},
  locale = 'vi-VN',
) {
  const { hour12: _legacy, ...rest } = options;
  void _legacy;
  return new Date(value).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    ...rest,
    hourCycle: 'h23',
  });
}
export function formatDateTime24(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions = {},
  locale = 'vi-VN',
) {
  const { hour12: _legacy, ...rest } = options;
  void _legacy;
  return new Date(value).toLocaleString(locale, { ...rest, hourCycle: 'h23' });
}
