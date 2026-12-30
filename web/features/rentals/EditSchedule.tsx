import { useState } from 'react';
import { cash, displayDate, today, type Rental } from '../../../shared/rentals';
import { Payment } from './NewOrder';
import { useAuth } from '../../app/providers/AuthProvider';
import { Form } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { useQuote } from './Pricing';

export function EditSchedule({ o, reload }: { o: Rental; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [receive, R] = useState(o.receive ?? o.start),
    [wear, W] = useState(o.wear),
    [due, D] = useState(o.due);
  const path = '/rentals/' + o._id + '/schedule';
  const body = { receive, wear, due, previous: o.pricing?.token };
  const changed = receive !== (o.receive ?? o.start) || wear !== o.wear || due !== o.due;
  const { data, error } = useQuote<{
    token: string;
    total: number;
    difference: number;
    start: string;
  }>(open && changed && receive && wear && due ? path + '-quote' : '', body);
  const can = useAuth().hasPermission;
  const allowed =
    !data?.difference ||
    can(data.difference > 0 ? 'finance.create_income' : 'finance.create_expense');
  return (
    <section className="cv-reschedule">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          R(o.receive ?? o.start);
          W(o.wear);
          D(o.due);
          setOpen(!open);
        }}
      >
        {open ? 'Hủy sửa lịch' : 'Sửa lịch đặt'}
      </button>
      {open && (
        <Form
          submit="Lưu lịch mới"
          disabled={!data || !allowed}
          onSave={async (form) => {
            await api(path, {
              method: 'POST',
              body: {
                ...body,
                token: data?.token,
                confirmed: form.has('confirmed'),
                difference: data?.difference,
                method: form.get('method'),
              },
            });
            reload();
          }}
        >
          <div className="form-grid">
            <label>
              {o.items.length ? 'Ngày khách nhận' : 'Ngày hẹn Makeup'}
              <input
                type="date"
                required
                min={today()}
                value={receive}
                onChange={(e) => {
                  const v = e.target.value;
                  R(v);
                  if (!o.items.length || wear === receive || wear < v) W(v);
                  if (!o.items.length || due === receive || due < v) D(v);
                }}
              />
            </label>
            {!!o.items.length && (
              <>
                <label>
                  Ngày mặc
                  <input
                    type="date"
                    required
                    min={receive}
                    value={wear}
                    onChange={(e) => {
                      W(e.target.value);
                      if (due < e.target.value) D(e.target.value);
                    }}
                  />
                </label>
                <label>
                  Hẹn trả
                  <input
                    type="date"
                    required
                    min={wear}
                    value={due}
                    onChange={(e) => D(e.target.value)}
                  />
                </label>
              </>
            )}
          </div>
          {error && <p role="alert">{error}</p>}
          {data && (
            <p role="status">
              {o.region !== 'LOCAL' && 'Gửi ' + displayDate(data.start) + ' · '}Tổng mới{' '}
              {cash(data.total)} ·{' '}
              {data.difference
                ? (data.difference > 0 ? 'Thu thêm ' : 'Hoàn lại ') +
                  cash(Math.abs(data.difference))
                : 'Không đổi tiền thuê'}
            </p>
          )}
          {!!data?.difference &&
            (allowed ? (
              <div key={data.token}>
                <Payment />
                <label className="check">
                  <input type="checkbox" name="confirmed" required />
                  Đã {data.difference > 0 ? 'thu thêm' : 'hoàn lại'}{' '}
                  {cash(Math.abs(data.difference))}
                </label>
                <small>
                  Chỉ xác nhận sau khi đã giao dịch với khách. Hệ thống sẽ ghi vào sổ thu chi.
                </small>
              </div>
            ) : (
              <p role="alert">Cần quyền thu hoặc chi để ghi nhận chênh lệch.</p>
            ))}
        </Form>
      )}
    </section>
  );
}
