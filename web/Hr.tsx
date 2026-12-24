import { useState } from 'react';
import { cash, fields, time, date, type Row } from './api';
import type { Props } from './rental';
import { Button } from './Button';
export function Hr({ s, run }: Props) {
  const [tab, set] = useState('Chấm công'),
    admin = s.role === 'admin',
    manage = s.role !== 'staff';
  const profile = (x?: Row) => (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget,
          b = fields(f);
        run(
          'hr/' + (x ? 'profile' : 'employee'),
          { ...b, id: x?.id, rate: +b.rate, otrate: +b.otrate, active: b.active === 'on' },
          () => {
            if (!x) f.reset();
          },
        );
      }}
    >
      <input name="name" placeholder="Họ tên" required defaultValue={x?.name} />
      {!x && (
        <>
          <input name="login" placeholder="Tài khoản" required />
          <input
            type="password"
            name="password"
            minLength={12}
            placeholder="Mật khẩu từ 12 ký tự"
            required
          />
        </>
      )}
      <select name="role" defaultValue={x?.role}>
        <option value="staff">Nhân viên</option>
        <option value="manager">Quản lý</option>
        <option value="admin">Quản trị</option>
      </select>
      <label>
        Lương giờ
        <input type="number" min="1" name="rate" required defaultValue={x?.rate} />
      </label>
      <label>
        Tăng ca / giờ
        <input type="number" min="1" name="otrate" required defaultValue={x?.otrate} />
      </label>
      {x && (
        <label>
          <input name="active" type="checkbox" defaultChecked={x.active} />
          Hoạt động
        </label>
      )}
      <button>Lưu nhân viên</button>
    </form>
  );
  return (
    <>
      <div className="row">
        {(manage ? ['Chấm công', 'Phân ca', 'Nhân viên', 'Bảng lương'] : ['Chấm công']).map((t) => (
          <Button key={t} variant={t === tab ? 'primary' : 'outlined'} onClick={() => set(t)}>
            {t}
          </Button>
        ))}
      </div>
      {tab === 'Nhân viên' && (
        <>
          {admin && (
            <details>
              <summary>Thêm nhân viên</summary>
              {profile()}
            </details>
          )}
          {s.staff.map((x) => (
            <details key={x.id}>
              <summary>
                {x.name} · {x.login}
              </summary>
              {admin && x.id !== s.actor ? profile(x) : cash(x.rate) + '/giờ'}
            </details>
          ))}
        </>
      )}
      {tab === 'Phân ca' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run('hr/shift', fields(e.currentTarget));
          }}
        >
          <select name="employee">
            {s.staff
              .filter((x) => x.active && x.rate)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </select>
          <input type="date" name="day" required defaultValue={s.today} />
          <label>
            Bắt đầu
            <input name="starts" type="time" required />
          </label>
          <label>
            Kết thúc
            <input name="ends" type="time" required />
          </label>
          <button>Thêm ca</button>
        </form>
      )}
      {['Phân ca', 'Chấm công'].includes(tab) &&
        s.shifts.map((x) => (
          <article key={x.id}>
            <strong>
              {s.staff.find((u) => u.id === x.employee)?.name} · {date(x.day)}
            </strong>
            <p>
              {time(x.starts)} – {time(x.ends)} · Vào {time(x.arrival)} · Ra {time(x.departure)} ·
              Tăng ca {x.ot} phút
            </p>
            {x.employee === s.actor && !x.departure && (
              <Button
                variant="primary"
                onClick={() => run('hr/' + (x.arrival ? 'exit' : 'enter'), { id: x.id })}
              >
                {x.arrival ? 'Ra ca' : 'Vào ca'}
              </Button>
            )}
            {manage && (
              <details>
                <summary>Điều chỉnh công và tăng ca</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const b = fields(e.currentTarget);
                    run('hr/correct', { ...b, id: x.id, ot: +b.ot });
                  }}
                >
                  <label>
                    Vào
                    <input name="arrival" type="time" required />
                  </label>
                  <label>
                    Ra
                    <input name="departure" type="time" required />
                  </label>
                  <label>
                    Tăng ca (phút)
                    <input name="ot" type="number" defaultValue={x.ot} />
                  </label>
                  <input name="reason" placeholder="Lý do" required />
                  <button>Lưu điều chỉnh</button>
                </form>
              </details>
            )}
          </article>
        ))}
      {tab === 'Bảng lương' && (
        <>
          {!admin && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run('hr/submit', fields(e.currentTarget));
              }}
            >
              <select name="period">
                <option value="week">Tuần từ Chủ nhật</option>
                <option value="month">Tháng từ ngày 01</option>
              </select>
              <input name="from" type="date" required />
              <button>Tính và gửi duyệt</button>
            </form>
          )}
          {s.payroll.map((p) => (
            <article key={p.id}>
              <b>
                {date(p.firstday)} – {date(p.lastday)} ·{' '}
                {
                  {
                    submitted: 'Chờ duyệt',
                    returned: 'Trả lại',
                    locked: 'Đã khóa',
                    approved: 'Đã duyệt',
                  }[String(p.state)]
                }
              </b>
              <p>{p.reason}</p>
              {p.entries.map((x: Row) => (
                <p key={x.shift}>
                  {x.name} · {date(x.day)} · {x.minutes} phút + {x.ot} tăng ca · {cash(x.total)}
                </p>
              ))}
              <strong>Tổng {cash(p.entries.reduce((n: number, x: Row) => n + x.total, 0))}</strong>
              {admin && ['approved', 'submitted'].includes(p.state) && (
                <div className="row">
                  <Button
                    variant="primary"
                    onClick={() =>
                      run('hr/' + (p.state === 'approved' ? 'lock' : 'approve'), { id: p.id })
                    }
                  >
                    {p.state === 'approved' ? 'Khóa' : 'Duyệt'}
                  </Button>
                  <Button
                    onClick={() => {
                      const reason = prompt('Lý do trả lại');
                      if (reason) run('hr/return', { id: p.id, reason });
                    }}
                  >
                    Trả lại
                  </Button>
                </div>
              )}
            </article>
          ))}
        </>
      )}
    </>
  );
}
