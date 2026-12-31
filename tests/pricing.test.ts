import { it, expect } from 'vitest';
import { quote } from '../shared/pricing/engine';
import {
  type Item,
  type Coupon,
  type Group,
  type Choice,
  policyV1 as p,
  vnd,
} from '../shared/pricing/types';
import { tier, dateAt, daysBetween, pairs } from '../shared/pricing/duration';
import { settlement, eventQuote } from '../shared/pricing/settlement';
const item = (pricingType: Group, price = 350000): Item => ({
  _id: '',
  price,
  value: 1000000,
  pricingType,
});
const d = item('DRESS'),
  s = item('SHOES'),
  b = item('BAG'),
  h = item('HAT'),
  j = item('JEWELRY');
const coupon: Coupon = {
  _id: 'qa',
  branchId: 'qa',
  name: 'QA',
  type: 'FIXED_AMOUNT',
  value: 50000,
  code: 'QA',
  active: true,
  from: '2026-12-01',
  to: '2027-01-10',
  revision: 1,
  uses: 0,
  note: '',
  createdAt: '',
  createdBy: '',
};
const q = (items: Item[], days = 3, choice: Choice = 'NONE', c?: Coupon) =>
  quote(
    items.map((x, i) => ({ ...x, _id: String(i) })),
    days,
    choice,
    c,
    '2027-01-10',
    p,
  );
const late = (
  items: Item[],
  day = 14,
  ids = items.map((_, i) => String(i)),
  choice: Choice = 'NONE',
) =>
  eventQuote(
    q(items, 3, choice, coupon),
    ids,
    '2027-01-10',
    '2027-01-12',
    '2027-01-10',
    '2027-01-' + day,
    true,
  );
it.each([
  [1, 310000],
  [2, 330000],
  [3, 350000],
])('TC01–03 duration %i', (n, total) => expect(q([d], n).netRentalTotal).toBe(total));
it.each([
  [0, 0],
  [1, 20000],
  [2, 40000],
  [3, 60000],
  [4, 70000],
  [5, 80000],
  [7, 100000],
])('TC04–07 tiers %i', (n, fee) => expect(tier(n, p)).toBe(fee));
it('TC08–10 exact triples', () => {
  expect(q([d, d, d], 3, 'TRIPLE')).toMatchObject({
    rentalSubtotal: 1050000,
    discountTotal: 105000,
    netRentalTotal: 945000,
  });
  expect(q([d, d, d], 2, 'TRIPLE')).toMatchObject({
    rentalSubtotal: 990000,
    netRentalTotal: 891000,
  });
  expect(
    q([item('DRESS', 300000), item('DRESS', 400000), item('DRESS', 500000)], 2, 'TRIPLE')
      .netRentalTotal,
  ).toBe(1026000);
  expect(q([d, d, d, s]).netRentalTotal).toBe(1120000);
  for (const a of [
    [d, d],
    [d, d, d, d],
    [d, d, d, s],
    [d, d, d, b],
    [d, d, d, h],
  ])
    expect(q(a).tripleDressDiscountEligible).toBe(false);
  expect(q([d, d, d, j]).tripleDressDiscountEligible).toBe(true);
});
it('TC11–15 combos ignore selection order', () => {
  for (const a of [
    [s, b],
    [b, h],
    [s, h],
  ])
    expect(q(a).netRentalTotal).toBe(100000);
  for (const x of [s, h, b]) expect(q([x, x]).netRentalTotal).toBe(140000);
  expect(q([s, h, b]).netRentalTotal).toBe(170000);
  for (let i = 0; i < 6; i++)
    for (let k = 0; k < 6; k++)
      for (let m = 0; m < 6; m++) {
        const items = [...Array(i).fill(s), ...Array(k).fill(b), ...Array(m).fill(h)].map(
          (x, n) => ({ ...x, _id: String(n) }),
        );
        const count = i + k + m,
          plan = pairs(items, p);
        expect(plan).toHaveLength(Math.min(Math.floor(count / 2), count - Math.max(i, k, m)));
        expect(plan).toEqual(pairs(items.reverse(), p));
        expect(new Set(plan.flatMap((x) => x.items)).size).toBe(plan.length * 2);
      }
});
it('TC16–20 jewelry and item-specific returns', () => {
  expect(q([d, j, j]).jewelryRentalTotal).toBe(0);
  expect(q([j, j, j]).netRentalTotal).toBe(60000);
  expect(late([s]).amount).toBe(10000);
  expect(late([s, b]).amount).toBe(20000);
  expect(late([s, b], 14, ['0']).amount).toBe(10000);
  expect(late([j]).amount).toBe(10000);
});
it('TC21–26 waiver independent of promotions', () => {
  expect(late([d, d, d]).amount).toBe(0);
  expect(late([d, d, d, s]).amount).toBe(10000);
  expect(late([d,d,d,b],14).lines.filter(x=>x.id!=='3').map(x=>x.lateFee)).toEqual([0,0,0]);
  expect(q([d,d,d],2,'BOTH',coupon).issues).toContain('Không cộng dồn ưu đãi');
  expect(q([d, d, d], 3, 'COUPON', coupon).netRentalTotal).toBe(1000000);
  expect(late([d, d, d], 14, undefined, 'COUPON').amount).toBe(0);
  expect(q([d], 2, 'COUPON', coupon).netRentalTotal).toBe(280000);
  expect(
    q([item('DRESS', 400000)], 3, 'COUPON', { ...coupon, type: 'PERCENTAGE', value: 15 })
      .netRentalTotal,
  ).toBe(340000);
  expect(q([j], 3, 'COUPON', coupon).netRentalTotal).toBe(0);
});
it('TC30–36 frozen rates, no refund, no collateral as revenue', () => {
  const price = q([d], 3, 'COUPON', coupon);
  expect(
    eventQuote(price, ['0'], '2027-01-10', '2027-01-12', '2027-01-10', '2027-01-17', true).amount,
  ).toBe(80000);
  expect(settlement({ amount: price.netRentalTotal, deposit: 500000, state: 'out' })).toMatchObject(
    { paid: 300000, held: 500000, finalRentalTotal: 300000 },
  );
  expect(late([d, d, d], 13).lines[0]).toMatchObject({
    scheduledReturnDate: '2027-01-12',
    freeReturnThrough: '2027-01-14',
    actualLateDays: 1,
    waivedLateDays: 1,
    chargeableLateDays: 0,
    lateFee: 0,
  });
  expect(late([d, d, d], 15).lines[0].chargeableLateDays).toBe(1);
  expect(q([d], 1).netRentalTotal).not.toBe(q([d], 2).netRentalTotal);
});
it('TC38–40 local calendar and shipping', () => {
  expect(dateAt('2026-12-31T17:00:00Z')).toBe('2027-01-01');
  expect(daysBetween('2028-02-28', '2028-03-01')).toBe(2);
  expect(daysBetween('2027-02-28', '2027-03-01')).toBe(1);
  const price = q([d], 2);
  expect(
    eventQuote(price, ['0'], '2026-12-28', '2027-01-02', '2026-12-28', undefined, false).amount,
  ).toBe(0);
  expect(price.netRentalTotal).toBe(330000);
});
it('holds unresolved money and rejects invalid coupons', () => {
  for (const c of [
    { active: false },
    { to: '2027-01-09' },
    { value: -1 },
    { type: 'PERCENTAGE' as const, value: 101 },
  ])
    expect(q([d], 2, 'COUPON', { ...coupon, ...c }).issues.length).toBeGreaterThan(0);
expect(q([item('OTHER')]).issues.length).toBeGreaterThan(0)
expect(q([d],4).netRentalTotal).toBe(370000)
expect(q([d,j,j,j]).netRentalTotal).toBe(370000)
expect(q([s,b,h,h]).netRentalTotal).toBe(200000)
expect(q([item('DRESS',350001),d,d],3,'TRIPLE').netRentalTotal).toBe(945001)
expect(late([d,j]).amount).toBe(50000)
expect(late([d,d,d,d]).amount).toBe(0)
  expect(q([item('DRESS', 1000)], 1).netRentalTotal).toBe(0);
  expect(() => vnd(Number.MAX_SAFE_INTEGER + 1)).toThrow();
});
