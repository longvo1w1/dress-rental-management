import { group } from './pricing/types.js';
import { z } from 'zod';
import { Temporal } from '@js-temporal/polyfill';
export const garments = [
  'Váy',
  'Áo',
  'Quần',
  'Chân váy',
  'Áo dài',
  'Vest',
  'Bộ trang phục',
] as const;
export const categories = [
  ...garments,
  'Giày',
  'Túi',
  'Nón',
  'Trang sức',
  'Phụ kiện',
  'Khác',
] as const;
export const inspectionResults = ['Sẵn sàng', 'Bẩn', 'Hư hỏng', 'Thiếu'] as const;
export const conditions = [
  ...inspectionResults,
  'Chờ giặt',
  'Đang giặt',
  'Chờ sửa',
  'Đang sửa',
  'Thất lạc',
  'Ngừng cho thuê',
] as const;
export type Category = { _id: string; name: string; main: boolean; active: boolean };
export const defaultCategories: Category[] = categories.map((name) => ({
  _id: name,
  name,
  main: garments.some((g) => g === name),
  active: true,
}));
export type Work = {
  id: string;
  item: string;
  label: string;
  startedBy?: string;
  startedAt?: string;
  doneBy?: string;
  doneAt?: string;
};
export const pendingDamage = (o: Rental) =>
  !o.resolution && Object.values(o.results ?? {}).some((v) => ['Hư hỏng', 'Thiếu'].includes(v));

export const date = z.iso.date(),
  money = z.number().int().positive().max(1000000000000),
  note = z.string().trim().max(1000).default(''),
  method = z.enum(['CASH', 'TRANSFER']);
export const product = z.object({
  code: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(150),
  category: z.string().trim().min(1).max(70),
  location: note.optional(),
  cost: z.number().int().nonnegative().max(1000000000000).optional(),
  pricingType: group.optional(),
  borrowable: z.boolean().optional(),
  price: money,
  value: money,
  size: note,
  color: note,
  note,
  condition: z.enum(conditions),
});
export type Product = z.infer<typeof product> & {
  _id: string;
  branchId: string;
  images: string[];
  modelImages?: string[];
  modelId?: string;
  main?: boolean;
  history?: { at: string; condition: string; by: string }[];
};
export const bookingServices = z.strictObject({
  makeup: z.boolean(),
  firstWear: z
    .array(
      z.strictObject({
        item: z.uuid(),
        amount: z.number().int().positive().max(1e9),
        note,
      }),
    )
    .max(100),
});
export const reservation = z.object({
  useIdInstead: z.boolean().optional(),
  evening: z.boolean().optional(),
  pickupTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  services: bookingServices.optional(),
  id: z.uuid(),
  items: z.array(z.uuid()).max(100),
  region: z.enum(['LOCAL', 'SOUTH', 'CENTRAL', 'NORTH']),
  wear: date,
  start: date,
  due: date,
  channel: z.enum(['Online', 'Tại cửa hàng']),
  fullName: z.string().trim().min(1),
  phone: z.string().trim().min(1),
  address: note.optional(),
  shippingNote: note.optional(),
  carrier: note.optional(),
  trackingCode: note.optional(),
  shippingFee: z.number().int().min(0).max(1e9).optional(),
  receive: date.optional(),
  alterBy: z.union([date, z.literal('')]).optional(),
  alterOwner: note.optional(),
  alteration: note,
  wash: note,
  method,
});
export const createReservation = reservation
  .refine((a) => a.items.length > 0 || a.services?.makeup, 'Chọn sản phẩm hoặc Makeup')
  .refine((order) => order.channel !== 'Online' || !!order.address, {
    path: ['address'],
    message: 'Đơn online cần địa chỉ nhận hàng',
  });
export function isGarment(p: Product) {
  return (
    p.main ??
    [
      ...garments,
      'Đầm/Váy',
      'Bà Ba',
      'Sườn Xám',
      'Set quần áo',
      'Áo dài nữ',
      'Áo dài nam',
      'Áo khoác',
    ].includes(p.category)
  );
}
function normalize(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}
export function matchesProduct(p: Product, query: string, category: string, size: string) {
  if (category && p.category !== category) return false;
  if (size && normalize(p.size) !== normalize(size)) return false;
  const text = normalize([p.code, p.name, p.category, p.color, p.size].join(' '));
  return normalize(query)
    .split(/\s+/)
    .every((word) => text.includes(word));
}
export const shift = (date: string, days: number) =>
  Temporal.PlainDate.from(date).add({ days }).toString();
export const today = () => Temporal.Now.plainDateISO('Asia/Ho_Chi_Minh').toString();
export function dispatch(
  wear: string,
  region: string,
  lead: import('./pricing/config.js').Config['lead'],
) {
  return shift(wear, -(lead[region as keyof typeof lead] ?? 0));
}
export type Rental = Omit<z.infer<typeof reservation>, 'id' | 'channel' | 'region'> & {
  channel: z.infer<typeof reservation>['channel'] | 'Chưa ghi';
  region: z.infer<typeof reservation>['region'] | 'UNKNOWN';
  _id: string;
  branchId: string;
  reconciliation?: {
    by: string;
    at: string;
    reason: string;
    amount: number;
    items: string[];
    issues: string[];
  }[];
  pendingFees?: string[];
  tracking?: Record<string, import('./pricing/settlement.js').Tracking>;
  feePaid?: number;
  pricing?: import('./pricing/engine.js').Price & {
    token: string;
    confirmedAt: string;
    confirmedBy: string;
  };
  reviewEdit?: import('./rental-review.js').ReviewInput & { by: string; at: string };
  scheduleHistory?: {
    at: string;
    by: string;
    start: string;
    receive: string;
    wear: string;
    due: string;
    amount: number;
    token: string;
  }[];
  customerId: string;
  excel?: {
    key: string;
    batch: string;
    sheet: string;
    row: number;
    deposit: string;
    extra: string;
    paid: string;
    review?: string[];
    originalStatus?: string;
    rawTotal?: string;
    missingTotal?: boolean;
    originalDates?: string[];
    main?: string;
  };
  lines: Product[];
  work?: Work[];
  resolution?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  deliveredBy?: string;
  deliveredAt?: string;
  receivedBy?: string;
  receivedAt?: string;
  prepared: boolean;
  amount: number;
  depositReceipt?: {
    by: string;
    userId: string;
    at: string;
    method: z.infer<typeof method>;
    amount: number;
    note: string;
  };
  activity?: {
    userId: string;
    employeeCode: string;
    username: string;
    by: string;
    at: string;
    action: string;
    before?: Record<string, unknown>;
    after: Record<string, unknown>;
    reason?: string;
  }[];
  deposit: number;
  identity: boolean;
  state: 'reserved' | 'out' | 'returned' | 'closed' | 'review';
  results?: Record<string, string>;
  handover?: string;
  inspection?: string;
};
export type Movement = {
  _id: string;
  branchId: string;
  order?: string;
  makeupFee?: number;
  firstWearFee?: number;
  rentalId?: string;
  adjustments?: { item: string; amount: number }[];
  actor?: string;
  fees?: { item: string; kind: import('./pricing/settlement.js').FeeKind; amount: number }[];
  kind: 'surcharge' | 'rent' | 'deposit' | 'refund' | 'income' | 'expense';
  amount: number;
  method: string;
  day: string;
  note?: string;
};
export const needsAlteration = (o: Rental) =>
  !!o.alteration &&
  o.state === 'reserved' &&
  !o.prepared &&
  (!o.work || o.work.some((t) => t.label.startsWith('Sửa:') && !t.doneAt));
export const displayDate = (v: string) => v.split('-').reverse().join('/');
export const cash = (n: number) => n.toLocaleString('vi-VN') + 'đ';
