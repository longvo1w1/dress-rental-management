import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageTitle, State, useResource } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import { cash, type Rental } from '../../../shared/rentals';
import { Num } from './Controls';
import './policies.css';
function Review({ o, reload }: { o: Rental; reload: () => void }) {
  const [amount, A] = useState(0),
    [reason, R] = useState(''),
    [error, E] = useState(''),
    [busy, B] = useState(false);
  const lines = Object.values(o.tracking ?? {}).filter((x) => x.actualReturnAt);
  const marked = lines.filter((x) => x.pending?.length);
  const [item, I] = useState((marked[0] ?? lines[0])?.id);
  async function resolve(n: number) {
    if (!reason.trim() || !item) return E('Chọn món và nhập lý do.');
    if (!confirm(n ? 'Xác nhận khoản phải thu ' + cash(n) + '?' : 'Miễn khoản phí này?')) return;
    B(true);
    try {
      await api('/rentals/' + o._id + '/reconcile', {
        method: 'POST',
        body: { item, reason, amount: n, expected: o.pendingFees },
      });
      reload();
    } catch (e) {
      E((e as Error).message);
    } finally {
      B(false);
    }
  }
  return (
    <section className="panel">
      <h3>
        <Link to={'/orders?id=' + o._id}>#{o._id.slice(-8)}</Link> · {o.fullName}
      </h3>
      <p>
        {o.pendingFees?.join(' · ')} · Phiên bản {o.pricing?.policy.version}
      </p>
      <div className="rp-grid">
        <label>
          Món cần đối soát
          <select value={item} onChange={(e) => I(e.target.value)}>
            {(marked.length ? marked : lines).map((x) => (
              <option key={x.id} value={x.id}>
                {o.lines.find((l) => l._id === x.id)?.code} · {x.actualLateDays} ngày trễ
              </option>
            ))}
          </select>
        </label>
        <Num label="Phụ thu xác nhận (đ)" n={amount} money set={A} />
      </div>
      {lines
        .filter((x) => x.id === item)
        .map((x) => (
          <p key={item}>
            {x.returnedBy} · Giao {new Date(x.actualPickupAt).toLocaleString('vi-VN')} · Nhận{' '}
            {new Date(x.actualReturnAt!).toLocaleString('vi-VN')}
          </p>
        ))}
      <label>
        Lý do
        <input value={reason} maxLength={500} onChange={(e) => R(e.target.value)} />
      </label>
      <div className="rp-pills">
        <button disabled={busy} onClick={() => resolve(0)}>
          Miễn phí
        </button>
        <button className="primary" disabled={!amount || busy} onClick={() => resolve(amount)}>
          Xác nhận khoản phải thu
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export default function FeeReview() {
  const r = useResource<Rental[]>('/rentals/pending-fees', useAuth().user?.activeBranch);
  return (
    <div className="rp">
      <PageTitle
        title="Chờ đối soát"
        description="Xử lý từng khoản, sau đó mở đơn để ghi nhận thanh toán và hoàn cọc."
      />
      <State {...r} empty={!r.data?.length} retry={r.reload} emptyTitle="Không có khoản chờ xử lý">
        {r.data?.map((o) => (
          <Review
            key={o._id + o.pendingFees?.join() + o.reconciliation?.length}
            o={o}
            reload={r.reload}
          />
        ))}
      </State>
    </div>
  );
}
