import { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  cash,
  displayDate,
  shift,
  today,
  type Product,
  type Rental,
} from '../../../shared/rentals';
import { Thumbnail } from './Images';
import { useAuth } from '../../app/providers/AuthProvider';
export const album = (p: Product) => (p.images.length ? p.images : (p.modelImages ?? []));
export function conflict(p: Product, orders: Rental[], start: string, end: string) {
  return orders.find(
    (o) =>
      o.items.includes(p._id) &&
      ['reserved', 'out'].includes(o.state) &&
      o.start <= end &&
      (o.due >= start || (o.state === 'out' && o.due < today())),
  );
}
export function availability(p: Product, orders: Rental[], start: string, end: string) {
  const o = conflict(p, orders, start, end);
  if (!o) return p.condition;
  return o.state === 'reserved'
    ? 'Đã đặt'
    : o.due < today()
      ? 'Quá hạn'
      : o.due === start
        ? 'Chờ trả'
        : 'Đang thuê';
}
export function Timeline({ rows, orders }: { rows: Product[]; orders: Rental[] }) {
  const [anchor, set] = useState(today()),
    [period, periodSet] = useState('7');
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = table.current?.querySelector<HTMLTableCellElement>('th[aria-current="date"]');
    if (table.current) table.current.scrollLeft = active ? Math.max(0, active.offsetLeft - 150) : 0;
  }, [anchor, period]);
  const first = period === 'month' ? anchor.slice(0, 7) + '-01' : anchor;
  const days = Array.from({ length: period === 'month' ? 31 : Number(period) }, (_, i) =>
    shift(first, i),
  ).filter((d) => period !== 'month' || d.slice(0, 7) === first.slice(0, 7));
  const create = useAuth().hasPermission('rentals.create');
  return (
    <section className="panel">
      <div className="actions">
        <input
          type="date"
          aria-label="Mốc lịch"
          value={anchor}
          onChange={(e) => set(e.target.value || today())}
        />
        <select aria-label="Khoảng lịch" value={period} onChange={(e) => periodSet(e.target.value)}>
          <option value="1">Ngày</option>
          <option value="7">Tuần</option>
          <option value="month">Tháng</option>
        </select>
        <button
          onClick={() => set(period === 'month' ? shift(first, -1) : shift(first, -days.length))}
        >
          Trước
        </button>
        <button onClick={() => set(today())}>Hôm nay</button>
        <button onClick={() => set(shift(first, days.length))}>Sau</button>
      </div>
      <div className="cv-agenda">
        {days.map((d) => (
          <details key={d} open={d === anchor}>
            <summary>
              {displayDate(d)} ·{' '}
              {rows.filter((p) => availability(p, orders, d, d) === 'Sẵn sàng').length} trống trên
              trang
            </summary>
            {rows.map((p) => {
              const o = conflict(p, orders, d, d);
              const target = o
                ? '/orders?id=' + o._id
                : create && d >= today() && p.condition === 'Sẵn sàng'
                  ? '/rentals/new?item=' + p._id + '&wear=' + d
                  : '';
              const label = p.code + ' · ' + p.size + ' · ' + availability(p, orders, d, d);
              return (
                <div key={p._id} className="cv-row">
                  <Thumbnail id={album(p)[0]} />
                  {target ? <Link to={target}>{label}</Link> : label}
                </div>
              );
            })}
          </details>
        ))}
      </div>
      <div className="table-wrap cv-timeline" ref={table}>
        <table className="rental-calendar">
          <thead>
            <tr>
              <th>Trang phục</th>
              {days.map((d) => (
                <th key={d} aria-current={d === anchor ? 'date' : undefined}>
                  {displayDate(d).slice(0, 5)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p._id}>
                <th>
                  <Thumbnail id={album(p)[0]} />
                  {p.code}
                  <small>
                    {p.name} · {p.size} {p.color}
                  </small>
                </th>
                {days.map((d) => {
                  const o = conflict(p, orders, d, d);
                  const past =
                    d < today()
                      ? orders.find((x) => x.items.includes(p._id) && x.start <= d && x.due >= d)
                      : null;
                  return (
                    <td key={d} className={d === anchor ? 'selected-date' : ''}>
                      {o ? (
                        <Link className="button" to={'/orders?id=' + o._id}>
                          {availability(p, orders, d, d)}
                        </Link>
                      ) : past ? (
                        <Link to={'/orders?id=' + past._id}>Đã trả</Link>
                      ) : p.condition !== 'Sẵn sàng' ? (
                        p.condition
                      ) : create && d >= today() ? (
                        <Link to={'/rentals/new?item=' + p._id + '&wear=' + d}>Còn trống</Link>
                      ) : d < today() ? (
                        '—'
                      ) : (
                        'Còn trống'
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export function ProductHistory({ p, orders }: { p: Product; orders: Rental[] }) {
  const list = orders.filter((o) => o.items.includes(p._id));
  const finance = useAuth().hasPermission('finance.view');
  return (
    <details>
      <summary>
        Lịch và lịch sử · {list.length} đơn{' '}
        {finance &&
          ' · ' +
            cash(list.reduce((s, o) => s + (o.lines.find((x) => x._id === p._id)?.price ?? 0), 0))}
      </summary>
      <p>
        Vị trí · {p.location || '—'}{' '}
        {finance && p.cost !== undefined ? ' · Giá nhập ' + cash(p.cost) : ''}
      </p>
      {list.map((o) => (
        <p key={o._id}>
          <Link to={'/orders?id=' + o._id}>
            {displayDate(o.start)} – {displayDate(o.due)} · {o.fullName}
          </Link>{' '}
          {o.wash} {o.alteration} {o.results?.[p._id]} {o.inspection} {o.resolution}
        </p>
      ))}
      {p.history?.map((h) => (
        <p key={h.at}>
          {new Date(h.at).toLocaleString('vi-VN')} · {h.condition}
        </p>
      ))}
    </details>
  );
}
export function ProductCard({
  p,
  open,
  href,
  status,
  count,
}: {
  p: Product;
  open: () => void;
  href: string;
  status: string;
  count: number;
}) {
  const can = useAuth().hasPermission('rentals.create');
  return (
    <article className="panel">
      <button aria-label={'Xem ' + p.code} className="catalog-photo" onClick={open}>
        {album(p).length ? <Thumbnail id={album(p)[0]} /> : 'Chưa có ảnh'}
      </button>
      <h3>{p.name}</h3>
      <p>
        {p.code} · {p.size} {p.color}
      </p>
      <strong>{cash(p.price)}</strong>
      <p className="cv-badge">
        {status} · Còn {count}
      </p>
      {can && status === 'Sẵn sàng' && (
        <Link className="button primary" to={href}>
          Chọn thuê
        </Link>
      )}
    </article>
  );
}
