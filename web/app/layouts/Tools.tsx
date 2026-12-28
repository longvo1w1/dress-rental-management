import { useEffect, useState } from 'react';
import { Bell, Search, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { visibleNavigation } from '../navigation';
import { Modal, useResource, State } from '../../shared/ui/components';
import type { Product, Rental } from '../../../shared/rentals';
const fold = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
export function Tools() {
  const a = useAuth(),
    [panel, set] = useState(''),
    close = () => set('');
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault();
        set('Tìm kiếm');
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <div className="cv-tools">
      <button aria-label="Tìm kiếm" onClick={() => set('Tìm kiếm')}>
        <Search size={17} />
        <span>Tìm kiếm · Ctrl K</span>
      </button>
      {a.hasPermission('rentals.create') && (
        <Link className="cv-create" to="/rentals/new">
          <Plus size={16} />
          Tạo đơn
        </Link>
      )}
      {a.hasPermission('notifications.view') && (
        <button aria-label="Thông báo" onClick={() => set('Thông báo')}>
          <Bell size={18} />
        </button>
      )}
      {panel && (
        <Modal title={panel} close={close}>
          {panel === 'Thông báo' ? <Notifications /> : <Finder close={close} />}
        </Modal>
      )}
    </div>
  );
}
function Notifications() {
  const r = useResource<{
    items: { _id: string; title?: string; message?: string; type: string; createdAt: string }[];
  }>('/notifications');
  return (
    <State
      {...r}
      retry={r.reload}
      empty={!r.data?.items.length}
      emptyTitle="Chưa có thông báo"
      emptyDescription=""
    >
      <div>
        {r.data?.items.map((n) => (
          <p key={n._id}>
            <strong>{n.title || n.type}</strong> · {new Date(n.createdAt).toLocaleString('vi-VN')}
            <br />
            {n.message}
          </p>
        ))}
      </div>
    </State>
  );
}
function Finder({ close }: { close: () => void }) {
  const a = useAuth(),
    [q, Q] = useState(''),
    [term, T] = useState('');
  useEffect(() => {
    const id = setTimeout(() => T(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  const active = term && a.hasPermission('rentals.view'),
    products = useResource<Product[]>(active ? '/wardrobe' : ''),
    orders = useResource<Rental[]>(active ? '/rentals' : ''),
    customers = useResource<{ items: { _id: string; fullName: string; phone: string }[] }>(
      term && a.hasPermission('customers.view')
        ? '/customers?search=' + encodeURIComponent(term)
        : '',
    );
  const match = (s: string) => fold(s).includes(fold(term));
  const entries = [
    ...visibleNavigation(a.hasPermission)
      .flatMap((g) => g.items)
      .filter((x) => match(x.name))
      .map((x) => [x.path, x.name]),
    ...(term
      ? (products.data ?? [])
          .filter((p) => match(p.code + ' ' + p.name))
          .slice(0, 6)
          .map((p) => ['/products?id=' + p._id, p.code + ' · ' + p.name])
      : []),
    ...(term
      ? (orders.data ?? [])
          .filter((o) => match(o.fullName + ' ' + o.phone + ' ' + o._id))
          .slice(0, 6)
          .map((o) => ['/orders?id=' + o._id, 'Đơn · ' + o.fullName + ' · ' + o.start])
      : []),
    ...(term
      ? (customers.data?.items ?? []).map((c) => [
          '/customers?q=' + encodeURIComponent(c.phone || c.fullName),
          'Khách · ' + c.fullName + ' ' + c.phone,
        ])
      : []),
  ];
  return (
    <div className="cv-search">
      <input
        autoFocus
        type="search"
        aria-label="Tìm trong cửa hàng"
        placeholder="Trang, mã sản phẩm, khách, đơn thuê"
        value={q}
        onChange={(e) => Q(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && term === q.trim())
            e.currentTarget.parentElement?.querySelector('a')?.click();
        }}
      />
      {term === q.trim() &&
        entries.map(([path, name], i) => (
          <Link key={path + i} to={path} onClick={close}>
            {name}
          </Link>
        ))}
      {term !== q.trim() ? (
        <p>Đang tìm…</p>
      ) : (
        !entries.length && (
          <p>
            {products.loading || orders.loading || customers.loading
              ? 'Đang tìm…'
              : 'Không tìm thấy kết quả'}
          </p>
        )
      )}
      {products.error || orders.error || customers.error}
    </div>
  );
}
