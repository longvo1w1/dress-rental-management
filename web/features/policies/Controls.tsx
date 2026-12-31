import { MoneyInput } from '../../shared/ui/MoneyInput';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { cash } from '../../../shared/rentals';
import { groups } from '../../../shared/pricing/types';
import { accessories, type Config, type Scale, policyV1 } from '../../../shared/pricing/config';
import { dressPrice, scaleCost } from '../../../shared/pricing/duration';
export function Num({
  label,
  n,
  set,
  money = false,
  signed = false,
}: {
  label: string;
  n: number;
  set: (n: number) => void;
  money?: boolean;
  signed?: boolean;
}) {
  const [focus, F] = useState(false);
  if (money)
    return (
      <label>
        <span>{label}</span>
        <MoneyInput
          onBlur={() => F(false)}
          maxDigits={12}
          value={focus && n === 0 ? '' : String(n)}
          onValue={(raw) => {
            F(raw === '');
            set(Number(raw));
          }}
        />
      </label>
    );
  return (
    <label>
      <span>{label}</span>
      <input
        type="text"
        inputMode={signed ? 'text' : 'numeric'}
        value={focus && n === 0 ? '' : String(n)}
        onFocus={() => F(true)}
        onBlur={() => F(false)}
        onChange={(e) => {
          const raw = e.target.value.replace(/[.,\s]/g, '');
          if ((signed ? /^-?\d{0,12}$/ : /^\d{0,12}$/).test(raw))
            set(raw === '-' ? -0 : Number(raw));
        }}
      />
    </label>
  );
}
export function Toggle({
  label,
  value,
  set,
}: {
  label: string;
  value: boolean;
  set: (value: boolean) => void;
}) {
  return (
    <label className="rp-switch">
      <input
        type="checkbox"
        role="switch"
        checked={value}
        onChange={(e) => set(e.target.checked)}
      />
      {label}
    </label>
  );
}
export const feeNames = {
  early: 'Lấy sớm',
  late: 'Trả trễ váy',
  accessory: 'Phụ kiện',
  jewelry: 'Trang sức',
  extra: 'Thuê thêm',
};
function Bands({ scale, set }: { scale: Scale; set: (s: Scale) => void }) {
  const patch = (v: Partial<Scale>) => set({ ...scale, ...v });
  const edit = (i: number, v: Partial<Scale['bands'][number]>) =>
    patch({ bands: scale.bands.map((b, k) => (i === k ? { ...b, ...v } : b)) });
  return (
    <>
      <div className="rp-grid">
        <Toggle
          label="Áp dụng phụ thu"
          value={scale.enabled}
          set={(enabled) => patch({ enabled })}
        />
        <Toggle
          label="Tính theo từng món"
          value={scale.perItem}
          set={(perItem) => patch({ perItem })}
        />
      </div>
      <p>
        {scale.perItem ? 'Mỗi món tính riêng.' : 'Cùng nhóm chỉ thu mỗi ngày một lần trong đơn.'}
      </p>
      {scale.bands.map((b, i) => (
        <div className="rp-line" key={i}>
          <Num label="Từ ngày" n={b.from} set={(from) => edit(i, { from })} />
          {b.to === null ? (
            <label>
              Đến ngày
              <input readOnly value="Không giới hạn" />
            </label>
          ) : (
            <Num label="Đến ngày" n={b.to} set={(to) => edit(i, { to })} />
          )}
          <Num label="Phí mỗi ngày (đ)" n={b.rate} money set={(rate) => edit(i, { rate })} />
          <button
            disabled={scale.bands.length === 1}
            onClick={() => {
              const bands = scale.bands.filter((_, k) => k !== i).map((x) => ({ ...x }));
              if (i === bands.length) bands[i - 1].to = null;
              else bands[i].from = b.from;
              patch({ bands });
            }}
          >
            Xóa
          </button>
        </div>
      ))}
      <button
        onClick={() => {
          const bands = scale.bands.map((x) => ({ ...x })),
            last = bands[bands.length - 1];
          last.to = last.from + 2;
          bands.push({ ...last, to: null, from: last.to + 1 });
          patch({ bands });
        }}
      >
        + Thêm bậc
      </button>
      <h3>Phí cộng dồn trong 10 ngày</h3>
      <div className="rp-samples">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i}>
            Ngày {i + 1}
            <strong>{cash(scaleCost(i + 1, scale))}</strong>
          </div>
        ))}
      </div>
    </>
  );
}
export function Editor({ tab, c, set }: { tab: number; c: Config; set: (v: Config) => void }) {
  const [fee, F] = useState<keyof typeof feeNames>('early');
  const patch = (v: Partial<Config>) => set({ ...c, ...v });
  const num = (k: keyof Config, label: string, money = false) => (
    <Num label={label} n={Number(c[k])} money={money} set={(n) => patch({ [k]: n })} />
  );
  const toggle = (k: keyof Config, label: string) => (
    <Toggle label={label} value={!!c[k]} set={(value) => patch({ [k]: value })} />
  );
  const check = (key: 'excluded' | 'waiverGroups') => (
    <div className="rp-pills">
      {(['DRESS', ...accessories, 'JEWELRY'] as const)
        .filter((t) => key !== 'excluded' || t !== 'DRESS')
        .map((t) => (
          <label key={t}>
            <input
              type="checkbox"
              checked={c[key].includes(t)}
              onChange={(e) =>
                patch({ [key]: e.target.checked ? [...c[key], t] : c[key].filter((x) => x !== t) })
              }
            />
            {groups[t]}
          </label>
        ))}
    </div>
  );
  if (tab === 0)
    return (
      <>
        <div className="rp-grid">
          {num('standardDays', 'Thời hạn tiêu chuẩn (ngày)')}
          {toggle('allowLong', 'Cho phép thuê dài ngày')}
        </div>
        <p>Tính cả ngày nhận và trả. Ngày vượt hạn áp dụng biểu phí thuê thêm.</p>
        <div className="rate-title">
          <h3>Điều chỉnh theo ngày</h3>
          <span>
            Giá mẫu <b>350.000đ</b>
          </span>
        </div>
        <div className="rate-list">
          <div aria-hidden="true" className="rate-head">
            <span>Số ngày</span>
            <span>Điều chỉnh</span>
            <span>Số tiền (đ)</span>
            <span>Giá sau chỉnh</span>
          </div>
          {c.adjustments.map((x, i) => {
            const update = (v: Partial<typeof x>) =>
              patch({ adjustments: c.adjustments.map((y, k) => (k === i ? { ...y, ...v } : y)) });
            const price = dressPrice(350000, x.days, { ...policyV1, ...c });
            return (
              <div className="rp-line" key={i}>
                <Num n={x.days} label="Số ngày" set={(days) => update({ days })} />
                <label>
                  <span>Điều chỉnh</span>
                  <select
                    value={x.delta > 0 ? 'plus' : 'minus'}
                    onChange={(e) =>
                      update({
                        delta: (e.target.value === 'plus' ? 1 : -1) * (Math.abs(x.delta) || 1),
                      })
                    }
                  >
                    <option value="minus">Giảm</option>
                    <option value="plus">Tăng</option>
                  </select>
                </label>
                <Num
                  label="Số tiền (đ)"
                  n={Math.abs(x.delta)}
                  money
                  set={(n) => update({ delta: x.delta > 0 ? n : -n })}
                />
                <strong className="rate-preview">
                  {price === null ? 'Kiểm tra mốc' : cash(price)}
                </strong>
                <button
                  aria-label={'Xóa mốc ' + x.days + ' ngày'}
                  title="Xóa mốc"
                  onClick={() => patch({ adjustments: c.adjustments.filter((_, k) => i !== k) })}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            );
          })}
        </div>
        <button
          onClick={() =>
            patch({
              adjustments: [
                ...c.adjustments,
                { days: Math.max(0, ...c.adjustments.map((x) => x.days)) + 1, delta: 0 },
              ],
            })
          }
        >
          + Thêm mốc
        </button>
        <h3>Makeup và phụ thu nước đầu</h3>
        <p>
          Giá Makeup tính một lần mỗi đơn. Phụ thu chọn theo từng váy. Giảm giá chỉ áp dụng trên
          tiền thuê.
        </p>
        <div className="rp-grid">
          {num('makeupSingle', 'Makeup lẻ (đ)', true)}
          {num('makeupDress', 'Makeup kèm váy (đ)', true)}
          {num('firstWearA', 'Nước đầu · mức 1 (đ)', true)}
          {num('firstWearB', 'Nước đầu · mức 2 (đ)', true)}
        </div>
      </>
    );
  if (tab === 1)
    return (
      <>
        <div className="rp-grid">
          {toggle('depositEnabled', 'Thu tiền cọc')}
          {toggle('substituteId', 'Cho dùng CCCD hai mặt thay tiền cọc tại cửa hàng')}
          {toggle('collectAtBooking', 'Cho phép nhận cọc trước khi giao')}
          {toggle('eveningEnabled', 'Cho lấy miễn phí tối hôm trước')}
          <label>
            Giờ bắt đầu miễn phí
            <input
              type="text"
              placeholder="20:00"
              maxLength={5}
              pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
              value={c.eveningTime ?? '20:00'}
              onChange={(e) => patch({ eveningTime: e.target.value })}
            />
          </label>
          {toggle('byItem', 'Cọc từng váy đạt ngưỡng')}
          {num('threshold', 'Ngưỡng giá (đ)', true)}
          {num('deposit', 'Mức cọc (đ)', true)}
          <label>
            Điều kiện
            <select
              value={c.inclusive ? 'gte' : 'gt'}
              onChange={(e) => patch({ inclusive: e.target.value === 'gte' })}
            >
              <option value="gte">Từ ngưỡng trở lên</option>
              <option value="gt">Cao hơn ngưỡng</option>
            </select>
          </label>
          <label>
            Cơ sở xét giá
            <select
              value={c.basis}
              onChange={(e) => patch({ basis: e.target.value as Config['basis'] })}
            >
              <option value="LIST">Giá niêm yết</option>
              <option value="NET">Giá thực sau phân bổ</option>
            </select>
          </label>
          {toggle('lowId', 'CCCD hai mặt dưới ngưỡng')}
          {toggle('accessoryId', 'CCCD khi chỉ thuê phụ kiện')}
        </div>
        <p>
          {c.collectAtBooking ? 'Thu lúc đặt hoặc khi bàn giao.' : 'Thu khi bàn giao.'} Chỉ hoàn sau
          khi nhận và kiểm tra đủ hàng, xử lý sự cố, đối soát và thu hết công nợ.
        </p>
        <h3>Ví dụ thuê tiêu chuẩn</h3>
        <DepositExamples c={c} />
      </>
    );
  if (tab === 2)
    return (
      <>
        <div className="rp-pills">
          {(Object.keys(feeNames) as (keyof typeof feeNames)[]).map((k) => (
            <button key={k} aria-pressed={fee === k} onClick={() => F(k)}>
              {feeNames[k]}
            </button>
          ))}
        </div>
        <Bands key={fee} scale={c[fee]} set={(v) => patch({ [fee]: v })} />
        {fee === 'accessory' &&
          accessories.map((k) => {
            const override = c.groupLate?.[k];
            return (
              <section key={k}>
                <Toggle
                  label={'Biểu phí riêng · ' + groups[k]}
                  value={!!override}
                  set={(enable) => {
                    const groupLate = { ...c.groupLate };
                    if (enable) groupLate[k] = c.accessory;
                    else delete groupLate[k];
                    patch({ groupLate });
                  }}
                />
                {override && (
                  <Bands
                    scale={override}
                    set={(v) => patch({ groupLate: { ...c.groupLate, [k]: v } })}
                  />
                )}
              </section>
            );
          })}
      </>
    );
  if (tab === 3)
    return (
      <>
        <h3>Giảm tiền thuê váy</h3>
        <div className="rp-grid">
          {toggle('discount', 'Bật giảm giá')}
          {toggle('exact', 'Chỉ đúng số váy, không tính thêm')}
          {num('quantity', 'Số váy yêu cầu')}
          {num('percentage', 'Mức giảm (%)')}
          {(['from', 'to'] as const).map((k) => (
            <label key={k}>
              {k === 'from' ? 'Từ ngày' : 'Đến ngày'}
              <input type="date" value={c[k]} onChange={(e) => patch({ [k]: e.target.value })} />
            </label>
          ))}
          {toggle('stack', 'Cho kết hợp coupon sau giảm giá')}
        </div>
        <p>Không giảm khi có nhóm sau</p>
        {check('excluded')}
        <h3>Miễn phụ thu trả trễ</h3>
        <div className="rp-grid">
          {toggle('waive', 'Bật miễn phí trả trễ')}
          {toggle('actual', 'Tính từ ngày thực nhận thay vì ngày hẹn')}
          {num('minimum', 'Số váy tối thiểu')}
          {num('waiverDays', 'Miễn đến hết ngày thứ')}
          {toggle('allowAccessories', 'Cho kèm phụ kiện')}
          {toggle('allowCoupon', 'Cho dùng coupon')}
        </div>
        <p>Nhóm được miễn</p>
        {check('waiverGroups')}
      </>
    );
  if (tab === 4)
    return (
      <>
        <h3>Giá lẻ mỗi món</h3>
        <div className="rp-grid">
          {accessories.map((k) => (
            <Num
              key={k}
              label={groups[k] + ' (đ)'}
              money
              n={c.prices[k]}
              set={(v) => patch({ prices: { ...c.prices, [k]: v } })}
            />
          ))}
          {num('jewel', 'Trang sức (đ)', true)}
        </div>
        <h3>Combo phụ kiện</h3>
        {toggle('multiple', 'Cho phép nhiều combo trên đơn')}
        {c.combos.map((x, i) => {
          const update = (v: Partial<typeof x>) =>
            patch({ combos: c.combos.map((y, k) => (i === k ? { ...y, ...v } : y)) });
          return (
            <div key={i} className="rp-line">
              {(['a', 'b'] as const).map((k) => (
                <label key={k}>
                  {k === 'a' ? 'Món đầu' : 'Món kèm'}
                  <select value={x[k]} onChange={(e) => update({ [k]: e.target.value })}>
                    {accessories.map((t) => (
                      <option value={t} key={t}>
                        {groups[t]}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <Num n={x.price} label="Giá cặp (đ)" money set={(price) => update({ price })} />
              <button onClick={() => patch({ combos: c.combos.filter((_, k) => k !== i) })}>
                Xóa
              </button>
              <Toggle label="Kích hoạt" value={x.enabled} set={(enabled) => update({ enabled })} />
            </div>
          );
        })}
        {c.combos.length < 3 && (
          <button
            onClick={() =>
              patch({ combos: [...c.combos, { a: 'SHOES', b: 'BAG', price: 0, enabled: false }] })
            }
          >
            + Thêm combo
          </button>
        )}
        <h3>Trang sức đi kèm</h3>
        <div className="rp-grid">
          {toggle('lend', 'Cho mượn miễn phí')}
          {num('freeJewels', 'Số món mỗi váy')}
          {num('excess', 'Mỗi món vượt hạn mức (đ)', true)}
          {toggle('chargeBorrowed', 'Tính trễ món mượn miễn phí')}
        </div>
        <p>Chỉnh biểu phí trễ tại Phụ thu → Trang sức.</p>
      </>
    );
  return (
    <>
      <h3>Gửi trước ngày nhận</h3>
      <div className="rp-grid">
        {(['SOUTH', 'CENTRAL', 'NORTH'] as const).map((k, i) => (
          <Num
            key={k}
            label={['Miền Nam', 'Miền Trung', 'Miền Bắc'][i] + ' (ngày)'}
            n={c.lead[k]}
            set={(v) => patch({ lead: { ...c.lead, [k]: v } })}
          />
        ))}
        <label>
          Cọc khi gửi
          <select
            value={c.shippingDeposit}
            onChange={(e) =>
              patch({ shippingDeposit: e.target.value as Config['shippingDeposit'] })
            }
          >
            <option value="VALUE">Tổng giá trị tất cả váy</option>
            <option value="STANDARD">Theo ngưỡng tại cửa hàng</option>
          </select>
        </label>
        {toggle('addressRequired', 'Bắt buộc địa chỉ')}
        {toggle('carrierRequired', 'Bắt buộc đơn vị giao')}
        {toggle('trackingRequired', 'Bắt buộc mã vận đơn')}
      </div>
      <p>
        Nhập phí thực tế và ghi chú khi tạo đơn hoặc bàn giao. Thời gian vận chuyển tách khỏi số
        ngày thuê.
      </p>
    </>
  );
}
import { quote } from '../../../shared/pricing/engine';
import { collateral } from '../../../shared/pricing/collateral';
function DepositExamples({ c }: { c: Config }) {
  const p = { ...policyV1, ...c };
  return (
    <div className="rp-samples">
      {[250000, 300000, 350000, 400000].map((price, i) => {
        const items = Array.from({ length: i === 3 ? 3 : 1 }, (_, j) => ({
          _id: String(j),
          price,
          value: price,
          pricingType: 'DRESS' as const,
        }));
        const rule = collateral(
          'LOCAL',
          items,
          quote(items, p.standardDays, 'NONE', undefined, '', p),
        )!;
        return (
          <div key={price}>
            {items.length} × {cash(price)}
            <strong>{rule.identity ? 'CCCD hai mặt' : cash(rule.deposit)}</strong>
          </div>
        );
      })}
    </div>
  );
}
