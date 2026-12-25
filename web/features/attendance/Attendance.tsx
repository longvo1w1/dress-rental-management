import { ClockInput } from "../../shared/ui/ClockInput";
import { isValidAttendanceTimeRange } from "../../../shared/attendance-time-range";
import { formatTime24 } from "../../shared/time-format";
import { Temporal } from '@js-temporal/polyfill';
import { useHrBranchScope } from "../workforce/public/useHrBranchScope";
import { useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, download, HttpError } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, Modal, PageTitle, State, Toast, useResource, useToast } from "../../shared/ui/components";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";
import { TodayTasks } from "../workforce/public/InternalTasks";
import { AttendancePeriods } from "./AttendancePeriods";
import { Link } from 'react-router-dom';

type Row = {
  processingStatus?: string;
  actualStatus?: string;
  recognizedMinutes?: number;
  status: string;
  payrollExceptionStatus?: 'PENDING_REVIEW' | 'ACCEPTED' | 'REJECTED' | null;
  payrollPenaltyApplied?: boolean;
  employee?: { _id: string; fullName: string; employeeCode: string };
  schedule: {
    _id: string;
    employeeId: string;
    date: string;
    startTime: string;
    endTime: string;
    assignment: string;
  };
  attendance: null | {
    _id: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    status: string;
  };
  adjustment: null | {
    _id: string;
    reason: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    status: string;
  };
  timing: {
    workedMinutes: number | null;
    lateMinutes: number;
    earlyLeaveMinutes: number;
    earlyCheckInMinutes: number;
    lateCheckOutMinutes: number;
    overtimeCandidateMinutes: number;
    attendanceEarlyCheckInBufferMinutes: number;
    attendanceLateCheckOutBufferMinutes: number;
  };
};
type Board = {
  items: Row[];
  summary: Record<string, number>;
  policy: {
    attendanceEarlyCheckInBufferMinutes: number;
    attendanceLateCheckOutBufferMinutes: number;
  };
  serverTime: string;
  branchName: string;
};
const localDay = (timezone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
const formatClock = (timezone: string, value?: string | null) =>
  value
    ? formatTime24(
        new Date(value),
        {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
        },
        'vi-VN',
      )
    : '—';
const duration = (minutes?: number | null) =>
  minutes == null ? 'Chưa hoàn tất' : `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút`;
const formatLocalDateTime = (timezone: string, value?: string | null) => {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
};
const labels: Record<string, string> = {
  RESOLVED: 'Đã xử lý công',
  SCHEDULED: 'Có lịch',
  NOT_CHECKED_IN: 'Chưa vào ca',
  WORKING: 'Đang làm',
  COMPLETED: 'Hoàn thành',
  LATE: 'Đi trễ',
  EARLY_LEAVE: 'Về sớm',
  ABSENT: 'Vắng',
  MISSING_CHECKOUT: 'Thiếu giờ ra',
};
const issueStates = ['NOT_CHECKED_IN', 'MISSING_CHECKOUT', 'EARLY_LEAVE', 'ABSENT'];
function actualTimeRange(form: FormData, timezone: string) {
  try {
    const instant = (field: string) =>
      Temporal.PlainDateTime.from(String(form.get(field) ?? ''))
        .toZonedDateTime(timezone, { disambiguation: 'reject' })
        .toInstant()
        .toString();
    const checkInAt = instant('checkInAt'),
      checkOutAt = instant('checkOutAt');
    if (!isValidAttendanceTimeRange(checkInAt, checkOutAt)) throw Error('INVALID_RANGE');
    return { checkInAt, checkOutAt };
  } catch {
    throw Error('Nhập đủ giờ vào và giờ ra thực tế. Giờ ra phải sau giờ vào và không ở tương lai.');
  }
}

export default function AttendancePage() {
  const branch = useHrBranchScope();
  return <AttendancePageContent key={branch} />;
}
function AttendancePageContent() {
  const attendanceBusy = useRef(false);
  const attendanceKey = useRef<string | null>(null);
  const [pendingAttendance, setPendingAttendance] = useState(false);
  const [attendanceConfirm, setAttendanceConfirm] = useState<'CHECK_IN' | 'CHECK_OUT' | null>(null);
  const [requiredTasks, setRequiredTasks] = useState<{ _id: string; title: string }[]>([]);
  const [checkingTasks, setCheckingTasks] = useState(false);
  const [taskWarning, setTaskWarning] = useState('');
  const [context, setContext] = useSearchParams();
  const remember = (key: string, value: string) =>
    setContext(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        if (key === 'from') next.set('date', value);
        return next;
      },
      { replace: true },
    );
  const contextDate = /^\d{4}-\d{2}-\d{2}$/.test(context.get('date') ?? '')
    ? context.get('date')!
    : '';
  const auth = useAuth(),
    canManage = auth.hasPermission('attendance.adjust') || auth.hasPermission('attendance.approve'),
    timezone =
      auth.user?.branches?.find((b) => b._id === auth.user?.activeBranch)?.timezone ??
      'Asia/Ho_Chi_Minh',
    today = localDay(timezone),
    clock = (value?: string | null) => formatClock(timezone, value),
    localDateTimeValue = (value?: string | null) => formatLocalDateTime(timezone, value),
    [from, setFrom] = useState(context.get('from') || contextDate || today),
    [to, setTo] = useState(context.get('to') || contextDate || today),
    [employeeId, setEmployeeId] = useState(context.get('employeeId') ?? ''),
    [status, setStatus] = useState(''),
    [selected, setSelected] = useState<Row | null>(null),
    [selfScheduleId, setSelfScheduleId] = useState(''),
    [timeEdit, setTimeEdit] = useState<'checkInAt' | 'checkOutAt' | null>(null),
    [review, setReview] = useState<'APPROVED' | 'REJECTED' | null>(null),
    toast = useToast(),
    query = new URLSearchParams({
      from,
      to,
      ...(employeeId ? { employeeId } : {}),
      ...(status ? { status } : {}),
    }),
    board = useResource<Board>(`/attendance?${query}`, auth.user?.activeBranch),
    employees = useMemo(
      () =>
        [
          ...new Map(
            (board.data?.items ?? [])
              .filter((x) => x.employee)
              .map((x) => [x.employee!._id, x.employee!]),
          ).values(),
        ].sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi')),
      [board.data],
    ),
    issues = board.data?.items.filter((x) => issueStates.includes(x.status) || x.adjustment) ?? [],
    selfBoard = useResource<Board>(
      `/attendance?from=${new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10)}&to=${today}`,
      auth.user?.activeBranch,
    ),
    mineRows =
      (selfBoard.data ?? board.data)?.items
        .filter(
          (x) =>
            x.schedule.employeeId === auth.user?._id &&
            (x.schedule.date === today ||
              (new Date(x.schedule.endTime).getTime() > Date.now() &&
                new Date(x.schedule.startTime).getTime() <= Date.now())),
        )
        .sort((a, b) => +new Date(a.schedule.startTime) - +new Date(b.schedule.startTime)) ?? [],
    mine =
      mineRows.find((x) => x.schedule._id === selfScheduleId) ??
      mineRows.find(
        (x) =>
          x.processingStatus !== 'RESOLVED' && x.attendance?.checkInAt && !x.attendance.checkOutAt,
      ) ??
      mineRows.find((x) => !x.attendance && +new Date(x.schedule.endTime) > Date.now()) ??
      mineRows.at(-1);

  const openedTimestamp = useRef('');
  useEffect(() => {
    const target = context.get('timestampScheduleId');
    if (!target || !canManage || openedTimestamp.current === target) return;
    const row = board.data?.items.find((item) => item.schedule._id === target);
    if (row) {
      openedTimestamp.current = target;
      setSelected(row);
    }
  }, [context, board.data, canManage]);

  async function act(path: string, body: unknown) {
    if (attendanceBusy.current) return;
    attendanceBusy.current = true;
    setPendingAttendance(true);
    try {
      const result = await api<{ historicalOpenAttendanceIds?: string[] }>(path, {
        method: 'POST',
        body,
      });
      toast.notify(
        result.historicalOpenAttendanceIds?.length
          ? 'Đã vào ca. Có chấm công cũ thiếu giờ ra cần Manager xử lý; giờ công cũ chưa được tự công nhận.'
          : 'Đã cập nhật chấm công.',
      );
      setAttendanceConfirm(null);
      attendanceKey.current = null;
    } catch (error) {
      try {
        const refreshed = await api<Board>(`/attendance?${query}`);
        const current = refreshed.items.find((row) => row.schedule._id === mine?.schedule._id);
        const succeeded = path.endsWith('/check-out')
          ? current?.attendance?.checkOutAt
          : current?.attendance?.checkInAt;
        toast.notify(
          succeeded
            ? 'Đã cập nhật chấm công.'
            : error instanceof HttpError && error.code === 'ATTENDANCE_ONSITE_REQUIRED'
              ? 'Không thể chấm công. Bạn cần kết nối mạng tại cửa hàng để Vào ca/Ra ca.'
              : error instanceof Error
                ? error.message
                : 'Không thể chấm công.',
        );
      } catch {
        toast.notify('Chưa xác định kết quả chấm công. Hãy tải lại trước khi thử lại.');
      }
    } finally {
      board.reload();
      selfBoard.reload();
      attendanceBusy.current = false;
      setPendingAttendance(false);
    }
  }
  async function openAttendanceConfirm(action: 'CHECK_IN' | 'CHECK_OUT') {
    attendanceKey.current = crypto.randomUUID();
    setRequiredTasks([]);
    setTaskWarning('');
    setAttendanceConfirm(action);
    if (action === 'CHECK_OUT' && mine?.attendance) {
      setCheckingTasks(true);
      try {
        const result = await api<{ items: { _id: string; title: string }[] }>(
          `/attendance/${mine.attendance._id}/required-tasks`,
        );
        setRequiredTasks(result?.items ?? []);
      } catch {
        setTaskWarning('Không thể kiểm tra checklist lúc này. Bạn vẫn có thể ra ca.');
      } finally {
        setCheckingTasks(false);
      }
    }
  }
  const confirmNow = board.data?.serverTime ? new Date(board.data.serverTime) : new Date();
  const currentWorkedMinutes = mine?.attendance?.checkInAt
    ? Math.max(
        0,
        Math.floor((confirmNow.getTime() - new Date(mine.attendance.checkInAt).getTime()) / 60000),
      )
    : null;
  const currentLateCheckoutMinutes = mine
    ? Math.max(
        0,
        Math.floor((confirmNow.getTime() - new Date(mine.schedule.endTime).getTime()) / 60000),
      )
    : 0;
  return (
    <>
      <WorkforceNavigation area="SCHEDULE" />
      <AttendancePeriods />
      <PageTitle
        eyebrow="WORKFORCE"
        title={canManage ? 'Quản lý chấm công' : 'Chấm công của tôi'}
        description={
          canManage
            ? 'Theo dõi giờ vào, giờ ra, sai lệch ca và duyệt điều chỉnh trên một màn hình.'
            : 'Check-in, check-out và xem lịch sử chấm công cá nhân.'
        }
      />
      {mineRows.length > 1 && (
        <label>
          Ca chấm công
          <select
            aria-label="Ca chấm công"
            value={mine?.schedule._id ?? ''}
            disabled={pendingAttendance || Boolean(attendanceConfirm)}
            onChange={(e) => {
              setSelfScheduleId(e.target.value);
              attendanceKey.current = null;
            }}
          >
            {mineRows.map((row) => (
              <option key={row.schedule._id} value={row.schedule._id}>
                {clock(row.schedule.startTime)}–{clock(row.schedule.endTime)} ·{' '}
                {row.schedule.assignment}
                {row.attendance?.checkOutAt ? ' · Đã ra ca' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      {mine && (
        <section className="attendance-self">
          <div>
            <span>CA CỦA TÔI HÔM NAY</span>
            <strong>
              {clock(mine.schedule.startTime)} – {clock(mine.schedule.endTime)}
            </strong>
            <small>{mine.schedule.assignment || 'Ca làm việc'}</small>
          </div>
          <div>
            <span>Giờ máy chủ</span>
            <strong>{clock(board.data?.serverTime)}</strong>
          </div>
          {!mine.attendance &&
            mine.processingStatus !== 'RESOLVED' &&
            auth.hasPermission('attendance.check_in') && (
              <button
                className="primary"
                disabled={pendingAttendance}
                onClick={() => openAttendanceConfirm('CHECK_IN')}
              >
                {pendingAttendance ? 'Đang chấm công...' : 'Vào ca'}
              </button>
            )}
          {mine.attendance &&
            !mine.attendance.checkOutAt &&
            mine.processingStatus !== 'RESOLVED' &&
            auth.hasPermission('attendance.check_out') && (
              <button
                className="primary"
                disabled={pendingAttendance}
                onClick={() => openAttendanceConfirm('CHECK_OUT')}
              >
                {pendingAttendance ? 'Đang chấm công...' : 'Ra ca'}
              </button>
            )}
          {mine.attendance?.checkInAt && (
            <small>✓ Đã vào ca {clock(mine.attendance.checkInAt)}</small>
          )}
          {mine.processingStatus === 'RESOLVED' && (
            <small>
              Manager đã xử lý công · {duration(mine.recognizedMinutes)} được công nhận. Giờ chấm
              công gốc được giữ nguyên.
            </small>
          )}
          {mine.attendance?.checkOutAt && (
            <small>
              ✓ Đã ra ca {clock(mine.attendance.checkOutAt)} · Giờ làm thực tế:{' '}
              {duration(mine.timing.workedMinutes)}
              {mine.timing.overtimeCandidateMinutes > 0
                ? ` · OT chờ duyệt: ${mine.timing.overtimeCandidateMinutes} phút`
                : ''}
            </small>
          )}
        </section>
      )}
      <Toast message={toast.message} />
      <TodayTasks />
      {mine && attendanceConfirm && (
        <Modal
          title={attendanceConfirm === 'CHECK_IN' ? 'Xác nhận vào ca' : 'Xác nhận ra ca'}
          close={() => !pendingAttendance && setAttendanceConfirm(null)}
        >
          <div className="attendance-confirmation">
            {attendanceConfirm === 'CHECK_OUT' && (
              <>
                {checkingTasks && <p role="status">Đang kiểm tra công việc bắt buộc…</p>}
                {taskWarning && <p className="notice">{taskWarning}</p>}
                {!!requiredTasks.length && (
                  <div className="notice" role="alert">
                    <strong>Còn {requiredTasks.length} công việc bắt buộc chưa hoàn thành.</strong>
                    <ul>
                      {requiredTasks.map((task) => (
                        <li key={task._id}>{task.title}</li>
                      ))}
                    </ul>
                    <Link to="/tasks" onClick={() => setAttendanceConfirm(null)}>
                      Xem công việc
                    </Link>
                  </div>
                )}
              </>
            )}
            <p>
              <span>Ca làm</span>
              <b>
                {clock(mine.schedule.startTime)} – {clock(mine.schedule.endTime)}
              </b>
            </p>
            <p>
              <span>Ngày</span>
              <b>{mine.schedule.date}</b>
            </p>
            {attendanceConfirm === 'CHECK_OUT' && (
              <>
                <p>
                  <span>Giờ vào</span>
                  <b>{clock(mine.attendance?.checkInAt)}</b>
                </p>
                <p>
                  <span>Tổng thời gian hiện tại</span>
                  <b>{duration(currentWorkedMinutes)}</b>
                </p>
                {currentLateCheckoutMinutes > 0 && (
                  <p>
                    <span>Ra sau ca</span>
                    <b>{currentLateCheckoutMinutes} phút</b>
                  </p>
                )}
              </>
            )}
            <p>
              <span>Thời gian hiện tại</span>
              <b>{clock(board.data?.serverTime)}</b>
            </p>
            <p>
              <span>Địa điểm</span>
              <b>{board.data?.branchName}</b>
            </p>
            <div className="notice">
              {attendanceConfirm === 'CHECK_IN'
                ? 'Bạn xác nhận bắt đầu ca làm việc này?'
                : 'Bạn xác nhận kết thúc ca làm việc?'}
            </div>
            <div className="attendance-confirm-actions">
              <button disabled={pendingAttendance} onClick={() => setAttendanceConfirm(null)}>
                Hủy
              </button>
              <button
                className="primary"
                disabled={pendingAttendance || checkingTasks}
                onClick={() => {
                  if (!attendanceKey.current) return;
                  void (attendanceConfirm === 'CHECK_IN'
                    ? act('/attendance/check-in', {
                        scheduleId: mine.schedule._id,
                        idempotencyKey: attendanceKey.current,
                      })
                    : act(`/attendance/${mine.attendance!._id}/check-out`, {
                        idempotencyKey: attendanceKey.current,
                      }));
                }}
              >
                {pendingAttendance
                  ? 'Đang chấm công...'
                  : attendanceConfirm === 'CHECK_IN'
                    ? 'Xác nhận vào ca'
                    : requiredTasks.length
                      ? 'Ra ca vẫn được'
                      : 'Xác nhận ra ca'}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <div className="attendance-filters">
        <label>
          Từ ngày
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              remember('from', e.target.value);
            }}
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              remember('to', e.target.value);
            }}
          />
        </label>
        {canManage && (
          <label>
            Nhân viên
            <select
              value={employeeId}
              onChange={(e) => {
                setEmployeeId(e.target.value);
                remember('employeeId', e.target.value);
              }}
            >
              <option value="">Tất cả</option>
              {employees.map((e) => (
                <option key={e._id} value={e._id}>
                  {e.employeeCode} · {e.fullName}
                </option>
              ))}
            </select>
          </label>
        )}
        {canManage && (
          <label>
            Trạng thái
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Tất cả</option>
              {Object.entries(labels).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        {auth.hasPermission('attendance.export') && (
          <button
            onClick={() =>
              void download(
                `/attendance/export?${new URLSearchParams({ from, to, ...(employeeId ? { employeeId } : {}) })}`,
                `cham-cong-${from}-${to}.xlsx`,
              )
            }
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
            <div className="attendance-stats">
              <article>
                <span>ĐÃ XẾP CA</span>
                <strong>{board.data.summary.scheduled}</strong>
              </article>
              <article>
                <span>ĐANG LÀM</span>
                <strong>{board.data.summary.working}</strong>
              </article>
              <article>
                <span>HOÀN THÀNH</span>
                <strong>{board.data.summary.completed}</strong>
              </article>
              <article>
                <span>ĐI TRỄ</span>
                <strong>{board.data.summary.late}</strong>
              </article>
              <article className="warn">
                <span>CẦN XỬ LÝ</span>
                <strong>{board.data.summary.issues}</strong>
              </article>
            </div>
            {canManage && issues.length > 0 && (
              <section className="attendance-issues">
                <header>
                  <div>
                    <span>CẦN XỬ LÝ</span>
                    <h2>Bất thường chấm công</h2>
                  </div>
                  <strong>{issues.length}</strong>
                </header>
                <div>
                  {issues.slice(0, 6).map((x) => (
                    <button key={x.schedule._id} onClick={() => setSelected(x)}>
                      <b>{x.employee?.fullName}</b>
                      <span>
                        {x.schedule.date} · {labels[x.status]}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            <div className="attendance-table-wrap">
              <table className="attendance-table">
                <thead>
                  <tr>
                    <th>Nhân viên</th>
                    <th>Ngày / ca</th>
                    <th>Giờ vào</th>
                    <th>Giờ ra</th>
                    <th>Giờ làm</th>
                    <th>Trạng thái</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {board.data.items.map((x) => (
                    <tr key={x.schedule._id}>
                      <td>
                        <b>{x.employee?.fullName}</b>
                        <small>{x.employee?.employeeCode}</small>
                      </td>
                      <td>
                        <b>{x.schedule.date}</b>
                        <small>
                          {clock(x.schedule.startTime)} – {clock(x.schedule.endTime)}
                        </small>
                      </td>
                      <td>
                        {canManage && x.attendance ? (
                          <button
                            className="attendance-time-button"
                            onClick={() => {
                              setSelected(x);
                              setTimeEdit('checkInAt');
                            }}
                          >
                            {clock(x.attendance.checkInAt)}
                          </button>
                        ) : (
                          clock(x.attendance?.checkInAt)
                        )}
                      </td>
                      <td>
                        {canManage && x.attendance ? (
                          <button
                            className="attendance-time-button"
                            onClick={() => {
                              setSelected(x);
                              setTimeEdit('checkOutAt');
                            }}
                          >
                            {clock(x.attendance.checkOutAt)}
                          </button>
                        ) : (
                          clock(x.attendance?.checkOutAt)
                        )}
                      </td>
                      <td>
                        {x.processingStatus === 'RESOLVED'
                          ? `${duration(x.recognizedMinutes)} được công nhận`
                          : duration(x.timing.workedMinutes)}
                      </td>
                      <td>
                        <span className={`attendance-status ${x.status.toLowerCase()}`}>
                          {labels[x.status] ?? x.status}
                        </span>
                        {x.payrollExceptionStatus && (
                          <small>
                            {x.payrollExceptionStatus === 'ACCEPTED'
                              ? 'Đã chấp nhận — không phạt'
                              : x.payrollExceptionStatus === 'REJECTED'
                                ? x.payrollPenaltyApplied
                                  ? 'Đã áp dụng phạt'
                                  : 'Không chấp nhận — không phát sinh phạt'
                                : 'Chờ review ngoại lệ'}
                          </small>
                        )}
                        {x.adjustment && <small>Đang chờ duyệt điều chỉnh</small>}
                      </td>
                      <td>
                        <button onClick={() => setSelected(x)}>Chi tiết</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </State>
      {selected && (
        <Modal
          title={`Chấm công · ${selected.employee?.fullName ?? ''}`}
          close={() => setSelected(null)}
          className="attendance-drawer"
        >
          <div className="attendance-detail">
            <p>
              <span>Ngày</span>
              <b>{selected.schedule.date}</b>
            </p>
            <p>
              <span>Ca dự kiến</span>
              <b>
                {clock(selected.schedule.startTime)} – {clock(selected.schedule.endTime)}
              </b>
            </p>
            <p>
              <span>Check-in</span>
              <b>{clock(selected.attendance?.checkInAt)}</b>
              {canManage && selected.attendance && (
                <button onClick={() => setTimeEdit('checkInAt')}>Sửa</button>
              )}
              {selected.timing.earlyCheckInMinutes > 0 && (
                <small>Vào sớm {selected.timing.earlyCheckInMinutes} phút</small>
              )}
            </p>
            <p>
              <span>Check-out</span>
              <b>{clock(selected.attendance?.checkOutAt)}</b>
              {canManage && selected.attendance && (
                <button onClick={() => setTimeEdit('checkOutAt')}>Sửa</button>
              )}
              {selected.timing.lateCheckOutMinutes > 0 && (
                <small>Ra sau ca {selected.timing.lateCheckOutMinutes} phút</small>
              )}
            </p>
            <p>
              <span>Giờ làm thực tế</span>
              <b>{duration(selected.timing.workedMinutes)}</b>
            </p>
            <p>
              <span>Đi trễ</span>
              <b>{selected.timing.lateMinutes} phút</b>
            </p>
            <p>
              <span>Về sớm</span>
              <b>{selected.timing.earlyLeaveMinutes} phút</b>
            </p>
            <p>
              <span>Buffer</span>
              <b>{selected.timing.attendanceLateCheckOutBufferMinutes} phút</b>
            </p>
            <p>
              <span>OT</span>
              <b>Chỉ ghi nhận qua yêu cầu riêng được duyệt</b>
            </p>
            <p>
              <span>Trạng thái</span>
              <b>{labels[selected.actualStatus ?? selected.status] ?? selected.actualStatus}</b>
              {selected.processingStatus === 'RESOLVED' && <small>Công đã được xử lý riêng</small>}
            </p>
          </div>
          {auth.hasPermission('payroll.review') && (
            <section>
              <h3>Công nhận công để tính lương</h3>
              <p>
                Không thay đổi giờ chấm công gốc. Xác nhận công ca hoặc số phút được công nhận trong
                Bảng lương.
              </p>
              <Link
                to={`/payroll?reviewScheduleId=${selected.schedule._id}&workDate=${selected.schedule.date}`}
              >
                Mở quyết định công ca
              </Link>
            </section>
          )}
          {selected.attendance &&
            auth.hasPermission('attendance.adjust') &&
            !selected.adjustment && (
              <details open={context.get('timestampScheduleId') === selected.schedule._id}>
                <summary>Sửa giờ chấm công thực tế</summary>
                <p>
                  Chỉ dùng khi có bằng chứng giờ vào và giờ ra thực tế. Không lấy giờ lịch làm để
                  thay thế.
                </p>
                <Form
                  submit="Gửi yêu cầu điều chỉnh"
                  onSave={async (f) => {
                    await act(`/attendance/${selected.attendance!._id}/adjustments`, {
                      ...actualTimeRange(f, timezone),
                      reason: String(f.get('reason')),
                    });
                    setSelected(null);
                  }}
                >
                  <label>
                    Giờ vào
                    <ClockInput name="checkInAt" type="datetime-local" required />
                  </label>
                  <label>
                    Giờ ra
                    <ClockInput name="checkOutAt" type="datetime-local" required />
                  </label>
                  <label>
                    Lý do
                    <textarea name="reason" required minLength={3} />
                  </label>
                </Form>
              </details>
            )}
          {!selected.attendance && auth.hasPermission('attendance.adjust') && (
            <Form
              submit="Thêm chấm công thủ công"
              onSave={async (form) => {
                await act('/attendance/manual', {
                  scheduleId: selected.schedule._id,
                  ...actualTimeRange(form, timezone),
                  reason: String(form.get('reason')),
                  idempotencyKey: crypto.randomUUID(),
                });
                setSelected(null);
              }}
            >
              <label>
                Giờ vào
                <ClockInput name="checkInAt" type="datetime-local" required />
              </label>
              <label>
                Giờ ra
                <ClockInput name="checkOutAt" type="datetime-local" required />
              </label>
              <label>
                Lý do
                <textarea name="reason" required minLength={3} />
              </label>
            </Form>
          )}
          {selected.adjustment && (
            <section className="adjustment-review">
              <h3>Yêu cầu điều chỉnh</h3>
              <p>{selected.adjustment.reason}</p>
              {selected.adjustment.status === 'PENDING' &&
                auth.hasPermission('attendance.approve') && (
                  <div>
                    <button onClick={() => setReview('REJECTED')}>Từ chối</button>
                    <button
                      className="primary"
                      disabled={
                        !isValidAttendanceTimeRange(
                          selected.adjustment.checkInAt,
                          selected.adjustment.checkOutAt,
                        )
                      }
                      onClick={() => setReview('APPROVED')}
                    >
                      Duyệt
                    </button>
                  </div>
                )}
              {selected.adjustment.status === 'PENDING' &&
                !isValidAttendanceTimeRange(
                  selected.adjustment.checkInAt,
                  selected.adjustment.checkOutAt,
                ) && (
                  <p role="alert">
                    Giờ đề nghị chưa đủ hoặc chưa hợp lệ nên không thể duyệt sửa giờ. Nếu chỉ công
                    nhận công, hãy từ chối yêu cầu sửa giờ này với lý do rồi mở Quyết định công ca.
                  </p>
                )}
            </section>
          )}
        </Modal>
      )}
      {selected?.adjustment && review && (
        <Modal
          title={
            review === 'APPROVED' ? 'Duyệt yêu cầu điều chỉnh?' : 'Từ chối yêu cầu điều chỉnh?'
          }
          close={() => setReview(null)}
        >
          <div className="attendance-detail">
            <p>
              <span>Nhân viên</span>
              <b>{selected.employee?.fullName ?? selected.schedule.employeeId}</b>
            </p>
            <p>
              <span>Ngày</span>
              <b>{selected.schedule.date}</b>
            </p>
            <p>
              <span>Hiện tại</span>
              <b>
                {clock(selected.attendance?.checkInAt)} – {clock(selected.attendance?.checkOutAt)}
              </b>
            </p>
            <p>
              <span>Đề nghị</span>
              <b>
                {clock(selected.adjustment.checkInAt)} – {clock(selected.adjustment.checkOutAt)}
              </b>
            </p>
            <p>
              <span>Lý do</span>
              <b>{selected.adjustment.reason}</b>
            </p>
          </div>
          <Form
            submit={review === 'APPROVED' ? 'Xác nhận duyệt' : 'Xác nhận từ chối'}
            onSave={async (form) => {
              if (
                review === 'APPROVED' &&
                !isValidAttendanceTimeRange(
                  selected.adjustment!.checkInAt,
                  selected.adjustment!.checkOutAt,
                )
              )
                throw Error('Cần đủ giờ vào và giờ ra thực tế hợp lệ để duyệt sửa giờ.');
              await api(`/attendance-adjustments/${selected.adjustment!._id}/review`, {
                method: 'POST',
                body: {
                  decision: review,
                  reason:
                    review === 'REJECTED'
                      ? String(form.get('reason') ?? '')
                      : 'Đã kiểm tra và chấp thuận',
                },
              });
              toast.notify(
                review === 'APPROVED'
                  ? 'Đã duyệt yêu cầu điều chỉnh.'
                  : 'Đã từ chối yêu cầu điều chỉnh.',
              );
              setReview(null);
              setSelected(null);
              board.reload();
              selfBoard.reload();
            }}
          >
            {review === 'REJECTED' && (
              <label>
                Lý do từ chối
                <textarea name="reason" required minLength={3} />
              </label>
            )}
          </Form>
        </Modal>
      )}
      {selected?.attendance && timeEdit && (
        <Modal
          title={timeEdit === 'checkInAt' ? 'Sửa giờ vào' : 'Sửa giờ ra'}
          close={() => setTimeEdit(null)}
        >
          <div className="attendance-detail">
            <p>
              <span>Hiện tại</span>
              <b>{clock(selected.attendance[timeEdit])}</b>
            </p>
          </div>
          <Form
            submit="Lưu"
            onSave={async (form) => {
              const raw = String(form.get('time'));
              await api(
                `/attendance/${selected.attendance!._id}/${timeEdit === 'checkInAt' ? 'check-in-time' : 'check-out-time'}`,
                {
                  method: 'POST',
                  body: {
                    time: Temporal.PlainDateTime.from(raw)
                      .toZonedDateTime(timezone, { disambiguation: 'reject' })
                      .toInstant()
                      .toString(),
                    reason: String(form.get('reason')),
                  },
                },
              );
              toast.notify(timeEdit === 'checkInAt' ? 'Đã sửa giờ vào.' : 'Đã sửa giờ ra.');
              setTimeEdit(null);
              setSelected(null);
              board.reload();
              selfBoard.reload();
            }}
          >
            <label>
              Giờ mới
              <ClockInput
                name="time"
                type="datetime-local"
                defaultValue={localDateTimeValue(selected.attendance[timeEdit])}
                required
              />
            </label>
            <label>
              Lý do
              <textarea name="reason" required minLength={3} />
            </label>
          </Form>
        </Modal>
      )}
    </>
  );
}
