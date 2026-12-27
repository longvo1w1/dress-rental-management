import { z } from 'zod';
import { Temporal } from '@js-temporal/polyfill';
export const garments = ['Váy', 'Áo', 'Quần', 'Chân váy', 'Áo dài', 'Vest', 'Bộ trang phục'] as const;
export const categories = [...garments, 'Giày', 'Túi', 'Phụ kiện'] as const;
export const conditions = ['Sẵn sàng', 'Bẩn', 'Hư hỏng', 'Thiếu'] as const;
export const date = z.iso.date(),
  money = z.number().int().positive().max(1000000000000),
  note = z.string().trim().max(1000).default(''),
  method = z.enum(['CASH', 'TRANSFER']);
export const product = z.object({
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(150),
  category: z.enum(categories),
  price: money,
  value: money,
  size: note,
  color: note,
  note,
  condition: z.enum(conditions),
});
export type Product = z.infer<typeof product> & { _id: string; branchId: string; images: string[] };
export const reservation = z.object({
  id: z.uuid(),
  items: z.array(z.uuid()).min(1).max(100),
  region: z.enum(['LOCAL', 'SOUTH', 'CENTRAL', 'NORTH']),
  wear: date,
  start: date,
  due: date,
  channel: z.enum(['Online', 'Tại cửa hàng']),
  fullName: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  address: note.optional(),
  shippingNote: note.optional(),
  alteration: note,
  wash: note,
  method,
});
export function isGarment(p: Product) {
  return garments.some((category) => category === p.category);
}
function normalize(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
}
export function matchesProduct(p: Product, query: string, category: string, size: string) {
  if (category && p.category !== category) return false;
  if (size && normalize(p.size) !== normalize(size)) return false;
  const text = normalize([p.code, p.name, p.category, p.color, p.size].join(' '));
  return normalize(query).split(/\s+/).every((word) => text.includes(word));
}
export const shift = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString();
export const today = () => Temporal.Now.plainDateISO('Asia/Ho_Chi_Minh').toString();
export function dispatch(wear: string, region: string) {
  return shift(wear, -({ SOUTH: 2, CENTRAL: 3, NORTH: 4 }[region] ?? 0));
}
export function policy(p: Product, region: string) {
  if (p.price === 300000) return null;
  return {
    deposit: region !== 'LOCAL' ? p.value : p.price > 300000 ? 500000 : 0,
    identity: p.price < 300000 && region === 'LOCAL',
  };
}
export type Rental = Omit<z.infer<typeof reservation>, 'id'> & {
  _id: string;
  branchId: string;
  customerId: string;
  lines: Product[];
  prepared: boolean;
  amount: number;
  deposit: number;
  identity: boolean;
  state: 'reserved' | 'out' | 'returned' | 'closed';
  results?: Record<string, string>;
  handover?: string;
  inspection?: string;
};
export type Movement = {
  _id: string;
  branchId: string;
  order?: string;
  kind: 'rent' | 'deposit' | 'refund' | 'income' | 'expense';
  amount: number;
  method: string;
  day: string;
  note?: string;
};
export const displayDate = (v: string) => v.split('-').reverse().join('/');
export const cash = (n: number) => n.toLocaleString('vi-VN') + 'đ';
