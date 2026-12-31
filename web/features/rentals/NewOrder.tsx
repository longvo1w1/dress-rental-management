import { CalendarDays, Search, ChevronDown } from 'lucide-react';
import './new-order.css';
import { customerPhone } from '../../../shared/business';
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
  isGarment,
  date,
  dispatch,
  displayDate,
  today,
  shift,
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
  const now = today(),
    tomorrow = shift(now, 1);
  const paramDay = (key: string) => date.safeParse(params.get(key)).data;
  const initialWear = paramDay('wear') ?? paramDay('start') ?? now;
  const [wear, W] = useState(initialWear),
    [region, R] = useState('LOCAL'),
    [pickup, S] = useState(paramDay('start') ?? initialWear),
    [due, D] = useState(paramDay('due') ?? initialWear),
    [expanded, expand] = useState(false),
    [search, Q] = useState(''),
    [category, setCategory] = useState(''),
    [size, setSize] = useState(''),
    [items, I] = useState<string[]>(params.getAll('item')),
    [name, N] = useState(''),
    [customerId, selectCustomer] = useState(''),
    [channel, setChannel] = useState('Tại cửa hàng'),
    [address, setAddress] = useState(''),
    [phone, F] = useState(params.get('phone') ?? '');
  const [makeup, setMakeup] = useState(false);
  const [evening, setEvening] = useState(false),
    [pickupTime, setTime] = useState('');
  const [alter, setAlter] = useState(''),
    [wash, setWash] = useState('');
  const [useIdInstead, useIdentity] = useState(false);
  const [depositNow, setDeposit] = useState(false);
  const online = channel === 'Online';
  const phoneValid = !!customerPhone.safeParse(phone).data;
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
  const prior = evening && region === 'LOCAL' && !!items.length;
  const blockStart = prior && pickup ? shift(pickup, -1) : start;
  const days = receive && due ? duration(receive, due) : 0;
  const validDates = !!(
    wear &&
    start &&
    due &&
    receive &&
    blockStart >= now &&
    receive <= wear &&
    wear <= due &&
    days > 0 &&
    days <= 365
  );
  const showDates = expanded || region !== 'LOCAL';
  const moveDay = (day: string) => {
    W(day);
    if (!day) return;
    if (pickup === wear || !pickup || pickup > day) S(day);
    if (due === wear || !due || due < day) D(day);
    if (received && (received === wear || received > day)) setReceived(day);
  };
  const r = useResource<Product[]>(
    validDates ? '/wardrobe?start=' + blockStart + '&due=' + due : '',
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
  const rates = useResource<
    Pick<
      Config,
      | 'eveningTime'
      | 'eveningEnabled'
      | 'makeupSingle'
      | 'makeupDress'
      | 'firstWearA'
      | 'firstWearB'
    >
  >('/pricing/services', auth.user?.activeBranch);

  const [fees, setFees] = useState<
    Record<string, { option: string; amount: string; note: string }>
  >({});
  function removeItem(id: string) {
    I(items.filter((x) => x !== id));
    setFees((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  const serviceOnly = makeup && !items.length;
  const firstWear = items.flatMap((item) => {
    const fee = fees[item];
    return fee?.option ? [{ item, amount: Number(fee.amount), note: fee.note }] : [];
  });
  const invalidFee = firstWear.some((x) => !x.amount || x.amount > 1e9);
  const services = makeup || firstWear.length ? { makeup, firstWear } : undefined;
  const input = {
    useIdInstead,
    evening: prior,
    pickupTime: pickupTime || undefined,
    services,
    days,
    receive,
    shippingFee: region !== 'LOCAL' && shipping ? Number(shipping) : undefined,
    code: serviceOnly ? undefined : code.trim().toUpperCase() || undefined,
    choice: serviceOnly ? ('NONE' as const) : choice,
    items,
    start,
    due,
    region,
    wear,
  };
  const offer = useQuote<Offer>(
    (items.length || makeup) && validDates && !invalidFee ? '/pricing/quote' : '',
    input,
  );
  const q = offer.data,
    rule = q?.rule;
  const ready = r.data?.filter((p) => p.condition === 'Sẵn sàng') ?? [];
  const selected = ready.filter((p) => items.includes(p._id));
  const query = search.trim().toLowerCase();
  const rank = (p: Product) => {
    if (query && p.code.toLowerCase() === query) return 0;
    return p.images.length || p.modelImages?.length ? 1 : 2;
  };
  const visible = ready
    .filter((p) => matchesProduct(p, query, category, size))
    .sort((a, b) => rank(a) - rank(b));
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
      <PageTitle
        title="Tạo đơn thuê"
        description="Tìm sản phẩm còn trống và nhấn vào thẻ để thêm vào đơn."
      />
      <section className="panel cv-checkout">
        {q && !q.issues.length && (
          <aside className="mobile-quote">
            <b>
              {items.length} món · {days} ngày · {cash(q.total)}
            </b>
            <small>
              Giảm {cash(q.discountTotal + q.lines.reduce((s, x) => s + x.shortDiscount, 0))} · Cọc{' '}
              {cash(rule?.deposit ?? 0)} · Cần thu{' '}
              {cash(q.total + (depositNow ? (rule?.deposit ?? 0) : 0))}
            </small>
          </aside>
        )}
        <Form
          disabled={
            (online && (!phoneValid || !address.trim())) ||
            matches.loading ||
            (options.length > 1 && !known) ||
            invalidFee ||
            !rule ||
            !!q?.issues.length ||
            !validDates ||
            !!r.error ||
            selected.length !== items.length ||
            r.loading
          }
          submit={
            !selected.length && !makeup
              ? 'Chọn trang phục hoặc Makeup'
              : !q
                ? 'Chờ báo giá'
                : !rule || q.issues.length
                  ? 'Cần xác nhận chính sách'
                  : 'Đã thu ' +
                    cash(q.total + (depositNow ? (rule?.deposit ?? 0) : 0)) +
                    ' · Xác nhận đơn'
          }
          onSave={async (d) => {
            try {
              await api('/rentals', {
                method: 'POST',
                body: {
                  ...Object.fromEntries(d),
                  alteration: serviceOnly ? '' : alter,
                  wash: serviceOnly ? '' : wash,
                  id,
                  items,
                  depositNow: !!rule?.deposit && depositNow,
                  depositAmount: rule?.deposit,
                  useIdInstead,
                  evening: prior,
                  pickupTime: pickupTime || undefined,
                  paid: true,
                  total: q?.total,
                  services,
                  token: q?.token,
                  days,
                  receive,
                  shippingFee: region !== 'LOCAL' && shipping ? Number(shipping) : undefined,
                  choice: input.choice,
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
              rates.reload();
              throw error;
            }
          }}
        >
          <div className="rental-picker">
            <div className="rental-window">
              <div className="window-summary">
                <CalendarDays size={18} />
                <strong>
                  {validDates
                    ? (region === 'LOCAL' ? '' : 'Gửi ' + displayDate(start) + ' · Nhận ') +
                      displayDate(receive) +
                      (receive !== due ? ' – ' + displayDate(due) : '') +
                      ' · ' +
                      days +
                      ' ngày'
                    : 'Kiểm tra thời gian thuê'}
                </strong>
              </div>
              <div className="window-actions">
                {region === 'LOCAL' &&
                  [now, tomorrow].map((day, i) => (
                    <button
                      key={day}
                      type="button"
                      aria-pressed={wear === day && pickup === day && due === day}
                      onClick={() => {
                        W(day);
                        S(day);
                        D(day);
                        setEvening(false);
                        setTime('');
                        expand(false);
                      }}
                    >
                      {i ? 'Ngày mai' : 'Hôm nay'}
                    </button>
                  ))}
                <button
                  type="button"
                  aria-expanded={showDates}
                  aria-controls="order-dates"
                  onClick={() => expand(!showDates)}
                  disabled={region !== 'LOCAL'}
                >
                  {showDates ? 'Thu gọn' : 'Đổi lịch · Gửi tỉnh'}
                  <ChevronDown size={15} />
                </button>
              </div>
            </div>
            <div id="order-dates" className="form-grid booking-dates">
              <label hidden={!showDates} style={{ display: showDates ? undefined : 'none' }}>
                Ngày mặc
                <input
                  type="date"
                  min={today()}
                  required
                  value={wear}
                  onChange={(e) => moveDay(e.target.value)}
                />
              </label>
              <label style={{ display: showDates ? undefined : 'none' }}>
                Khu vực
                <select
                  value={region}
                  onChange={(e) => {
                    R(e.target.value);
                    setEvening(false);
                    setTime('');
                  }}
                >
                  <option value="LOCAL">Tại cửa hàng</option>
                  <option value="SOUTH">Miền Nam</option>
                  <option value="CENTRAL">Miền Trung</option>
                  <option value="NORTH">Miền Bắc</option>
                </select>
              </label>
              {region === 'LOCAL' ? (
                <label>
                  Ngày lấy
                  <span className="cv-vnd-date">
                    <input
                      type="date"
                      min={today()}
                      required
                      aria-label="Ngày lấy"
                      value={pickup}
                      onChange={(e) => {
                        const v = e.target.value;
                        S(v);
                        if (v > wear || pickup === wear) W(v);
                        if (due < v || due === pickup) D(v);
                      }}
                    />
                    <span aria-hidden="true">{displayDate(pickup) || 'dd/mm/yyyy'}</span>
                  </span>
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
                <span className="cv-vnd-date">
                  <input
                    type="date"
                    required
                    min={showDates ? wear : pickup}
                    aria-label="Hẹn trả"
                    value={due}
                    onChange={(e) => {
                      D(e.target.value);
                      if (!showDates && wear > e.target.value) W(pickup);
                    }}
                  />
                  <span aria-hidden="true">{displayDate(due) || 'dd/mm/yyyy'}</span>
                </span>
              </label>
              <label>
                Số ngày thuê đã chốt
                <input type="number" min={1} max={365} required value={days || ''} readOnly />
              </label>
            </div>
            {showDates && (
              <label>
                Giờ lấy dự kiến
                <input type="time" value={pickupTime} onChange={(e) => setTime(e.target.value)} />
              </label>
            )}
            {region === 'LOCAL' && rates.data?.eveningEnabled && (
              <label className="prior-pickup">
                <input
                  type="checkbox"
                  disabled={!items.length}
                  checked={prior}
                  onChange={(e) => {
                    setEvening(e.target.checked);
                    setTime(e.target.checked ? rates.data!.eveningTime : '');
                  }}
                />{' '}
                Lấy tối hôm trước từ {rates.data.eveningTime}
                {prior && (
                  <small>
                    Lấy từ {rates.data.eveningTime} ngày {displayDate(blockStart)}. Không phát sinh
                    thêm tiền thuê.
                  </small>
                )}
              </label>
            )}
            {region !== 'LOCAL' && (
              <div className="form-grid">
                <Field name="carrier" label="Đơn vị vận chuyển" />
                <Field name="trackingCode" label="Mã vận đơn" />
                <label>
                  Phí vận chuyển thực tế (đ)
                  <MoneyInput value={shipping} onValue={setShipping} />
                </label>
                <Field name="shippingNote" label="Ghi chú vận chuyển" />
              </div>
            )}

            {!validDates && !(region !== 'LOCAL' && lead.loading) && (
              <p role="alert">
                {lead.error ||
                  (start && start < now
                    ? 'Đã qua ngày giao hoặc gửi hàng. Vui lòng kiểm tra ngày mặc.'
                    : 'Chọn ngày giao không sau ngày mặc và hẹn trả từ ngày mặc trở đi (tối đa 365 ngày).')}
              </p>
            )}
            <div className="form-grid booking-finder">
              <div className="finder-summary">
                <h2>Chọn trang phục</h2>
                <span aria-live="polite">
                  {validDates && !r.loading && !r.error && visible.length + ' món trống'}
                </span>
                {(search || category || size) && (
                  <button
                    type="button"
                    onClick={() => {
                      Q('');
                      setSize('');
                      setCategory('');
                    }}
                  >
                    Xóa bộ lọc
                  </button>
                )}
              </div>
              <label>
                Tìm sản phẩm
                <span className="finder-search">
                  <Search size={17} aria-hidden="true" />
                  <input
                    type="search"
                    placeholder="Mã, tên, màu, size…"
                    value={search}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.preventDefault();
                    }}
                    onChange={(e) => Q(e.target.value)}
                  />
                </span>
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
              emptyTitle={
                !validDates
                  ? 'Chưa xác định lịch trống'
                  : search || category || size
                    ? 'Không có sản phẩm phù hợp với bộ lọc'
                    : 'Không có món trống trong thời gian này'
              }
            >
              <div className="cv-items" key={JSON.stringify([start, due, search, category, size])}>
                {visible.map((p) => (
                  <label className="panel" key={p._id}>
                    <span className="tile-image">
                      {p.images[0] || p.modelImages?.[0] ? (
                        <Thumbnail id={p.images[0] ?? p.modelImages?.[0]} />
                      ) : (
                        <span>Chưa có ảnh</span>
                      )}
                    </span>
                    <input
                      type="checkbox"
                      checked={items.includes(p._id)}
                      onChange={(e) =>
                        e.target.checked ? I([...items, p._id]) : removeItem(p._id)
                      }
                    />
                    <span>
                      {p.code} · {p.name}
                    </span>
                    <small>{[p.size, p.color].filter(Boolean).join(' · ')}</small>
                    <strong>Niêm yết {cash(p.price)}</strong>
                  </label>
                ))}
              </div>
            </State>
          </div>
          <section className="cv-cart">
            <h3>{serviceOnly ? 'Makeup lẻ' : 'Đơn thuê · ' + selected.length + ' món'}</h3>
            <div className="booking-services">
              <label className="makeup-option">
                <input
                  type="checkbox"
                  checked={makeup}
                  onChange={(e) => setMakeup(e.target.checked)}
                />
                <span>
                  Makeup
                  <small>
                    {selected.some((p) => p.pricingType === 'DRESS') ? 'Kèm thuê váy' : 'Giá lẻ'}
                  </small>
                </span>
                {rates.data && (
                  <strong>
                    {cash(
                      q?.makeupFee ||
                        (selected.some((p) => p.pricingType === 'DRESS')
                          ? rates.data.makeupDress
                          : rates.data.makeupSingle),
                    )}
                  </strong>
                )}
              </label>
              {serviceOnly && (
                <small>
                  Ngày hẹn theo ngày mặc. Chọn một ngày tại cửa hàng. Không cần cọc hoặc CCCD.
                </small>
              )}
              {rates.error && (
                <button type="button" onClick={rates.reload}>
                  Tải lại giá dịch vụ
                </button>
              )}
              {selected
                .filter(
                  (p) => p.pricingType === 'DRESS' || (isGarment(p) && p.pricingType === 'OTHER'),
                )
                .map((p) => {
                  const fee = fees[p._id] ?? { option: '', amount: '', note: '' };
                  const update = (v: Partial<typeof fee>) =>
                    setFees((prev) => ({ ...prev, [p._id]: { ...fee, ...v } }));
                  return (
                    <div className="first-wear" key={p._id}>
                      <label className="makeup-option">
                        <input
                          type="checkbox"
                          checked={!!fee.option}
                          onChange={(e) => {
                            const option = e.target.checked
                              ? String(rates.data?.firstWearA ?? 'custom')
                              : '';
                            update({ option, amount: option === 'custom' ? '' : option, note: '' });
                          }}
                        />
                        <span>
                          Phụ thu nước đầu
                          <small>
                            {p.code} · {p.size}
                          </small>
                        </span>
                        {fee.option && fee.amount && <strong>{cash(Number(fee.amount))}</strong>}
                      </label>
                      {fee.option && (
                        <label>
                          Mức phụ thu
                          <select
                            value={fee.option}
                            onChange={(e) => {
                              const option = e.target.value;
                              update({ option, amount: option === 'custom' ? '' : option });
                            }}
                          >
                            {rates.data &&
                              [...new Set([rates.data.firstWearA, rates.data.firstWearB])].map(
                                (n) => (
                                  <option key={n} value={n}>
                                    {cash(n)}
                                  </option>
                                ),
                              )}
                            <option value="custom">Nhập số tiền khác</option>
                          </select>
                        </label>
                      )}
                      {fee.option === 'custom' && (
                        <label>
                          Phụ thu nước đầu (đ)
                          <MoneyInput
                            value={fee.amount}
                            onValue={(amount) => update({ amount })}
                            required
                            min={1}
                            max={1e9}
                          />
                        </label>
                      )}
                      {fee.option && (
                        <label>
                          Ghi chú nước đầu
                          <input
                            maxLength={1000}
                            value={fee.note}
                            onChange={(e) => update({ note: e.target.value })}
                            placeholder="Yêu cầu nhập mẫu của khách"
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              {invalidFee && <small role="alert">Nhập phụ thu từ 1 đến 1,000,000,000đ.</small>}
              {services && !serviceOnly && <small>Ưu đãi và coupon chỉ giảm tiền thuê.</small>}
            </div>
            {selected.map((p) => (
              <div className="cv-row" key={p._id}>
                <Thumbnail id={p.images[0] ?? p.modelImages?.[0]} />
                <span>
                  {p.code} · {p.size} · {cash(q?.lines.find((x) => x.id === p._id)?.net ?? p.price)}
                  {!isGarment(p) && (!p.pricingType || p.pricingType === 'OTHER') && (
                    <small role="alert">
                      {p.category} chưa có nhóm giá. Kiểm tra trong Kho trang phục.
                    </small>
                  )}
                </span>
                <button type="button" onClick={() => removeItem(p._id)}>
                  Bỏ
                </button>
              </div>
            ))}
            {!serviceOnly && (
              <>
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
              </>
            )}
            {offer.error && <p role="alert">{offer.error}</p>}
            {!serviceOnly && q && code && q.saving === null && (
              <p role="alert">Kiểm tra mã, hiệu lực hoặc quy tắc làm tròn.</p>
            )}
            {q?.tripleDressDiscountEligible && q.saving != null && (
              <div className="price-row">
                <b>Ưu đãi váy · {q.triple === null ? 'Chờ duyệt' : cash(q.triple)}</b>
                <b>Mã · {cash(q.saving)}</b>
              </div>
            )}
            {q && <Breakdown q={q} o={selected} />}
            {validDates && !r.loading && !r.error && items.length !== selected.length && (
              <button
                type="button"
                onClick={() => {
                  if (confirm('Bỏ các món không còn trống?')) {
                    const keep = selected.map((p) => p._id);
                    I(keep);
                    setFees(
                      Object.fromEntries(Object.entries(fees).filter(([id]) => keep.includes(id))),
                    );
                  }
                }}
              >
                Lịch thay đổi · Bỏ món không còn trống
              </button>
            )}
            <p>
              {serviceOnly || q?.issues.length ? (
                ''
              ) : rule ? (
                rule.identity ? (
                  <span className="id-check">
                    <strong>CCCD · Cần hai mặt</strong>
                    <small>
                      Sau khi tạo đơn, thêm ảnh mặt trước và mặt sau trong chi tiết đơn trước khi
                      giao.
                    </small>
                  </span>
                ) : (
                  (depositNow
                    ? 'Đã chọn thu cọc ngay '
                    : region === 'LOCAL'
                      ? 'Cọc lúc giao '
                      : 'Cọc ngày gửi hàng ') +
                  cash(rule.deposit) +
                  ' · Không yêu cầu CCCD'
                )
              ) : q ? (
                'Kiểm tra điều kiện cọc.'
              ) : (
                ''
              )}
            </p>
            {(useIdInstead ||
              (region === 'LOCAL' && !!rule?.deposit && q?.policy.substituteId)) && (
              <label>
                <input
                  type="checkbox"
                  checked={useIdInstead}
                  onChange={(e) => {
                    useIdentity(e.target.checked);
                    setDeposit(false);
                  }}
                />{' '}
                Dùng CCCD hai mặt thay cọc
              </label>
            )}
            {!!rule?.deposit &&
              q?.policy.collectAtBooking &&
              auth.hasPermission('rentals.handover') && (
                <fieldset>
                  <legend>Thông tin đặt cọc · {cash(rule.deposit)}</legend>
                  <label>
                    <input
                      type="radio"
                      name="depositTiming"
                      value="later"
                      checked={!depositNow}
                      onChange={() => setDeposit(false)}
                    />{' '}
                    Nhận khi giao đồ
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="depositTiming"
                      value="now"
                      checked={depositNow}
                      onChange={() => setDeposit(true)}
                    />{' '}
                    Nhận cọc ngay
                  </label>
                  {depositNow && (
                    <>
                      <p>{auth.user?.fullName} · Ghi nhận khi xác nhận đơn</p>
                      <label>
                        <input type="checkbox" required /> Đã nhận đủ {cash(rule.deposit)} tiền cọc
                      </label>
                      <label>
                        Hình thức nhận cọc
                        <select name="depositMethod">
                          <option value="CASH">Tiền mặt</option>
                          <option value="TRANSFER">Chuyển khoản</option>
                        </select>
                      </label>
                      <Field name="depositNote" label="Ghi chú cọc" />
                    </>
                  )}
                </fieldset>
              )}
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
                <select name="channel" value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option>Tại cửa hàng</option>
                  <option>Online</option>
                </select>
              </label>
              {(online || region !== 'LOCAL') && (
                <label>
                  Địa chỉ nhận hàng
                  <input
                    name="address"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    maxLength={1000}
                    required={online}
                    autoComplete="street-address"
                    placeholder="Số nhà, đường, phường/xã, tỉnh/thành"
                  />
                </label>
              )}
              {online && (!phoneValid || !address.trim()) && (
                <small role="status">
                  {!phoneValid && phone.trim()
                    ? 'Số điện thoại không hợp lệ.'
                    : 'Đơn online cần số điện thoại và địa chỉ nhận hàng.'}
                </small>
              )}
              {!serviceOnly && (
                <div>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!alter}
                      onChange={(e) => setAlter(e.target.checked ? 'Yêu cầu chỉnh sửa' : '')}
                    />{' '}
                    Yêu cầu chỉnh sửa
                  </label>
                  <input
                    name="alteration"
                    aria-label="Chi tiết Yêu cầu chỉnh sửa"
                    placeholder="Ghi chú, số đo hoặc yêu cầu"
                    value={alter}
                    onChange={(e) => setAlter(e.target.value)}
                  />
                </div>
              )}
              {!serviceOnly && (
                <div>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!wash}
                      onChange={(e) => setWash(e.target.checked ? 'Giặt lại' : '')}
                    />{' '}
                    Giặt lại
                  </label>
                  <input
                    name="wash"
                    aria-label="Chi tiết Giặt lại"
                    placeholder="Ghi chú, số đo hoặc yêu cầu"
                    value={wash}
                    onChange={(e) => setWash(e.target.value)}
                  />
                </div>
              )}
              {!!alter && !serviceOnly && (
                <>
                  <label>
                    Hạn sửa
                    <input
                      type="date"
                      key={blockStart}
                      name="alterBy"
                      max={blockStart}
                      defaultValue={blockStart}
                    />
                  </label>
                  <Field name="alterOwner" label="Người phụ trách sửa" />
                </>
              )}
              <Payment />
            </div>
          </section>
        </Form>
      </section>
    </>
  );
}
