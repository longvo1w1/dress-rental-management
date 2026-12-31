import { useResource } from '../../shared/ui/components';
import { useAuth } from '../../app/providers/AuthProvider';
import { type Product } from '../../../shared/rentals';
import { rentalGroup } from '../../../shared/pricing/types';
import { useState } from 'react';
import { cash, today, shift, displayDate } from '../../../shared/rentals';
import { type Config } from '../../../shared/pricing/config';
import { groups, type Choice } from '../../../shared/pricing/types';
import { duration } from '../../../shared/pricing/duration';
import { useQuote, type Offer } from '../rentals/Pricing';
import { Num } from './Controls';
type Result = {
  price: Offer;
  rule: Offer['rule'];
  start: string;
  issues: string[];
  early: number | null;
  late: number | null;
  total: number | null;
  atPickup: number | null;
  shippingFee: number;
};
export function Simulator({ c }: { c: Config }) {
  const auth = useAuth();
  const catalog = useResource<Product[]>('/wardrobe', auth.user?.activeBranch);
  const [evening, setEvening] = useState(false);
  const [prices, P] = useState([350000, 350000, 350000]),
    [a, A] = useState({ SHOES: 0, BAG: 0, HAT: 0, JEWELRY: 0 }),
    [start, S] = useState(today()),
    [due, D] = useState(shift(today(), 2)),
    [early, E] = useState(0),
    [late, L] = useState(0),
    [code, C] = useState(''),
    [choice, B] = useState<Choice>('TRIPLE'),
    [region, R] = useState('LOCAL'),
    [shippingFee, F] = useState(0),
    [value, V] = useState(1000000);
  const [makeup, setMakeup] = useState(false),
    [fees, setFees] = useState<number[]>([]);
  const keys = Object.keys(a) as (keyof typeof a)[];
  const items = [
    ...prices.map((price) => ({ pricingType: 'DRESS', price, value })),
    ...keys.flatMap((k) =>
      Array.from({ length: a[k] }, () => ({ pricingType: k, price: 0, value: 0 })),
    ),
  ];
  const valid = start && due && due >= start && (items.length > 0 || makeup) && items.length <= 100;
  const q = useQuote<{ before: Result; after: Result; difference: number | null }>(
    valid ? '/pricing-policies/simulate' : '',
    {
      config: c,
      items,
      start,
      due,
      evening: evening && region === 'LOCAL',
      early,
      late,
      region,
      makeup,
      firstWear: prices.map((_, i) => fees[i] ?? 0),
      choice: !items.length ? 'NONE' : choice,
      code: code.trim() || undefined,
      shippingFee,
    },
  );
  return (
    <>
      <label>
        Thử với váy trong kho
        <select
          value=""
          onChange={(e) => {
            const row = catalog.data?.find((x) => x._id === e.target.value);
            if (row) {
              P([row.price]);
              V(row.value);
              B('NONE');
              setFees([]);
              A({ SHOES: 0, BAG: 0, HAT: 0, JEWELRY: 0 });
            }
          }}
        >
          <option value="">Chọn váy để điền giá và giá trị</option>
          {catalog.data
            ?.filter((x) => rentalGroup(x) === 'DRESS')
            .map((x) => (
              <option key={x._id} value={x._id}>
                {x.code} · {x.name}
              </option>
            ))}
        </select>
      </label>
      {region === 'LOCAL' && (
        <label>
          <input
            type="checkbox"
            checked={evening}
            onChange={(e) => {
              setEvening(e.target.checked);
              E(e.target.checked ? 1 : 0);
            }}
          />{' '}
          Lấy tối hôm trước lúc {c.eveningTime}
        </label>
      )}
      <div className="rp-grid">
        <Num
          label="Số váy"
          n={prices.length}
          set={(n) => P(Array.from({ length: Math.min(n, 100) }, (_, i) => prices[i] ?? 350000))}
        />
        <label>
          <input type="checkbox" checked={makeup} onChange={(e) => setMakeup(e.target.checked)} />{' '}
          Makeup
        </label>
        {prices.map((_, i) => (
          <Num
            key={'fee' + i}
            label={'Nước đầu váy ' + (i + 1) + ' (đ)'}
            money
            n={fees[i] ?? 0}
            set={(n) => setFees(prices.map((_, j) => (j === i ? n : (fees[j] ?? 0))))}
          />
        ))}
        {prices.map((price, i) => (
          <Num
            key={i}
            label={'Váy ' + (i + 1) + ' (đ)'}
            n={price}
            money
            set={(v) => P(prices.map((x, j) => (i === j ? v : x)))}
          />
        ))}
        <label>
          Ngày nhận
          <input type="date" value={start} onChange={(e) => S(e.target.value)} />
        </label>
        <label>
          Hẹn trả
          <input type="date" value={due} onChange={(e) => D(e.target.value)} />
        </label>
        <Num
          label="Số ngày thuê"
          n={valid ? duration(start, due) : 0}
          set={(n) => start && n > 0 && n <= 365 && D(shift(start, n - 1))}
        />
        <label>
          Khu vực
          <select value={region} onChange={(e) => R(e.target.value)}>
            <option value="LOCAL">Tại cửa hàng</option>
            <option value="SOUTH">Miền Nam</option>
            <option value="CENTRAL">Miền Trung</option>
            <option value="NORTH">Miền Bắc</option>
          </select>
        </label>
        {region !== 'LOCAL' && (
          <>
            <Num label="Giá trị váy (đ)" money n={value} set={V} />
            <Num label="Phí vận chuyển (đ)" money n={shippingFee} set={F} />
          </>
        )}
        {keys.map((k) => (
          <Num
            key={k}
            label={groups[k] + ' (món)'}
            n={a[k]}
            set={(n) => A({ ...a, [k]: Math.min(n, 100) })}
          />
        ))}
        <Num label="Lấy sớm (ngày)" n={early} set={E} />
        <Num label="Trả trễ (ngày)" n={late} set={L} />
        <label>
          Mã giảm giá
          <input value={code} onChange={(e) => C(e.target.value)} />
        </label>
        <label>
          Ưu đãi
          <select value={choice} onChange={(e) => B(e.target.value as Choice)}>
            <option value="NONE">Không áp dụng</option>
            <option value="TRIPLE">Nhiều váy</option>
            <option value="COUPON">Dùng mã</option>
            {c.stack && <option value="BOTH">Kết hợp</option>}
          </select>
        </label>
      </div>
      {!valid && <p role="alert">Chọn ngày hợp lệ và Makeup hoặc từ 1 đến 100 món.</p>}
      {q.error && <p role="alert">Kiểm tra giá, mã giảm giá và thời hạn.</p>}
      {q.data && (
        <>
          <h3>
            Chênh lệch · {q.data.difference === null ? 'Chưa xác định' : cash(q.data.difference)}
          </h3>
          <div className="rp-grid">
            {[q.data.before, q.data.after].map(
              ({ price: p, rule, issues, total, early, late, atPickup, shippingFee, start }, i) => (
                <section className="price-box" key={i}>
                  <strong>{i ? 'Chính sách mới' : 'Đang áp dụng'}</strong>
                  {region !== 'LOCAL' && <p>Gửi {displayDate(start)}</p>}
                  {issues.map((x) => (
                    <p key={x} role="alert">
                      {x}
                    </p>
                  ))}
                  {p.lines.map((x) => (
                    <div className="price-row" key={x.id}>
                      <span>
                        {groups[x.type]} {Number(x.id) + 1}
                        {x.shortDiscount > 0 && <small> −{cash(x.shortDiscount)}</small>}
                      </span>
                      <strong>
                        {x.mode === 'BORROWED_WITH_DRESS' ? 'Mượn miễn phí' : cash(x.price ?? 0)}
                      </strong>
                    </div>
                  ))}
                  {p.combos.map((x) => (
                    <small key={x.id}>
                      Combo {x.items.map((k) => Number(k) + 1).join(' + ')} · {cash(x.total)}
                    </small>
                  ))}
                  {Object.entries({
                    'Thuê thêm': p.extraFee,
                    'Giảm nhiều váy': p.promotionDiscount,
                    Coupon: p.couponDiscount,
                    'Lấy sớm': early,
                    'Trả trễ': late,
                    Makeup: p.makeupFee,
                    'Nước đầu': p.firstWearFee,
                    'Tổng tiền': total,
                    'Vận chuyển riêng': shippingFee,
                    Cọc: rule?.deposit,
                    'Thu khi nhận': atPickup,
                    'Thu khi trả': late,
                    'Có thể hoàn': rule?.deposit,
                  }).map(([label, n]) => (
                    <div className="price-row" key={label}>
                      {label}
                      <b>{n == null ? 'Đối soát' : cash(n)}</b>
                    </div>
                  ))}
                  {rule?.identity && <p>Cần CCCD hai mặt</p>}
                </section>
              ),
            )}
          </div>
        </>
      )}
    </>
  );
}
