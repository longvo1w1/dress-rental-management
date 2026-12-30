import { z } from 'zod';
import type { Rental } from './rentals.js';
import { customerPhone } from './business.js';

const day = z.union([z.iso.date(), z.literal('')]);
export const reviewInput = z.strictObject({
  revision: z.number().int().nonnegative(),
  customerId: z.string().max(100),
  fullName: z.string().trim().max(200),
  phone: customerPhone,
  start: day,
  wear: day,
  due: day,
  returned: day,
  channel: z.enum(['Chưa ghi', 'Online', 'Tại cửa hàng']),
  region: z.enum(['UNKNOWN', 'LOCAL', 'SOUTH', 'CENTRAL', 'NORTH']),
  address: z.string().trim().max(500),
  items: z
    .array(z.uuid())
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length),
  bill: z.number().int().min(0).max(1e12).nullable(),
  paid: z.enum(['unknown', 'paid', 'partial', 'unpaid']),
  collateral: z.string().trim().max(200),
  delivery: z.enum(['unknown', 'waiting', 'out', 'returned']),
  note: z.string().trim().max(1000),
  finish: z.boolean(),
});
export type ReviewInput = z.infer<typeof reviewInput>;
export function needsReview(o: Rental) {
  return !!o.excel && !o.reviewEdit?.finish && (o.state === 'review' || !!o.excel.review?.length);
}
export function reviewDefaults(o: Rental): ReviewInput {
  return (
    o.reviewEdit ?? {
      revision: 0,
      customerId: o.customerId || '',
      fullName: o.fullName === 'Chưa xác định khách' ? '' : o.fullName,
      phone: o.phone || '',
      start: o.start,
      wear: o.wear,
      due: o.due,
      returned: '',
      channel: o.channel,
      region: o.region,
      address: o.address ?? '',
      items: o.items,
      bill: o.excel?.missingTotal ? null : o.amount,
      paid: o.excel?.paid === 'ĐỦ' ? 'paid' : 'unknown',
      collateral: o.excel?.deposit === '/' ? '' : (o.excel?.deposit ?? ''),
      delivery:
        o.state === 'closed' || o.state === 'returned'
          ? 'returned'
          : o.state === 'out'
            ? 'out'
            : 'unknown',
      note: '',
      finish: false,
    }
  );
}
