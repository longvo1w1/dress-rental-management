import { formatDateTime24 } from "../../shared/time-format";
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from "../../app/providers/AuthProvider";
import { State, useResource } from "../../shared/ui/components";
import { vnd } from "../../shared/business";
import { PayrollNotifications } from "./PayrollNotifications";

type Row = {
  _id: string;
  name: string;
  from: string;
  to: string;
  branchId: string;
  branchName?: string;
  periodType: string;
  status: string;
  managerName: string | null;
  managerApprovedAt?: string;
  employeeCount: number;
  gross: number;
  deduction: number;
  net: number;
  missingConfigCount: number;
  warningCount: number;
  blockerCount: number;
  sourceStale?: boolean;
};
export function usePayrollApprovalQueue() {
  const auth = useAuth();
  const allowed =
    auth.hasPermission('payroll.view') &&
    (auth.hasPermission('payroll.finalize') || auth.hasPermission('payroll.return'));
  const resource = useResource<{ items: Row[] }>(
    allowed ? `/payroll-approval-queue?context=${auth.user?.activeBranch ?? ''}` : '',
    `${auth.user?._id ?? ''}:${auth.user?.activeBranch ?? ''}`,
  );
  useEffect(() => {
    const refresh = () => resource.reload();
    if (!allowed) return;
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    window.addEventListener('payroll-updated', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('payroll-updated', refresh);
    };
  }, [allowed, resource.reload]);
  return { ...resource, allowed };
}
const pending = ['SUBMITTED_TO_ADMIN', 'SUPER_ADMIN_REVIEW', 'MANAGER_APPROVED'];
export function PayrollApprovalBadge() {
  const queue = usePayrollApprovalQueue();
  if (!queue.allowed) return null;
  return (
    <Link to="/payroll/approvals">
      Chờ duyệt: {queue.data?.items?.filter((p) => pending.includes(p.status)).length ?? '…'}
    </Link>
  );
}
export function PayrollApprovalQueue({ dedicated = false }: { dedicated?: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const auth = useAuth(),
    queue = usePayrollApprovalQueue();
  const [tab, setTab] = useState(dedicated || params.get('view') === 'approvals' ? 'pending' : '');
  useEffect(() => {
    if (params.get('view') === 'approvals') setTab('pending');
  }, [params]);
  const [branch, setBranch] = useState(''),
    [kind, setKind] = useState(''),
    [manager, setManager] = useState(''),
    [query, setQuery] = useState(''),
    [status, setStatus] = useState(''),
    [error, setError] = useState(''),
    [opening, setOpening] = useState(false);
  if (!queue.allowed) return null;
  const items = queue.data?.items ?? [];
  const rows = items.filter(
    (p) =>
      (tab === 'pending'
        ? pending.includes(p.status)
        : tab === 'returned'
          ? ['RETURNED', 'NEEDS_CORRECTION'].includes(p.status)
          : ['FINALIZED', 'PAID', 'LOCKED'].includes(p.status)) &&
      (!branch || p.branchId === branch) &&
      (!kind || p.periodType === kind) &&
      (!manager || p.managerName === manager) &&
      (!status || p.status === status) &&
      `${p.name} ${p.from} ${p.to}`.includes(query),
  );
  return (
    <section>
      {dedicated && <PayrollNotifications />}
      <nav className="workforce-subnav" aria-label="Duyệt bảng lương">
        <Link to="/payroll">Bảng lương</Link>
        <button
          onClick={() => {
            setTab('pending');
            setStatus('');
            queue.reload();
          }}
        >
          Chờ duyệt: {items.filter((p) => pending.includes(p.status)).length}
        </button>
        <button
          onClick={() => {
            setTab('returned');
            setStatus('');
            queue.reload();
          }}
        >
          Đã trả lại
        </button>
        <button
          onClick={() => {
            setTab('finalized');
            setStatus('');
            queue.reload();
          }}
        >
          Đã chốt
        </button>
      </nav>
      {tab && (
        <>
          <h2>
            {tab === 'pending'
              ? 'Chờ duyệt bảng lương'
              : tab === 'returned'
                ? 'Bảng lương đã trả lại'
                : 'Bảng lương đã chốt'}
          </h2>
          <div className="scheduler-controls">
            <label>
              Kỳ <input value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <label>
              Chi nhánh{' '}
              <select value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="">Tất cả được phép</option>
                {Array.from(
                  new Map(
                    items.map((p) => [
                      p.branchId,
                      { _id: p.branchId, name: p.branchName ?? p.branchId },
                    ]),
                  ).values(),
                ).map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Loại{' '}
              <select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">Tuần và tháng</option>
                <option value="WEEKLY">Tuần</option>
                <option value="MONTHLY">Tháng</option>
              </select>
            </label>
            <label>
              Manager gửi{' '}
              <select value={manager} onChange={(e) => setManager(e.target.value)}>
                <option value="">Tất cả</option>
                {Array.from(new Set(items.map((p) => p.managerName).filter(Boolean))).map((n) => (
                  <option key={n!} value={n!}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Trạng thái{' '}
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">Tất cả</option>
                {Array.from(
                  new Set(
                    items
                      .filter((p) =>
                        tab === 'pending'
                          ? pending.includes(p.status)
                          : tab === 'returned'
                            ? ['RETURNED', 'NEEDS_CORRECTION'].includes(p.status)
                            : ['FINALIZED', 'PAID', 'LOCKED'].includes(p.status),
                      )
                      .map((p) => p.status),
                  ),
                ).map((s) => (
                  <option key={s} value={s}>
                    {pending.includes(s)
                      ? 'Chờ Admin chốt'
                      : ['RETURNED', 'NEEDS_CORRECTION'].includes(s)
                        ? 'Đã trả lại'
                        : s === 'PAID'
                          ? 'Đã thanh toán'
                          : 'Đã chốt'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <State
            loading={queue.loading}
            error={error || queue.error}
            empty={!rows.length}
            retry={queue.reload}
          >
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    {[
                      'Kỳ',
                      'Action',
                      'Loại',
                      'Chi nhánh',
                      'Manager gửi',
                      'Nhân viên',
                      'Gross',
                      'Khấu trừ',
                      'Net',
                      'Cảnh báo',
                      'Thời gian gửi',
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p._id}>
                      <td>
                        {p.name}
                        <br />
                        {p.from} – {p.to}
                      </td>
                      <td>
                        <button
                          disabled={opening}
                          onClick={async () => {
                            setOpening(true);
                            setError('');
                            try {
                              const crossBranch =
                                auth.user?.roles.some((r) => r.code === 'SUPER_ADMIN') &&
                                auth.hasPermission('payroll.cross_branch_view');
                              if (!crossBranch && p.branchId !== auth.user?.activeBranch)
                                await auth.selectBranch(p.branchId);
                              navigate(
                                `/payroll/approvals?periodType=${p.periodType}&periodId=${p._id}${crossBranch ? `&branchId=${p.branchId}` : ''}`,
                              );
                              setOpening(false);
                            } catch (e) {
                              setError(e instanceof Error ? e.message : 'Không thể mở bảng lương.');
                              setOpening(false);
                            }
                          }}
                        >
                          Xem chi tiết
                        </button>
                      </td>
                      <td>{p.periodType === 'MONTHLY' ? 'Tháng' : 'Tuần'}</td>
                      <td>
                        {p.branchName ??
                          auth.user?.branches?.find((b) => b._id === p.branchId)?.name ??
                          p.branchId}
                      </td>
                      <td>{p.managerName ?? '—'}</td>
                      <td>{p.employeeCount}</td>
                      <td>{vnd(p.gross)}</td>
                      <td>{vnd(p.deduction)}</td>
                      <td>
                        {vnd(p.net)}
                        <br />
                        {pending.includes(p.status)
                          ? 'Chờ duyệt'
                          : ['RETURNED', 'NEEDS_CORRECTION'].includes(p.status)
                            ? 'Đã trả lại'
                            : p.status === 'PAID'
                              ? 'Đã thanh toán'
                              : 'Đã chốt'}
                      </td>
                      <td>
                        {p.blockerCount ?? 0} blocker · {p.warningCount ?? 0} cảnh báo
                        {p.sourceStale && <p>Nguồn đã đổi · cần trả lại trước khi tính lại.</p>}
                      </td>
                      <td>
                        {p.managerApprovedAt
                          ? formatDateTime24(new Date(p.managerApprovedAt), {}, 'vi-VN')
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </State>
        </>
      )}
    </section>
  );
}
