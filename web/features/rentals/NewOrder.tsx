import { MoneyInput } from '../../shared/ui/MoneyInput';
import { duration } from '../../../shared/pricing/duration';
import type { Config } from '../../../shared/pricing/config';
import { useQuote, Breakdown, type Offer } from './Pricing';
import type { Choice } from '../../../shared/pricing/types';
import { useEffect, useEffectEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { PageTitle, Field, Form, State, useResource } from '../../shared/ui/components';
import { Thumbnail } from '../wardrobe/Images';
import {
  cash,
  matchesProduct,
  date,
  dispatch,
  displayDate,
  today,
  type Product,
} from '../../../shared/rentals';
import { useCategories } from '../wardrobe/Categories';
export function Payment() {
  return (
    <label>
      Thanh toán
      <select name="method">
        <option value="CASH">Tiền mặt</option>
        <option value="TRANSFER">Chuyển khoản</option>
      </select>
    </label>
  );
}
export default function NewOrder() {
  const categories = useCategories().rows.map((c) => c.name);
  const auth = useAuth(),
    [params] = useSearchParams(),
    go = useNavigate(),
    [id] = useState(() => crypto.randomUUID());
  const [wear, W] = useState(params.get('wear') || ''),
    [region, R] = useState('LOCAL'),
    [pickup, S] = useState(params.get('start') || ''),
    [due, D] = useState(params.get('due') || ''),
    [search, Q] = useState(''),
    [category, setCategory] = useState(''),
    [size, setSize] = useState(''),
    [items, I] = useState<string[]>(params.getAll('item')),
    [name, N] = useState(''),
    [customerId, selectCustomer] = useState(''),
    [phone, F] = useState(params.get('phone') ?? '');
  const [received, setReceived] = useState(''),
    [shipping, setShipping] = useState('');
  const lead = useResource<Config['lead']>(
    region === 'LOCAL' ? '' : '/pricing/shipping',
    auth.user?.activeBranch,
  );
  const receive = region === 'LOCAL' ? pickup : received || wear;
  const start =
    region === 'LOCAL'
      ? pickup
      : date.safeParse(receive).success && lead.data
        ? dispatch(receive, region, lead.data)
        : '';
  const days = receive && due ? duration(receive, due) : 0;
  const r = useResource<Product[]>(
    wear ? '/wardrobe?start=' + (start || wear) + '&due=' + (due || wear) : '',
    auth.user?.activeBranch,
  );
  const refreshStock = useEffectEvent(() => r.reload());
  useEffect(() => {
    if (!wear) return;
    const refresh = () => refreshStock();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [wear]);
  const [code, setCode] = useState(''),
    [choice, choose] = useState<Choice>('NONE');
  const input = {
    days,
    receive,
    shippingFee: region !== 'LOCAL' && shipping ? Number(shipping) : undefined,
    code: code.trim().toUpperCase() || undefined,
    choice,
    items,
    start,
    due,
    region,
    wear,
  };
  const offer = useQuote<Offer>(
    items.length && start && due && wear && days > 0 ? '/pricing/quote' : '',
    input,
  );
  const q = offer.data,
    rule = q?.rule;
  const ready = r.data?.filter((p) => p.condition === 'Sẵn sàng') ?? [];
  const selected = ready.filter((p) => items.includes(p._id)),
    visible = ready.filter((p) => matchesProduct(p, search, category, size));
  const matches = useResource<
    { _id: string; customerCode: string; fullName: string; phone: string }[]
  >(
    phone.length >= 8 && auth.hasPermission('customers.create')
      ? '/customers/duplicates?phone=' + encodeURIComponent(phone)
      : '',
    auth.user?.activeBranch,
  );
  const options = phone.length >= 8 ? (matches.data ?? []) : [];
  const known = options.length > 1 ? options.find((c) => c._id === customerId) : options[0];
  return (
    <>
      <PageTitle title="Tạo đơn thuê" description="Chọn ngày mặc để xem những món còn trống." />
      <section className="panel cv-checkout">
        <Form
          disabled={
            matches.loading ||
            (options.length > 1 && !known) ||
            !rule ||
            !!q?.issues.length ||
            !wear ||
            !start ||
            start > wear ||
            due < wear ||
            !!r.error ||
            start < today() ||
            !due ||
            selected.length !== items.length ||
            r.loading
          }
          submit={
            !selected.length
              ? 'Chọn trang phục để tiếp tục'
              : !q
                ? 'Chờ báo giá'
                : !rule || q.issues.length
                  ? 'Cần xác nhận chính sách'
                  : 'Đã thu ' + cash(q.netRentalTotal) + ' · Xác nhận đơn'
          }
          onSave={async (d) => {
            try {
              await api('/rentals', {
                method: 'POST',
                body: {
                  ...Object.fromEntries(d),
                  id,
                  items,
                  paid: true,
                  total: q?.netRentalTotal,
                  token: q?.token,
                  days,
                  receive,
                  shippingFee: region !== 'LOCAL' && shipping ? Number(shipping) : undefined,
                  choice,
                  code: input.code,
                  wear,
                  region,
                  start,
                  due,
                  customerId: known?._id,
                  fullName: known?.fullName ?? name,
                  phone,
                },
              });
              go('/orders?id=' + id);
            } catch (error) {
              offer.refresh();
              lead.reload();
              throw error;
            }
          }}
        >
          <div className="form-grid booking-dates">
            <h2>Thời gian thuê</h2>
            <label>
              Ngày mặc
              <input
                type="date"
                min={today()}
                required
                value={wear}
                onChange={(e) => W(e.target.value)}
              />
            </label>
            <label>
              Khu vực
              <select value={region} onChange={(e) => R(e.target.value)}>
                <option value="LOCAL">Tại cửa hàng</option>
                <option value="SOUTH">Miền Nam</option>
                <option value="CENTRAL">Miền Trung</option>
                <option value="NORTH">Miền Bắc</option>
              </select>
            </label>
            {region === 'LOCAL' ? (
              <label>
                Ngày giao
                <input
                  type="date"
                  min={today()}
                  max={wear}
                  required
                  value={pickup}
                  onChange={(e) => S(e.target.value)}
                />
              </label>
            ) : (
              <>
                <label>
                  Ngày nhận dự kiến
                  <input
                    type="date"
                    max={wear}
                    value={receive}
                    onChange={(e) => setReceived(e.target.value)}
                  />
                </label>
                <strong>Ngày gửi {displayDate(start)}</strong>
              </>
            )}
            <label>
              Hẹn trả
              <input
                type="date"
                required
                min={wear}
                value={due}
                onChange={(e) => D(e.target.value)}
              />
            </label>
            <label>
              Số ngày thuê đã chốt
              <input type="number" min={1} max={365} required value={days || ''} readOnly />
            </label>
          </div>
          {wear && (
            <>
              {region !== 'LOCAL' && (
                <div className="form-grid">
                  <Field name="address" label="Địa chỉ nhận hàng" />
                  <Field name="carrier" label="Đơn vị vận chuyển" />
                  <Field name="trackingCode" label="Mã vận đơn" />
                  <label>
                    Phí vận chuyển thực tế (đ)
                    <MoneyInput value={shipping} onValue={setShipping} />
                  </label>
                  <Field name="shippingNote" label="Ghi chú vận chuyển" />
                </div>
              )}
              {start && start < today() && (
                <p>Đã qua ngày giao hoặc gửi hàng. Vui lòng kiểm tra ngày mặc.</p>
              )}
              <div className="form-grid booking-finder">
                <h2>Chọn trang phục</h2>
                <label>
                  Tìm trang phục và phụ kiện
                  <input type="search" value={search} onChange={(e) => Q(e.target.value)} />
                </label>
                <label>
                  Loại sản phẩm
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">Tất cả</option>
                    {categories.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Size
                  <input
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                    placeholder="M, XL, 38…"
                  />
                </label>
              </div>
              <State
                {...r}
                retry={r.reload}
                empty={!visible.length}
                emptyTitle="Không có món trống"
              >
                <div className="cv-items">
                  {visible.map((p) => (
                    <label className="panel" key={p._id}>
                      <Thumbnail id={p.images[0] ?? p.modelImages?.[0]} />
                      <input
                        type="checkbox"
                        checked={items.includes(p._id)}
                        onChange={(e) =>
                          I(e.target.checked ? [...items, p._id] : items.filter((x) => x !== p._id))
                        }
                      />
                      {p.code} · {p.name} {p.size} {p.color} · {cash(p.price)}
                    </label>
                  ))}
                </div>
              </State>
              <section className="cv-cart">
                <h3>Đơn thuê · {selected.length} món</h3>
                {selected.map((p) => (
                  <div className="cv-row" key={p._id}>
                    <Thumbnail id={p.images[0] ?? p.modelImages?.[0]} />
                    <span>
                      {p.code} · {p.size} · {cash(p.price)}
                    </span>
                    <button type="button" onClick={() => I(items.filter((i) => i !== p._id))}>
                      Bỏ
                    </button>
                  </div>
                ))}
                <label>
                  Mã giảm giá
                  <input
                    value={code}
                    placeholder="Nhập mã nếu có"
                    maxLength={40}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <label>
                  Ưu đãi
                  <select
                    aria-label="Ưu đãi"
                    value={choice}
                    onChange={(e) => choose(e.target.value as Choice)}
                  >
                    <option value="NONE">Không áp dụng</option>
                    {q?.policy.stack && q.tripleDressDiscountEligible && q.saving !== null && (
                      <option value="BOTH">Ưu đãi váy và mã giảm giá</option>
                    )}
                    <option disabled={!q?.tripleDressDiscountEligible} value="TRIPLE">
                      {q?.policy.quantity} váy · {q?.policy.percentage}%{' '}
                      {q?.triple ? '−' + cash(q.triple) : ''}
                    </option>
                    <option disabled={q?.saving == null} value="COUPON">
                      Dùng mã {q?.saving != null ? '−' + cash(q.saving) : ''}
                    </option>
                  </select>
                </label>
                {offer.error && <p role="alert">{offer.error}</p>}
                {q && code && q.saving === null && (
                  <p role="alert">Kiểm tra mã, hiệu lực hoặc quy tắc làm tròn.</p>
                )}
                {q?.tripleDressDiscountEligible && q.saving != null && (
                  <div className="price-row">
                    <b>Ưu đãi váy · {q.triple === null ? 'Chờ duyệt' : cash(q.triple)}</b>
                    <b>Mã · {cash(q.saving)}</b>
                  </div>
                )}
                {q && <Breakdown q={q} o={selected} />}
                {items.length !== selected.length && (
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm('Bỏ các món không còn trống?')) I(selected.map((p) => p._id));
                    }}
                  >
                    Lịch thay đổi · Bỏ món không còn trống
                  </button>
                )}
                <p>
                  {rule
                    ? rule.identity
                      ? 'Cần ảnh hai mặt CCCD trước khi giao'
                      : (region === 'LOCAL' ? 'Cọc lúc giao ' : 'Cọc ngày gửi hàng ') +
                        cash(rule.deposit)
                    : q
                      ? 'Kiểm tra điều kiện cọc.'
                      : ''}
                </p>
                <h3>Thông tin khách hàng</h3>
                <div className="form-grid">
                  <label>
                    Số điện thoại
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => {
                        selectCustomer('');
                        F(e.target.value);
                      }}
                    />
                  </label>
                  {options.length > 1 && (
                    <label>
                      Chọn mã khách
                      <select
                        required
                        value={customerId}
                        onChange={(e) => selectCustomer(e.target.value)}
                      >
                        <option value="">Chọn khách trùng số điện thoại</option>
                        {options.map((c) => (
                          <option key={c._id} value={c._id}>
                            {c.customerCode} · {c.fullName}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Tên khách
                    <input
                      required
                      value={known?.fullName ?? name}
                      readOnly={!!known}
                      onChange={(e) => N(e.target.value)}
                    />
                  </label>
                  <label>
                    Nguồn
                    <select name="channel">
                      <option>Tại cửa hàng</option>
                      <option>Online</option>
                    </select>
                  </label>
                  <Field name="alteration" label="Yêu cầu chỉnh sửa" />
                  <Field name="wash" label="Giặt lại" />
                  <Payment />
                </div>
              </section>
            </>
          )}
        </Form>
      </section>
    </>
  );
}
