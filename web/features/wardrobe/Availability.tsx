import { Alerts } from '../rentals/Activity';
import { Link } from 'react-router-dom';
import { cash, displayDate, today, type Product, type Rental } from '../../../shared/rentals';
import { Thumbnail } from './Images';
import { useAuth } from '../../app/providers/AuthProvider';
export const album = (p: Product) => (p.images.length ? p.images : (p.modelImages ?? []));
export function conflict(p: Product, orders: Rental[], start: string, end: string) {
  return orders.find(
    (o) =>
      o.items.includes(p._id) &&
      !o.results?.[p._id] &&
      ['reserved', 'out'].includes(o.state) &&
      (o.state === 'out' || o.start <= end) &&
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
export function ProductHistory({ p, orders }: { p: Product; orders: Rental[] }) {
  const list = orders.filter((o) => o.items.includes(p._id));
  const finance = useAuth().hasPermission('finance.view');
  return (
    <details>
      <summary>Lịch và lịch sử · {list.length} đơn </summary>
      <p>
        Vị trí · {p.location || '—'}{' '}
        {finance && p.cost !== undefined ? ' · Giá nhập ' + cash(p.cost) : ''}
      </p>
      {list.map((o) => (
        <p key={o._id}>
          <Link to={'/orders?id=' + o._id}>
            <Alerts o={o} />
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
export function openProductFromSurface(target: EventTarget, open: () => void) {
  if (target instanceof Element && !target.closest('button, a, input, select, textarea, label'))
    open();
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
    <article
      className="panel product-surface"
      onClick={(e) => openProductFromSurface(e.target, open)}
    >
      <button aria-label={'Xem ' + p.code} className="catalog-photo" onClick={open}>
        {album(p).length ? <Thumbnail id={album(p)[0]} /> : 'Chưa có ảnh'}
      </button>
      <h3>{p.name}</h3>
      <p>
        {p.code} · {p.size} {p.color}
      </p>
      <strong>{p.price ? cash(p.price) : 'Chưa có giá'}</strong>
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
