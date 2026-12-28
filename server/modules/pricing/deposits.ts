import { z } from 'zod';
import type { Database } from '../../db.js';
import type { ClientSession } from 'mongodb';
import type { Price } from '../../../shared/pricing/engine.js';
import { policy, type Product } from '../../../shared/rentals.js';
// Read-only approvals. A missing rule is not an authorization to take zero collateral.
const approval = z.object({
  deposit: z.number().int().nonnegative().max(1e12),
  identity: z.boolean(),
  version: z.string().min(1),
  approvedBy: z.string().min(1),
});
export async function collateral(
  db: Database,
  branchId: string,
  region: string,
  items: Product[],
  result: Price,
  session?: ClientSession,
) {
  const dresses = items.filter((x) => x.pricingType === 'DRESS');
  if (dresses.length === 1) {
    const d = result.lines.find((x) => x.type === 'DRESS')!;
    const standard = policy(dresses[0], region);
    if (
      standard &&
      (region !== 'LOCAL' ||
        (d.price !== null && (d.list < 300000 || d.price - result.discountTotal > 300000)))
    )
      return standard;
  }
  // Only match an explicit approval for this exact set of articles, prices and rental terms.
  const basis = {
    region,
    days: result.days,
    choice: result.choice,
    net: result.netRentalTotal,
    items: result.lines.map((x) => ({
      id: x.id,
      list: x.list,
      type: x.type,
      value: items.find((p) => p._id === x.id)!.value,
    })),
  };
  const row = await db.db
    .collection('rentalCollateralApprovals')
    .findOne({ branchId, basis, active: true }, { session });
  const parsed = approval.safeParse(row);
  return parsed.success ? parsed.data : null;
}
