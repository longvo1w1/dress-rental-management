import { MoneyInput, parseMoney } from '../../shared/ui/MoneyInput';
import { formatTime24, formatDateTime24 } from "../../shared/time-format";
import { useHrBranchScope } from "../workforce/public/useHrBranchScope";
import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, download } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, Modal, PageTitle, State, string, useResource } from "../../shared/ui/components";
import { vnd } from "../../shared/business";
import { BusinessWarningModal, type BusinessIssue } from "../../shared/ui/BusinessWarningModal";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";
import {
  AttendancePayrollReviews,
  type AttendanceReviewSnapshot,
} from "../attendance/public/AttendancePayrollReviews";
import { PayrollApprovalQueue } from "./PayrollApprovalQueue";
import { PayrollNotifications } from "./PayrollNotifications";

type Employee = { fullName: string; employeeCode: string; position?: string };
type Period = {
  createdSource?: 'AUTOMATIC' | 'MANUAL';
  branchName?: string;
  periodType: 'WEEKLY' | 'MONTHLY';
  version?: number;
  _id: string;
  code: string;
  name: string;
  from: string;
  to: string;
  status: string;
  attendanceClosedAt?: string | null;
  returnedAt?: string | null;
  managerApprovedAt?: string | null;
  managerName?: string | null;
};
type Entry = {
  _id: string;
  employeeId: string;
  employee?: Employee;
  payType: string;
  paidDays: number;
  scheduledDays: number;
  completedShifts: number;
  workedMinutes: number;
  overtimeMinutes: number;
  basePay: number;
  overtimePay: number;
  allowances: number;
  bonus: number;
  commission: number;
  deductions: number;
  advances: number;
  adjustments: number;
  grossPay: number;
  netPay: number;
  status: string;
  snapshot?: {
    salaryStatus?: 'READY' | 'CONFIG_MISSING';
    salaryStructures?: Array<{
      baseAmount?: number;
      monthlySalary?: number;
      hourlyRate?: number;
      shiftRate?: number;
      standardWorkingDays?: number;
      overtimeRate?: number;
    }>;
    dailyBreakdown?: Array<{
      date: string;
      scheduledShiftIds: string[];
      attendanceIds: string[];
      status: string;
      workedMinutes: number;
      scheduledMinutes?: number;
      actualPresenceMinutes?: number;
      regularPayableMinutes?: number;
      scheduledPaidMinutes?: number;
      adjustmentMinutes?: number;
      pendingEligibility?: boolean;
      penaltyDeductions?: Array<{
        exceptionType: string;
        amount: number;
        note: string;
        configuredAmount?: number;
        financialTreatment?: string;
      }>;
      attendanceReview?: Array<{
        lateMinutes: number;
        earlyLeaveMinutes: number;
        latePenaltyMinutes?: number;
        earlyLeavePenaltyMinutes?: number;
      }>;
      scheduledStart?: string | null;
      scheduledEnd?: string | null;
      checkInAt?: string | null;
      checkOutAt?: string | null;
      salaryStructureVersion: number | null;
      payType: string | null;
      baseAmount: number;
      overtimeMinutes: number;
      overtimeRate: number;
      overtimeAmount: number;
      allowanceAmount: number;
      deductionAmount: number;
      grossAmount: number;
      netAmount: number;
    }>;
  };
};
type PayrollIssue = {
  id?: string;
  state?: 'PENDING' | 'STALE' | 'RESOLVED';
  blocking?: boolean;
  code: string;
  severity: 'BLOCKING_CRITICAL' | 'WARNING' | 'INFO';
  category: string;
  employeeName: string;
  date: string | null;
  message: string;
  resolution: string;
  entityId: string | null;
  employeeId?: string | null;
  payrollPeriodId?: string;
  sourceVersion?: Record<string, unknown>;
};
const statusLabel: Record<string, string> = {
  DRAFT: 'Lương dự kiến',
  MANAGER_REVIEW: 'Đang kiểm tra',
  MANAGER_APPROVED: 'Chờ Admin chốt',
  SUBMITTED_TO_ADMIN: 'Chờ Admin chốt',
  RETURNED: 'Cần chỉnh sửa',
  SUPER_ADMIN_REVIEW: 'Chờ Admin chốt',
  NEEDS_CORRECTION: 'Cần chỉnh sửa',
  FINALIZED: 'Đã chốt',
  LOCKED: 'Đã khóa',
  PAID: 'Đã thanh toán',
};
const salaryLabel: Record<string, string> = {
  MONTHLY: 'Lương tháng',
  HOURLY: 'Lương theo giờ',
  SHIFT: 'Lương theo ca',
  HYBRID: 'Lương kết hợp',
  DAILY: 'Lương theo ngày',
  UNCONFIGURED: 'Chưa cấu hình lương',
};
const workload = (x: Entry) =>
  x.payType === 'MONTHLY'
    ? `${x.paidDays} ngày / ${x.completedShifts ?? 0} ca`
    : x.payType === 'HOURLY' || x.payType === 'UNCONFIGURED'
      ? `${(x.workedMinutes / 60).toFixed(1)} giờ`
      : x.payType === 'SHIFT'
        ? `${x.completedShifts ?? 0} ca`
        : x.payType === 'DAILY'
          ? `${x.paidDays} ngày`
          : `${x.paidDays}/${x.snapshot?.salaryStructures?.[0]?.standardWorkingDays ?? x.scheduledDays} công`;
const payrollClock = (value?: string | null) =>
  value
    ? formatTime24(
        new Date(value),
        {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
        },
        'vi-VN',
      )
    : '—';

const attendanceDeductions = (x: Entry) =>
  (x.snapshot?.dailyBreakdown ?? []).reduce((total, day) => total + (day.deductionAmount ?? 0), 0);
const penaltyAmount = (entry: Entry, type: string) =>
  (entry.snapshot?.dailyBreakdown ?? [])
    .flatMap((day) => day.penaltyDeductions ?? [])
    .filter((p) => p.exceptionType === type)
    .reduce((n, p) => n + p.amount, 0);

export default function PayrollBoard() {
  const branchScope = useHrBranchScope();
  const [params] = useSearchParams(),
    periodType = params.get('periodType') === 'MONTHLY' ? 'MONTHLY' : 'WEEKLY';
  return (
    <PayrollBoardContent
      key={`${periodType}-${branchScope}-${params.get('branchId') ?? ''}-${params.get('periodId') ?? ''}`}
      periodType={periodType}
    />
  );
}
function PayrollBoardContent({ periodType }: { periodType: 'WEEKLY' | 'MONTHLY' }) {
  const [params] = useSearchParams();
  const branchQuery = params.get('branchId')
    ? `branchId=${encodeURIComponent(params.get('branchId')!)}`
    : '';
  const scoped = (path: string) =>
    branchQuery ? `${path}${path.includes('?') ? '&' : '?'}${branchQuery}` : path;
  const auth = useAuth(),
    canFinalize = auth.hasPermission('payroll.finalize'),
    corrections = useResource<{
      items: Array<{
        _id: string;
        employeeId: string;
        proposal: {
          date: string;
          reason: string;
          resolution?: { paidMinutes: number };
        };
      }>;
    }>(canFinalize ? scoped('/attendance-payroll-corrections') : ''),
    periods = useResource<{ items: Period[] }>(scoped(`/payroll-periods?periodType=${periodType}`)),
    [selected, setSelected] = useState(params.get('periodId') ?? ''),
    detail = useResource<{
      history?: Array<{
        _id: string;
        actorName: string;
        action: string;
        createdAt: string;
        after?: { reason?: string; period?: { version: number; sourceFingerprint?: string } };
      }>;
      sourceValidation?: {
        blockers: Array<{ code: string; message: string }>;
        warnings: Array<{ code: string; message: string }>;
      } | null;
      period: Period & { sourceFingerprint?: string; version?: number; returnReason?: string };
      entries: Entry[];
      metrics: {
        totalNetPay: number;
        employeeCount: number;
        calculatedEmployeeCount: number;
        missingConfigCount: number;
      };
    }>(selected ? scoped(`/payroll-periods/${selected}`) : ''),
    check = useResource<{
      attendanceReviews?: AttendanceReviewSnapshot['items'];
      timezone?: string;
      evaluatedAt?: string;
      ready: boolean;
      issues: PayrollIssue[];
      summary: { total: number; blocking: number; critical: number; warning: number; info: number };
    }>(selected ? scoped(`/payroll-periods/${selected}/attendance-check`) : ''),
    [entry, setEntry] = useState<Entry | null>(null),
    [adjusting, setAdjusting] = useState<Entry | null>(null),
    [creating, setCreating] = useState(false),
    [notice, setNotice] = useState(''),
    [type, setType] = useState(''),
    [query, setQuery] = useState('');
  const [actionModal, setActionModal] = useState<'approve' | 'finalize' | 'return' | null>(null);
  const [issueGroup, setIssueGroup] = useState<'BLOCKING' | 'WARNING' | 'RESOLVED'>('BLOCKING');
  const [requestedReview, setRequestedReview] = useState<
    | {
        scheduleId: string;
        requestId: string;
      }
    | undefined
  >(() =>
    params.get('reviewScheduleId')
      ? { scheduleId: params.get('reviewScheduleId')!, requestId: crypto.randomUUID() }
      : undefined,
  );
  const diagnosticAdmin = auth.user?.roles.some((role) =>
    ['ADMIN', 'SUPER_ADMIN'].includes(role.code),
  );
  const [validation, setValidation] = useState<{
    blockers: BusinessIssue[];
    warnings: BusinessIssue[];
    missingConfigCount: number;
  }>({ blockers: [], warnings: [], missingConfigCount: 0 });
  const [validating, setValidating] = useState(false),
    [returnReason, setReturnReason] = useState('');
  const actionRef = useRef(false);
  async function openAction(action: 'approve' | 'finalize' | 'return') {
    if (actionRef.current) return;
    actionRef.current = true;
    setActionModal(action);
    setValidation({ blockers: [], warnings: [], missingConfigCount: 0 });
    if (action === 'return') {
      actionRef.current = false;
      return;
    }
    setValidating(true);
    try {
      setValidation(
        await api(scoped(`/payroll-periods/${selected}/action-validation?action=${action}`)),
      );
    } catch (e) {
      setValidation({
        blockers: [
          {
            message:
              e instanceof Error ? e.message : 'Không thể kiểm tra bảng lương. Vui lòng thử lại.',
          },
        ],
        warnings: [],
        missingConfigCount: 0,
      });
    } finally {
      setValidating(false);
      actionRef.current = false;
    }
  }
  async function confirmAction() {
    if (actionModal === 'return') {
      if (returnReason.trim().length < 3) throw new Error('Nhập lý do trả lại ít nhất 3 ký tự.');
      await act('return-for-correction', { reason: returnReason });
      return;
    }
    if (actionModal === 'approve') {
      await act('send-to-admin', { note: 'Đã kiểm tra cảnh báo và gửi Admin' });
    } else
      await act('finalize', { idempotencyKey: crypto.randomUUID(), note: 'Admin chốt bảng lương' });
  }
  const visible = useMemo(
    () =>
      detail.data?.entries.filter(
        (x) =>
          (!type || x.payType === type) &&
          (!query ||
            `${x.employee?.fullName} ${x.employee?.employeeCode}`
              .toLocaleLowerCase('vi')
              .includes(query.toLocaleLowerCase('vi'))),
      ) ?? [],
    [detail.data, type, query],
  );
  const totals = useMemo(
    () =>
      detail.data?.entries.reduce(
        (a, x) => ({
          base: a.base + x.basePay,
          ot: a.ot + x.overtimePay,
          allowance: a.allowance + x.allowances,
          bonus: a.bonus + x.bonus + x.commission,
          gross: a.gross + x.grossPay,
          deduction: a.deduction + x.deductions + x.advances + attendanceDeductions(x),
          net: a.net + x.netPay,
        }),
        { base: 0, ot: 0, allowance: 0, bonus: 0, gross: 0, deduction: 0, net: 0 },
      ),
    [detail.data],
  );
  const counts = useMemo(
    () =>
      detail.data?.entries.reduce<Record<string, number>>(
        (a, x) => ((a[x.payType] = (a[x.payType] ?? 0) + 1), a),
        {},
      ) ?? {},
    [detail.data],
  );
  async function act(action: string, body: object = {}) {
    await api(scoped(`/payroll-periods/${selected}/${action}`), { method: 'POST', body });
    setNotice('Đã cập nhật kỳ lương.');
    periods.reload();
    detail.reload();
    check.reload();
    window.dispatchEvent(new Event('payroll-updated'));
  }
  return (
    <>
      <WorkforceNavigation area="PAYROLL" />
      {params.has('reviewScheduleId') && (
        <p>
          Chọn kỳ lương chứa ngày {params.get('workDate')} để mở quyết định công ca. Công nhận công
          không thay đổi giờ chấm công gốc.
        </p>
      )}
      <PayrollNotifications />
      {params.has('periodId') ? (
        <Link to="/payroll/approvals">← Duyệt & Chốt lương</Link>
      ) : (
        <PayrollApprovalQueue />
      )}
      {actionModal && (
        <BusinessWarningModal
          title={
            validation.blockers.length
              ? actionModal === 'finalize'
                ? 'Không thể chốt bảng lương'
                : 'Không thể gửi bảng lương'
              : actionModal === 'finalize'
                ? 'Xác nhận chốt bảng lương'
                : actionModal === 'return'
                  ? 'Trả bảng lương cho Manager'
                  : validation.warnings.length
                    ? 'Xác nhận gửi bảng lương'
                    : 'Gửi bảng lương cho Admin?'
          }
          description={
            actionModal === 'finalize'
              ? 'Sau khi chốt, snapshot lương bị khóa, phiếu lương được phát hành và finance ghi nhận chi phí lương.'
              : actionModal === 'return'
                ? 'Manager có thể chỉnh sửa và gửi lại bảng lương.'
                : validation.warnings.length
                  ? 'Bảng lương vẫn còn một số cảnh báo cần lưu ý. Nếu không ảnh hưởng việc chốt lương, bạn có thể gửi Admin kiểm tra.'
                  : 'Sau khi gửi, bảng lương chuyển sang Chờ Admin chốt. Manager không thể sửa trực tiếp cho đến khi Admin trả lại.'
          }
          blockers={validation.blockers}
          warnings={validation.warnings}
          loading={validating}
          confirmLabel={
            actionModal === 'finalize'
              ? 'Duyệt & chốt'
              : actionModal === 'return'
                ? 'Trả Manager chỉnh sửa'
                : validation.warnings.length
                  ? 'Gửi Admin chốt'
                  : 'Gửi bảng lương'
          }
          loadingLabel={
            validating
              ? 'Đang kiểm tra...'
              : actionModal === 'finalize'
                ? 'Đang chốt...'
                : 'Đang gửi...'
          }
          onConfirm={confirmAction}
          onClose={() => setActionModal(null)}
        >
          <p>
            Kỳ: {detail.data?.period.from} – {detail.data?.period.to}
          </p>
          <p>
            Chi nhánh: {detail.data?.period.branchName ?? '—'} · Tổng phút công:{' '}
            {detail.data?.entries.reduce((n, e) => n + e.workedMinutes, 0) ?? 0} · Đã xử lý:{' '}
            {check.data?.issues.filter((i) => i.state === 'RESOLVED').length ?? 0} · Blocking:{' '}
            {validation.blockers.length}
          </p>
          <p>
            Nhân viên: {detail.data?.entries.length ?? 0} · Tổng thực nhận: {vnd(totals?.net ?? 0)}
          </p>
          <p>
            {validation.warnings.length} cảnh báo · {validation.missingConfigCount} nhân viên chưa
            cấu hình lương
          </p>
          {actionModal === 'return' && (
            <label>
              Lý do trả lại{' '}
              <textarea value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
            </label>
          )}
        </BusinessWarningModal>
      )}

      <PageTitle
        eyebrow="TIỀN LƯƠNG"
        title={periodType === 'MONTHLY' ? 'Bảng lương tháng' : 'Bảng lương tuần'}
        description="Lương dự kiến được tính theo dữ liệu chấm công, ca làm, OT, thưởng và khấu trừ hiện tại. Số tiền có thể thay đổi trước khi Admin chốt bảng lương."
      />
      <div className="scheduler-controls">
        {auth.hasPermission('payroll.calculate') && (
          <button onClick={() => setCreating(true)}>+ Tạo kỳ lương</button>
        )}
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Chọn kỳ lương</option>
          {periods.data?.items
            .filter((p) => p.periodType === periodType)
            .map((x) => (
              <option key={x._id} value={x._id}>
                {x.status === 'DRAFT'
                  ? periodType === 'MONTHLY'
                    ? `Lương dự kiến tháng ${Number(x.from.slice(5, 7))}/${x.from.slice(0, 4)}`
                    : `Lương dự kiến tuần ${x.from.slice(8, 10)}/${x.from.slice(5, 7)}–${x.to.slice(8, 10)}/${x.to.slice(5, 7)}`
                  : x.name}{' '}
                · {statusLabel[x.status] ?? 'Chưa xác định'}
              </option>
            ))}
        </select>
        {detail.data && (
          <>
            <p>
              Chi nhánh: {detail.data.period.branchName ?? '—'} · Kỳ: {detail.data.period.from} –{' '}
              {detail.data.period.to}
              {detail.data.period.createdSource === 'AUTOMATIC' && ' · Kỳ tạo tự động'}
            </p>
            <div className="payroll-status-timeline" aria-label="Tiến trình duyệt bảng lương">
              {['DRAFT', 'MANAGER_REVIEW', 'SUBMITTED_TO_ADMIN', 'FINALIZED', 'PAID'].map(
                (step) => (
                  <span key={step} className={detail.data!.period.status === step ? 'active' : ''}>
                    {statusLabel[step]}
                  </span>
                ),
              )}
            </div>
            <span className="badge">
              {statusLabel[detail.data.period.status] ?? 'Chưa xác định'}
            </span>
            {auth.hasPermission('payroll.calculate') && (
              <>
                {auth.hasPermission('attendance.view') &&
                  (!params.get('branchId') ||
                    params.get('branchId') === auth.user?.activeBranch) && (
                    <Link
                      to={`/workforce/attendance?date=${detail.data.period.from}&from=${detail.data.period.from}&to=${detail.data.period.to}`}
                    >
                      Xem chấm công & ngoại lệ
                    </Link>
                  )}
                <button
                  disabled={
                    !['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'].includes(
                      detail.data.period.status,
                    )
                  }
                  onClick={() => void act('calculate')}
                >
                  Cập nhật lương dự kiến
                </button>
                {detail.data.period.status === 'DRAFT' &&
                  !auth.hasPermission('payroll.submit') &&
                  !auth.hasPermission('payroll.manager_approve') &&
                  auth.hasPermission('payroll.review') && (
                    <button onClick={() => void act('submit')}>Gửi Manager kiểm tra</button>
                  )}
              </>
            )}
            {(auth.hasPermission('payroll.submit') ||
              auth.hasPermission('payroll.manager_approve')) &&
              ['DRAFT', 'MANAGER_REVIEW', 'NEEDS_CORRECTION', 'RETURNED'].includes(
                detail.data.period.status,
              ) && (
                <button disabled={validating} onClick={() => void openAction('approve')}>
                  {['NEEDS_CORRECTION', 'RETURNED'].includes(detail.data.period.status) ||
                  detail.data.period.returnedAt
                    ? 'Gửi lại bảng lương'
                    : 'Gửi duyệt bảng lương'}
                </button>
              )}
            {(canFinalize || auth.hasPermission('payroll.return')) &&
              ['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW', 'MANAGER_APPROVED'].includes(
                detail.data.period.status,
              ) && (
                <>
                  <p>
                    Người gửi: {detail.data.period.managerName ?? '—'} · Thời gian gửi:{' '}
                    {detail.data.period.managerApprovedAt
                      ? formatDateTime24(
                          new Date(detail.data.period.managerApprovedAt),
                          {},
                          'vi-VN',
                        )
                      : '—'}
                  </p>
                  {auth.hasPermission('payroll.return') && (
                    <button
                      onClick={() => {
                        setReturnReason('');
                        void openAction('return');
                      }}
                    >
                      Trả lại
                    </button>
                  )}
                  {canFinalize && (
                    <button
                      className="primary"
                      disabled={validating}
                      onClick={() => void openAction('finalize')}
                    >
                      Duyệt & chốt bảng lương
                    </button>
                  )}
                </>
              )}
            {auth.hasPermission('payroll.review') &&
              ['NEEDS_CORRECTION', 'RETURNED'].includes(detail.data.period.status) &&
              !auth.hasPermission('payroll.manager_approve') && (
                <button onClick={() => void act('resume-correction')}>Tiếp tục chỉnh sửa</button>
              )}
            {auth.hasPermission('payroll.lock') && detail.data.period.status === 'PAID' && (
              <button onClick={() => void act('lock')}>Khóa</button>
            )}
            {(auth.hasPermission('payroll.mark_paid') || auth.hasPermission('payroll.pay')) &&
              detail.data.period.status === 'FINALIZED' && (
                <button
                  onClick={() =>
                    void act('pay', {
                      method: 'BANK_TRANSFER',
                      idempotencyKey: crypto.randomUUID(),
                      note: 'Chi lương',
                    })
                  }
                >
                  Thanh toán
                </button>
              )}
            {auth.hasPermission('payroll.export') && (
              <button
                onClick={() =>
                  void download(
                    scoped(`/payroll-periods/${selected}/export`),
                    `${detail.data?.period.code}.xlsx`,
                    true,
                  )
                }
              >
                Xuất Excel
              </button>
            )}
          </>
        )}
      </div>
      {notice && <p className="success">{notice}</p>}
      {detail.data?.sourceValidation?.blockers.some(
        (issue) => issue.code === 'PAYROLL_RECALCULATION_REQUIRED',
      ) && (
        <p role="alert" className="error">
          Nguồn đã thay đổi sau khi gửi. Bảng lương vẫn khóa và giữ nguyên snapshot. Admin cần trả
          lại để Manager kiểm tra, tính lại và gửi phiên bản mới.
        </p>
      )}
      {detail.data && (
        <details>
          <summary>Snapshot nguồn & lịch sử duyệt</summary>
          <p>
            Version: {detail.data.period.version ?? '—'} · Fingerprint:{' '}
            {detail.data.period.sourceFingerprint ?? '—'}
          </p>
          {detail.data.period.returnReason && (
            <p>Lý do trả lại: {detail.data.period.returnReason}</p>
          )}
          <ol>
            {detail.data.history?.map((event) => (
              <li key={event._id}>
                {formatDateTime24(new Date(event.createdAt), {}, 'vi-VN')} · {event.actorName} ·{' '}
                {event.action}
                {event.after?.period && (
                  <span>
                    {' '}
                    · Version {event.after.period.version} · {event.after.period.sourceFingerprint}
                  </span>
                )}
                {event.after?.reason && <p>{event.after.reason}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {selected && (
        <div id="attendance-review">
          <AttendancePayrollReviews
            useReadinessSnapshot
            snapshotError={check.error}
            reviewSnapshot={
              check.data?.attendanceReviews
                ? {
                    items: check.data.attendanceReviews,
                    timezone: check.data.timezone,
                    evaluatedAt: check.data.evaluatedAt,
                  }
                : undefined
            }
            requestedReview={requestedReview}
            correctionOnly={Boolean(
              detail.data && ['FINALIZED', 'PAID', 'LOCKED'].includes(detail.data.period.status),
            )}
            key={selected}
            periodId={selected}
            sourceVersion={detail.data?.period.version}
            branchId={params.get('branchId') ?? undefined}
            readOnly={
              !['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'].includes(
                detail.data?.period.status ?? '',
              )
            }
            names={Object.fromEntries(
              (detail.data?.entries ?? []).map((e) => [
                e.employeeId,
                `${e.employee?.fullName ?? ''} ${e.employee?.employeeCode ?? ''}`,
              ]),
            )}
            onReviewed={() => {
              detail.reload();
              check.reload();
              periods.reload();
              setEntry(null);
            }}
          />
        </div>
      )}
      <State
        loading={periods.loading || detail.loading}
        error={periods.error || detail.error}
        empty={!periods.data?.items.length}
        retry={() => {
          periods.reload();
          detail.reload();
        }}
      >
        {!selected ? (
          <div className="state">
            <h3>Chọn kỳ lương để xem bảng chi tiết</h3>
          </div>
        ) : (
          detail.data && (
            <>
              {check.data && check.data.issues.length > 0 && (
                <section className="payroll-issues panel">
                  <div className="panel-heading">
                    <div>
                      <span>VẤN ĐỀ CẦN XỬ LÝ</span>
                      <h2>{check.data.summary.total} vấn đề</h2>
                    </div>
                    <p>
                      <b>{check.data.summary.blocking} blocking</b> · {check.data.summary.warning}{' '}
                      cảnh báo · {check.data.summary.info} thông tin
                    </p>
                  </div>
                  <div className="scheduler-controls" aria-label="Issue groups">
                    {(['BLOCKING', 'WARNING', 'RESOLVED'] as const).map((group) => (
                      <button
                        key={group}
                        aria-pressed={issueGroup === group}
                        onClick={() => setIssueGroup(group)}
                      >
                        {
                          {
                            BLOCKING: 'Cần xử lý',
                            WARNING: 'Cảnh báo / thông tin',
                            RESOLVED: 'Đã xử lý',
                          }[group]
                        }{' '}
                        (
                        {
                          check.data!.issues.filter((i) =>
                            group === 'RESOLVED'
                              ? i.state === 'RESOLVED'
                              : group === 'BLOCKING'
                                ? i.blocking || i.severity === 'BLOCKING_CRITICAL'
                                : i.state !== 'RESOLVED' &&
                                  !i.blocking &&
                                  i.severity !== 'BLOCKING_CRITICAL',
                          ).length
                        }
                        )
                      </button>
                    ))}
                  </div>
                  {check.data.summary.blocking === 0 && (
                    <p role="status">Đã xử lý hết ngoại lệ bắt buộc</p>
                  )}
                  {check.data.issues.some((i) => i.code === 'ATTENDANCE_REVIEW_REQUIRED') && (
                    <p>
                      Ngoại lệ công và quyết định được quản lý một lần tại{' '}
                      <a href="#attendance-review">Review ngoại lệ chấm công</a>. KPI ở đây dùng
                      cùng trạng thái backend; không có bước Admin duyệt lại ngoại lệ.
                    </p>
                  )}
                  {check.data.issues
                    .filter((issue) =>
                      issueGroup === 'RESOLVED'
                        ? issue.state === 'RESOLVED'
                        : issueGroup === 'BLOCKING'
                          ? issue.blocking || issue.severity === 'BLOCKING_CRITICAL'
                          : issue.state !== 'RESOLVED' &&
                            !issue.blocking &&
                            issue.severity !== 'BLOCKING_CRITICAL',
                    )
                    .map((issue, index) => (
                      <article
                        className={`payroll-issue severity-${issue.severity.toLowerCase()}`}
                        key={issue.id ?? `${issue.code}-${issue.entityId}-${index}`}
                      >
                        <span>
                          {issue.state === 'RESOLVED'
                            ? 'Đã xử lý'
                            : issue.blocking
                              ? 'Cần xử lý'
                              : issue.severity === 'WARNING'
                                ? 'Cảnh báo'
                                : 'Thông tin'}
                        </span>
                        <div>
                          <strong>
                            {issue.employeeName ||
                              (issue.category === 'PAYROLL' ? 'Bảng lương' : 'Cần kiểm tra')}
                          </strong>
                          <small>
                            {issue.date ?? 'Toàn kỳ'} · {issue.message}
                          </small>
                          <em>{issue.resolution}</em>
                          {issue.code === 'ATTENDANCE_REVIEW_REQUIRED' &&
                            check.data?.attendanceReviews
                              ?.filter((item) => item.scheduleId === issue.entityId)
                              .map(
                                (item) =>
                                  item.startTime &&
                                  item.endTime && (
                                    <small key={item.scheduleId}>
                                      Ca{' '}
                                      {formatTime24(
                                        new Date(item.startTime),
                                        { timeZone: check.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                                        'vi-VN',
                                      )}
                                      –
                                      {formatTime24(
                                        new Date(item.endTime),
                                        { timeZone: check.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                                        'vi-VN',
                                      )}
                                    </small>
                                  ),
                              )}
                          {diagnosticAdmin && (
                            <details>
                              <summary>Chi tiết chẩn đoán</summary>
                              <div>Mã: {issue.code}</div>
                              <div>Issue ID: {issue.id}</div>
                              <div>Kỳ lương: {issue.payrollPeriodId ?? selected}</div>
                              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                {JSON.stringify(
                                  issue.sourceVersion ?? {
                                    evidence:
                                      'Chưa có metadata chẩn đoán; xem nguồn công và lịch sử duyệt.',
                                  },
                                  null,
                                  2,
                                )}
                              </pre>
                            </details>
                          )}
                          {issue.code === 'PAYROLL_RECALCULATION_REQUIRED' &&
                            auth.hasPermission('payroll.calculate') && (
                              <button onClick={() => void act('calculate')}>
                                Tính lại lương dự kiến và kiểm tra blocking
                              </button>
                            )}
                          {issue.code === 'ATTENDANCE_REVIEW_REQUIRED' &&
                            issue.state !== 'RESOLVED' && (
                              <>
                                <small>Người phụ trách: Manager</small>
                                {auth.hasPermission('payroll.review') && issue.entityId && (
                                  <button
                                    onClick={() =>
                                      setRequestedReview({
                                        scheduleId: issue.entityId!,
                                        requestId: crypto.randomUUID(),
                                      })
                                    }
                                  >
                                    Xử lý ngay
                                  </button>
                                )}
                              </>
                            )}
                          {issue.code === 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED' && (
                            <Link to={scoped('/payroll?periodType=MONTHLY')}>
                              Mở bảng lương tháng
                            </Link>
                          )}
                          {issue.category === 'SALARY' && issue.employeeId && (
                            <Link to={`/employees?employeeId=${issue.employeeId}&tab=salary`}>
                              Mở cấu hình lương
                            </Link>
                          )}
                          {issue.code !== 'ATTENDANCE_REVIEW_REQUIRED' &&
                            issue.category === 'ATTENDANCE' &&
                            issue.state !== 'RESOLVED' && (
                              <Link to="/workforce/attendance">Mở chấm công và điều chỉnh</Link>
                            )}
                        </div>
                      </article>
                    ))}
                  {!check.data.ready && (
                    <p className="error">
                      <b>
                        Chưa thể gửi hoặc chốt lương — còn {check.data.summary.blocking} vấn đề bắt
                        buộc xử lý.
                      </b>
                    </p>
                  )}
                </section>
              )}
              {totals && (
                <div className="stats payroll-stats">
                  <article>
                    <span>NHÂN VIÊN</span>
                    <strong>{detail.data.metrics.employeeCount}</strong>
                  </article>
                  <article>
                    <span>ĐÃ TÍNH ĐỦ</span>
                    <strong>{detail.data.metrics.calculatedEmployeeCount}</strong>
                  </article>
                  <article>
                    <span>CHƯA CẤU HÌNH</span>
                    <strong>{detail.data.metrics.missingConfigCount}</strong>
                  </article>
                  <article>
                    <span>LƯƠNG CA</span>
                    <strong>{counts.SHIFT ?? 0}</strong>
                  </article>
                  <article>
                    <span>TỔNG GROSS</span>
                    <strong>{vnd(totals.gross)}</strong>
                  </article>
                  <article>
                    <span>OT</span>
                    <strong>{vnd(totals.ot)}</strong>
                  </article>
                  <article>
                    <span>LƯƠNG CƠ BẢN</span>
                    <strong>{vnd(totals.base)}</strong>
                  </article>
                  <article>
                    <span>THƯỞNG</span>
                    <strong>{vnd(totals.bonus)}</strong>
                  </article>
                  <article>
                    <span>PHẠT CHẤM CÔNG</span>
                    <strong>
                      {vnd(
                        detail.data.entries.reduce(
                          (n, e) =>
                            n +
                            penaltyAmount(e, 'LATE') +
                            penaltyAmount(e, 'EARLY_LEAVE') +
                            penaltyAmount(e, 'MISSING_CHECKIN') +
                            penaltyAmount(e, 'MISSING_CHECKOUT'),
                          0,
                        ),
                      )}
                    </strong>
                  </article>
                  <article>
                    <span>TỔNG KHẤU TRỪ</span>
                    <strong>{vnd(totals.deduction)}</strong>
                  </article>
                  <article>
                    <span>PHỤ CẤP</span>
                    <strong>{vnd(totals.allowance)}</strong>
                  </article>
                  <article>
                    <span>TỔNG LƯƠNG PHẢI TRẢ</span>
                    <strong>{vnd(detail.data.metrics.totalNetPay)}</strong>
                    <small>
                      Toàn bộ nhân viên trong kỳ và chi nhánh đang chọn ·{' '}
                      {detail.data.period.status === 'DRAFT'
                        ? 'Dự kiến, chưa phải nghĩa vụ đã chốt'
                        : 'Theo trạng thái kỳ lương'}
                    </small>
                  </article>
                </div>
              )}
              <div className="scheduler-controls">
                <input
                  placeholder="Tìm nhân viên, mã nhân viên"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="">Tất cả loại lương</option>
                  {Object.entries(salaryLabel)
                    .filter(([key]) =>
                      periodType === 'MONTHLY' ? key === 'MONTHLY' : key !== 'MONTHLY',
                    )
                    .map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Nhân viên</th>
                      {periodType === 'MONTHLY' && <th>Chức vụ</th>}
                      <th>Loại lương</th>
                      <th>Khối lượng tính lương</th>
                      <th>Lương cơ bản</th>
                      <th>OT</th>
                      <th>Phụ cấp</th>
                      <th>Thưởng</th>
                      <th>Phạt đi trễ</th>
                      <th>Phạt về sớm</th>
                      <th>Phạt thiếu giờ vào</th>
                      <th>Phạt thiếu giờ ra</th>
                      <th>Mức cấu hình để xem xét (không trừ lương)</th>
                      <th>Khấu trừ khác</th>
                      <th>Điều chỉnh</th>
                      <th>Gross</th>
                      <th>Tạm ứng</th>
                      <th>Thực nhận</th>
                      <th>Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((x) => (
                      <tr key={x._id} onClick={() => setEntry(x)}>
                        <td>
                          <b>{x.employee?.fullName}</b>
                          <small>{x.employee?.employeeCode}</small>
                          {x.payType === 'UNCONFIGURED' && (
                            <small>Chưa cấu hình lương — đang tính 0đ</small>
                          )}
                        </td>
                        {periodType === 'MONTHLY' && <td>{x.employee?.position ?? '—'}</td>}
                        <td>{salaryLabel[x.payType] ?? x.payType}</td>
                        <td>{workload(x)}</td>
                        <td>{vnd(x.basePay)}</td>
                        <td>{vnd(x.overtimePay)}</td>
                        <td>{vnd(x.allowances)}</td>
                        <td>{vnd(x.bonus + x.commission)}</td>
                        <td>{vnd(penaltyAmount(x, 'LATE'))}</td>
                        <td>{vnd(penaltyAmount(x, 'EARLY_LEAVE'))}</td>
                        <td>{vnd(penaltyAmount(x, 'MISSING_CHECKIN'))}</td>
                        <td>{vnd(penaltyAmount(x, 'MISSING_CHECKOUT'))}</td>
                        <td>
                          {vnd(
                            (x.snapshot?.dailyBreakdown ?? [])
                              .flatMap((d) => d.penaltyDeductions ?? [])
                              .reduce((sum, p) => sum + (p.configuredAmount ?? 0), 0),
                          )}
                        </td>
                        <td>
                          {vnd(
                            x.deductions +
                              attendanceDeductions(x) -
                              penaltyAmount(x, 'LATE') -
                              penaltyAmount(x, 'EARLY_LEAVE') -
                              penaltyAmount(x, 'MISSING_CHECKIN') -
                              penaltyAmount(x, 'MISSING_CHECKOUT'),
                          )}
                        </td>
                        <td>{vnd(x.adjustments)}</td>
                        <td>{vnd(x.grossPay)}</td>
                        <td>{vnd(x.advances)}</td>
                        <td>
                          <b>{vnd(x.netPay)}</b>
                        </td>
                        <td>{statusLabel[x.status] ?? 'Chưa xác định'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        )}
      </State>
      {entry && (
        <Modal title="Phiếu lương" close={() => setEntry(null)}>
          <div className="payslip">
            <h2>{entry.employee?.fullName}</h2>
            <p>
              {detail.data?.period.name} · {salaryLabel[entry.payType]} ·{' '}
              {statusLabel[entry.status] ?? 'Chưa xác định'}
            </p>
            <dl>
              <dt>Khối lượng tính lương</dt>
              <dd>{workload(entry)}</dd>
              <dt>Mức lương tháng</dt>
              <dd>{vnd(entry.snapshot?.salaryStructures?.[0]?.monthlySalary ?? 0)}</dd>
              <dt>Đơn giá giờ</dt>
              <dd>{vnd(entry.snapshot?.salaryStructures?.[0]?.hourlyRate ?? 0)}/giờ</dd>
              <dt>Đơn giá ca</dt>
              <dd>{vnd(entry.snapshot?.salaryStructures?.[0]?.shiftRate ?? 0)}/ca</dd>
              <dt>Lương cơ bản</dt>
              <dd>{vnd(entry.basePay)}</dd>
              <dt>OT ({(entry.overtimeMinutes / 60).toFixed(1)} giờ)</dt>
              <dd>{vnd(entry.overtimePay)}</dd>
              <dt>Phụ cấp</dt>
              <dd>{vnd(entry.allowances)}</dd>
              <dt>Thưởng</dt>
              <dd>{vnd(entry.bonus + entry.commission)}</dd>
              <dt>Điều chỉnh</dt>
              <dd>{vnd(entry.adjustments)}</dd>
              <dt>Khấu trừ</dt>
              <dd>{vnd(entry.deductions)}</dd>
              <dt>Khấu trừ chấm công đã duyệt</dt>
              <dd>{vnd(attendanceDeductions(entry))}</dd>
              <dt>Phạt đi trễ</dt>
              <dd>{vnd(penaltyAmount(entry, 'LATE'))}</dd>
              <dt>Phạt về sớm</dt>
              <dd>{vnd(penaltyAmount(entry, 'EARLY_LEAVE'))}</dd>
              <dt>Gross</dt>
              <dd>{vnd(entry.grossPay + entry.bonus + entry.commission + entry.adjustments)}</dd>
              <dt>Tạm ứng</dt>
              <dd>{vnd(entry.advances)}</dd>
            </dl>
            {entry.snapshot?.dailyBreakdown?.some((day) => day.penaltyDeductions?.length) && (
              <ul aria-label="Chi tiết khoản phạt">
                {entry.snapshot.dailyBreakdown.flatMap((day) =>
                  (day.penaltyDeductions ?? []).map((penalty, index) => (
                    <li key={`${day.date}:${index}`}>
                      {day.date} · {penalty.note}: {vnd(penalty.amount)}
                    </li>
                  )),
                )}
              </ul>
            )}
            {entry.snapshot?.dailyBreakdown && (
              <div className="table-wrap payroll-daily-breakdown">
                <table>
                  <thead>
                    <tr>
                      <th>Ngày</th>
                      <th>Ca</th>
                      <th>Chấm công</th>
                      <th>Trạng thái</th>
                      <th>Giờ ca</th>
                      <th>Hiện diện thực tế</th>
                      <th>Chênh lệch chấm công</th>
                      <th>Điều chỉnh công</th>
                      <th>Giờ tính lương</th>
                      <th>Version</th>
                      <th>Lương cơ bản</th>
                      <th>OT</th>
                      <th>Phụ cấp</th>
                      <th>Khấu trừ</th>
                      <th>Thực nhận</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entry.snapshot.dailyBreakdown.map((day) => (
                      <tr key={day.date}>
                        <td>{day.date}</td>
                        <td>
                          {day.scheduledShiftIds.length
                            ? `${payrollClock(day.scheduledStart)}–${payrollClock(day.scheduledEnd)}`
                            : '—'}
                        </td>
                        <td>
                          {day.attendanceIds.length
                            ? `${payrollClock(day.checkInAt)}–${payrollClock(day.checkOutAt)}`
                            : 'Chưa có'}
                        </td>
                        <td>{day.status}</td>
                        <td>{((day.scheduledMinutes ?? 0) / 60).toFixed(1)}h</td>
                        <td>
                          {((day.actualPresenceMinutes ?? day.workedMinutes) / 60).toFixed(1)}h
                        </td>
                        <td>
                          {day.attendanceReview?.map((r, i) => (
                            <div key={i}>
                              {[
                                (r.latePenaltyMinutes ?? r.lateMinutes) > 0
                                  ? `Đi trễ ${r.latePenaltyMinutes ?? r.lateMinutes} phút`
                                  : '',
                                (r.earlyLeavePenaltyMinutes ?? r.earlyLeaveMinutes) > 0
                                  ? `Về sớm ${r.earlyLeavePenaltyMinutes ?? r.earlyLeaveMinutes} phút`
                                  : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          )) ?? '—'}
                        </td>
                        <td>{day.adjustmentMinutes ?? 0} phút</td>
                        <td>
                          {day.pendingEligibility ? 'Chờ xác nhận công · ' : ''}
                          {((day.regularPayableMinutes ?? day.workedMinutes) / 60).toFixed(1)}h
                        </td>
                        <td>{day.salaryStructureVersion ?? '—'}</td>
                        <td>{vnd(day.baseAmount)}</td>
                        <td>
                          {(day.overtimeMinutes / 60).toFixed(1)}h · {vnd(day.overtimeAmount)}
                        </td>
                        <td>{vnd(day.allowanceAmount)}</td>
                        <td>
                          {vnd(day.deductionAmount)}
                          {day.penaltyDeductions?.map((penalty, index) => (
                            <small key={index}>
                              {penalty.note}: {vnd(penalty.amount)}
                            </small>
                          ))}
                        </td>
                        <td>{vnd(day.netAmount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="muted">
              Thực nhận = Lương cơ bản + OT + Phụ cấp + Thưởng + Điều chỉnh − Khấu trừ − Tạm ứng
            </p>
            <div className="payslip-total">
              <span>THỰC NHẬN</span>
              <strong>{vnd(entry.netPay)}</strong>
            </div>
            <p>
              Phê duyệt:{' '}
              {['MANAGER_APPROVED', 'FINALIZED', 'LOCKED', 'PAID'].includes(entry.status)
                ? 'Đã duyệt'
                : 'Chưa duyệt'}{' '}
              · Thanh toán: {entry.status === 'PAID' ? 'Đã thanh toán' : 'Chưa thanh toán'}
            </p>
            <div className="detail-actions">
              {auth.hasPermission('payroll.adjust') &&
                ['DRAFT', 'MANAGER_REVIEW', 'RETURNED', 'NEEDS_CORRECTION'].includes(
                  entry.status,
                ) && (
                  <button
                    onClick={() => {
                      setEntry(null);
                      setAdjusting(entry);
                    }}
                  >
                    Chỉnh sửa
                  </button>
                )}
              {['FINALIZED', 'PAID', 'LOCKED'].includes(entry.status) && (
                <button onClick={() => window.print()}>Xuất phiếu lương</button>
              )}
            </div>
          </div>
        </Modal>
      )}
      {adjusting && (
        <Modal
          title={`Điều chỉnh lương · ${adjusting.employee?.fullName}`}
          close={() => setAdjusting(null)}
        >
          <Form
            submit="Lưu thay đổi"
            onSave={async (d) => {
              await api(scoped(`/payroll-entries/${adjusting._id}`), {
                method: 'PATCH',
                body: {
                  bonus: parseMoney(d.get('bonus')),
                  commission: parseMoney(d.get('commission')),
                  deductions: parseMoney(d.get('deductions')),
                  advances: parseMoney(d.get('advances')),
                  adjustments: parseMoney(d.get('adjustments')),
                  reason: string(d, 'reason'),
                  ...(d.get('attendanceCorrectionId')
                    ? { attendanceCorrectionId: string(d, 'attendanceCorrectionId') }
                    : {}),
                },
              });
              setAdjusting(null);
              corrections.reload();
              detail.reload();
              setNotice('Đã lưu điều chỉnh và audit.');
            }}
          >
            <label>
              Thưởng
              <MoneyInput name="bonus" defaultValue={adjusting.bonus} />
            </label>
            <label>
              Hoa hồng
              <MoneyInput name="commission" defaultValue={adjusting.commission} />
            </label>
            <label>
              Khấu trừ
              <MoneyInput name="deductions" defaultValue={adjusting.deductions} />
            </label>
            <label>
              Tạm ứng
              <MoneyInput name="advances" defaultValue={adjusting.advances} />
            </label>
            <label>
              Điều chỉnh khác
              <MoneyInput name="adjustments" signed defaultValue={adjusting.adjustments} />
            </label>
            {canFinalize &&
              !!corrections.data?.items.some((c) => c.employeeId === adjusting.employeeId) && (
                <label>
                  Yêu cầu điều chỉnh công kỳ đã khóa
                  <select name="attendanceCorrectionId" defaultValue="">
                    <option value="">Không áp dụng yêu cầu</option>
                    {corrections.data.items
                      .filter((c) => c.employeeId === adjusting.employeeId)
                      .map((c) => (
                        <option key={c._id} value={c._id}>
                          {c.proposal.date} · {c.proposal.resolution?.paidMinutes ?? 0} phút ·{' '}
                          {c.proposal.reason}
                        </option>
                      ))}
                  </select>
                  <small>
                    Admin xác minh chênh lệch truy lĩnh/khấu trừ và nhập tổng Điều chỉnh khác. Chỉ
                    áp dụng vào kỳ DRAFT sau kỳ đã khóa; mỗi yêu cầu được xử lý một lần.
                  </small>
                </label>
              )}
            <label>
              Lý do
              <textarea name="reason" required minLength={3} />
            </label>
          </Form>
        </Modal>
      )}
      {creating && (
        <Modal title="Tạo kỳ lương" close={() => setCreating(false)}>
          <Form
            submit="Tạo kỳ"
            onSave={async (d) => {
              const row = await api<Period>(scoped('/payroll-periods'), {
                method: 'POST',
                body: {
                  name: string(d, 'name'),
                  from: periodType === 'MONTHLY' ? `${string(d, 'month')}-01` : string(d, 'from'),
                  to:
                    periodType === 'MONTHLY'
                      ? new Date(
                          Date.UTC(
                            Number(string(d, 'month').slice(0, 4)),
                            Number(string(d, 'month').slice(5, 7)),
                            0,
                          ),
                        )
                          .toISOString()
                          .slice(0, 10)
                      : string(d, 'to'),
                  periodType,
                },
              });
              setCreating(false);
              setSelected(row._id);
              periods.reload();
            }}
          >
            <label>
              Tên kỳ
              <input name="name" placeholder="Lương tháng 10/2026" required />
            </label>
            {periodType === 'MONTHLY' ? (
              <label>
                Tháng lương
                <input name="month" type="month" required />
              </label>
            ) : (
              <>
                <label>
                  Từ ngày
                  <input name="from" type="date" required />
                </label>
                <label>
                  Đến ngày
                  <input name="to" type="date" required />
                </label>
              </>
            )}
          </Form>
        </Modal>
      )}
    </>
  );
}
