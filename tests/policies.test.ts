import { it, expect } from 'vitest';
import { quote } from '../shared/pricing/engine';
import { policyV1 as p, config, defaults } from '../shared/pricing/config';
import { type Item, type Group, percent, rentalGroup } from '../shared/pricing/types';
import { duration, addDays } from '../shared/pricing/duration';
import { allocate } from '../shared/pricing/allocation';
import { eventQuote, type Tracking } from '../shared/pricing/settlement';
import { collateral } from '../shared/pricing/collateral';
const items = (...types: (Group | number)[]): Item[] =>
  types.map((k, i) => ({
    _id: String(i),
    pricingType: typeof k === 'number' ? 'DRESS' : k,
    price: typeof k === 'number' ? k : 70000,
    value: 900000,
  }));
const price = (a: Item[], days = 3) => quote(a, days, 'NONE', undefined, '2027-01-01', p);
const dress = 350000;
it.each([
  [300000, 500000],
  [320000, 500000],
  [299999, 0],
])('P01–02 listed %i', (n, deposit) => {
  const a = items(n),
    q = price(a, 1);
  expect(q.netRentalTotal).toBe(n - 40000);
  expect(collateral('LOCAL', a, q)).toEqual({ deposit, identity: !deposit });
});
it('P03–05 one collateral and accessory ID', () => {
  for (const a of [items(280000, 290000), items('HAT'), items('JEWELRY')])
    expect(collateral('LOCAL', a, price(a))).toEqual({ identity: true, deposit: 0 });
  const a = items(dress, 300000, 150000);
  expect(collateral('LOCAL', a, price(a))?.deposit).toBe(500000);
});
const start = '2027-01-10',
  due = '2027-01-12';
it('P06–07,15 early and late accrue once across days and partial returns', () => {
  const q = price(items(dress, dress));
  const hand = eventQuote(q, ['0', '1'], start, due, '2027-01-08', undefined, true);
  expect(hand.amount).toBe(40000);
  const ret = eventQuote(q, ['0'], start, due, '2027-01-08', '2027-01-14', true);
  expect(ret.amount! + hand.amount!).toBe(80000);
  const prev: Tracking = {
    ...ret.lines[0],
    actualReturnAt: '2027-01-14T01:00:00Z',
    actualPickupAt: '2027-01-08T02:00:00Z',
    inspectionStatus: 'returned',
  };
  for (const [day, amount] of [
    [14, 0],
    [15, 20000],
    [16, 30000],
  ])
    expect(
      eventQuote(q, ['1'], start, due, '2027-01-08', '2027-01-' + day, true, { '0': prev }).amount,
    ).toBe(amount);
});
it.each([3, 4, 6])('P08–09 grace and discount are distinct for %i dresses', (n) => {
  const q = price(items(...Array(n).fill(dress)));
  expect(q.tripleDressDiscountEligible).toBe(n === 3);
  const ids = q.lines.map((x) => x.id);
  expect(
    [0, 1, 2, 3, 4, 5].map(
      (i) => eventQuote(q, ids, start, due, start, addDays(start, 4 + i), true).amount,
    ),
  ).toEqual([0, 20000, 40000, 60000, 70000, 80000]);
});
it('P10–12 jewelry allowance, exclusions and late charges', () => {
  const a = items(dress, dress, 'JEWELRY', 'JEWELRY', 'JEWELRY', 'JEWELRY', 'JEWELRY');
  a[2].borrowable = false;
  expect(price(a).jewelryRentalTotal).toBe(20000);
  const q = price(items(dress, 'JEWELRY', 'JEWELRY', 'JEWELRY'));
  expect(q.jewelryRentalTotal).toBe(20000);
  expect(eventQuote(q, ['1'], start, due, start, '2027-01-14', true).amount).toBe(10000);
});
it.each([
  [2, 2, 0, 200000],
  [2, 1, 0, 170000],
  [2, 1, 1, 200000],
  [0, 3, 1, 240000],
  [2, 2, 2, 300000],
])('P13 optimal combos %i %i %i', (s, b, h, total) => {
  const a = items(...Array(s).fill('SHOES'), ...Array(b).fill('BAG'), ...Array(h).fill('HAT'));
  expect(price(a).netRentalTotal).toBe(total);
  expect(price(a).combos).toEqual(price(a.reverse()).combos);
});
it('P13 a single exceptional combo can beat two cheaper discounts', () => {
  const policy = structuredClone(p);
  policy.combos[2].price = 10000;
  const q = quote(items('BAG', 'HAT', 'SHOES', 'SHOES'), 3, 'NONE', undefined, start, policy);
  expect(q.netRentalTotal).toBe(150000);
  expect(q.combos).toHaveLength(1);
});
it('P14–16 inclusive scheduled extra days independent of actual late days', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) expect(duration(start, addDays(start, n - 1))).toBe(n);
  for (const n of [4, 5, 6]) {
    const multi = price(items(dress, dress, dress), n);
    expect(multi.extraFee).toBe((n - 3) * 20000);
    expect(multi.lines.reduce((total, line) => total + line.extra, 0)).toBe(multi.extraFee);
    expect(multi.netRentalTotal).toBe(3 * dress + multi.extraFee);
    const q = price(items(dress), n);
    expect(q.netRentalTotal).toBe(dress + (n - 3) * 20000);
    expect(
      eventQuote(q, ['0'], start, addDays(start, n - 1), start, addDays(start, n), true).amount,
    ).toBe(20000);
  }
});
it('P17–19 exact VND and regional discount and deposit', () => {
  expect(percent(350005, 10)).toBe(35001);
  expect(
    allocate(1, [
      { id: 'b', weight: 1 },
      { id: 'a', weight: 1 },
    ]),
  ).toEqual({ a: 1, b: 0 });
  const a = items(350005, 350001, 350000);
  const q = quote(a, 2, 'TRIPLE', undefined, start, p, 'SOUTH');
  expect(q.discountTotal).toBe(105001);
  expect(q.lines.reduce((n, x) => n + x.net, 0)).toBe(q.netRentalTotal);
  expect(collateral('SOUTH', a, q)?.deposit).toBe(2700000);
  const other = items(dress, dress, dress, dress);
  expect(collateral('NORTH', other, price(other))?.deposit).toBe(3600000);
});
it('rejects overlapping, incomplete, inverted and negative bands', () => {
  for (const bad of [{ from: 2 }, { to: 4 }, { to: 0 }, { rate: -1 }, { to: null }]) {
    const c = structuredClone(defaults);
    Object.assign(c.late.bands[0], bad);
    expect(config.safeParse(c).success).toBe(false);
  }
});

it('charges makeup once and isolates per-dress first wear from discounts and deposits', () => {
  const fee = { item: '0', amount: 150000, note: 'Mẫu mới' };
  const run = (a: Item[], firstWear: (typeof fee)[] = [], days = 3) =>
    quote(a, days, 'NONE', undefined, '2027-01-01', p, 'LOCAL', { makeup: true, firstWear });
  const single = run([], [], 1);
  expect(single).toMatchObject({ issues: [], total: 349000, netRentalTotal: 0 });
  expect(collateral('LOCAL', [], single)).toEqual({ identity: false, deposit: 0 });
  expect(run(items('HAT')).makeupFee).toBe(349000);
  expect(run(items(dress), [fee])).toMatchObject({
    issues: [],
    total: 749000,
    makeupFee: 249000,
    firstWearFee: 150000,
  });
  expect(run(items(dress), [fee, fee]).issues.length).toBeGreaterThan(0);
  expect(run(items('HAT'), [fee]).issues.length).toBeGreaterThan(0);
  const a = items(dress, dress, dress);
  const q = quote(a, 3, 'TRIPLE', undefined, '2027-01-01', p, 'LOCAL', {
    makeup: true,
    firstWear: [fee],
  });
  expect(q.total).toBe(945000 + 399000);
  expect(collateral('LOCAL', a, q)?.deposit).toBe(500000);
});

it('limits dress pricing to approved wardrobe categories, including imported stock', () => {
  for (const category of ['Váy', 'Đầm/Váy', 'ĐẦM/VÁY']) {
    expect(rentalGroup({ category })).toBe('DRESS');
    expect(rentalGroup({ category, pricingType: 'OTHER' })).toBe('DRESS');
  }
  for (const category of ['Bà Ba', 'Bộ trang phục', 'Áo dài nữ', 'Sườn Xám', 'Set quần áo']) {
    expect(rentalGroup({ category, pricingType: 'DRESS' })).toBe('OTHER');
  }
  expect(rentalGroup({ category: 'Giày', pricingType: 'SHOES' })).toBe('SHOES');
});

it('keeps non-dress clothing at list price and adds optional first wear per garment', () => {
  const garment = { ...items('OTHER')[0], main: true, price: 90000 };
  const run = (amount: number, makeup = false) =>
    quote([garment], 1, 'NONE', undefined, '2027-01-01', p, 'LOCAL', {
      makeup,
      firstWear: amount ? [{ item: garment._id, amount, note: 'QA' }] : [],
    });
  expect(run(0)).toMatchObject({ issues: [], total: 90000 });
  expect(run(100000)).toMatchObject({ issues: [], total: 190000, netRentalTotal: 90000 });
  expect(run(150000, true)).toMatchObject({ issues: [], total: 589000, makeupFee: 349000 });
  expect(run(125000).total).toBe(215000);
  expect(price(items('OTHER')).issues.length).toBeGreaterThan(0);
});
