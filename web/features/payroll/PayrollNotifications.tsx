import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from "../../app/providers/AuthProvider";
import { api } from "../../infrastructure/api";
import { State, useResource } from "../../shared/ui/components";

export function PayrollNotifications() {
  const auth = useAuth();
  const navigate = useNavigate();
  const opening = useRef(false);
  const [error, setError] = useState('');
  const allowed = auth.hasPermission('notifications.view');
  const notices = useResource<{
    items: Array<{
      _id: string;
      branchId: string;
      title: string;
      message?: string;
      type: string;
      readAt: string | null;
      metadata?: { href?: string };
    }>;
  }>(allowed ? '/notifications' : '', auth.user?._id ?? '');
  useEffect(() => {
    if (!allowed) return;
    const refresh = () => notices.reload();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    window.addEventListener('payroll-updated', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('payroll-updated', refresh);
    };
  }, [allowed, notices.reload]);
  if (!allowed) return null;
  const rows = notices.data?.items?.filter((item) => item.type.startsWith('PAYROLL_')) ?? [];
  return (
    <details className="panel">
      <summary>Thông báo lương · {rows.filter((row) => !row.readAt).length} chưa đọc</summary>
      <State
        loading={notices.loading}
        error={error || notices.error}
        empty={!rows.length}
        retry={notices.reload}
      >
        <ul>
          {rows.map((row) => (
            <li key={row._id}>
              <Link
                to={row.metadata?.href ?? '/payroll/approvals'}
                onClick={async (event) => {
                  event.preventDefault();
                  if (opening.current) return;
                  opening.current = true;
                  setError('');
                  try {
                    const target = new URL(
                      row.metadata?.href ?? '/payroll/approvals',
                      window.location.origin,
                    );
                    const cross =
                      auth.user?.roles.some((role) => role.code === 'SUPER_ADMIN') &&
                      auth.hasPermission('payroll.cross_branch_view');
                    if (cross) target.searchParams.set('branchId', row.branchId);
                    else {
                      if (row.branchId !== auth.user?.activeBranch)
                        await auth.selectBranch(row.branchId);
                      target.searchParams.delete('branchId');
                    }
                    navigate(target.pathname + target.search);
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : 'Không thể mở bảng lương.');
                  } finally {
                    opening.current = false;
                  }
                }}
              >
                {row.title}
              </Link>
              {row.message && <p>{row.message}</p>}
              {!row.readAt && (
                <button
                  onClick={() => {
                    void api(`/notifications/${row._id}/read`, { method: 'POST' })
                      .then(notices.reload)
                      .catch(notices.reload);
                  }}
                >
                  Đánh dấu đã đọc
                </button>
              )}
            </li>
          ))}
        </ul>
      </State>
    </details>
  );
}
