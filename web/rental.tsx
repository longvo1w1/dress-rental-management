import { useState, useEffect } from 'react';
import { api, cash, date, fields, type Row, type Shop, type Run } from './api';
import { dispatchDay, shiftDay, validDay, type Region, depositPolicy } from '../shared/rules';
import { Button } from './Button';
export const methods = (
  <select name="method">
    <option value="CASH">Tiền mặt</option>
    <option value="BANK_TRANSFER">Chuyển khoản</option>
  </select>
);
const conditions = ['Sẵn sàng', 'Bẩn', 'Hư hỏng', 'Thiếu'];
export function Upload({ kind, id, run }: { kind: string; id: string; run: Run }) {
  return (
    <label className="upload">
      +{' '}
      {
        {
          front: 'CCCD trước',
          back: 'CCCD sau',
          product: 'Thêm ảnh',
          in: 'Ảnh lúc trả',
          out: 'Ảnh lúc giao',
        }[kind]
      }
      <input
        type="file"
        hidden
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) run('photo/upload/' + id + '/' + kind, f);
          e.target.value = '';
        }}
      />
    </label>
  );
}
function ImageFile({ p }: { p: Row }) {
  const [src, set] = useState('');
  useEffect(() => {
    let live = true,
      url = '';
    api('photo/' + p.id)
      .then((v) => {
        url = v;
        if (live) set(v);
        else URL.revokeObjectURL(v);
      })
      .catch(() => set(''));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [p.id]);
  return src ? <img src={src} alt="Ảnh sản phẩm" /> : null;
}
export type Props = { s: Shop; run: Run; search: string };
const match = (q: string, ...values: string[]) =>
  values.join(' ').toLowerCase().includes(q.toLowerCase());
export function Catalog({ s, run, search }: Props) {
  const [wear, set] = useState(s.today);
  const busy = useBusy(wear, wear, s);
  return (
    <>
      {s.role !== 'staff' && (
        <details>
          <summary>+ Thêm sản phẩm</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = e.currentTarget,
                b = fields(f);
              run('rental/product', { ...b, price: +b.price, value: +b.value }, () => f.reset());
            }}
          >
            {Object.entries({
              code: 'Mã',
              name: 'Tên',
              price: 'Giá thuê',
              value: 'Giá trị',
              size: 'Size',
              color: 'Màu',
              note: 'Ghi chú',
            }).map(([k, v], i) => (
              <input
                key={k}
                name={k}
                placeholder={v}
                required={i < 4}
                type={i === 2 || i === 3 ? 'number' : 'text'}
              />
            ))}
            <select name="category">
              {['Váy', 'Giày', 'Túi', 'Phụ kiện'].map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select name="condition">
              {conditions.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <button>Lưu sản phẩm</button>
          </form>
        </details>
      )}
      <label>
        Lịch trống ngày mặc
        <input type="date" value={wear} onChange={(e) => set(e.target.value)} />
      </label>
      <div className="grid">
        {s.products
          .filter((p) => match(search, p.name, p.code))
          .map((p) => (
            <article key={p.id}>
              <div className="gallery">
                {s.photos
                  .filter((x) => x.subject === p.id)
                  .map((x, i) => (
                    <div key={x.id}>
                      <ImageFile p={x} />
                      {s.role !== 'staff' && (
                        <>
                          <Button onClick={() => run('photo/cover/' + x.id + '/product', {})}>
                            {i ? 'Đưa lên đầu' : 'Ảnh bìa'}
                          </Button>
                          <Button onClick={() => run('photo/remove/' + x.id + '/product', {})}>
                            Xóa
                          </Button>
                        </>
                      )}
                    </div>
                  ))}
              </div>
              <h3>
                {p.code} · {p.name}
              </h3>
              {p.size} {p.color} · {cash(p.price)} <p>{p.note}</p>
              <b>
                {p.condition !== 'Sẵn sàng'
                  ? p.condition
                  : busy
                    ? busy.includes(p.id)
                      ? 'Đã giữ'
                      : 'Còn trống'
                    : 'Đang kiểm tra'}
              </b>
              {s.role !== 'staff' && (
                <div className="row">
                  <Upload id={p.id} kind="product" run={run} />
                  <select
                    value={p.condition}
                    onChange={(e) =>
                      run('rental/condition', { id: p.id, condition: e.target.value })
                    }
                  >
                    {conditions.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </div>
              )}
            </article>
          ))}
      </div>
    </>
  );
}
function useBusy(from: string, to: string, s: Shop) {
  const [busy, set] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    set(null);
    if (validDay(from) && validDay(to) && from <= to)
      api('rental/availability', { from, to })
        .then((v) => {
          if (live) set(v);
        })
        .catch(() => {});
    return () => {
      live = false;
    };
  }, [from, to, s]);
  return busy;
}
export function NewOrder({ s, run, close }: Props & { close: () => void }) {
  const [wear, W] = useState(''),
    [due, D] = useState(''),
    [start, S] = useState(''),
    [region, R] = useState('LOCAL'),
    [name, N] = useState(''),
    [ids, I] = useState<string[]>([]),
    [q, Q] = useState('');
  const from =
    region === 'LOCAL' ? start : validDay(wear) ? dispatchDay(wear, region as Region) : '';
  const busy = useBusy(from || wear, due || wear, s);
  const available = s.products.filter(
    (x) => busy && !busy.includes(x.id) && x.condition === 'Sẵn sàng',
  );
  const selected = available.filter((x) => ids.includes(x.id)),
    dress = selected.filter((x) => x.category === 'Váy');
  const ok = dress.length === 1 && dress[0].price !== 300000 && ids.length === selected.length;
  const total = selected.reduce((n, x) => n + x.price, 0);
  const [key] = useState(() => crypto.randomUUID());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        run(
          'rental/reserve',
          {
            ...fields(e.currentTarget),
            id: key,
            wear,
            due,
            start: from,
            region,
            name,
            products: ids,
          },
          close,
        );
      }}
    >
      <h2>Đơn mới</h2>
      <input
        required
        name="phone"
        type="tel"
        placeholder="Số điện thoại"
        onChange={(e) => N(s.customers.find((x) => x.phone === e.target.value)?.name || '')}
      />
      <input required value={name} onChange={(e) => N(e.target.value)} placeholder="Tên khách" />
      <select name="channel">
        <option>Tại cửa hàng</option>
        <option>Online</option>
      </select>
      <label>
        Ngày mặc
        <input
          required
          type="date"
          min={s.today}
          value={wear}
          onChange={(e) => W(e.target.value)}
        />
      </label>
      <select value={region} onChange={(e) => R(e.target.value)}>
        <option value="LOCAL">Nội thành</option>
        <option value="SOUTH">Miền Nam</option>
        <option value="CENTRAL">Miền Trung</option>
        <option value="NORTH">Miền Bắc</option>
      </select>
      {region === 'LOCAL' ? (
        <label>
          Ngày giao
          <input
            required
            type="date"
            min={s.today}
            max={wear}
            onChange={(e) => S(e.target.value)}
          />
        </label>
      ) : (
        <b>Gửi hàng {date(from)}</b>
      )}
      <label>
        Hẹn trả
        <input required type="date" min={wear} onChange={(e) => D(e.target.value)} />
      </label>
      {wear && (
        <>
          <input placeholder="Tìm mã hoặc tên sản phẩm" onChange={(e) => Q(e.target.value)} />
          <div className="choices">
            {available
              .filter((p) => match(q, p.code, p.name))
              .map((p) => {
                const photo = s.photos.find((x) => x.subject === p.id);
                return (
                  <label key={p.id}>
                    <input
                      type="checkbox"
                      checked={ids.includes(p.id)}
                      onChange={(e) =>
                        I(e.target.checked ? [...ids, p.id] : ids.filter((i) => i !== p.id))
                      }
                    />
                    {photo && <ImageFile p={photo} />}
                    {p.code} {p.name} {p.size} {p.color} · {cash(p.price)}
                  </label>
                );
              })}
          </div>
          {!available.length && 'Chưa có sản phẩm trống'}
          {ids.length !== selected.length && (
            <Button onClick={() => I([])}>Lịch đã thay đổi · Chọn lại</Button>
          )}
        </>
      )}
      <input name="alteration" placeholder="Yêu cầu chỉnh sửa" />
      <input name="wash" placeholder="Yêu cầu giặt" />
      {methods}
      {ok ? (
        <b>
          {dress[0].price < 300000 && region === 'LOCAL'
            ? 'Cần ảnh hai mặt CCCD'
            : 'Cọc lúc giao ' +
              cash(
                depositPolicy(
                  dress[0].price,
                  region === 'LOCAL' ? 'LOCAL' : 'PROVINCE',
                  dress[0].value,
                ).amount,
              )}
        </b>
      ) : (
        <small>Chọn một váy. Giá đúng 300.000đ và nhiều váy đang chờ xác nhận.</small>
      )}
      <button disabled={!ok || from < s.today}>Đã thu {cash(total)} · Xác nhận đơn</button>
      <Button onClick={close}>Quay lại</Button>
    </form>
  );
}
export function Orders({ s, run, search, board = false }: { board?: boolean } & Props) {
  const tomorrow = shiftDay(s.today, 1);
  return (
    <>
      {(board ? ['Cần xử lý', 'Ngày mai'] : ['Danh sách']).map((group) => (
        <section key={group}>
          <h2>{group}</h2>
          {s.orders.map((o) => {
            const reserved = o.state === 'reserved',
              out = o.state === 'out',
              returned = o.state === 'returned';
            if (
              board &&
              !(group === 'Ngày mai'
                ? reserved && o.startday === tomorrow
                : (reserved && o.startday <= s.today) || (out && o.due <= s.today) || returned)
            )
              return null;
            const items = s.items
              .filter((i) => i.rental === o.id)
              .map(
                (i) =>
                  ({ ...s.products.find((p) => p.id === i.product)!, result: i.result }) as Row,
              );
            if (!match(search, o.name, o.phone, ...items.flatMap((i) => [i.code, i.name])))
              return null;
            const photos = s.photos.filter((p) => p.subject === o.id);
            return (
              <details key={o.id}>
                <summary>
                  <strong>
                    {o.name} · {o.phone}
                  </strong>
                  <p>
                    {reserved
                      ? (o.region === 'LOCAL'
                          ? 'Giao'
                          : 'Gửi ' +
                            (
                              { SOUTH: 'miền Nam', CENTRAL: 'miền Trung', NORTH: 'miền Bắc' } as Row
                            )[o.region]) +
                        ' ' +
                        date(o.startday)
                      : out
                        ? (o.due < s.today ? 'Quá hạn ' : 'Nhận trả ') + date(o.due)
                        : returned
                          ? 'Chờ hoàn cọc'
                          : 'Hoàn tất'}{' '}
                    · {items.map((i) => i.code + ' ' + i.name).join(', ')}
                  </p>
                  {!o.prepared && (
                    <b>
                      {o.alteration} {o.wash}
                    </b>
                  )}
                </summary>
                <p>
                  {o.channel} · Mặc {date(o.wear)} · Trả {date(o.due)}
                </p>
                Thuê {cash(o.amount)} · Cọc {cash(o.deposit)}
                <p>
                  {o.handover} {o.inspection}
                </p>
                {photos.map((p) => (
                  <details key={p.id}>
                    <summary>
                      {
                        { front: 'CCCD trước', back: 'CCCD sau', in: 'Ảnh trả', out: 'Ảnh giao' }[
                          p.kind as string
                        ]
                      }
                    </summary>
                    {(s.role === 'admin' ||
                      (s.role === 'manager' && ['in', 'out'].includes(p.kind))) && (
                      <PrivatePhoto p={p} run={run} admin={s.role === 'admin'} />
                    )}
                  </details>
                ))}
                {reserved &&
                  o.identity_required &&
                  ['front', 'back']
                    .filter((k) => !photos.some((p) => p.kind === k))
                    .map((k) => <Upload key={k} kind={k} id={o.id} run={run} />)}
                {!o.prepared && (
                  <Button onClick={() => run('rental/prepare', { id: o.id })}>
                    Đã chuẩn bị xong
                  </Button>
                )}
                {(reserved || out || returned) && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const b = fields(e.currentTarget);
                      run('rental/' + (reserved ? 'handover' : out ? 'inspect' : 'refund'), {
                        id: o.id,
                        method: b.method,
                        note: b.note,
                        results: Object.fromEntries(items.map((i) => [i.id, b[i.id]])),
                      });
                    }}
                  >
                    {!returned && (
                      <>
                        {items.map((i) => (
                          <label key={i.id}>
                            {i.name} · {i.condition}
                            {reserved ? (
                              <input type="checkbox" name={i.id} required value="OK" />
                            ) : (
                              <select name={i.id} required defaultValue="">
                                <option value="">Kiểm tra</option>
                                {conditions.map((x) => (
                                  <option key={x} value={x}>
                                    {x === 'Sẵn sàng' ? 'Đầy đủ' : x}
                                  </option>
                                ))}
                              </select>
                            )}
                          </label>
                        ))}
                        <input name="note" placeholder="Ghi chú" />
                        <Upload kind={out ? 'in' : 'out'} id={o.id} run={run} />
                      </>
                    )}
                    {!out && +o.deposit > 0 && methods}
                    {(!returned || s.role !== 'staff') && (
                      <button disabled={reserved && (!o.prepared || o.startday !== s.today)}>
                        {reserved
                          ? +o.deposit
                            ? 'Đã thu cọc và giao'
                            : 'Xác nhận giao'
                          : out
                            ? 'Hoàn tất kiểm tra'
                            : 'Hoàn ' + cash(o.deposit)}
                      </button>
                    )}
                  </form>
                )}
                {!reserved &&
                  !out &&
                  items.map((i) => (
                    <p key={i.id}>
                      {i.name} · {i.result}
                    </p>
                  ))}
              </details>
            );
          })}
        </section>
      ))}
    </>
  );
}
function PrivatePhoto({ p, run, admin }: { p: Row; run: Run; admin: boolean }) {
  const [show, set] = useState(false);
  return (
    <>
      <Button onClick={() => set(!show)}>{show ? 'Ẩn' : 'Xem ảnh'}</Button>
      {show && <ImageFile p={p} />}
      {admin && (
        <Button
          onClick={() => {
            if (confirm('Xóa ảnh vĩnh viễn?')) run('photo/remove/' + p.id + '/' + p.kind, {});
          }}
        >
          Xóa ảnh
        </Button>
      )}
    </>
  );
}
