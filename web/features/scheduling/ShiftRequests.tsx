import { ClockInput } from "../../shared/ui/ClockInput";
import { useHrBranchScope } from "../workforce/public/useHrBranchScope";
import { useState } from 'react';
import { api } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Modal, PageTitle, State, useResource, useToast, Toast } from "../../shared/ui/components";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";

type ShiftItem = {
  date: string;
  startTime: string;
  endTime: string;
  role: string;
  department: string;
  location: string;
  note: string;
};
type RequestRow = {
  _id: string;
  weekStart: string;
  weekEnd: string;
  status: string;
  version: number;
  note: string;
  requestedShifts: ShiftItem[];
  submittedAt: string | null;
  employee?: { fullName: string; employeeCode: string };
};
type List = { items: RequestRow[]; pending: number };
type Availability = {
  days: {
    date: string;
    available: boolean;
    code: string | null;
    occupied?: { startTime: string; endTime: string }[];
  }[];
};
const iso = (date: Date) => date.toISOString().slice(0, 10);
const monday = () => {
  const date = new Date();
  const day = date.getDay() || 7;
  date.setDate(date.getDate() - day + 1);
  return iso(date);
};
const plus = (value: string, days: number) => {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return iso(date);
};
const blank = (week: string): ShiftItem[] =>
  Array.from({ length: 7 }, (_, index) => ({
    date: plus(week, index),
    startTime: '16:00',
    endTime: '20:00',
    role: '',
    department: '',
    location: '',
    note: '',
  }));

export default function ShiftRequests() {
  const branch = useHrBranchScope();
  return <ShiftRequestsContent key={branch} />;
}
function ShiftRequestsContent() {
  const [saveError, setSaveError] = useState('');
  const auth = useAuth(),
    canReview = auth.hasPermission('schedules.manage'),
    resource = useResource<List>('/shift-requests', auth.user?.activeBranch),
    toast = useToast();
  const [open, setOpen] = useState(false),
    [week, setWeek] = useState(monday()),
    [items, setItems] = useState(blank(week)),
    [enabled, setEnabled] = useState<boolean[]>([true, false, false, false, false, false, false]),
    [detail, setDetail] = useState<RequestRow | null>(null),
    [editing, setEditing] = useState<RequestRow | null>(null),
    [rejecting, setRejecting] = useState(false),
    availability = useResource<Availability>(
      `/shift-requests/availability?weekStart=${week}`,
      auth.user?.activeBranch,
    );
  const changeWeek = (value: string) => {
    setWeek(value);
    setItems(blank(value));
    setEnabled([true, false, false, false, false, false, false]);
  };
  const availabilityFor = (date: string) =>
    availability.data?.days.find((day) => day.date === date);
  const mutate = async (path: string, body: object = {}) => {
    await api(path, { method: 'POST', body });
    resource.reload();
    toast.notify('Đã cập nhật yêu cầu lịch làm.');
    setDetail(null);
  };
  const create = async (submit: boolean) => {
    const payload = {
      weekStart: week,
      requestedShifts: items.filter((_item, i) => enabled[i]),
      note: '',
    };
    const row = editing
      ? await api<RequestRow>(`/shift-requests/${editing._id}`, {
          method: 'PATCH',
          body: { ...payload, version: editing.version },
        })
      : await api<RequestRow>('/shift-requests', { method: 'POST', body: payload });
    if (submit) await api(`/shift-requests/${row._id}/submit`, { method: 'POST', body: {} });
    setOpen(false);
    setEditing(null);
    resource.reload();
    toast.notify(submit ? 'Đã gửi đăng ký lịch tuần.' : 'Đã lưu bản nháp.');
  };
  return (
    <>
      <WorkforceNavigation area="SCHEDULE" />
      <PageTitle
        eyebrow="WORKFORCE"
        title={canReview ? 'Yêu cầu lịch làm' : 'Lịch đăng ký của tôi'}
        description={
          canReview
            ? `Duyệt đăng ký lịch tuần của nhân viên · ${resource.data?.pending ?? 0} đang chờ`
            : 'Đăng ký nhiều ca trong tuần và gửi quản lý duyệt.'
        }
      />
      <Toast message={toast.message} />
      {!canReview && (
        <div className="weekly-request-navigation">
          <div className="toolbar">
            <button onClick={() => changeWeek(plus(week, -7))}>‹ Tuần trước</button>
            <button onClick={() => changeWeek(monday())}>Tuần này</button>
            <button onClick={() => changeWeek(plus(week, 7))}>Tuần sau ›</button>
          </div>
          <b>
            Tuần {week} – {plus(week, 6)}
          </b>
          <button
            className="primary"
            onClick={() => {
              setEditing(null);
              changeWeek(week);
              setOpen(true);
            }}
          >
            + Đăng ký lịch tuần
          </button>
        </div>
      )}
      <State
        loading={resource.loading}
        error={resource.error}
        retry={resource.reload}
        empty={resource.data?.items.length === 0}
      >
        <div className="shift-request-list">
          {resource.data?.items.map((row) => (
            <button key={row._id} onClick={() => setDetail(row)}>
              <span>
                <b>{row.employee?.fullName ?? 'Lịch của tôi'}</b>
                <small>
                  Tuần {row.weekStart} – {row.weekEnd}
                </small>
              </span>
              <span>
                <b>{row.requestedShifts.length} ca</b>
                <small>
                  {row.requestedShifts.reduce(
                    (sum, x) =>
                      sum +
                      (Number(x.endTime.slice(0, 2)) * 60 +
                        Number(x.endTime.slice(3)) -
                        Number(x.startTime.slice(0, 2)) * 60 -
                        Number(x.startTime.slice(3)) +
                        (x.endTime < x.startTime ? 1440 : 0)),
                    0,
                  ) / 60}{' '}
                  giờ
                </small>
              </span>
              <em className="badge">{row.status}</em>
            </button>
          ))}
        </div>
      </State>
      {open && (
        <Modal
          title={`${editing ? 'Sửa đăng ký' : 'Đăng ký'} tuần ${week} – ${plus(week, 6)}`}
          close={() => {
            setOpen(false);
            setEditing(null);
          }}
        >
          <div className="weekly-request-form">
            {saveError && (
              <p role="alert" className="error">
                {saveError}
              </p>
            )}
            <label>
              Tuần bắt đầu
              <input type="date" value={week} onChange={(e) => changeWeek(e.target.value)} />
            </label>
            {items.map((item, index) => (
              <div className="weekly-request-day" key={`${item.date}-${index}`}>
                <label>
                  <input
                    type="checkbox"
                    checked={enabled[index]}

                    onChange={(e) =>
                      setEnabled((old) => old.map((x, i) => (i === index ? e.target.checked : x)))
                    }
                  />
                  {new Date(`${item.date}T12:00:00`).toLocaleDateString('vi-VN', {
                    weekday: 'long',
                    day: '2-digit',
                    month: '2-digit',
                  })}
                  {Boolean(availabilityFor(item.date)?.occupied?.length) && (
                    <small>Đã có ca; có thể chọn giờ khác</small>
                  )}
                </label>
                <ClockInput
                  type="time"
                  value={item.startTime}
                  disabled={!enabled[index]}
                  onChange={(e) =>
                    setItems((old) =>
                      old.map((x, i) => (i === index ? { ...x, startTime: e.target.value } : x)),
                    )
                  }
                />
                <ClockInput
                  type="time"
                  value={item.endTime}
                  disabled={!enabled[index]}
                  onChange={(e) =>
                    setItems((old) =>
                      old.map((x, i) => (i === index ? { ...x, endTime: e.target.value } : x)),
                    )
                  }
                />
                <input
                  placeholder="Vai trò / vị trí"
                  value={item.role}
                  disabled={!enabled[index]}
                  onChange={(e) =>
                    setItems((old) =>
                      old.map((x, i) => (i === index ? { ...x, role: e.target.value } : x)),
                    )
                  }
                />
                <button
                  type="button"
                  disabled={items.length >= 21}
                  onClick={() => {
                    setItems((old) => [...old, { ...item }]);
                    setEnabled((old) => [...old, true]);
                  }}
                >
                  Thêm ca ngày này
                </button>
              </div>
            ))}
            <div className="toolbar">
              <button
                onClick={() => {
                  setSaveError('');
                  void create(false).catch((error: Error) => setSaveError(error.message));
                }}
              >
                Lưu nháp
              </button>
              <button
                className="primary"
                onClick={() => {
                  setSaveError('');
                  void create(true).catch((error: Error) => setSaveError(error.message));
                }}
              >
                Gửi đăng ký lịch tuần
              </button>
            </div>
          </div>
        </Modal>
      )}
      {detail && (
        <Modal
          title={`${detail.employee?.fullName ?? 'Lịch của tôi'} · ${detail.weekStart}–${detail.weekEnd}`}
          close={() => setDetail(null)}
        >
          <div className="shift-request-detail">
            {detail.requestedShifts.map((item) => (
              <article key={`${item.date}-${item.startTime}`}>
                <b>
                  {new Date(`${item.date}T12:00:00`).toLocaleDateString('vi-VN', {
                    weekday: 'long',
                    day: '2-digit',
                    month: '2-digit',
                  })}
                </b>
                <strong>
                  {item.startTime}–{item.endTime}
                </strong>
                <span>
                  {[item.role, item.department, item.location].filter(Boolean).join(' · ') ||
                    'Ca đăng ký'}
                </span>
              </article>
            ))}
          </div>
          {canReview && detail.status === 'SUBMITTED' && (
            <div className="toolbar">
              <button className="danger" onClick={() => setRejecting(true)}>
                Từ chối
              </button>
              <button
                className="primary"
                onClick={() =>
                  void mutate(`/shift-requests/${detail._id}/review`, {
                    decision: 'APPROVED',
                    reason: '',
                  })
                }
              >
                Duyệt
              </button>
            </div>
          )}
          {!canReview && ['DRAFT', 'SUBMITTED'].includes(detail.status) && (
            <div className="toolbar">
              {detail.status === 'DRAFT' && (
                <>
                  <button
                    onClick={() => {
                      setEditing(detail);
                      setWeek(detail.weekStart);
                      const weekly = blank(detail.weekStart);
                      const rows = weekly.flatMap((item) => {
                        const existing = detail.requestedShifts.filter(
                          (shift) => shift.date === item.date,
                        );
                        return existing.length ? existing : [item];
                      });
                      setItems(rows);
                      setEnabled(
                        rows.map((row) => detail.requestedShifts.some((shift) => shift === row)),
                      );
                      setDetail(null);
                      setOpen(true);
                    }}
                  >
                    Sửa bản nháp
                  </button>
                  <button
                    className="primary"
                    onClick={() => void mutate(`/shift-requests/${detail._id}/submit`)}
                  >
                    Gửi duyệt
                  </button>
                </>
              )}
              <button
                className="danger"
                onClick={() => void mutate(`/shift-requests/${detail._id}/cancel`)}
              >
                Hủy đăng ký
              </button>
            </div>
          )}
        </Modal>
      )}
      {rejecting && detail && (
        <Modal title="Từ chối yêu cầu" close={() => setRejecting(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const reason = String(new FormData(event.currentTarget).get('reason'));
              setRejecting(false);
              void mutate(`/shift-requests/${detail._id}/review`, { decision: 'REJECTED', reason });
            }}
          >
            <label>
              Lý do từ chối
              <textarea name="reason" required minLength={3} />
            </label>
            <button className="danger" type="submit">
              Xác nhận từ chối
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
