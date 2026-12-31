import { Temporal } from '@js-temporal/polyfill';
import { type Item, type Policy, vnd } from './types.js';
export const dateAt = (timestamp: string) =>
  Temporal.Instant.from(timestamp).toZonedDateTimeISO('Asia/Ho_Chi_Minh').toPlainDate().toString();
export function pickupBasis(start: string, receive: string, cutoff: string, stamp: string) {
  const local = Temporal.Instant.from(stamp).toZonedDateTimeISO('Asia/Ho_Chi_Minh');
  return dateAt(stamp) === start && local.toPlainTime().toString().slice(0, 5) >= cutoff
    ? start
    : receive;
}
export const daysBetween = (a: string, b: string) =>
  Math.max(0, Temporal.PlainDate.from(a).until(Temporal.PlainDate.from(b)).days);
export const addDays = (a: string, n: number) =>
  Temporal.PlainDate.from(a).add({ days: n }).toString();

import { accessories, type Scale } from './config.js';
export const duration = (start: string, due: string) =>
  due < start ? 0 : 1 + daysBetween(start, due);
export function scaleCost(days: number, s: Scale) {
  vnd(days);
  return s.enabled
    ? vnd(
        s.bands.reduce(
          (n, b) => n + Math.max(0, Math.min(days, b.to ?? days) - b.from + 1) * b.rate,
          0,
        ),
      )
    : 0;
}
export function dressPrice(price: number, days: number, p: Policy) {
  if (!Number.isInteger(days) || days < 1 || days > 365 || (!p.allowLong && days > p.standardDays))
    return null;
  return Math.max(
    0,
    vnd(price) + (p.adjustments.find((x) => x.days === Math.min(days, p.standardDays))?.delta ?? 0),
  );
}
export const tier = (days: number, p: Policy) => scaleCost(days, p.late);
// Enumerate counts of the three possible edges, maximizing VND saved, not pair count.
export function pairs(items: Item[], p: Policy) {
  const ids = Object.fromEntries(
    accessories.map((t) => [
      t,
      items
        .filter((x) => x.pricingType === t)
        .map((x) => x._id)
        .sort(),
    ]),
  ) as Record<(typeof accessories)[number], string[]>;
  const edges = p.combos
    .filter((c) => c.enabled)
    .map((c) => ({ ...c, saving: p.prices[c.a] + p.prices[c.b] - c.price }))
    .filter((c) => c.saving > 0)
    .sort((a, b) => [a.a, a.b].sort().join().localeCompare([b.a, b.b].sort().join()));
  let best = 0,
    counts: number[] = [];
  function visit(
    i: number,
    n: number,
    plan: number[],
    remaining: Record<(typeof accessories)[number], number>,
  ) {
    if (i === edges.length) {
      if (n > best) {
        best = n;
        counts = plan;
      }
      return;
    }
    const { a, b, saving } = edges[i];
    const limit = Math.min(remaining[a], remaining[b], p.multiple ? 100 : n ? 0 : 1);
    for (let k = limit; k >= 0; k--)
      visit(i + 1, n + saving * k, [...plan, k], {
        ...remaining,
        [a]: remaining[a] - k,
        [b]: remaining[b] - k,
      });
  }
  visit(0, 0, [], { SHOES: ids.SHOES.length, HAT: ids.HAT.length, BAG: ids.BAG.length });
  return counts.flatMap((n, i) =>
    Array.from({ length: n }, () => {
      const { a, b, price, saving } = edges[i],
        items = [ids[a].shift()!, ids[b].shift()!].sort();
      return { items, id: items.join(':'), total: price, saving };
    }),
  );
}
