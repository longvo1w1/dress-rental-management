// Shared proposal only. A Manager decision is still required before any payroll write.
export function actualWorkCredit(source: {
  startTime?: string | Date;
  endTime?: string | Date;
  checkInAt?: string | Date | null;
  checkOutAt?: string | Date | null;
  scheduledPaidMinutes: number;
}) {
  const values = [source.startTime, source.endTime, source.checkInAt, source.checkOutAt];
  if (values.some((v) => !v)) return null;
  const [start, end, punchIn, punchOut] = values.map((v) => +new Date(v!));
  if (
    ![start, end, punchIn, punchOut].every(Number.isFinite) ||
    end <= start ||
    punchOut <= punchIn
  )
    return null;
  if (
    !Number.isSafeInteger(source.scheduledPaidMinutes) ||
    source.scheduledPaidMinutes < 0 ||
    source.scheduledPaidMinutes > Math.round((end - start) / 60000)
  )
    return null;
  const from = Math.max(start, punchIn),
    to = Math.min(end, punchOut);
  if (to <= from) return null;
  const breakMinutes = Math.max(0, Math.round((end - start) / 60000) - source.scheduledPaidMinutes);
  return {
    startAt: new Date(from).toISOString(),
    endAt: new Date(to).toISOString(),
    paidMinutes: Math.max(
      0,
      Math.min(source.scheduledPaidMinutes, Math.floor((to - from) / 60000) - breakMinutes),
    ),
    actualMinutes: Math.floor((punchOut - punchIn) / 60000),
    breakMinutes,
  };
}
