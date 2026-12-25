import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { PageTitle, Field, Form, State, useResource } from '../../shared/ui/components';
import { Thumbnail } from '../wardrobe/Images';
import {
  cash,
  date,
  dispatch,
  displayDate,
  policy,
  today,
  type Product,
} from '../../../shared/rentals';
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
  const auth = useAuth(),
    [params] = useSearchParams(),
    go = useNavigate(),
    [id] = useState(() => crypto.randomUUID());
  const [wear, W] = useState(params.get('wear') || ''),
    [region, R] = useState('LOCAL'),
    [pickup, S] = useState(''),
    [due, D] = useState(''),
    [search, Q] = useState(''),
    [items, I] = useState<string[]>(params.getAll('item')),
    [name, N] = useState(''),
    [phone, F] = useState('');
  const start =
    region === 'LOCAL' ? pickup : date.safeParse(wear).success ? dispatch(wear, region) : '';
  const r = useResource<Product[]>(
    wear ? '/wardrobe?start=' + (start || wear) + '&due=' + (due || wear) : '',
    auth.user?.activeBranch,
  );
  const selected = r.data?.filter((p) => items.includes(p._id)) ?? [],
    dresses = selected.filter((p) => p.category === 'Váy'),
    rule = dresses.length === 1 ? policy(dresses[0], region) : null;
  const matches = useResource<{ fullName: string; phone: string }[]>(
    phone.length >= 8 && auth.hasPermission('customers.create')
      ? '/customers/duplicates?phone=' + encodeURIComponent(phone)
      : '',
    auth.user?.activeBranch,
  );
  const known = phone.length >= 8 ? matches.data?.[0] : null;
  return (
    <>
      <PageTitle title="Tạo đơn thuê" description="Chọn ngày mặc để xem những món còn trống." />
      <section className="panel">
        <Form
          disabled={
            !rule ||
            !start ||
            start < today() ||
            !due ||
            selected.length !== items.length ||
            r.loading
          }
          submit={'Đã thu ' + cash(selected.reduce((n, p) => n + p.price, 0)) + ' · Xác nhận đơn'}
          onSave={async (d) => {
            await api('/rentals', {
              method: 'POST',
              body: {
                ...Object.fromEntries(d),
                id,
                items,
                wear,
                region,
                start,
                due,
                fullName: known?.fullName ?? name,
                phone,
              },
            });
            go('/orders?id=' + id);
          }}
        >
          <div className="form-grid">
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
              <label>
                Tìm váy và phụ kiện
                <input type="search" value={search} onChange={(e) => Q(e.target.value)} />
              </label>
              <State
                {...r}
                retry={r.reload}
                empty={!r.data?.length}
                emptyTitle="Không có món trống"
              >
                <div className="form-grid">
                  {r.data
                    ?.filter((p) =>
                      (p.code + p.name + p.size + p.color)
                        .toLowerCase()
                        .includes(search.toLowerCase()),
                    )
                    .map((p) => (
                      <label className="panel" key={p._id}>
                        <Thumbnail id={p.images[0]} />
                        <input
                          type="checkbox"
                          checked={items.includes(p._id)}
                          onChange={(e) =>
                            I(
                              e.target.checked
                                ? [...items, p._id]
                                : items.filter((x) => x !== p._id),
                            )
                          }
                        />
                        {p.code} · {p.name} {p.size} {p.color} · {cash(p.price)}
                      </label>
                    ))}
                </div>
              </State>
              {items.length !== selected.length && (
                <button type="button" onClick={() => I([])}>
                  Lịch thay đổi · Chọn lại
                </button>
              )}
              <p>
                {rule
                  ? rule.identity
                    ? 'Cần ảnh hai mặt CCCD trước khi giao'
                    : 'Cọc lúc giao ' + cash(rule.deposit)
                  : 'Chọn một váy. Giá đúng 300.000đ và nhiều váy đang chờ chính sách.'}
              </p>
              <div className="form-grid">
                <label>
                  Số điện thoại
                  <input type="tel" required value={phone} onChange={(e) => F(e.target.value)} />
                </label>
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
            </>
          )}
        </Form>
      </section>
    </>
  );
}
