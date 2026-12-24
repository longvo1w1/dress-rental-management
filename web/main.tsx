import { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Plus, LogOut, Flower2 } from 'lucide-react';
import { api, cash, date, time, fields, type Run, type Shop } from './api';
import { Orders, NewOrder, Catalog, methods } from './rental';
import { Hr } from './Hr';
import { Button } from './Button';
import './style.css';
import { Toast, useToast } from './Toast';
const menu = [
  'Tổng quan',
  'Đơn thuê',
  'Sản phẩm',
  'Khách hàng',
  'Thu chi',
  'Nhân sự',
  'Báo cáo',
  'Cài đặt',
];
const local = (s: string) =>
  new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
function App() {
  const [s, set] = useState<Shop>(),
    [tab, T] = useState(0),
    [search, Q] = useState(''),
    { message, notify: M } = useToast(),
    [busy, B] = useState(false);
  const lock = useRef(false);
  const load = async () => set(await api('shop'));
  useEffect(() => {
    load().catch(() => set(undefined));
  }, []);

  function go(i: number) {
    T(i);
    Q('');
    window.scrollTo(0, 0);
  }
  const run: Run = async (path, data, done) => {
    if (lock.current) return;
    lock.current = true;
    B(true);
    try {
      await api(path, data);
      done?.();
      if (path === 'logout') {
        sessionStorage.clear();
        set(undefined);
        go(0);
      } else {
        await load();
        M('Đã lưu');
      }
    } catch (e) {
      const msg = (e as Error).message;
      M(msg);
      if (msg === 'Vui lòng đăng nhập') set(undefined);
    } finally {
      lock.current = false;
      B(false);
    }
  };
  const toast = <Toast message={message} />;
  const brand = (
    <strong className="brand">
      <Flower2 /> Atelier
    </strong>
  );
  if (!s)
    return (
      <main className="login">
        {brand}
        <h1>Đăng nhập</h1>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run('login', fields(e.currentTarget));
          }}
        >
          <input name="login" required placeholder="Tài khoản" />
          <input type="password" name="password" required placeholder="Mật khẩu" />
          <button disabled={busy}>Đăng nhập</button>
        </form>
        {toast}
      </main>
    );
  const props = { s, run, search };
  const sum = (k: string, today = false) =>
    s.ledger
      .filter((x) => x.kind === k && (!today || local(x.at) === s.today))
      .reduce((n, x) => n + Number(x.amount), 0);
  const held = sum('deposit') - sum('refund');
  const manage = s.role !== 'staff';
  return (
    <>
      <header>
        {brand}
        <select
          aria-label="Chi nhánh"
          value={s.branch}
          onChange={(e) => {
            sessionStorage.setItem('branch', e.target.value);
            location.reload();
          }}
        >
          {s.branches.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <Button aria-label="Đăng xuất" onClick={() => run('logout', {})}>
          <LogOut size={17} />
        </Button>
      </header>
      <nav>
        {menu.map((x, i) =>
          (!manage && [4, 6].includes(i)) || (s.role !== 'admin' && i === 7) ? null : (
            <Button key={x} aria-current={tab === i} onClick={() => go(i)}>
              {x}
            </Button>
          ),
        )}
      </nav>
      <main aria-busy={busy}>
        <div className="row">
          <h1>{menu[tab] || 'Tạo đơn'}</h1>
          {tab !== 8 && (
            <Button variant="primary" onClick={() => go(8)}>
              <Plus size={18} /> Tạo đơn
            </Button>
          )}
        </div>
        {tab < 4 && (
          <input
            type="search"
            placeholder="Tên, điện thoại hoặc mã váy"
            value={search}
            onChange={(e) => Q(e.target.value)}
          />
        )}
        {tab === 0 && (
          <>
            <h2>Hôm nay · {date(s.today)}</h2>
            <div className="grid stats">
              {[
                ['Thuê đã thu', cash(sum('rent', true))],
                ['Cọc đang giữ', cash(held)],
                [
                  'Cần giao',
                  s.orders.filter(
                    (o) => o.startday === s.today && o.state === 'reserved' && o.region === 'LOCAL',
                  ).length,
                ],
                [
                  'Gửi tỉnh',
                  s.orders.filter(
                    (o) => o.startday === s.today && o.state === 'reserved' && o.region !== 'LOCAL',
                  ).length,
                ],
                ['Hẹn trả', s.orders.filter((o) => o.due === s.today && o.state === 'out').length],
                ['Quá hạn', s.orders.filter((o) => o.due < s.today && o.state === 'out').length],
                [
                  'Cần chuẩn bị',
                  s.orders.filter((o) => !o.prepared && o.startday <= s.today).length,
                ],
              ].map(([k, v]) => (
                <article key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </article>
              ))}
            </div>
            <Orders {...props} board />
          </>
        )}
        {tab === 1 && <Orders {...props} />}
        {tab === 2 && <Catalog {...props} />}
        {tab === 3 &&
          s.customers
            .filter((x) => (x.name + x.phone).toLowerCase().includes(search.toLowerCase()))
            .map((x) => (
              <article key={x.phone}>
                <Button
                  onClick={() => {
                    go(1);
                    Q(x.phone);
                  }}
                >
                  {x.name} · {x.phone}
                </Button>
              </article>
            ))}
        {tab === 4 && manage && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = e.currentTarget,
                  b = fields(f);
                run('rental/cash', { ...b, id: f.dataset.key, amount: +b.amount }, () => {
                  f.reset();
                  f.dataset.key = crypto.randomUUID();
                });
              }}
              ref={(f) => {
                if (f && !f.dataset.key) f.dataset.key = crypto.randomUUID();
              }}
            >
              <select name="kind">
                <option value="income">Thu khác</option>
                <option value="expense">Chi</option>
              </select>
              <input name="amount" type="number" min="1" required placeholder="Số tiền" />
              <input required name="note" placeholder="Nội dung" />
              {methods}
              <button>Xác nhận</button>
            </form>
            {s.ledger.map((x) => (
              <article key={x.id}>
                {date(local(x.at))} {time(x.at)} ·{' '}
                {
                  {
                    rent: 'Thuê',
                    deposit: 'Cọc',
                    refund: 'Hoàn cọc',
                    income: 'Thu khác',
                    expense: 'Chi',
                  }[String(x.kind)]
                }{' '}
                · {cash(x.amount)} · {x.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'} {x.note}
              </article>
            ))}
          </>
        )}
        {tab === 5 && <Hr {...props} />}
        {tab === 6 && manage && (
          <article>
            <h2>Lũy kế cửa hàng</h2>
            <p>Doanh thu thuê {cash(sum('rent'))}</p>
            <p>Thu khác {cash(sum('income'))}</p>
            <p>Chi {cash(sum('expense'))}</p>
            <p>Cọc đã hoàn {cash(sum('refund'))}</p>
            <p>Cọc đang giữ {cash(held)}</p>
          </article>
        )}
        {tab === 7 && s.role === 'admin' && (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run('hr/branch', fields(e.currentTarget));
              }}
            >
              <input name="name" required placeholder="Tên chi nhánh" />
              <button>Thêm chi nhánh</button>
            </form>
            <h2>Nhật ký</h2>
            {s.history.map((x) => (
              <details key={x.id}>
                <summary>
                  {date(local(x.at))} {time(x.at)} · {x.name} · {x.action}
                </summary>
                {x.subject} {JSON.stringify(x.detail)}
              </details>
            ))}
          </>
        )}
        {tab === 8 && <NewOrder {...props} close={() => go(1)} />}
      </main>
      {toast}
    </>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
