import { ClockInput } from "../../shared/ui/ClockInput";
import { formatTime24 } from "../../shared/time-format";
import { useHrBranchScope } from "../workforce/public/useHrBranchScope";
import {
  useLayoutEffect,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api, download } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, Modal, PageTitle, State, string, useResource } from "../../shared/ui/components";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";
import { MobileDayStrip, useMobilePresentation } from "../../shared/ui/MobileDayStrip";
import "../../shared/styles/mobile-operations.css";
import "./workforce-scheduler.css";
import { Temporal } from '@js-temporal/polyfill';
import { timelineDay, pointerClock, operatingRanges } from "./scheduler-time";
type Employee = { _id: string; fullName: string; employeeCode: string };
type Attendance = {
  status: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  source?: string;
};
type Schedule = {
  _id: string;
  employeeId: string;
  date: string;
  startTime: string;
  endTime: string;
  assignment: string;
  notes: string;
  status: string;
  version: number;
  employee?: Employee;
  attendance?: Attendance | null;
  processingStatus?: string;
  actualStatus?: string;
  operationalStatus?: string;
  recognizedMinutes?: number;
};
type Board = {
  employees: Employee[];
  schedules: Schedule[];
  summary: { scheduled: number; working: number; late: number; ended: number; missing: number };
};
const iso = (d: Date) => d.toISOString().slice(0, 10),
  add = (date: string, n: number) => {
    const d = new Date(`${date}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return iso(d);
  },
  monday = (date: string) => {
    const d = new Date(`${date}T12:00:00Z`),
      x = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() - x + 1);
    return iso(d);
  },
  label = (s: Schedule) => {
    if (s.operationalStatus === 'HISTORICAL_OPEN') return 'Ca cũ thiếu giờ ra · chờ xử lý';
    if (s.operationalStatus === 'OPEN_REVIEW_REQUIRED') return 'Thiếu giờ ra';
    if (s.processingStatus === 'RESOLVED')
      return `Đã xử lý công · ${s.recognizedMinutes ?? 0} phút`;
    const a = s.attendance,
      now = Date.now();
    if (s.status === 'ABSENT') return 'Vắng';
    if (!a && new Date(s.startTime).getTime() < now) return 'Chưa check-in';
    if (a?.status === 'LATE')
      return `Đi trễ ${Math.max(1, Math.round((new Date(a.checkInAt!).getTime() - new Date(s.startTime).getTime()) / 60000))} phút`;
    if (a?.checkInAt && !a.checkOutAt) return 'Đang làm';
    if (a?.checkOutAt && new Date(a.checkOutAt) < new Date(s.endTime)) return 'Về sớm';
    return a?.checkOutAt ? 'Đã kết thúc' : 'Có lịch';
  },
  layoutLanes = (items: Schedule[]) => {
    const lanes: number[] = [];
    return [...items]
      .sort((a, b) => +new Date(a.startTime) - +new Date(b.startTime))
      .map((shift) => {
        const start = +new Date(shift.startTime),
          end = +new Date(shift.endTime);
        let lane = lanes.findIndex((laneEnd) => laneEnd <= start);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = end;
        const conflict = items.some(
          (other) =>
            other._id !== shift._id &&
            +new Date(other.startTime) < end &&
            +new Date(other.endTime) > start,
        );
        return { shift, lane, conflict };
      });
  },
  viView = {
    DAY: 'Ngày',
    WEEK: 'Tuần',
    MONTH: 'Tháng',
    EMPLOYEE: 'Nhân viên',
    ROLE: 'Vai trò',
  } as const;
export default function WorkforceScheduler() {
  const branch = useHrBranchScope();
  return <WorkforceSchedulerContent key={branch} />;
}
function WorkforceSchedulerContent() {
  const pointerDown = useRef<{ employeeId: string; day: string; x: number } | null>(null);
  const [now, setNow] = useState(Date.now);
  const [hoverTime, setHoverTime] = useState<{
    employeeId: string;
    day: string;
    start: string;
    position: number;
  } | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const [actionError, setActionError] = useState('');
  const [actionPending, setActionPending] = useState(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  const headerArea = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (headerArea.current && scrollArea.current)
      headerArea.current.scrollLeft = scrollArea.current.scrollLeft;
  });
  const mobile = useMobilePresentation();
  const auth = useAuth();
  const timezone =
    auth.user?.branches.find((b) => b._id === auth.user?.activeBranch)?.timezone ??
    'Asia/Ho_Chi_Minh';
  const selectedBranch = auth.user?.branches.find((b) => b._id === auth.user?.activeBranch);
  const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  const time = (value: string) =>
    formatTime24(
      new Date(value),
      {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      },
      'vi-VN',
    );
  const [weekMode, setWeekMode] = useState<'OVERVIEW' | 'FOCUS'>(() =>
    window.innerWidth < 1024 ? 'FOCUS' : 'OVERVIEW',
  );
  const [density, setDensity] = useState('compact');
  const [params, setParams] = useSearchParams();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today();
  const setDate = (value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set('date', value);
      return next;
    });
  const [view, setView] = useState<'DAY' | 'WEEK' | 'MONTH' | 'EMPLOYEE' | 'ROLE'>('DAY'),
    [filter, setFilter] = useState(''),
    [search, setSearch] = useState(''),
    [employeeChoice, setEmployeeChoice] = useState(''),
    [create, setCreate] = useState<{
      employee: Employee;
      date: string;
      start: string;
      end: string;
    } | null>(null),
    [detail, setDetail] = useState<Schedule | null>(null),
    [notice, setNotice] = useState(''),
    timelineView =
      view === 'EMPLOYEE' || view === 'ROLE' || (mobile && !auth.hasPermission('schedules.manage'))
        ? 'WEEK'
        : view,
    from =
      timelineView === 'DAY'
        ? date
        : timelineView === 'WEEK'
          ? monday(date)
          : `${date.slice(0, 7)}-01`,
    to =
      timelineView === 'DAY'
        ? date
        : timelineView === 'WEEK'
          ? add(from, 6)
          : add(`${date.slice(0, 7)}-01`, 41),
    board = useResource<Board>(
      `/workforce-board?from=${add(from, -1)}&to=${to}`,
      auth.user?.activeBranch,
    ),
    days = useMemo(
      () =>
        Array.from(
          { length: timelineView === 'DAY' ? 1 : timelineView === 'WEEK' ? 7 : 42 },
          (_, i) => add(from, i),
        ),
      [from, timelineView],
    ),
    focusStart = Math.min(Math.max(0, days.indexOf(date)), 4),
    visibleDays =
      timelineView === 'WEEK' && weekMode === 'FOCUS'
        ? days.slice(focusStart, focusStart + 3)
        : days,
    employees =
      board.data?.employees.filter(
        (e) =>
          e.fullName.toLowerCase().includes(search.toLowerCase()) &&
          (!filter ||
            board.data!.schedules.some(
              (s) =>
                s.employeeId === e._id &&
                (s.assignment.includes(filter) || label(s).startsWith(filter)),
            )),
      ) ?? [];
  const onDay = (s: Schedule, d: string) => {
    const start = Temporal.PlainDate.from(d).toZonedDateTime(timezone).epochMilliseconds;
    const end = Temporal.PlainDate.from(d)
      .add({ days: 1 })
      .toZonedDateTime(timezone).epochMilliseconds;
    return +new Date(s.startTime) < end && +new Date(s.endTime) > start;
  };
  useEffect(() => {
    if (!board.data) return;
    setDetail((current) =>
      current ? (board.data!.schedules.find((s) => s._id === current._id) ?? current) : null,
    );
  }, [board.data]);

  const visibleSchedules = (board.data?.schedules ?? []).filter((s) =>
    days.some((d) => onDay(s, d)),
  );
  const summary = {
    scheduled: visibleSchedules.length,
    working: visibleSchedules.filter(
      (s) =>
        s.processingStatus !== 'RESOLVED' &&
        !['HISTORICAL_OPEN', 'OPEN_REVIEW_REQUIRED'].includes(s.operationalStatus ?? '') &&
        s.attendance?.checkInAt &&
        !s.attendance.checkOutAt,
    ).length,
    late: visibleSchedules.filter((s) => s.attendance?.status === 'LATE').length,
    missing: visibleSchedules.filter(
      (s) =>
        s.processingStatus !== 'RESOLVED' && +new Date(s.endTime) < Date.now() && !s.attendance,
    ).length,
  };
  const daySchedules = (board.data?.schedules ?? []).filter(
    (s) =>
      onDay(s, date) &&
      employees.some((e) => e._id === s.employeeId) &&
      (view !== 'EMPLOYEE' || !employeeChoice || s.employeeId === employeeChoice),
  );
  const employeeWeek =
    view === 'EMPLOYEE' && employeeChoice
      ? (board.data?.schedules ?? []).filter((s) => s.employeeId === employeeChoice)
      : [];
  async function runAction(action: () => Promise<void>) {
    if (actionPending) return;
    setActionError('');
    setActionPending(true);
    try {
      await action();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : 'Không thể lưu thay đổi. Vui lòng thử lại.',
      );
    } finally {
      setActionPending(false);
    }
  }
  function emptyClick(e: MouseEvent<HTMLDivElement>, employee: Employee, d: string) {
    if (
      !auth.hasPermission('schedules.manage') ||
      (e.target as HTMLElement).closest('.shift-block')
    )
      return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pointer = pointerDown.current;
    const x =
      pointer?.employeeId === employee._id &&
      pointer.day === d &&
      Math.abs(pointer.x - e.clientX) < 2
        ? pointer.x
        : e.clientX;
    pointerDown.current = null;
    const clock =
      timelineView === 'DAY'
        ? pointerClock(d, timezone, (x - rect.left) / rect.width)
        : { start: '08:00', end: '12:00' };
    setCreate({
      employee,
      date: d,
      start: clock.start,
      end: clock.end,
    });
  }
  return (
    <div
      className={`workforce-page scheduling-workspace density-${density} ${mobile ? 'mobile-presentation' : ''}`}
    >
      <WorkforceNavigation area="SCHEDULE" />
      <PageTitle
        eyebrow="WORKFORCE CONTROL"
        title={mobile ? 'Lịch làm việc' : 'Lịch làm nhân viên'}
        description={
          mobile
            ? `${auth.user?.branches.find((b) => b._id === auth.user?.activeBranch)?.name ?? 'Cơ sở đang chọn'} · Chọn ca để xem chi tiết.`
            : 'Timeline trực quan theo ngày, tuần và tháng. Click khoảng trống để xếp ca, click ca để xem chi tiết.'
        }
      />
      {mobile && (
        <div className="mobile-schedule-controls">
          <nav aria-label="Chế độ lịch mobile" className="segmented">
            {(
              ['DAY', 'WEEK', ...(auth.hasPermission('schedules.manage') ? ['EMPLOYEE'] : [])] as (
                'DAY' | 'WEEK' | 'EMPLOYEE'
              )[]
            ).map((mode) => (
              <button key={mode} aria-pressed={view === mode} onClick={() => setView(mode)}>
                {mode === 'DAY' ? 'Ngày' : viView[mode]}
              </button>
            ))}
          </nav>
          <div className="mobile-date-controls">
            <button
              aria-label="Khoảng trước"
              onClick={() => setDate(add(date, timelineView === 'DAY' ? -1 : -7))}
            >
              ‹
            </button>
            <input
              aria-label="Ngày xem lịch"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
            <button
              aria-label="Khoảng sau"
              onClick={() => setDate(add(date, timelineView === 'DAY' ? 1 : 7))}
            >
              ›
            </button>
            <button
              onClick={() => {
                setDate(today());
                setView('DAY');
              }}
            >
              Hôm nay
            </button>
          </div>
          {view !== 'DAY' && (
            <MobileDayStrip
              days={Array.from({ length: 7 }, (_, i) => add(monday(date), i))}
              selected={date}
              select={setDate}
              counts={Object.fromEntries(
                Array.from({ length: 7 }, (_, i) => {
                  const d = add(monday(date), i);
                  return [
                    d,
                    board.data?.schedules.filter(
                      (s) =>
                        onDay(s, d) &&
                        (view !== 'EMPLOYEE' || !employeeChoice || s.employeeId === employeeChoice),
                    ).length ?? 0,
                  ];
                }),
              )}
            />
          )}
          {auth.hasPermission('schedules.manage') && (
            <>
              {view === 'EMPLOYEE' && (
                <label>
                  Nhân viên
                  <select
                    aria-label="Nhân viên xem lịch"
                    value={employeeChoice}
                    onChange={(e) => setEmployeeChoice(e.target.value)}
                  >
                    <option value="">Cả đội</option>
                    {board.data?.employees.map((e) => (
                      <option key={e._id} value={e._id}>
                        {e.fullName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="mobile-schedule-actions">
                <input
                  aria-label="Tìm nhân viên"
                  placeholder="Tìm nhân viên"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <button
                  className="primary"
                  disabled={!board.data?.employees.length}
                  onClick={() =>
                    setCreate({
                      employee: board.data!.employees[0],
                      date,
                      start: '08:00',
                      end: '16:00',
                    })
                  }
                >
                  Tạo ca
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {!mobile && (
        <div className="scheduler-controls desktop-schedule">
          <div className="segmented">
            {(['DAY', 'WEEK', 'MONTH', 'EMPLOYEE', 'ROLE'] as const).map((x) => (
              <button className={view === x ? 'active' : ''} onClick={() => setView(x)} key={x}>
                {viView[x]}
              </button>
            ))}
          </div>
          <button
            onClick={() =>
              setDate(add(date, -(timelineView === 'WEEK' ? 7 : timelineView === 'MONTH' ? 30 : 1)))
            }
          >
            ‹
          </button>
          <input
            aria-label="Ngày xem lịch"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
          <button
            onClick={() =>
              setDate(add(date, timelineView === 'WEEK' ? 7 : timelineView === 'MONTH' ? 30 : 1))
            }
          >
            ›
          </button>
          <button onClick={() => setDate(today())}>Hôm nay</button>
          <input
            placeholder="Tìm nhân viên"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Lọc nhân sự"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Tất cả</option>
            <option>Chuẩn bị trang phục</option>
            <option>Quầy lễ tân</option>
            <option>Đang làm</option>
            <option>Chưa check-in</option>
            <option>Đi trễ</option>
          </select>
          <details className="scheduler-more">
            <summary>Thao tác khác</summary>
            <div className="toolbar">
              {auth.hasPermission('schedules.export') && (
                <button
                  onClick={() =>
                    void download(
                      `/workforce/export?${new URLSearchParams({ from, to, ...(filter ? { assignment: filter } : {}) })}`,
                      `lich-lam-${from}-${to}.xlsx`,
                    )
                  }
                >
                  Xuất Excel lịch làm
                </button>
              )}
              {auth.hasPermission('attendance.export') && (
                <button
                  onClick={() =>
                    void download(
                      `/attendance/export?${new URLSearchParams({ from, to })}`,
                      `cham-cong-${from}-${to}.xlsx`,
                    )
                  }
                >
                  Xuất Excel chấm công
                </button>
              )}
              {timelineView === 'WEEK' && auth.hasPermission('schedules.manage') && (
                <button
                  onClick={() =>
                    void api<{ created: number; conflicts: unknown[] }>(
                      '/employee-schedules/copy-range',
                      {
                        method: 'POST',
                        body: { from, to, targetFrom: add(from, 7) },
                      },
                    )
                      .then((result) => {
                        setNotice(
                          `Đã sao chép ${result.created} ca sang tuần kế tiếp${result.conflicts.length ? `; ${result.conflicts.length} ca bị trùng.` : '.'}`,
                        );
                        board.reload();
                      })
                      .catch((error: Error) => setNotice(error.message))
                  }
                >
                  Sao chép sang tuần sau
                </button>
              )}
            </div>
          </details>
        </div>
      )}
      <div className="schedule-view-tools">
        {timelineView === 'WEEK' && !mobile && (
          <>
            <nav className="segmented" aria-label="Phạm vi lịch tuần">
              <button
                aria-pressed={weekMode === 'OVERVIEW'}
                onClick={() => setWeekMode('OVERVIEW')}
              >
                Cả tuần · 7 ngày
              </button>
              <button aria-pressed={weekMode === 'FOCUS'} onClick={() => setWeekMode('FOCUS')}>
                Tập trung · 3 ngày
              </button>
            </nav>
            <button
              aria-label="Ba ngày trước"
              onClick={() => {
                setWeekMode('FOCUS');
                setDate(add(date, -3));
              }}
            >
              ‹ 3 ngày
            </button>
            <span>
              {from} – {to}
            </span>
            <button
              aria-label="Ba ngày sau"
              onClick={() => {
                setWeekMode('FOCUS');
                setDate(add(date, 3));
              }}
            >
              3 ngày ›
            </button>
          </>
        )}
        {!mobile && (
          <label>
            Mật độ{' '}
            <select
              aria-label="Mật độ lịch"
              value={density}
              onChange={(e) => setDensity(e.target.value)}
            >
              <option value="compact">Gọn</option>
              <option value="comfortable">Thoải mái</option>
            </select>
          </label>
        )}
        {!mobile && auth.hasPermission('schedules.manage') && (
          <button
            className="primary"
            disabled={!employees.length}
            onClick={() =>
              setCreate({ employee: employees[0], date, start: '08:00', end: '16:00' })
            }
          >
            Thêm ca
          </button>
        )}
      </div>
      {timelineView === 'WEEK' && !mobile && weekMode === 'FOCUS' && (
        <MobileDayStrip
          days={days}
          selected={date}
          select={setDate}
          counts={Object.fromEntries(
            days.map((d) => [d, board.data?.schedules.filter((s) => onDay(s, d)).length ?? 0]),
          )}
        />
      )}
      {notice && (
        <p role="status" className="success">
          {notice}
        </p>
      )}
      <State loading={board.loading} error={board.error} retry={board.reload}>
        {board.data && (
          <>
            {mobile && (
              <section
                className="mobile-schedule-list"
                aria-label={auth.hasPermission('schedules.manage') ? 'Lịch đội' : 'Lịch của tôi'}
              >
                {!auth.hasPermission('schedules.manage') && (
                  <section className="mobile-next-shift">
                    <h2>Ca tiếp theo trong tuần</h2>
                    {(() => {
                      const next = board.data.schedules.find(
                        (s) =>
                          s.employeeId === auth.user?._id &&
                          new Date(s.endTime).getTime() > Date.now(),
                      );
                      return next ? (
                        <>
                          <strong>
                            {next.date} · {time(next.startTime)}–{time(next.endTime)}
                          </strong>
                          <p>{next.assignment}</p>
                          <button onClick={() => setDetail(next)}>Xem ca của tôi</button>
                        </>
                      ) : (
                        <p>Chưa có ca sắp tới trong tuần đang xem.</p>
                      );
                    })()}
                    {auth.hasPermission('attendance.view') && (
                      <Link to={`/workforce/attendance?date=${today()}`}>Chấm công hôm nay</Link>
                    )}
                  </section>
                )}
                <div className="mobile-shift-summary">
                  <span>
                    {daySchedules.length} ca ngày {date}
                  </span>
                  <span>{new Set(daySchedules.map((s) => s.employeeId)).size} nhân viên có ca</span>
                  <span>
                    {
                      new Set(
                        daySchedules
                          .filter(
                            (s) =>
                              onDay(s, date) &&
                              s.processingStatus !== 'RESOLVED' &&
                              !['HISTORICAL_OPEN', 'OPEN_REVIEW_REQUIRED'].includes(
                                s.operationalStatus ?? '',
                              ) &&
                              s.attendance?.checkInAt &&
                              !s.attendance.checkOutAt,
                          )
                          .map((s) => s.employeeId),
                      ).size
                    }{' '}
                    đang làm
                  </span>
                </div>
                {view === 'EMPLOYEE' && employeeChoice && (
                  <section className="mobile-employee-week" aria-label="Tổng hợp lịch nhân viên">
                    <p>
                      {employeeWeek.length} ca trong tuần ·{' '}
                      {days.filter((d) => !employeeWeek.some((s) => onDay(s, d))).length} ngày chưa
                      có lịch
                    </p>
                    {layoutLanes(employeeWeek).some((row) => row.conflict) && (
                      <p role="alert">Có ca trùng thời gian. Mở chi tiết ca để kiểm tra.</p>
                    )}
                  </section>
                )}
                {daySchedules.map((s) => (
                  <button className="mobile-shift-card" key={s._id} onClick={() => setDetail(s)}>
                    <strong>
                      {time(s.startTime)}–{time(s.endTime)}
                      {new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
                        new Date(s.startTime),
                      ) !==
                      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(
                        new Date(s.endTime),
                      )
                        ? ' · qua ngày'
                        : ''}
                    </strong>
                    <span className="scheduler-employee-name" title={s.employee?.fullName}>
                      {s.employee?.fullName ?? 'Nhân viên'}
                    </span>
                    <small className="scheduler-employee-code" title={s.employee?.employeeCode}>
                      {s.employee?.employeeCode}
                    </small>
                    <span>{s.assignment}</span>
                    <small>{label(s)} · Chi tiết</small>
                  </button>
                ))}
                {!board.data.schedules.some(
                  (s) =>
                    onDay(s, date) &&
                    employees.some((e) => e._id === s.employeeId) &&
                    (view !== 'EMPLOYEE' || !employeeChoice || s.employeeId === employeeChoice),
                ) && (
                  <p className="mobile-empty">
                    Không có ca phù hợp ngày này. Chọn ngày khác
                    {auth.hasPermission('schedules.manage')
                      ? ' hoặc tạo ca.'
                      : ' để xem lịch của bạn.'}
                  </p>
                )}
              </section>
            )}
            <div className="stats desktop-schedule">
              <article>
                <span>ĐÃ XẾP</span>
                <strong>{summary.scheduled}</strong>
              </article>
              <article>
                <span>ĐANG LÀM</span>
                <strong>{summary.working}</strong>
              </article>
              <article>
                <span>ĐI TRỄ</span>
                <strong>{summary.late}</strong>
              </article>
              <article>
                <span>THIẾU CHECK-IN</span>
                <strong>{summary.missing}</strong>
              </article>
            </div>
            {!mobile && view === 'DAY' && (
              <div className="coverage">
                <b>{date === today() ? 'Ca làm hôm nay' : `Ca làm ngày ${date}`}</b>
                <span>
                  {summary.scheduled} ca đã xếp · {summary.working} đang làm
                </span>
              </div>
            )}
            {!mobile && view === 'ROLE' && (
              <div className="role-coverage">
                {Object.entries(
                  board.data.schedules.reduce<Record<string, Set<string>>>((groups, shift) => {
                    const role = shift.assignment.split(' · ')[0] || 'Chưa phân vai';
                    (groups[role] ??= new Set()).add(shift.employeeId);
                    return groups;
                  }, {}),
                ).map(([role, staff]) => (
                  <article key={role}>
                    <strong>{role}</strong>
                    <span>{staff.size} nhân viên đã xếp</span>
                  </article>
                ))}
              </div>
            )}
            {!mobile &&
              (timelineView === 'MONTH' ? (
                <div className="workforce-month">
                  {days.map((d) => {
                    const shifts = board.data!.schedules.filter((s) => onDay(s, d));
                    return (
                      <section
                        key={d}
                        className={d.slice(5, 7) === date.slice(5, 7) ? '' : 'outside'}
                      >
                        <strong>
                          {new Date(`${d}T12:00:00Z`).toLocaleDateString('vi-VN', {
                            weekday: 'short',
                            day: '2-digit',
                          })}
                        </strong>
                        {shifts.slice(0, 3).map((shift) => (
                          <button key={shift._id} onClick={() => setDetail(shift)}>
                            <b>
                              {time(shift.startTime)}–{time(shift.endTime)}
                            </b>
                            <span>{shift.employee?.fullName}</span>
                          </button>
                        ))}
                        {shifts.length > 3 && <small>+{shifts.length - 3} ca khác</small>}
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="workforce-scheduler-shell">
                  <div
                    className={`workforce-grid schedule-board ${timelineView.toLowerCase()} mode-${view.toLowerCase()} week-${weekMode.toLowerCase()}`}
                    style={{ '--day-count': visibleDays.length } as CSSProperties}
                  >
                    <div className="workforce-header-viewport" ref={headerArea}>
                      <div className="schedule-head">
                        <b>{view === 'ROLE' ? 'Nhân viên / vai trò' : 'Nhân viên'}</b>
                        {timelineView === 'DAY' ? (
                          <span className="daily-axis">
                            {timelineDay(date, timezone)
                              .ticks.filter((tick) => tick.minute === 0)
                              .map((tick, index) => (
                                <i
                                  key={index}
                                  className={tick.hour % 3 === 0 ? 'major-hour' : ''}
                                  style={{ left: `${tick.position}%` }}
                                >
                                  {tick.label}
                                </i>
                              ))}
                          </span>
                        ) : (
                          visibleDays.map((d) => {
                            const weekDay = new Date(`${d}T12:00:00Z`).getDay();
                            return (
                              <span
                                key={d}
                                className={`${d === today() ? 'is-today' : ''}${weekDay === 0 || weekDay === 6 ? ' is-weekend' : ''}`}
                              >
                                <button
                                  type="button"
                                  aria-pressed={d === date}
                                  onClick={() => {
                                    setDate(d);
                                    setWeekMode('FOCUS');
                                  }}
                                >
                                  {new Date(`${d}T12:00:00Z`).toLocaleDateString('vi-VN', {
                                    weekday: 'short',
                                    timeZone: 'UTC',
                                  })}
                                </button>
                                <small>
                                  {new Date(`${d}T12:00:00Z`).toLocaleDateString('vi-VN', {
                                    day: '2-digit',
                                    month: '2-digit',
                                  })}
                                </small>
                                {d === today() && <em className="today-badge">Hôm nay</em>}
                                <small>
                                  {board.data!.schedules.filter((s) => onDay(s, d)).length} ca ·{' '}
                                  {
                                    employees.filter(
                                      (e) =>
                                        !board.data!.schedules.some(
                                          (s) => onDay(s, d) && s.employeeId === e._id,
                                        ),
                                    ).length
                                  }{' '}
                                  chưa xếp
                                </small>
                                {employees.some((e) =>
                                  layoutLanes(
                                    board.data!.schedules.filter(
                                      (s) => onDay(s, d) && s.employeeId === e._id,
                                    ),
                                  ).some((x) => x.conflict),
                                ) && <em>Trùng ca</em>}
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                    <div
                      className="workforce-scroll-container"
                      ref={scrollArea}
                      onScroll={(event) => {
                        if (headerArea.current)
                          headerArea.current.scrollLeft = event.currentTarget.scrollLeft;
                      }}
                    >
                      {employees.map((e, employeeIndex) => {
                        const employeeSchedules = board.data!.schedules.filter(
                            (schedule) => schedule.employeeId === e._id,
                          ),
                          rowLanes =
                            timelineView === 'WEEK'
                              ? Math.max(
                                  1,
                                  ...visibleDays.map(
                                    (day) =>
                                      employeeSchedules.filter((schedule) => onDay(schedule, day))
                                        .length,
                                  ),
                                )
                              : 1;
                        return (
                          <div
                            className="schedule-row"
                            key={e._id}
                            style={
                              {
                                '--employee-row': employeeIndex,
                                '--row-lanes': rowLanes,
                              } as CSSProperties
                            }
                          >
                            <header title={`${e.fullName} · ${e.employeeCode}`}>
                              <button
                                type="button"
                                className="employee-schedule-trigger"
                                title={`${e.fullName} · ${e.employeeCode}`}
                                aria-label={`Xếp ca cho ${e.fullName} · ${e.employeeCode}`}
                                disabled={!auth.hasPermission('schedules.manage')}
                                onClick={() =>
                                  auth.hasPermission('schedules.manage') &&
                                  setCreate({
                                    employee: e,
                                    date,
                                    start: '08:00',
                                    end: '16:00',
                                  })
                                }
                              >
                                <strong>{e.fullName}</strong>
                                <small>{e.employeeCode}</small>
                              </button>
                            </header>
                            {visibleDays.map((d) => {
                              const layouts = layoutLanes(
                                  employeeSchedules.filter((schedule) => onDay(schedule, d)),
                                ),
                                lanes =
                                  timelineView === 'WEEK'
                                    ? Math.max(1, layouts.length)
                                    : Math.max(1, ...layouts.map((item) => item.lane + 1));
                              const weekDay = new Date(`${d}T12:00:00Z`).getDay();
                              return (
                                <div
                                  className={`timeline-cell${d === date ? ' is-mobile-day' : ''}${d === today() ? ' is-today' : ''}${weekDay === 0 || weekDay === 6 ? ' is-weekend' : ''}`}
                                  key={d}
                                  data-empty={layouts.length === 0 ? 'true' : 'false'}
                                  data-day={new Date(`${d}T12:00:00Z`).toLocaleDateString('vi-VN', {
                                    weekday: 'long',
                                    day: '2-digit',
                                    month: '2-digit',
                                  })}
                                  style={{ '--lanes': lanes } as CSSProperties}
                                  onClick={(x) => emptyClick(x, e, d)}
                                  onPointerDown={(event) => {
                                    pointerDown.current = {
                                      employeeId: e._id,
                                      day: d,
                                      x: event.clientX,
                                    };
                                  }}
                                  data-can-create={auth.hasPermission('schedules.manage')}
                                  onPointerMove={
                                    timelineView === 'DAY'
                                      ? (event) => {
                                          if (
                                            (event.target as HTMLElement).closest('.shift-block')
                                          ) {
                                            setHoverTime(null);
                                            return;
                                          }
                                          const rect = event.currentTarget.getBoundingClientRect();
                                          const value = pointerClock(
                                            d,
                                            timezone,
                                            (event.clientX - rect.left) / rect.width,
                                          );
                                          setHoverTime({
                                            employeeId: e._id,
                                            day: d,
                                            start: value.start,
                                            position: value.position,
                                          });
                                        }
                                      : undefined
                                  }
                                  onPointerLeave={() => setHoverTime(null)}
                                  tabIndex={auth.hasPermission('schedules.manage') ? 0 : undefined}
                                  role="group"
                                  aria-label={`${e.fullName}, ${d}. ${layouts.map(({ shift }) => `${time(shift.startTime)}–${time(shift.endTime)}`).join(' · ')}. Nhấn Enter để thêm ca`}
                                  onKeyDown={(event) => {
                                    if (
                                      event.target === event.currentTarget &&
                                      event.key === 'Enter' &&
                                      auth.hasPermission('schedules.manage')
                                    )
                                      setCreate({
                                        employee: e,
                                        date: d,
                                        start: '08:00',
                                        end: '16:00',
                                      });
                                  }}
                                >
                                  {timelineView === 'DAY' && (
                                    <>
                                      {operatingRanges(
                                        d,
                                        timezone,
                                        selectedBranch?.openingTime,
                                        selectedBranch?.closingTime,
                                      ).map((range, i) => (
                                        <div
                                          key={i}
                                          className="operating-hours"
                                          aria-hidden="true"
                                          style={{
                                            left: `${range.left}%`,
                                            width: `${range.width}%`,
                                          }}
                                        />
                                      ))}
                                      <div className="hour-grid" aria-hidden="true">
                                        {timelineDay(d, timezone).ticks.map((tick, i) => (
                                          <i
                                            key={i}
                                            className={`${tick.minute === 30 ? 'half-hour' : 'full-hour'} ${tick.minute === 0 && tick.hour % 3 === 0 ? 'major-hour' : ''}`}
                                            style={{ left: `${tick.position}%` }}
                                          />
                                        ))}
                                      </div>
                                      {d === today() && (
                                        <div
                                          className="current-time-line"
                                          data-now={time(new Date(now).toISOString())}
                                          aria-label={`Giờ hiện tại ${time(new Date(now).toISOString())}`}
                                          style={{
                                            left: `${timelineDay(d, timezone).position(now)}%`,
                                          }}
                                        />
                                      )}
                                      {hoverTime?.employeeId === e._id && hoverTime.day === d && (
                                        <span
                                          className="timeline-hover-time"
                                          style={{
                                            left: `clamp(24px, ${hoverTime.position}%, calc(100% - 24px))`,
                                          }}
                                        >
                                          <span>{hoverTime.start}</span>
                                        </span>
                                      )}
                                    </>
                                  )}
                                  {layouts.map(({ shift: s, lane, conflict }, shiftIndex) => {
                                    const dayStart =
                                        Temporal.PlainDate.from(d).toZonedDateTime(
                                          timezone,
                                        ).epochMilliseconds,
                                      dayEnd = Temporal.PlainDate.from(d)
                                        .add({ days: 1 })
                                        .toZonedDateTime(timezone).epochMilliseconds,
                                      left = Math.max(
                                        0,
                                        ((+new Date(s.startTime) - dayStart) /
                                          (dayEnd - dayStart)) *
                                          100,
                                      ),
                                      width = Math.max(
                                        0.2,
                                        Math.min(
                                          100 - left,
                                          ((Math.min(dayEnd, +new Date(s.endTime)) -
                                            Math.max(dayStart, +new Date(s.startTime))) /
                                            (dayEnd - dayStart)) *
                                            100,
                                        ),
                                      ),
                                      overnight =
                                        new Intl.DateTimeFormat('en-CA', {
                                          timeZone: timezone,
                                        }).format(new Date(s.endTime)) !== s.date,
                                      status = label(s);
                                    return (
                                      <button
                                        key={s._id}
                                        data-schedule-id={s._id}
                                        aria-pressed={detail?._id === s._id}
                                        data-tone={
                                          conflict || s.status === 'ABSENT'
                                            ? 'danger'
                                            : ['HISTORICAL_OPEN', 'OPEN_REVIEW_REQUIRED'].includes(
                                                  s.operationalStatus ?? '',
                                                )
                                              ? 'warning'
                                              : s.processingStatus === 'RESOLVED'
                                                ? 'ended'
                                                : s.attendance?.status === 'LATE' ||
                                                    (!s.attendance && +new Date(s.startTime) < now)
                                                  ? 'warning'
                                                  : s.attendance?.checkOutAt
                                                    ? 'ended'
                                                    : s.attendance?.checkInAt
                                                      ? 'working'
                                                      : 'scheduled'
                                        }
                                        title={`${time(s.startTime)}–${time(s.endTime)}${overnight ? ' (+1 ngày)' : ''} · ${s.assignment} · ${status}${conflict ? ' · TRÙNG CA' : ''}`}
                                        className={`shift-block ${status.replaceAll(' ', '-').toLowerCase()}${conflict ? ' conflict' : ''}`}
                                        style={
                                          {
                                            left: `${left}%`,
                                            width: `${width}%`,
                                            '--lane': timelineView === 'WEEK' ? shiftIndex : lane,
                                            '--start-position': left,
                                            '--duration-position': width,
                                          } as CSSProperties
                                        }
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          setDetail(s);
                                        }}
                                      >
                                        <b>
                                          {time(s.startTime)}–{time(s.endTime)}
                                          {overnight && ' (+1)'}
                                        </b>
                                        <span>{s.assignment}</span>
                                        <em>{status}</em>
                                        {conflict && <strong>TRÙNG CA</strong>}
                                      </button>
                                    );
                                  })}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                      {!employees.length && (
                        <div className="workforce-empty">
                          <strong>Chưa có lịch làm việc.</strong>
                          <span>Chọn nhân viên và khoảng giờ để thêm ca làm.</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            <section className="current-staff desktop-schedule">
              <h2>Nhân sự hiện tại</h2>
              <div className="staff-cards">
                {board.data.schedules
                  .filter((s) => s.date === today())
                  .map((s) => (
                    <article key={s._id}>
                      <strong>{s.employee?.fullName}</strong>
                      <span>{s.assignment}</span>
                      <b>
                        {time(s.startTime)}–{time(s.endTime)}
                      </b>
                      <em>{label(s)}</em>
                    </article>
                  ))}
              </div>
            </section>
          </>
        )}
      </State>
      {create && (
        <Modal
          title="Tạo ca nhanh"
          close={() => setCreate(null)}
          className="mobile-fullscreen-editor"
        >
          <Form
            submit="Lưu ca"
            onSave={async (d) => {
              await api('/employee-schedules/quick', {
                method: 'POST',
                body: {
                  employeeId: mobile ? string(d, 'employeeId') : create.employee._id,
                  date: create.date,
                  startTime: string(d, 'startTime'),
                  endTime: string(d, 'endTime'),
                  assignment: string(d, 'assignment'),
                  area: string(d, 'area'),
                  role: string(d, 'role'),
                  notes: string(d, 'notes'),
                },
              });
              setCreate(null);
              setNotice('Đã xếp ca.');
              board.reload();
            }}
          >
            {mobile ? (
              <label>
                Nhân viên
                <select
                  aria-label="Nhân viên"
                  name="employeeId"
                  required
                  defaultValue={employeeChoice || create.employee._id}
                >
                  <option value="">Chọn nhân viên</option>
                  {board.data?.employees.map((e) => (
                    <option key={e._id} value={e._id}>
                      {e.fullName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                <b>{create.employee.fullName}</b> ·{' '}
                {new Date(`${create.date}T12:00:00Z`).toLocaleDateString('vi-VN')}
              </p>
            )}
            <p>
              Ngày {create.date} · Giờ kết thúc nhỏ hơn giờ bắt đầu nghĩa là ra ca ngày kế tiếp. Hai
              giờ bằng nhau không hợp lệ.
            </p>
            <label>
              Bắt đầu
              <ClockInput required name="startTime" type="time" defaultValue={create.start} />
            </label>
            <label>
              Kết thúc
              <ClockInput required name="endTime" type="time" defaultValue={create.end} />
            </label>
            <label>
              Vai trò
              <select name="role">
                <option>Host</option>
                <option>Lễ tân</option>
                <option>Thu ngân</option>
                <option>Kho</option>
                <option>Kỹ thuật</option>
              </select>
            </label>
            <label>
              Khu vực
              <input name="area" placeholder="Phòng thử, quầy chính…" />
            </label>
            <label>
              Phân công
              <input name="assignment" defaultValue="Vận hành" />
            </label>
            <label>
              Ghi chú
              <textarea name="notes" />
            </label>
          </Form>
        </Modal>
      )}
      {detail && (
        <Modal
          title="Chi tiết ca làm"
          close={() => setDetail(null)}
          className="mobile-fullscreen-editor"
        >
          <div className="shift-detail">
            <p>
              Ngày bắt đầu ca: {detail.date} · {timezone}
            </p>
            {actionError && (
              <p role="alert" className="error">
                {actionError}
              </p>
            )}
            <h3 className="scheduler-employee-identity">{detail.employee?.fullName}</h3>
            <p className="scheduler-employee-identity">{detail.employee?.employeeCode}</p>
            <div className="toolbar">
              {auth.hasPermission('attendance.view') && (
                <Link
                  to={`/workforce/attendance?date=${detail.date}&employeeId=${detail.employeeId}`}
                >
                  Xem chấm công của nhân viên
                </Link>
              )}
              {auth.hasPermission('overtime.view') && (
                <Link
                  to={`/workforce/overtime?date=${detail.date}&employeeId=${detail.employeeId}`}
                >
                  Kiểm tra tăng ca
                </Link>
              )}
            </div>
            <b>
              {time(detail.startTime)}–{time(detail.endTime)}
            </b>
            <p>{detail.assignment}</p>
            <span className="badge">{label(detail)}</span>
            {detail.actualStatus && (
              <p>
                Chấm công thực tế:{' '}
                {(
                  {
                    MISSING_CHECKOUT: 'Thiếu checkout',
                    WORKING: 'Đang làm',
                    COMPLETED: 'Đã hoàn thành',
                    LATE: 'Đi trễ',
                    EARLY_LEAVE: 'Về sớm',
                    SCHEDULED: 'Chưa đến ca',
                    NOT_CHECKED_IN: 'Chưa check-in',
                    ABSENT: 'Vắng',
                  } as Record<string, string>
                )[detail.actualStatus] ?? detail.actualStatus}
              </p>
            )}
            <dl>
              <dt>Check-in</dt>
              <dd>
                {detail.attendance?.checkInAt ? time(detail.attendance.checkInAt) : 'Chưa có'}
              </dd>
              <dt>Check-out</dt>
              <dd>
                {detail.attendance?.checkOutAt ? time(detail.attendance.checkOutAt) : 'Chưa có'}
              </dd>
            </dl>
            {auth.hasPermission('schedules.manage') && (
              <>
                <h3>Chỉnh sửa ca</h3>
                <p>Thay đổi lịch làm không thay đổi giờ chấm công thực tế.</p>
                <p>
                  Nhân viên: {detail.employee?.fullName ?? detail.employeeId} · Ngày: {detail.date}
                </p>
                {detail.attendance && (
                  <p>
                    Chấm công thực tế (chỉ đọc): {detail.attendance.status} · Nguồn:{' '}
                    {detail.attendance.source ?? 'Chưa ghi nhận'}
                  </p>
                )}
                <Form
                  submit="Lưu thay đổi"
                  onSave={async (data) => {
                    const updated = await api<Schedule>(`/employee-schedules/${detail._id}`, {
                      method: 'PATCH',
                      body: {
                        startTime: string(data, 'startTime'),
                        endTime: string(data, 'endTime'),
                        assignment: string(data, 'assignment'),
                        notes: string(data, 'notes'),
                        version: detail.version,
                        requestId: crypto.randomUUID(),
                      },
                    });
                    setDetail({ ...detail, ...updated });
                    setNotice('Đã cập nhật ca.');
                    board.reload();
                  }}
                >
                  <label>
                    Bắt đầu
                    <ClockInput
                      required
                      name="startTime"
                      type="time"
                      defaultValue={time(detail.startTime)}
                    />
                  </label>
                  <label>
                    Kết thúc
                    <ClockInput
                      required
                      name="endTime"
                      type="time"
                      defaultValue={time(detail.endTime)}
                    />
                  </label>
                  <label>
                    Phân công
                    <input name="assignment" defaultValue={detail.assignment} required />
                  </label>
                  <label>
                    Ghi chú
                    <textarea name="notes" defaultValue={detail.notes} />
                  </label>
                </Form>
                <div className="toolbar">
                  <button
                    disabled={actionPending}
                    onClick={() =>
                      void runAction(async () => {
                        const result = await api<{ created: number }>('/employee-schedules/copy', {
                          method: 'POST',
                          body: {
                            from: detail.date,
                            to: add(detail.date, 1),
                            employeeId: detail.employeeId,
                          },
                        });
                        setNotice(
                          result.created
                            ? 'Đã sao chép ca sang ngày mai.'
                            : 'Ngày mai đã có ca trùng.',
                        );
                        setDetail(null);
                        board.reload();
                      })
                    }
                  >
                    Sao chép ngày mai
                  </button>
                  <button
                    disabled={actionPending}
                    onClick={() =>
                      void runAction(async () => {
                        const until = add(detail.date, 28);
                        const weekday = new Date(`${detail.date}T12:00:00Z`).getDay();
                        const result = await api<{ created: number }>(
                          '/employee-schedules/recurring',
                          {
                            method: 'POST',
                            body: {
                              employeeId: detail.employeeId,
                              date: add(detail.date, 7),
                              until,
                              weekdays: [weekday],
                              startTime: time(detail.startTime),
                              endTime: time(detail.endTime),
                              assignment: detail.assignment,
                              area: '',
                              role: '',
                              notes: `Lặp từ ca ngày ${detail.date}`,
                            },
                          },
                        );
                        setNotice(`Đã tạo ${result.created} ca lặp trong 4 tuần.`);
                        setDetail(null);
                        board.reload();
                      })
                    }
                  >
                    Lặp 4 tuần
                  </button>
                  {!detail.attendance && (
                    <button
                      className="danger"
                      disabled={actionPending}
                      onClick={() =>
                        void runAction(async () => {
                          await api(`/employee-schedules/${detail._id}`, { method: 'DELETE' });
                          setDetail(null);
                          board.reload();
                        })
                      }
                    >
                      Xóa ca
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
