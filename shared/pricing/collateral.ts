import { sum } from './types.js';
import type { Price } from './engine.js';
import type { Item } from './types.js';
export function collateral(region: string, items: Item[], price: Price) {
  const p = price.policy,
    dresses = items.filter((x) => x.pricingType === 'DRESS');
  if (!items.length && price.makeupFee) return {deposit:0,identity:false};
  if (!dresses.length) return { deposit: 0, identity: p.accessoryId };
  if (region !== 'LOCAL') {
    if (p.shippingDeposit === 'VALUE')
      return { deposit: sum(dresses.map((x) => x.value)), identity: false };
  }
  const qualifying = dresses.filter((x) => {
    const basis = p.basis === 'LIST' ? x.price : price.lines.find((l) => l.id === x._id)!.net;
    return p.inclusive ? basis >= p.threshold : basis > p.threshold;
  });
  return {
    deposit:
      p.depositEnabled && qualifying.length ? p.deposit * (p.byItem ? qualifying.length : 1) : 0,
    identity: !qualifying.length && p.lowId,
  };
}
