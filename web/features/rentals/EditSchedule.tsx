import { useState } from 'react';
import { cash, displayDate, today, type Rental } from '../../../shared/rentals';
import { Payment } from './NewOrder';
import { useAuth } from '../../app/providers/AuthProvider';
import { PencilLine, CalendarDays } from 'lucide-react';
import { Modal, Form } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { useQuote } from './Pricing';

export function EditSchedule({ o, reload }: { o: Rental; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const [receive, R] = useState(o.receive ?? o.start),
    [wear, W] = useState(o.wear),
    [due, D] = useState(o.due);
  const path = '/rentals/' + o._id + '/schedule';
  const [evening, E] = useState(!!o.evening),
    [time, T] = useState(o.pickupTime ?? '');
  const body = {
    evening,
    pickupTime: time || undefined,
    receive,
    wear,
    due,
    previous: o.pricing?.token,
  };
  const changed =
    evening !== !!o.evening ||
    time !== (o.pickupTime ?? '') ||
    receive !== (o.receive ?? o.start) ||
    wear !== o.wear ||
    due !== o.due;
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
    <>
      <button
        className="change-dates"
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          E(!!o.evening);
          T(o.pickupTime ?? '');
          R(o.receive ?? o.start);
          W(o.wear);
          D(o.due);
          setOpen(true);
        }}
      >
        <PencilLine size={15} aria-hidden />
        Sửa lịch đặt
      </button>
      {open && (
        <Modal title="Sửa lịch đặt" className="cv-reschedule" close={() => setOpen(false)}>
          <div className="schedule-client">
            <strong>{o.fullName}</strong>
            <span>#{o._id.slice(-8).toUpperCase()}</span>
          </div>
          <div className="schedule-before">
            <CalendarDays size={19} />
            <div>
              <small>Lịch hiện tại</small>
              <strong>
                {displayDate(o.receive ?? o.start)}
                {o.items.length > 0 && o.due !== (o.receive ?? o.start)
                  ? ' – ' + displayDate(o.due)
                  : ''}
              </strong>
              {!!o.items.length && <span>Mặc {displayDate(o.wear)}</span>}
            </div>
          </div>
          <Form
            submit="Lưu lịch mới"
            disabled={!data || !allowed}
            onSave={async (form) => {
              await api(path, {
                method: 'POST',
                body: {
                  ...body,
                  reason: form.get('reason'),
                  token: data?.token,
                  confirmed: form.has('confirmed'),
                  difference: data?.difference,
                  method: form.get('method'),
                },
              });
              reload();
            }}
          >
            <h3>Lịch mới · Chính sách {o.pricing?.policy.version}</h3>
            <label>
              Lý do đổi lịch
              <input name="reason" maxLength={300} />
            </label>
            <label>
              Giờ lấy dự kiến
              <input type="time" value={time} onChange={(e) => T(e.target.value)} />
            </label>
            {o.region === 'LOCAL' && !!o.items.length && o.pricing?.policy.eveningEnabled && (
              <label>
                <input
                  type="checkbox"
                  checked={evening}
                  onChange={(e) => {
                    E(e.target.checked);
                    T(e.target.checked ? o.pricing!.policy.eveningTime : '');
                  }}
                />{' '}
                Lấy miễn phí tối hôm trước từ {o.pricing.policy.eveningTime}
              </label>
            )}
            <div className="form-grid">
              <label>
                {o.items.length ? 'Ngày khách nhận' : 'Ngày hẹn Makeup'}
                <span className="schedule-date">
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
                  <span aria-hidden="true">{displayDate(receive) || 'dd/mm/yyyy'}</span>
                </span>
              </label>
              {!!o.items.length && (
                <>
                  <label>
                    Ngày mặc
                    <span className="schedule-date">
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
                      <span aria-hidden="true">{displayDate(wear) || 'dd/mm/yyyy'}</span>
                    </span>
                  </label>
                  <label>
                    Hẹn trả
                    <span className="schedule-date">
                      <input
                        type="date"
                        required
                        min={wear}
                        value={due}
                        onChange={(e) => D(e.target.value)}
                      />
                      <span aria-hidden="true">{displayDate(due) || 'dd/mm/yyyy'}</span>
                    </span>
                  </label>
                </>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            <section className="schedule-amount" role="status">
              {data && o.region !== 'LOCAL' && (
                <div>
                  Ngày gửi dự kiến<strong>{displayDate(data.start)}</strong>
                </div>
              )}
              <div>
                Đã thu<strong>{cash(o.amount)}</strong>
              </div>
              <div>
                Tổng mới<strong>{data ? cash(data.total) : changed ? '—' : cash(o.amount)}</strong>
              </div>
              <div className={data?.difference ? 'delta' : ''}>
                {data
                  ? data.difference
                    ? data.difference > 0
                      ? 'Thu thêm'
                      : 'Hoàn lại'
                    : 'Không đổi tiền thuê'
                  : !changed
                    ? 'Chọn ngày để đổi lịch'
                    : error
                      ? 'Chưa thể đổi lịch'
                      : receive && wear && due
                        ? 'Đang kiểm tra lịch…'
                        : 'Chọn đủ ngày'}
                {!!data?.difference && <strong>{cash(Math.abs(data.difference))}</strong>}
              </div>
            </section>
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
        </Modal>
      )}
    </>
  );
}
