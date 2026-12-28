import { z } from 'zod';
export const groups = {
  DRESS: 'Váy',
  SHOES: 'Giày',
  BAG: 'Túi',
  HAT: 'Nón',
  JEWELRY: 'Trang sức',
  OTHER: 'Cần kiểm tra',
};
export const group = z.enum(['DRESS', 'SHOES', 'BAG', 'HAT', 'JEWELRY', 'OTHER']);
export type Group = z.infer<typeof group>;
export function classify(category: string): Group {
  return group.options.find((k) => groups[k] === category) ?? 'OTHER';
}
export const policyV1 = {
  version: 'CHOUVIE-1',
  currency: 'VND',
  shortDay: 20000,
  single: 70000,
  pair: 100000,
  freeJewels: 2,
  jewel: 20000,
  percentage: 10,
  standardDays: 3,
  waiverDays: 5,
  firstRate: 20000,
  nextRate: 10000,
  firstDays: 3,
  accessoryLate: 5000,
};
export type Policy = typeof policyV1;
export type Item = {
  _id: string;
  pricingType?: Group;
  price: number;
  value: number;
  borrowable?: boolean;
};
export const selection = z.enum(['NONE', 'TRIPLE', 'COUPON']);
export type Choice = z.infer<typeof selection>;
export const code = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9_-]{1,40}$/);
export const couponInput = z
  .object({
    code,
    name: z.string().trim().min(1).max(100),
    type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT']),
    value: z.number().int().positive().max(1e12),
    active: z.boolean(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    note: z.string().max(500).default(''),
  })
  .refine(
    (c) => (c.type !== 'PERCENTAGE' || c.value <= 100) && (!c.from || !c.to || c.from <= c.to),
  );
export type Coupon = z.infer<typeof couponInput> & {
  _id: string;
  branchId: string;
  createdAt: string;
  createdBy: string;
  uses: number;
  revision: number;
};
export function vnd(n: number) {
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Số tiền không hợp lệ');
  return n;
}
export function sum(values: number[]) {
  return values.reduce((n, x) => vnd(n + vnd(x)), 0);
}
export function percent(base: number, rate: number) {
  const product = BigInt(vnd(base)) * BigInt(vnd(rate));
  return product % 100n === 0n ? Number(product / 100n) : null;
}
