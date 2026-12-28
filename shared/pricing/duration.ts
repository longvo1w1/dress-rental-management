import { Temporal } from '@js-temporal/polyfill';
import { type Item, type Policy, vnd } from './types.js';
export const dateAt = (timestamp: string) =>
  Temporal.Instant.from(timestamp).toZonedDateTimeISO('Asia/Ho_Chi_Minh').toPlainDate().toString();
export const daysBetween = (a: string, b: string) =>
  Math.max(0, Temporal.PlainDate.from(a).until(Temporal.PlainDate.from(b)).days);
export const addDays = (a: string, n: number) =>
  Temporal.PlainDate.from(a).add({ days: n }).toString();
export function dressPrice(price: number, days: number, p: Policy) {
  if (!Number.isInteger(days) || days < 1 || days > p.standardDays) return null;
  return Math.max(0, vnd(price) - (p.standardDays - days) * p.shortDay);
}
export function tier(days: number, p: Policy) {
  return vnd(
    Math.min(p.firstDays, vnd(days)) * p.firstRate + Math.max(0, days - p.firstDays) * p.nextRate,
  );
}
// Taking the two largest remaining groups avoids stranding a majority group.
export function pairs(items: Item[], p: Policy) {
  const pools = ['BAG', 'HAT', 'SHOES'].map((type) =>
    items
      .filter((x) => x.pricingType === type)
      .map((x) => x._id)
      .sort(),
  );
  const combos = [];
  while (true) {
    const [a, b] = pools.sort(
      (a, b) => b.length - a.length || (a[0] ?? '').localeCompare(b[0] ?? ''),
    );
    if (!b.length) return combos;
    const ids = [a.shift()!, b.shift()!].sort();
    combos.push({ id: ids.join(':'), items: ids, total: p.pair, saving: p.single * 2 - p.pair });
  }
}
