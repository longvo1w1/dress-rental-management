import {
  type Policy,
  type Item,
  type Choice,
  type Coupon,
  sum,
  vnd,
  percent,
  couponInput,
} from './types.js';
import { allocate } from './allocation.js';
import { pairs, dressPrice, scaleCost } from './duration.js';
export function quote(
  items: Item[],
  days: number,
  choice: Choice,
  coupon: Coupon | undefined,
  day: string,
  p: Policy,
  region = 'LOCAL',
  services?: { makeup: boolean; firstWear: { item: string; amount: number; note: string }[] },
) {
  const issues: string[] = [];
  const dresses = items.filter((x) => x.pricingType === 'DRESS');
  const firstWear = services?.firstWear ?? [];
  if (
    new Set(firstWear.map((x) => x.item)).size !== firstWear.length ||
    firstWear.some(
      (x) =>
        !items.some(
          (d) =>
            d._id === x.item &&
            (d.pricingType === 'DRESS' || (d.main && d.pricingType === 'OTHER')),
        ) ||
        !Number.isSafeInteger(x.amount) ||
        x.amount <= 0 ||
        x.amount > 1e9,
    )
  )
    issues.push('Kiểm tra phụ thu nước đầu của từng trang phục');
  const firstWearFee = issues.length ? 0 : sum(firstWear.map((x) => x.amount));
  const makeupFee = services?.makeup ? (dresses.length ? p.makeupDress : p.makeupSingle) : 0;
  if (!items.length && makeupFee && (region !== 'LOCAL' || days !== 1))
    issues.push('Makeup lẻ cần chọn một ngày tại cửa hàng');
  const accessories = items.filter((x) => ['SHOES', 'BAG', 'HAT'].includes(x.pricingType ?? ''));
  const jewels = items.filter((x) => x.pricingType === 'JEWELRY');
  const combos = pairs(accessories, p);
  const extraDays = Math.max(0, days - p.standardDays);
  const extraFee =
    Number.isInteger(extraDays) && extraDays <= 365 && p.allowLong
      ? scaleCost(extraDays, p.extra) *
        (p.extra.perItem ? dresses.length : Number(!!dresses.length))
      : 0;
  const free = new Set(
    jewels
      .filter((x) => x.borrowable !== false)
      .map((x) => x._id)
      .sort()
      .slice(0, p.lend ? dresses.length * p.freeJewels : 0),
  );
  const single = (x: Item) => p.prices[x.pricingType as keyof typeof p.prices];
  const shares = Object.assign(
    {} as Record<string, number>,
    ...combos.map((c) =>
      allocate(
        c.total,
        c.items.map((id) => ({ id, weight: single(accessories.find((x) => x._id === id)!) })),
      ),
    ),
  );

  if (!Number.isInteger(days) || days < 1 || days > 365 || (!p.allowLong && days > p.standardDays))
    issues.push('Chưa có giá cho thời hạn này');
  if (
    (!items.length && !makeupFee) ||
    items.length > 100 ||
    new Set(items.map((x) => x._id)).size !== items.length
  )
    issues.push('Kiểm tra danh sách sản phẩm');
  const lines = items.map((x) => {
    const type = x.pricingType ?? 'OTHER',
      list = vnd(x.price);
    const combo = combos.find((c) => c.items.includes(x._id));
    const mode =
      type === 'JEWELRY'
        ? free.has(x._id)
          ? 'BORROWED_WITH_DRESS'
          : 'STANDALONE_RENTAL'
        : undefined;
    let price: number | null = null;
    if (type === 'DRESS') price = dressPrice(list, days, p);
    else if (type === 'OTHER' && x.main) price = list;
    else if (type === 'OTHER') issues.push('Chưa có nhóm giá được duyệt');
    else if (type === 'JEWELRY') price = free.has(x._id) ? 0 : dresses.length ? p.excess : p.jewel;
    else price = combo ? shares[x._id] : single(x);
    return {
      id: x._id,
      type,
      list,
      price,
      mode,
      comboId: combo?.id,
      single: accessories.includes(x) ? single(x) : undefined,
      shortDiscount: type === 'DRESS' && price !== null ? Math.max(0, list - price) : 0,
    };
  });
  const dressRentalTotal = sum(lines.filter((x) => x.type === 'DRESS').map((x) => x.price ?? 0));
  const accessoryRentalTotal = sum(
    lines.filter((x) => x.single !== undefined).map((x) => x.price ?? 0),
  );
  const jewelryRentalTotal = sum(lines.filter((x) => x.mode).map((x) => x.price ?? 0));
  const rentalSubtotal = sum(lines.map((line) => line.price ?? 0));
  const tripleDressDiscountEligible =
    p.discount &&
    (p.exact ? dresses.length === p.quantity : dresses.length >= p.quantity) &&
    !lines.some((x) => x.type !== 'OTHER' && p.excluded.includes(x.type)) &&
    (!p.from || day >= p.from) &&
    (!p.to || day <= p.to);
  const dressLateFeeWaiverEligible =
    p.waive &&
    dresses.length >= p.minimum &&
    (p.allowAccessories || items.length === dresses.length) &&
    (p.allowCoupon || !['BOTH', 'COUPON'].includes(choice));
  const discountBasis =
    region !== 'LOCAL' && dresses.length === 3
      ? sum(dresses.map((x) => x.price))
      : dressRentalTotal;
  const triple = tripleDressDiscountEligible
    ? Math.min(dressRentalTotal, percent(discountBasis, p.percentage))
    : 0;
  const valid =
    coupon &&
    couponInput.safeParse(coupon).success &&
    coupon.active &&
    (!coupon.from || coupon.from <= day) &&
    (!coupon.to || coupon.to >= day);
  const couponBase = rentalSubtotal - (choice === 'BOTH' ? triple : 0);
  const saving =
    valid && coupon && items.length > 0
      ? coupon.type === 'PERCENTAGE'
        ? percent(couponBase, coupon.value)
        : Math.min(coupon.value, couponBase)
      : null;
  const useCoupon = choice === 'COUPON' || choice === 'BOTH';
  if (useCoupon && (!valid || !items.length)) issues.push('Mã không hợp lệ hoặc ngoài thời hạn');
  if (choice === 'BOTH' && !p.stack) issues.push('Không cộng dồn ưu đãi');
  const promo = choice === 'TRIPLE' || choice === 'BOTH';
  if (promo && !tripleDressDiscountEligible) issues.push('Không đủ điều kiện ưu đãi nhiều váy');
  const promotionDiscount = promo ? triple : 0,
    couponDiscount = useCoupon ? (saving ?? 0) : 0;
  const discountTotal = promotionDiscount + couponDiscount;
  const discounts = allocate(
    discountTotal,
    lines.map((x) => ({ id: x.id, weight: x.price ?? 0 })),
  );
  const extra = allocate(
    extraFee,
    lines
      .filter((x) => x.type === 'DRESS')
      .map((x) => ({ id: x.id, weight: dressRentalTotal ? (x.price ?? 0) : 1 })),
  );
  const netRentalTotal = vnd(rentalSubtotal - discountTotal + extraFee);
  return {
    makeupFee,
    firstWearFee,
    firstWear,
    total: sum([netRentalTotal, makeupFee, firstWearFee]),
    policy: structuredClone(p),
    discountBasis,
    extraDays,
    extraFee,
    promotionDiscount,
    couponDiscount,
    days,
    lines: lines.map((x) => ({
      ...x,
      discount: discounts[x.id],
      extra: extra[x.id] ?? 0,
      net: vnd((x.price ?? 0) - discounts[x.id] + (extra[x.id] ?? 0)),
    })),
    combos,
    dressRentalTotal,
    accessoryRentalTotal,
    jewelryRentalTotal,
    rentalSubtotal,
    choice,
    tripleDressDiscountEligible,
    dressLateFeeWaiverEligible,
    triple,
    saving,
    discountTotal,
    netRentalTotal,
    coupon:
      useCoupon && coupon
        ? {
            id: coupon._id,
            code: coupon.code,
            name: coupon.name,
            type: coupon.type,
            value: coupon.value,
            revision: coupon.revision,
          }
        : undefined,
    issues: [...new Set(issues)],
  };
}
export type Price = ReturnType<typeof quote>;
