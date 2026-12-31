import { z } from 'zod';
const amount = z.number().int().min(0).max(1e9),
  count = z.number().int().min(1).max(100),
  flag = z.boolean();
export const accessories = ['SHOES', 'BAG', 'HAT'] as const;
const accessory = z.enum(accessories);
const groups = z.array(z.enum(['DRESS', ...accessories, 'JEWELRY'])).max(5);
const band = z.object({
  from: z.number().int().min(1).max(3650),
  to: z.number().int().min(1).max(3650).nullable(),
  rate: amount,
});
const scale = z
  .object({ enabled: flag, perItem: flag, bands: z.array(band).min(1).max(30) })
  .refine(
    ({ bands }) =>
      bands.every(
        (b, i) =>
          (i ? bands[i - 1].to === b.from - 1 : b.from === 1) &&
          (i === bands.length - 1 ? b.to === null : b.to !== null && b.to >= b.from),
      ),
    'Bậc phí phải liên tiếp từ ngày 1 và chỉ bậc cuối không giới hạn',
  );
export type Scale = z.infer<typeof scale>;
const offset = z.number().int().min(0).max(60);
export const config = z
  .strictObject({
    makeupSingle: amount.positive().default(349000),
    makeupDress: amount.positive().default(249000),
    firstWearA: amount.positive().default(100000),
    firstWearB: amount.positive().default(150000),
    standardDays: count,
    allowLong: flag,
    adjustments: z
      .array(z.object({ days: count, delta: z.number().int().min(-1e9).max(1e9) }))
      .max(100),
    substituteId: flag.default(false),
    groupLate: z.partialRecord(accessory, scale).default({}),
    collectAtBooking: flag.default(true),
    eveningEnabled: flag.default(true),
    eveningTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default('20:00'),
    depositEnabled: flag,
    threshold: amount,
    deposit: amount,
    inclusive: flag,
    byItem: flag,
    basis: z.enum(['LIST', 'NET']),
    lowId: flag,
    accessoryId: flag,
    early: scale,
    late: scale,
    extra: scale,
    accessory: scale,
    jewelry: scale,
    discount: flag,
    quantity: count,
    exact: flag,
    percentage: z.number().int().min(1).max(100),
    excluded: groups,
    stack: flag,
    from: z.union([z.literal(''), z.iso.date()]),
    to: z.union([z.literal(''), z.iso.date()]),
    waive: flag,
    minimum: count,
    waiverDays: count,
    actual: flag,
    waiverGroups: groups,
    allowAccessories: flag,
    allowCoupon: flag,
    prices: z.object({ SHOES: amount, BAG: amount, HAT: amount }),
    multiple: flag,
    combos: z.array(z.object({ a: accessory, b: accessory, price: amount, enabled: flag })).max(3),
    lend: flag,
    freeJewels: z.number().int().min(0).max(100),
    jewel: amount,
    excess: amount,
    chargeBorrowed: flag,
    lead: z.object({ SOUTH: offset, CENTRAL: offset, NORTH: offset }),
    addressRequired: flag,
    carrierRequired: flag,
    trackingRequired: flag,
    shippingDeposit: z.enum(['VALUE', 'STANDARD']),
  })
  .superRefine((p, ctx) => {
    const error = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });
    if (
      new Set(p.adjustments.map((x) => x.days)).size !== p.adjustments.length ||
      p.adjustments.some((x) => x.days > p.standardDays)
    )
      error('adjustments', 'Không lặp mốc hoặc vượt thời hạn tiêu chuẩn');
    if (p.to && p.from > p.to) error('from', 'Ngày kết thúc phải sau ngày bắt đầu');
    if (
      p.combos.some((x) => x.a === x.b) ||
      new Set(p.combos.map((x) => [x.a, x.b].sort().join())).size !== p.combos.length
    )
      error('combos', 'Chọn hai nhóm khác nhau, không lặp cặp');
    if (p.depositEnabled && !p.deposit) error('deposit', 'Nhập số tiền cọc lớn hơn 0');
  });
export type Config = z.infer<typeof config>;
export type Policy = Config & { id: string; version: string; currency: 'VND' };
const dress = (perItem = false) => ({
  enabled: true,
  perItem,
  bands: [
    { from: 1, to: 3, rate: 20000 },
    { from: 4, to: null, rate: 10000 },
  ],
});
const small = () => ({ enabled: true, perItem: true, bands: [{ from: 1, to: null, rate: 5000 }] });
export const defaults: Config = config.parse({
  standardDays: 3,
  allowLong: true,
  adjustments: [
    { days: 1, delta: -40000 },
    { days: 2, delta: -20000 },
    { days: 3, delta: 0 },
  ],
  depositEnabled: true,
  threshold: 300000,
  deposit: 500000,
  inclusive: true,
  byItem: false,
  basis: 'LIST',
  lowId: true,
  accessoryId: true,
  early: dress(),
  late: dress(),
  extra: dress(),
  accessory: small(),
  jewelry: small(),
  discount: true,
  quantity: 3,
  exact: true,
  percentage: 10,
  excluded: [...accessories],
  stack: false,
  from: '',
  to: '',
  waive: true,
  minimum: 3,
  waiverDays: 5,
  actual: true,
  waiverGroups: ['DRESS'],
  allowAccessories: true,
  allowCoupon: true,
  prices: { SHOES: 70000, BAG: 70000, HAT: 70000 },
  multiple: true,
  combos: [
    ['SHOES', 'BAG'],
    ['SHOES', 'HAT'],
    ['BAG', 'HAT'],
  ].map(([a, b]) => ({ a, b, price: 100000, enabled: true })),
  lend: true,
  freeJewels: 2,
  jewel: 20000,
  excess: 20000,
  chargeBorrowed: true,
  lead: { SOUTH: 2, CENTRAL: 3, NORTH: 4 },
  addressRequired: false,
  carrierRequired: false,
  trackingRequired: false,
  shippingDeposit: 'VALUE',
});
export const policyV1: Policy = { ...defaults, id: 'default', version: '1.0', currency: 'VND' };
export type Revision = {
  _id: string;
  branchId: string;
  version: string;
  config: Config;
  createdAt: string;
  createdBy: string;
  note: string;
  base: string;
  supersededBy?: string;
  source?: string;
  effectiveAt?: string;
  publishedBy?: string;
  publishedAt?: string;
  requestId?: string;
  status?: 'DRAFT' | 'ACTIVE' | 'SCHEDULED' | 'ARCHIVED';
};
export const asPolicy = (r: Revision): Policy => ({
  ...config.parse(r.config),
  id: r._id,
  version: r.version,
  currency: 'VND',
});
