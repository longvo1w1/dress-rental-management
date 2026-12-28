import { useState } from 'react';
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
  policy,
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
  const start =
    region === 'LOCAL' ? pickup : date.safeParse(wear).success ? dispatch(wear, region) : '';
  const r = useResource<Product[]>(
    wear ? '/wardrobe?start=' + (start || wear) + '&due=' + (due || wear) : '',
    auth.user?.activeBranch,
  );
  const selected = r.data?.filter((p) => items.includes(p._id)) ?? [],
    garments = selected.filter(isGarment),
    rule = garments.length === 1 ? policy(garments[0], region) : null,
    visible = r.data?.filter((p) => matchesProduct(p, search, category, size)) ?? [];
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
              : 'Đã thu ' + cash(selected.reduce((n, p) => n + p.price, 0)) + ' · Xác nhận đơn'
          }
          onSave={async (d) => {
            await api('/rentals', {
              method: 'POST',
              body: {
                ...Object.fromEntries(d),
                id,
                items,
                paid: true,
                total: selected.reduce((n, p) => n + p.price, 0),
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
              <strong>Ngày gửi {displayDate(start)}</strong>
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
          </div>
          {wear && (
            <>
              {region !== 'LOCAL' && (
                <div className="form-grid">
                  <Field name="address" label="Địa chỉ nhận hàng" />
                  <Field name="shippingNote" label="Đơn vị vận chuyển, mã vận đơn hoặc ghi chú" />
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
              {selected.length > 0 && (
                <div>
                  <strong>Đã chọn · {cash(selected.reduce((sum, p) => sum + p.price, 0))}</strong>
                  {selected.map((p) => (
                    <p key={p._id}>
                      {p.code} · {p.name} {p.size} {p.color} · {cash(p.price)}{' '}
                      <button type="button" onClick={() => I(items.filter((x) => x !== p._id))}>
                        Bỏ
                      </button>
                    </p>
                  ))}
                </div>
              )}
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
                        onChange={(e) => {
                          if (
                            e.target.checked &&
                            isGarment(p) &&
                            garments.length &&
                            !confirm(
                              'Thay ' +
                                garments[0].code +
                                ' bằng ' +
                                p.code +
                                '? Phụ kiện được giữ nguyên.',
                            )
                          )
                            return;
                          I(
                            e.target.checked
                              ? [
                                  ...(isGarment(p)
                                    ? items.filter((x) => !garments.some((g) => g._id === x))
                                    : items),
                                  p._id,
                                ]
                              : items.filter((x) => x !== p._id),
                          );
                        }}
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
                <p>
                  Trang phục · {cash(garments.reduce((s, p) => s + p.price, 0))}
                  <br />
                  Phụ kiện ·{' '}
                  {cash(selected.filter((p) => !isGarment(p)).reduce((s, p) => s + p.price, 0))}
                </p>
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
                    : garments.length === 1
                      ? 'Giá thuê đúng 300.000đ đang chờ xác nhận chính sách.'
                      : 'Chọn một trang phục chính hoặc một bộ. Chọn mẫu khác để đổi, vẫn giữ phụ kiện.'}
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
