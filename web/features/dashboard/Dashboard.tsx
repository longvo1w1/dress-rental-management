import { Wallet, PackageOpen, Undo2, ShieldCheck, ArrowUpRight, ChevronRight } from 'lucide-react';
import { useState } from 'react';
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
  const [tomorrow, set] = useState(false);
  const list = tomorrow
    ? rows.filter(
        (o) =>
          (o.state === 'reserved' && o.start === next) || (o.state === 'out' && o.due === next),
      )
    : [
        ...returns,
        ...pending,
        ...rows.filter(
          (o) =>
            o.state === 'returned' ||
            (state(o) === 'Chờ xử lý' && !['reserved', 'out'].includes(o.state)),
        ),
      ];
  const jobs = [
    'Quá hạn',
    'Cần chuẩn bị',
    'Cần giao',
    'Gửi tỉnh',
    'Đã trả một phần',
    'Chờ thu phụ phí',
    'Chờ hoàn cọc',
    'Cần giặt',
    'Cần sửa',
    'Chờ xử lý',
  ];
  const metrics = [
    ...(l.data
      ? [
          [
            'Doanh thu đơn hôm nay',
            cash(totals(l.data, now, now).rent),
            '/expenses?day=' + now + '&kind=revenue',
          ],
        ]
      : []),
    ...(auth.hasPermission('rentals.view')
      ? [
          [
            'Giao hôm nay',
            String(pending.filter((o) => o.start === now).length),
            '/orders?job=Giao hôm nay',
          ],
          [
            'Hẹn trả hôm nay',
            String(returns.filter((o) => o.due === now).length),
            '/orders?job=Hẹn trả',
          ],
        ]
      : []),
    ...(l.data ? [['Cọc đang giữ', cash(totals(l.data).held), '/deposits']] : []),
  ];
  return (
    <>
      <PageTitle title="Tổng quan" description={'Hoạt động cửa hàng · ' + displayDate(now)} />
      {l.error && <p role="alert">{l.error}</p>}
      <State {...r} retry={r.reload}>
        <div className="cv-metrics">
          {metrics.map(([title, value, path]) => {
            const Icon =
              title === 'Doanh thu đơn hôm nay'
                ? Wallet
                : title === 'Giao hôm nay'
                  ? PackageOpen
                  : title === 'Hẹn trả hôm nay'
                    ? Undo2
                    : ShieldCheck;
            return (
              <Link key={title} to={path}>
                <span>
                  <Icon aria-hidden size={17} />
                  {title}
                  <ArrowUpRight size={15} aria-hidden />
                </span>
                <strong>{value}</strong>
              </Link>
            );
          })}
        </div>
        {auth.hasPermission('rentals.view') && (
          <div className="cv-day">
            <section className="panel">
              <div className="actions day-title">
                <h2>Lịch giao nhận</h2>
                <div className="day-switch">
                  {['Hôm nay', 'Ngày mai'].map((x, i) => (
                    <button
                      key={x}
                      className={tomorrow === !!i ? 'primary' : ''}
                      onClick={() => set(!!i)}
                    >
                      {x}
                    </button>
                  ))}
                </div>
              </div>
              {!list.length && <p>Chưa có đơn cần xử lý.</p>}
              {list.map((o) => (
                <Link key={o._id} className="cv-row" to={'/orders?id=' + o._id}>
                  <Thumbnail id={o.lines[0]?.images[0]} />
                  <div>
                    <Summary o={o} />
                  </div>
                  <div>
                    <span className={'cv-badge ' + (state(o) === 'Quá hạn' ? 'late' : '')}>
                      {state(o)}
                    </span>
                    <small>
                      #{o._id.slice(-8).toUpperCase()} · {cash(o.amount)}
                    </small>
                  </div>
                </Link>
              ))}
            </section>
            <section className="panel">
              <h2>Công việc cần xử lý</h2>
              {jobs.map((j) => (
                <Link className="cv-row" key={j} to={'/orders?job=' + encodeURIComponent(j)}>
                  {j}
                  <b>
                    {rows.filter((o) => matchesJob(o, j)).length}
                    <ChevronRight size={14} aria-hidden />
                  </b>
                </Link>
              ))}
            </section>
          </div>
        )}
      </State>
    </>
  );
}
