import type { Price } from './engine.js';
import { addDays, daysBetween, scaleCost } from './duration.js';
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
import { historicalQuote } from './historical.js';
export function eventQuote(
  price: Price,
  ids: string[],
  start: string,
  due: string,
  pickup: string,
  returned: string | undefined,
  local: boolean,
  tracking: Record<string, Tracking> = {},
) {
  const p = price.policy;
  if (!p.id) return historicalQuote(price, ids, start, due, pickup, returned, local);
  const freeReturnThrough =
    price.dressLateFeeWaiverEligible && local
      ? addDays(p.actual ? pickup : start, p.waiverDays - 1)
      : undefined;
  const earlyDays = daysBetween(pickup, start),
    actualLateDays = returned ? daysBetween(due, returned) : 0;
  const issues = new Set<string>();
  const seen = new Map<string, number>();
  const lines: EventLine[] = [];
  // The incremental difference of cumulative tariffs bills each group-day exactly once.
  for (const x of [...price.lines].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!ids.includes(x.id)) continue;
    const dress = x.type === 'DRESS',
      jewel = x.type === 'JEWELRY';
    const through =
      freeReturnThrough && x.type !== 'OTHER' && p.waiverGroups.includes(x.type)
        ? freeReturnThrough
        : undefined;
    const waivedLateDays = through ? Math.min(actualLateDays, daysBetween(due, through)) : 0;
    const chargeableLateDays = actualLateDays - waivedLateDays;
    const groupKey = (type: typeof x.type) =>
      type === 'DRESS' || type === 'JEWELRY'
        ? type
        : type !== 'OTHER' && p.groupLate?.[type]
          ? type
          : 'ACCESSORY';
    const bucket = groupKey(x.type);
    const override =
      x.type === 'BAG' || x.type === 'HAT' || x.type === 'SHOES'
        ? p.groupLate?.[x.type]
        : undefined;
    const scale = !returned
      ? p.early
      : dress
        ? p.late
        : jewel
          ? p.jewelry
          : (override ?? p.accessory);
    const days = returned ? chargeableLateDays : dress ? earlyDays : 0;
    const pending: string[] = [];
    if (!local && days) pending.push('Đối soát trách nhiệm vận chuyển');
    for (const message of pending) issues.add(message);
    const eligible =
      !pending.length && !(jewel && x.mode === 'BORROWED_WITH_DRESS' && !p.chargeBorrowed);
    const prev =
      seen.get(bucket) ??
      (returned
        ? Math.max(
            0,
            ...price.lines
              .filter(
                (l) =>
                  groupKey(l.type) === bucket &&
                  tracking[l.id]?.actualReturnAt &&
                  !tracking[l.id].pending?.length &&
                  !(jewel && l.mode === 'BORROWED_WITH_DRESS' && !p.chargeBorrowed),
              )
              .map((l) => tracking[l.id].chargeableLateDays),
          )
        : 0);
    const amount = eligible
      ? Math.max(0, scaleCost(days, scale) - (scale.perItem ? 0 : scaleCost(prev, scale)))
      : 0;
    if (eligible) seen.set(bucket, Math.max(prev, days));
    lines.push({
      id: x.id,
      pending,
      scheduledPickupDate: start,
      scheduledReturnDate: due,
      earlyDays,
      actualLateDays,
      waivedLateDays,
      chargeableLateDays,
      freeReturnThrough: through,
      earlyFee: returned ? 0 : amount,
      lateFee: returned ? amount : 0,
      kind: !returned
        ? 'EARLY_PICKUP_FEE'
        : dress
          ? 'LATE_RETURN_FEE'
          : jewel
            ? 'JEWELRY_LATE_FEE'
            : 'ACCESSORY_LATE_FEE',
    });
  }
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
  depositReceipt?: { amount: number };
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
    held: ['out', 'returned'].includes(o.state)
      ? o.deposit
      : o.state === 'reserved'
        ? (o.depositReceipt?.amount ?? 0)
        : 0,
    refunded: o.state === 'closed' ? o.deposit : 0,
  };
}
