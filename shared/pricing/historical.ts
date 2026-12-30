// Only CHOUVIE-1 snapshots predating the configurable engine.
import type { Price } from './engine.js';
import { addDays, daysBetween } from './duration.js';
import { sum, vnd } from './types.js';
import type { EventLine } from './settlement.js';
export function historicalQuote(
  price: Price,
  ids: string[],
  start: string,
  due: string,
  pickup: string,
  returned: string | undefined,
  local: boolean,
) {
  const p = price.policy as unknown as {
      firstDays: number;
      firstRate: number;
      nextRate: number;
      waiverDays: number;
      accessoryLate: number;
    },
    issues = new Set<string>(),
    count = price.lines.filter((x) => x.type === 'DRESS').length;
  const legacyRate = (d: number) =>
    Math.min(d, p.firstDays) * p.firstRate + Math.max(0, d - p.firstDays) * p.nextRate;
  const freeReturnThrough =
    price.dressLateFeeWaiverEligible && local ? addDays(pickup, p.waiverDays - 1) : undefined;
  const earlyDays = daysBetween(pickup, start),
    actualLateDays = returned ? daysBetween(due, returned) : 0;
  const lines: EventLine[] = price.lines
    .filter((x) => ids.includes(x.id))
    .map((x) => {
      const pending = new Set<string>();
      const dress = x.type === 'DRESS';
      const waivedLateDays =
        dress && freeReturnThrough
          ? Math.min(actualLateDays, daysBetween(due, freeReturnThrough))
          : 0;
      const chargeableLateDays = actualLateDays - waivedLateDays;
      if (!local && ((!returned && earlyDays) || actualLateDays))
        pending.add('Chờ duyệt phí vận chuyển tỉnh');
      if (dress && count > 1 && ((!returned && earlyDays) || chargeableLateDays))
        pending.add('Chờ duyệt phụ thu nhiều váy');
      if (dress && count >= 4 && actualLateDays) pending.add('Chờ duyệt miễn trễ từ bốn váy');
      if (dress && waivedLateDays && chargeableLateDays)
        pending.add('Chờ duyệt bậc phí sau ngày miễn');
      if (dress && chargeableLateDays && earlyDays)
        pending.add('Chờ duyệt phí vừa giao sớm vừa trả trễ');
      if (actualLateDays && x.mode === 'BORROWED_WITH_DRESS')
        pending.add('Chờ duyệt phí trang sức mượn');
      const earlyFee = dress && !returned ? legacyRate(earlyDays) : 0;
      const lateFee = dress
        ? legacyRate(chargeableLateDays)
        : vnd(chargeableLateDays * p.accessoryLate);
      for (const issue of pending) issues.add(issue);
      return {
        pending: [...pending],
        id: x.id,
        scheduledPickupDate: start,
        scheduledReturnDate: due,
        earlyDays,
        earlyFee: pending.size ? 0 : earlyFee,
        actualLateDays,
        waivedLateDays,
        chargeableLateDays,
        lateFee: pending.size ? 0 : lateFee,
        freeReturnThrough: dress ? freeReturnThrough : undefined,
        kind: !returned
          ? 'EARLY_PICKUP_FEE'
          : dress
            ? 'LATE_RETURN_FEE'
            : x.type === 'JEWELRY'
              ? 'JEWELRY_LATE_FEE'
              : 'ACCESSORY_LATE_FEE',
      };
    });
  return {
    lines,
    freeReturnThrough,
    issues: [...issues],
    amount: issues.size ? null : sum(lines.map((x) => x.earlyFee + x.lateFee)),
  };
}
