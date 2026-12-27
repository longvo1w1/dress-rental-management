import '../finance/financial-intelligence.css';
import { Link } from 'react-router-dom';
import { useAuth } from '../../app/providers/AuthProvider';
import { PageTitle, State, useResource } from '../../shared/ui/components';
import { cash, today, shift, displayDate, type Rental } from '../../../shared/rentals';
import { Thumbnail } from '../wardrobe/Images';
import { state, Summary, matchesJob } from '../rentals/Orders';
import { totals, useLedger } from '../finance/Ledger';
export default function Dashboard() {
  const auth = useAuth(),
    r = useResource<Rental[]>(
      auth.hasPermission('rentals.view') ? '/rentals' : '',
      auth.user?.activeBranch,
    ),
    l = useLedger(),
    now = today(),
    next = shift(now, 1);
  const rows = r.data ?? [],
    pending = rows.filter((o) => o.state === 'reserved' && o.start <= now),
    returns = rows.filter((o) => o.state === 'out' && o.due <= now);
  const metrics = {
    'Cần giao': pending.filter((o) => o.region === 'LOCAL').length,
    'Gửi tỉnh': pending.filter((o) => o.region !== 'LOCAL').length,
    'Cần chuẩn bị': pending.filter((o) => !o.prepared).length,
    'Cần giặt': rows.filter((o) => matchesJob(o, 'Cần giặt')).length,
    'Cần sửa': rows.filter((o) => matchesJob(o, 'Cần sửa')).length,
    'Chờ hoàn cọc': rows.filter((o) => state(o) === 'Chờ hoàn cọc').length,
    'Chờ xử lý': rows.filter((o) => state(o) === 'Chờ xử lý').length,
    'Hẹn trả': returns.filter((o) => o.due === now).length,
    'Quá hạn': returns.filter((o) => o.due < now).length,
    ...(l.data
      ? {
          'Tiền thuê hôm nay': cash(totals(l.data, now).rent),
          'Cọc đang giữ': cash(totals(l.data).held),
        }
      : {}),
  };
  return (
    <div className="finance-command financial-intelligence">
      <PageTitle
        title="Tổng quan quản trị"
        description={'Công việc cửa hàng · ' + displayDate(now)}
      >
        {auth.hasPermission('rentals.create') && (
          <Link className="button primary" to="/rentals/new">
            Tạo đơn thuê
          </Link>
        )}
      </PageTitle>
      <State {...r} retry={r.reload}>
        <div className="finance-kpis">
          {Object.entries(metrics).map(([label, value]) => (
            <Link
              key={label}
              to={
                label === 'Tiền thuê hôm nay' || label === 'Cọc đang giữ'
                  ? '/expenses'
                  : '/orders?job=' + encodeURIComponent(label)
              }
              className="finance-kpi"
            >
              <span>{label}</span>
              <strong>{value}</strong>
            </Link>
          ))}
        </div>
        <div className="finance-grid">
          {[now, next].map((d) => {
            const list =
              d === now
                ? [
                    ...pending,
                    ...returns,
                    ...rows.filter((o) => o.state === 'returned' || state(o) === 'Chờ xử lý'),
                  ]
                : rows.filter(
                    (o) =>
                      (o.state === 'reserved' && o.start === next) ||
                      (o.state === 'out' && o.due === next),
                  );
            return (
              <section key={d} className="panel">
                <h2>
                  {d === now ? 'Hôm nay' : 'Ngày mai'} · {displayDate(d)}
                </h2>
                <State
                  loading={false}
                  error=""
                  retry={r.reload}
                  empty={!list.length}
                  emptyTitle="Chưa có đơn cần xử lý"
                  emptyDescription=""
                >
                  <div className="list">
                    {list.map((o) => (
                      <Link key={o._id} to={'/orders?id=' + o._id}>
                        {o.lines.map((p) => (
                          <Thumbnail key={p._id} id={p.images[0]} />
                        ))}
                        <Summary o={o} />
                        {o.work?.map((w) => (
                          <small key={w.id}>
                            {w.label} · {w.doneBy || 'Chưa xong'}
                          </small>
                        ))}
                        {state(o)}
                      </Link>
                    ))}
                  </div>
                </State>
              </section>
            );
          })}
        </div>
      </State>
    </div>
  );
}
