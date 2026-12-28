import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { PageTitle, State, useResource } from '../../shared/ui/components';
import { displayDate, type Rental } from '../../../shared/rentals';
import { Thumbnail } from '../wardrobe/Images';
export default function Care() {
  const auth = useAuth(),
    r = useResource<Rental[]>('/rentals', auth.user?.activeBranch),
    [filter, F] = useState('Đang chờ'),
    [busy, B] = useState(false),
    [error, E] = useState('');
  const jobs = (r.data ?? [])
    .flatMap((o) =>
      (o.work ?? [])
        .filter((t) => /^(Giặt|Sửa)/.test(t.label))
        .map((t) => ({
          o,
          t,
          p: o.lines.find((l) => l._id === t.item),
          status: t.doneAt
            ? 'Hoàn tất'
            : (t.startedAt ? 'Đang ' : 'Cần ') + (t.label.startsWith('Giặt') ? 'giặt' : 'sửa'),
        })),
    )
    .filter((j) => (filter === 'Đang chờ' ? !j.t.doneAt : j.status === filter))
    .sort((a, b) => a.o.start.localeCompare(b.o.start));
  return (
    <>
      <PageTitle title="Giặt và sửa" description="Theo ngày giao gần nhất" />
      <div className="actions">
        {['Đang chờ', 'Cần giặt', 'Đang giặt', 'Cần sửa', 'Đang sửa', 'Hoàn tất'].map((x) => (
          <button key={x} className={filter === x ? 'primary' : ''} onClick={() => F(x)}>
            {x}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <State
        {...r}
        retry={r.reload}
        empty={!jobs.length}
        emptyTitle="Không có công việc"
        emptyDescription=""
      >
        <section className="panel">
          {jobs.map(({ o, t, status, p }) => (
            <div className="cv-row" key={o._id + t.id}>
              <Thumbnail id={p?.images[0]} />
              <Link to={'/orders?id=' + o._id}>
                <strong>
                  {t.label} · {p?.code} {p?.size}
                </strong>
                <small>
                  {t.label.startsWith('Giặt') ? o.wash : o.alteration} · Giao {displayDate(o.start)}
                </small>
              </Link>
              <span>
                {status} · {t.doneBy || t.startedBy || 'Chưa nhận'}
              </span>
              {!t.doneAt && auth.hasPermission('rentals.prepare') && (
                <button
                  disabled={busy}
                  onClick={async () => {
                    B(true);
                    E('');
                    try {
                      await api('/rentals/' + o._id + '/prepare', {
                        method: 'POST',
                        body: { task: t.id, start: !t.startedAt },
                      });
                      r.reload();
                    } catch (e) {
                      E((e as Error).message);
                    } finally {
                      B(false);
                    }
                  }}
                >
                  {t.startedAt ? 'Hoàn tất' : 'Bắt đầu'}
                </button>
              )}
            </div>
          ))}
        </section>
      </State>
    </>
  );
}
