import { ClockInput } from "../../shared/ui/ClockInput";
import { formatTime24 } from "../../shared/time-format";
import { useHrBranchScope } from "../workforce/public/useHrBranchScope";
import { useSearchParams } from 'react-router-dom';
import { useMemo, useRef, useState } from 'react';
import { api, download } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, Modal, PageTitle, State, useResource } from "../../shared/ui/components";
import { vnd } from "../../shared/business";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";

type Overtime = {
  _id: string;
  employeeId: string;
  employee?: { fullName: string; employeeCode: string };
  workDate: string;
  startTime: string;
  endTime: string;
  totalMinutes: number;
  type: string;
  rate: number | null;
  amount: number | null;
  calculationStatus: 'READY' | 'SALARY_CONFIGURATION_MISSING' | 'OT_RATE_NOT_CONFIGURED';
  status: string;
  reason: string;
  version: number;
};
type Board = {
  items: Overtime[];
  canManage: boolean;
  summary: { pending: number; approvedMinutes: number; approvedAmount: number };
};
type Employee = { _id: string; fullName: string; employeeCode: string };

const today = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const clock = (value: string) =>
  formatTime24(
    new Date(value),
    {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
    },
    'vi-VN',
  );
const labels: Record<string, string> = {
  NORMAL_OT: 'OT ngày thường',
  WEEKEND_OT: 'OT cuối tuần',
  HOLIDAY_OT: 'OT ngày lễ',
  MANUAL_ADJUSTMENT: 'Điều chỉnh thủ công',
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã hủy',
  READY: 'Sẵn sàng tính',
  SALARY_CONFIGURATION_MISSING: 'Thiếu cấu hình lương',
  OT_RATE_NOT_CONFIGURED: 'Thiếu đơn giá OT',
};

export default function OvertimePage() {
  const branch = useHrBranchScope();
  return <OvertimePageContent key={branch} />;
}
function OvertimePageContent() {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [reviewError, setReviewError] = useState('');
  const [context] = useSearchParams();
  const contextDate = /^\d{4}-\d{2}-\d{2}$/.test(context.get('date') ?? '')
    ? context.get('date')!
    : '';
  const auth = useAuth(),
    [from, setFrom] = useState(contextDate || today().slice(0, 8) + '01'),
    [to, setTo] = useState(contextDate || today()),
    [status, setStatus] = useState(''),
    [selected, setSelected] = useState<string[]>([]),
    [creating, setCreating] = useState(false),
    [notice, setNotice] = useState(''),
    query = new URLSearchParams({ from, to, ...(status ? { status } : {}) }),
    board = useResource<Board>(`/overtime?${query}`, auth.user?.activeBranch),
    employeesResource = useResource<{ items: Employee[] }>(
      auth.hasPermission('overtime.manage') ? '/employees?limit=100' : '',
      auth.user?.activeBranch,
    ),
    employees = useMemo(() => employeesResource.data?.items ?? [], [employeesResource.data]);

  async function review(decision: 'APPROVED' | 'REJECTED') {
    if (!selected.length || busy.current) return;
    busy.current = true;
    setPending(true);
    setReviewError('');
    try {
      await api('/overtime/review', {
        method: 'POST',
        body: {
          ids: selected,
          decision,
          reason:
            decision === 'APPROVED' ? 'Đã kiểm tra và duyệt OT.' : 'Không đủ điều kiện duyệt OT.',
          idempotencyKey: crypto.randomUUID(),
        },
      });
      setSelected([]);
      setNotice(decision === 'APPROVED' ? 'Đã duyệt OT.' : 'Đã từ chối OT.');
      await board.reload();
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : 'Không thể duyệt OT. Hãy thử lại.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <WorkforceNavigation area="PAYROLL" />
      <PageTitle
        eyebrow="WORKFORCE"
        title="Tăng ca (OT)"
        description="Ghi nhận, kiểm tra và duyệt giờ làm ngoài lịch trước khi đưa vào bảng lương."
      />
      {reviewError && (
        <p role="alert" className="error">
          {reviewError}
        </p>
      )}
      {notice && <p className="success">{notice}</p>}
      <div className="attendance-filters">
        <label>
          Từ ngày
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label>
          Đến ngày
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <label>
          Trạng thái
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">Tất cả</option>
            <option value="PENDING">Chờ duyệt</option>
            <option value="APPROVED">Đã duyệt</option>
            <option value="REJECTED">Từ chối</option>
          </select>
        </label>
        {auth.hasPermission('overtime.manage') && (
          <button className="primary" onClick={() => setCreating(true)}>
            + Thêm OT
          </button>
        )}
        {auth.hasPermission('overtime.export') && (
          <button
            onClick={() => void download(`/overtime/export?${query}`, `tang-ca-${from}-${to}.xlsx`)}
          >
            Xuất Excel
          </button>
        )}
      </div>
      <State
        loading={board.loading}
        error={board.error}
        retry={board.reload}
        empty={board.data?.items.length === 0}
      >
        {board.data && (
          <>
            <div className="stats overtime-stats">
              <article>
                <span>CHỜ DUYỆT</span>
                <strong>{board.data.summary.pending}</strong>
              </article>
              <article>
                <span>OT ĐÃ DUYỆT</span>
                <strong>{(board.data.summary.approvedMinutes / 60).toFixed(1)} giờ</strong>
              </article>
              <article>
                <span>TIỀN OT ĐÃ DUYỆT</span>
                <strong>{vnd(board.data.summary.approvedAmount)}</strong>
              </article>
            </div>
            {auth.hasPermission('overtime.approve') && selected.length > 0 && (
              <div className="bulk-actions">
                <b>{selected.length} OT đã chọn</b>
                <button disabled={pending} onClick={() => void review('REJECTED')}>
                  Từ chối
                </button>
                <button
                  disabled={pending}
                  className="primary"
                  onClick={() => void review('APPROVED')}
                >
                  Duyệt
                </button>
              </div>
            )}
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {auth.hasPermission('overtime.approve') && <th></th>}
                    <th>Nhân viên</th>
                    <th>Ngày</th>
                    <th>Thời gian</th>
                    <th>Tổng giờ</th>
                    <th>Loại</th>
                    <th>Đơn giá</th>
                    <th>Tiền OT</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.items
                    .filter(
                      (item) =>
                        !context.get('employeeId') || item.employeeId === context.get('employeeId'),
                    )
                    .map((item) => (
                      <tr key={item._id}>
                        {auth.hasPermission('overtime.approve') && (
                          <td>
                            <input
                              aria-label={`Chọn OT ${item.employee?.fullName ?? item.employeeId}`}
                              type="checkbox"
                              disabled={
                                item.status !== 'PENDING' || item.calculationStatus !== 'READY'
                              }
                              checked={selected.includes(item._id)}
                              onChange={(event) =>
                                setSelected((current) =>
                                  event.target.checked
                                    ? [...current, item._id]
                                    : current.filter((id) => id !== item._id),
                                )
                              }
                            />
                          </td>
                        )}
                        <td>
                          <b>{item.employee?.fullName ?? 'Nhân viên'}</b>
                          <small>{item.employee?.employeeCode}</small>
                        </td>
                        <td>{item.workDate}</td>
                        <td>
                          {clock(item.startTime)} – {clock(item.endTime)}
                        </td>
                        <td>{(item.totalMinutes / 60).toFixed(1)}</td>
                        <td>{labels[item.type]}</td>
                        <td>{item.rate === null ? '—' : `${vnd(item.rate)}/giờ`}</td>
                        <td>{item.amount === null ? '—' : vnd(item.amount)}</td>
                        <td>
                          <span className={`status ${item.status.toLowerCase()}`}>
                            {labels[item.status]}
                          </span>
                          <small>{labels[item.calculationStatus]}</small>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </State>
      {creating && (
        <Modal title="Thêm OT thủ công" close={() => setCreating(false)}>
          <Form
            submit="Tạo OT"
            onSave={async (form) => {
              const workDate = String(form.get('workDate')),
                start = String(form.get('startTime')),
                end = String(form.get('endTime'));
              await api('/overtime', {
                method: 'POST',
                body: {
                  employeeId: String(form.get('employeeId')),
                  workDate,
                  startTime: new Date(`${workDate}T${start}:00+07:00`).toISOString(),
                  endTime: new Date(`${workDate}T${end}:00+07:00`).toISOString(),
                  type: String(form.get('type')),
                  reason: String(form.get('reason')),
                  note: String(form.get('note') ?? ''),
                  idempotencyKey: crypto.randomUUID(),
                },
              });
              setCreating(false);
              setNotice('Đã tạo OT chờ duyệt.');
              await board.reload();
            }}
          >
            <label>
              Nhân viên
              <select name="employeeId" required>
                <option value="">Chọn nhân viên</option>
                {employees.map((employee) => (
                  <option key={employee._id} value={employee._id}>
                    {employee.employeeCode} · {employee.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ngày
              <input name="workDate" type="date" defaultValue={today()} required />
            </label>
            <label>
              Bắt đầu
              <ClockInput name="startTime" type="time" required />
            </label>
            <label>
              Kết thúc
              <ClockInput name="endTime" type="time" required />
            </label>
            <label>
              Loại OT
              <select name="type" required>
                <option value="NORMAL_OT">Ngày thường</option>
                <option value="WEEKEND_OT">Cuối tuần</option>
                <option value="HOLIDAY_OT">Ngày lễ</option>
                <option value="MANUAL_ADJUSTMENT">Điều chỉnh thủ công</option>
              </select>
            </label>
            <label>
              Lý do
              <textarea name="reason" required minLength={3} />
            </label>
            <label>
              Ghi chú
              <textarea name="note" />
            </label>
          </Form>
        </Modal>
      )}
    </>
  );
}
