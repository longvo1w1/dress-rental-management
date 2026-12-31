import { expect, it } from 'vitest';
import { duration, pickupBasis } from '../shared/pricing/duration';
import { quote } from '../shared/pricing/engine';
import { policyV1 } from '../shared/pricing/config';
import { collateral } from '../shared/pricing/collateral';
import { excelIdentity, reviewIssues, type ReviewInput } from '../shared/rental-review';
import { readJson } from '../web/infrastructure/api';
import { eventQuote } from '../shared/pricing/settlement';
const make = (price = 250000, id = 'a') => ({
  _id: id,
  price,
  value: 1200000,
  pricingType: 'DRESS' as const,
});
const calc = (days: number, p = 250000) =>
  quote([make(p)], days, 'NONE', undefined, '2026-12-31', policyV1, 'LOCAL');
it.each([
  [1, 210000],
  [2, 230000],
  [3, 250000],
])('250k for %d days', (days, n) => expect(calc(days).total).toBe(n));
it('TC04-07 month/year and triple', () => {
  for (const start of ['2026-11-30', '2026-12-31'])
    expect(calc(duration(start, start.endsWith('30') ? '2026-12-01' : '2027-01-01')).total).toBe(
      230000,
    );
  expect(
    quote(
      ['a', 'b', 'c'].map((k) => make(250000, k)),
      2,
      'TRIPLE',
      undefined,
      '2026-12-31',
      policyV1,
      'LOCAL',
    ).total,
  ).toBe(621000);
});
it.each([299000, 300000, 301000])('TC27 threshold %d', (p) => {
  expect(collateral('LOCAL', [make(p)], calc(1, p))).toEqual({
    deposit: p >= 300000 ? 500000 : 0,
    identity: p < 300000,
  });
});
it('TC16-20 Saigon cutoff inclusive only for opted-in pickup', () => {
  const day = '2026-12-31',
    due = '2027-01-01';
  for (const [time, n] of [
    ['12:59:59', 20000],
    ['13:00:00', 0],
  ] as const) {
    const start = pickupBasis(day, due, '20:00', day + 'T' + time + 'Z');
    expect(eventQuote(calc(1), ['a'], start, due, day, undefined, true).amount).toBe(n);
  }
  expect(eventQuote(calc(1), ['a'], due, due, day, undefined, true).amount).toBe(20000);
});
it.each([20000, 40000, 60000, 70000])('TC29-32 fee %d', (fee) => {
  const n = [20000, 40000, 60000, 70000].indexOf(fee) + 2;
  expect(
    eventQuote(calc(1), ['a'], '2027-01-01', '2027-01-01', '2027-01-01', '2027-01-0' + n, true)
      .amount,
  ).toBe(fee);
});
it('TC45 upstream HTML is never success', async () => {
  for (const status of [200, 503])
    await expect(readJson(new Response('<!DOCTYPE html>', { status }))).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
      status,
    });
});
it('TC46-51 review validation and original evidence', () => {
  expect(
    reviewIssues({
      start: '2026-12-31',
      due: '2027-01-02',
      delivery: 'waiting',
      fullName: 'QA',
      phone: '0900000111',
      bill: 1,
      items: ['a'],
      paid: 'paid',
      collateral: 'Ảnh',
    } as ReviewInput),
  ).toBe('');
  for (const x of ['Ảnh', 'ảnh', 'Ảnh CCCD', 'CCCD', 'CCCD 2 mặt'])
    expect(excelIdentity(x)).toBe(true);
  expect(excelIdentity('500 CK')).toBe(false);
});
