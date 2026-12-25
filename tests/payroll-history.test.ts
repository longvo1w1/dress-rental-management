import { expect, it } from 'vitest';
import { checkedPayrollHistory } from "../server/modules/payroll/payroll-history";
it('stores sanitized snapshot history and rejects oversized documents before submission', () => {
  expect(
    checkedPayrollHistory({
      period: { version: 4, sourceFingerprint: 'abc' },
      entries: [{ basePay: 17000 }],
      password: 'excluded',
    }),
  ).toEqual({ period: { version: 4, sourceFingerprint: 'abc' }, entries: [{ basePay: 17000 }] });
  expect(() =>
    checkedPayrollHistory({ entries: [{ note: 'x'.repeat(8 * 1024 * 1024) }] }),
  ).toThrow();
});
