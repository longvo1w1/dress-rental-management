import type { Price } from './engine.js';
import { addDays, daysBetween, tier } from './duration.js';
import { sum, vnd } from './types.js';
export type FeeKind =
  'EARLY_PICKUP_FEE' | 'LATE_RETURN_FEE' | 'ACCESSORY_LATE_FEE' | 'JEWELRY_LATE_FEE';
export type EventLine = {
  id: string;
  scheduledPickupDate: string;
  scheduledReturnDate: string;
  earlyDays: number;
  earlyFee: number;
  actualLateDays: number;
  waivedLateDays: number;
  chargeableLateDays: number;
  lateFee: number;
  kind: FeeKind;
  pending?: string[];
  freeReturnThrough?: string;
};
export type Tracking = EventLine & {
  actualPickupAt: string;
  actualReturnAt?: string;
  returnedBy?: string;
  inspectionNote?: string;
  inspectionStatus: string;
  conditionAfterReturn?: string;
};
export function eventQuote(
  price: Price,
  ids: string[],
  start: string,
  due: string,
  pickup: string,
  returned: string | undefined,
  local: boolean,
) {
  const p = price.policy,
    issues = new Set<string>(),
    count = price.lines.filter((x) => x.type === 'DRESS').length;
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
      const earlyFee = dress && !returned ? tier(earlyDays, p) : 0;
      const lateFee = dress
        ? tier(chargeableLateDays, p)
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
export type EventQuote = ReturnType<typeof eventQuote> & {
  day: string;
  token: string;
  conflicts: string[];
};
export function settlement(o: {
  amount: number;
  tracking?: Record<string, Tracking>;
  feePaid?: number;
  deposit: number;
  state: string;
}) {
  const surchargeTotal = sum(Object.values(o.tracking ?? {}).map((x) => x.earlyFee + x.lateFee));
  const paid = sum([o.amount, o.feePaid ?? 0]),
    finalRentalTotal = sum([o.amount, surchargeTotal]);
  return {
    surchargeTotal,
    paid,
    finalRentalTotal,
    balance: vnd(finalRentalTotal - paid),
    held: ['out', 'returned'].includes(o.state) ? o.deposit : 0,
    refunded: o.state === 'closed' ? o.deposit : 0,
  };
}
