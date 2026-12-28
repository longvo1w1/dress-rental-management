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
import { pairs, dressPrice } from './duration.js';
export function quote(
  items: Item[],
  days: number,
  choice: Choice,
  coupon: Coupon | undefined,
  day: string,
  p: Policy,
) {
  const issues: string[] = [];
  const dresses = items.filter((x) => x.pricingType === 'DRESS');
  const accessories = items.filter((x) => ['SHOES', 'BAG', 'HAT'].includes(x.pricingType ?? ''));
  const jewels = items.filter((x) => x.pricingType === 'JEWELRY');
  const combos = pairs(accessories, p);
  if (combos.length > 1) issues.push('Chờ duyệt cộng dồn nhiều combo');
  if (!Number.isInteger(days) || days < 1 || days > p.standardDays)
    issues.push('Chưa có giá cho thời hạn này');
  if (!items.length || items.length > 100 || new Set(items.map((x) => x._id)).size !== items.length)
    issues.push('Kiểm tra danh sách sản phẩm');
  if (dresses.length && jewels.length > p.freeJewels) issues.push('Chờ duyệt hạn mức trang sức');
  const lines = items.map((x) => {
    const type = x.pricingType ?? 'OTHER',
      list = vnd(x.price);
    const combo = combos.find((c) => c.items.includes(x._id));
    const mode =
      type === 'JEWELRY'
        ? dresses.length
          ? 'BORROWED_WITH_DRESS'
          : 'STANDALONE_RENTAL'
        : undefined;
    let price: number | null = null;
    if (type === 'DRESS') price = dressPrice(list, days, p);
    else if (type === 'OTHER') issues.push('Chưa có nhóm giá được duyệt');
    else if (type === 'JEWELRY') {
      if (dresses.length && x.borrowable === false) issues.push('Trang sức không cho mượn kèm');
      else if (!dresses.length) price = p.jewel;
      else if (jewels.length <= p.freeJewels) price = 0;
    } else if (!combo) price = p.single;
    return {
      id: x._id,
      type,
      list,
      price,
      mode,
      comboId: combo?.id,
      single: accessories.includes(x) ? p.single : undefined,
      shortDiscount: type === 'DRESS' && price !== null ? list - price : 0,
    };
  });
  const dressRentalTotal = sum(lines.filter((x) => x.type === 'DRESS').map((x) => x.price ?? 0));
  const accessoryRentalTotal = sum([
    ...combos.map((x) => x.total),
    ...lines.filter((x) => x.single).map((x) => x.price ?? 0),
  ]);
  const jewelryRentalTotal = sum(lines.filter((x) => x.mode).map((x) => x.price ?? 0));
  const rentalSubtotal = sum([dressRentalTotal, accessoryRentalTotal, jewelryRentalTotal]);
  const tripleDressDiscountEligible = dresses.length === 3 && !accessories.length;
  const dressLateFeeWaiverEligible = dresses.length === 3;
  const triple = tripleDressDiscountEligible ? percent(dressRentalTotal, p.percentage) : 0;
  const valid =
    coupon &&
    couponInput.safeParse(coupon).success &&
    coupon.active &&
    (!coupon.from || coupon.from <= day) &&
    (!coupon.to || coupon.to >= day);
  const saving =
    valid && coupon
      ? coupon.type === 'PERCENTAGE'
        ? percent(rentalSubtotal, coupon.value)
        : Math.min(coupon.value, rentalSubtotal)
      : null;
  if (choice === 'COUPON' && !valid) issues.push('Mã không hợp lệ hoặc ngoài thời hạn');
  if (choice === 'TRIPLE' && !tripleDressDiscountEligible)
    issues.push('Không đủ điều kiện giảm 10%');
  const discount = choice === 'COUPON' ? saving : choice === 'TRIPLE' ? triple : 0;
  if (discount === null && !(choice === 'COUPON' && !valid))
    issues.push('Chờ duyệt cách làm tròn tiền');
  const discountTotal = discount ?? 0;
  return {
    policy: { ...p },
    days,
    lines,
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
    netRentalTotal: vnd(rentalSubtotal - discountTotal),
    coupon:
      choice === 'COUPON' && coupon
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
