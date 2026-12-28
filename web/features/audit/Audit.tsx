import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../app/providers/AuthProvider';
import { Modal, PageTitle, Pagination, State, date, useResource } from '../../shared/ui/components';
import type { Audit, Page } from '../../shared/types/auth';
import { vi } from '../../shared/business';
import { catalog } from '../../../shared/permissions';
import { getPermissionLabel, getPermissionModuleLabel } from '../rbac/public/permissionLabels';
import { getRoleLabel } from '../rbac/public/roleLabels';
const actions = [
  'CREATE',
  'UPDATE',
  'DISABLE',
  'ENABLE',
  'LOGIN',
  'LOGOUT',
  'CHANGE_PASSWORD',
  'RESET_PASSWORD',
  'REVOKE_SESSIONS',
  'ASSIGN_ROLE',
  'ASSIGN_BRANCH',
  'UPDATE_PERMISSION',
  'UPDATE_SETTINGS',
  'DELETE',
  'PURCHASE',
  'MANUAL_DISCOUNT',
  'USE',
  'USAGE_REVERSED',
  'PAUSED',
  'RESUMED',
  'EXTENDED',
  'ADJUSTED',
  'CANCELLED',
  'IMPORT',
  'EXPORT',
  'MERGE',
  'CREATED',
  'CONFIRMED',
  'RESCHEDULED',
  'RESERVE',
  'PREPARE',
  'HANDOVER',
  'INSPECT',
  'REFUND',
  'CASH',
  'UPLOAD',
  'VIEW_IMAGE',
  'DELETE_IMAGE',
];
export function AuditLogs() {
  const columns = ['Thời gian', 'Nhân viên', 'Hành động', 'Module', 'Đối tượng', 'Cơ sở', 'IP'];
  const [url] = useSearchParams(),
    auth = useAuth(),
    [page, setPage] = useState(1),
    [filters, setFilters] = useState<Record<string, string>>({
      entityId: url.get('entityId') ?? '',
    }),
    [selected, setSelected] = useState<string | null>(null);
  const [actorSearch, setActorSearch] = useState('');
  const actors = useResource<{ _id: string; name: string }[]>(
    `/audit-actors?search=${encodeURIComponent(actorSearch)}`,
  );
  const params = new URLSearchParams({ page: String(page) });
  for (const [k, v] of Object.entries(filters))
    if (v)
      params.set(
        k,
        ['from', 'to'].includes(k)
          ? new Date(`${v}${k === 'to' ? 'T23:59:59.999' : 'T00:00:00'}`).toISOString()
          : v,
      );
  const r = useResource<Page<Audit>>(`/audit-logs?${params}`);
  function filter(key: string, value: string) {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  }
  return (
    <>
      <PageTitle
        title="Nhật ký hệ thống"
        description="Lịch sử thao tác chỉ đọc, truy vết người thực hiện và thay đổi dữ liệu."
      />
      <section className="panel">
        <div className="filters audit-filters">
          <label>
            Từ ngày
            <input
              type="date"
              value={filters.from ?? ''}
              onChange={(e) => filter('from', e.target.value)}
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={filters.to ?? ''}
              onChange={(e) => filter('to', e.target.value)}
            />
          </label>
          <label>
            Tìm nhân viên
            <input
              placeholder="Tên nhân viên…"
              value={actorSearch}
              onChange={(e) => setActorSearch(e.target.value)}
            />
          </label>
          <label>
            Nhân viên
            <select
              value={filters.actorId ?? ''}
              onChange={(e) => filter('actorId', e.target.value)}
            >
              <option value="">{actors.loading ? 'Đang tải…' : 'Tất cả nhân viên'}</option>
              {actors.data?.map((actor) => (
                <option key={actor._id} value={actor._id}>
                  {actor.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Module
            <select value={filters.module ?? ''} onChange={(e) => filter('module', e.target.value)}>
              <option value="">Tất cả module</option>
              {[...Object.keys(catalog), 'auth'].map((module) => (
                <option key={module} value={module}>
                  {module === 'auth' ? 'Đăng nhập và bảo mật' : getPermissionModuleLabel(module)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Hành động
            <select value={filters.action ?? ''} onChange={(e) => filter('action', e.target.value)}>
              <option value="">Tất cả hành động</option>
              {actions.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Cơ sở
            <select
              value={filters.branchId ?? ''}
              onChange={(e) => filter('branchId', e.target.value)}
            >
              <option value="">Tất cả cơ sở</option>
              {auth.user?.branches.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          {filters.entityId && (
            <button onClick={() => filter('entityId', '')}>Bỏ lọc đối tượng ×</button>
          )}
        </div>
        {actors.error && (
          <div className="error" role="alert">
            {actors.error} <button onClick={actors.reload}>Tải lại danh sách nhân viên</button>
          </div>
        )}
        <State {...r} retry={r.reload} empty={!r.data?.items.length}>
          <div className="table-scroll record-table">
            <table>
              <thead>
                <tr>
                  {columns.map((v) => (
                    <th key={v}>{v}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {r.data?.items.map((a) => (
                  <tr key={a._id}>
                    <td data-label={columns[0]}>
                      <button className="text-button" onClick={() => setSelected(a._id)}>
                        {date(a.createdAt, auth.user?.preferences)}
                      </button>
                    </td>
                    <td data-label={columns[1]}>{a.actorName}</td>
                    <td data-label={columns[2]}>
                      <span className="action-tag">{vi(a.action)}</span>
                    </td>
                    <td data-label={columns[3]}>
                      {a.module === 'auth'
                        ? 'Đăng nhập và bảo mật'
                        : getPermissionModuleLabel(a.module)}
                    </td>
                    <td data-label={columns[4]} className="code">
                      {a.entityId.slice(0, 8)}…
                    </td>
                    <td data-label={columns[5]}>
                      {a.branchIds
                        .map((id) => auth.user?.branches.find((b) => b._id === id)?.name ?? id)
                        .join(', ') || 'Hệ thống'}
                    </td>
                    <td data-label={columns[6]}>{a.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </State>
        <Pagination page={page} total={r.data?.total ?? 0} setPage={setPage} />
      </section>
      {selected && <AuditDetail id={selected} close={() => setSelected(null)} />}
    </>
  );
}
function AuditDetail({ id, close }: { id: string; close: () => void }) {
  const auth = useAuth();
  const r = useResource<Audit>(`/audit-logs/${id}`);
  function fields(v: unknown): Record<string, unknown> {
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  }
  const before = fields(r.data?.before),
    after = fields(r.data?.after),
    keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  function displayValue(key: string, value: unknown) {
    const translated =
      key === 'permissions' && Array.isArray(value)
        ? value.map((item) => (typeof item === 'string' ? getPermissionLabel(item) : item))
        : key === 'code' && typeof value === 'string'
          ? getRoleLabel(value, value)
          : value;
    return JSON.stringify(translated ?? null, null, 2);
  }
  return (
    <Modal title="Chi tiết nhật ký" close={close}>
      <State {...r} retry={r.reload}>
        {r.data && (
          <>
            <p>
              <strong>{r.data.actorName}</strong> · {vi(r.data.action)} ·{' '}
              {date(r.data.createdAt, auth.user?.preferences)}
            </p>
            <p className="code">Đối tượng: {r.data.entityId}</p>
            <p>
              IP: {r.data.ip || '—'} · {r.data.userAgent}
            </p>
            <div className="table-scroll">
              <table className="diff">
                <thead>
                  <tr>
                    <th>Trường</th>
                    <th>Trước</th>
                    <th>Sau</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr
                      className={
                        JSON.stringify(before[k]) !== JSON.stringify(after[k]) ? 'changed' : ''
                      }
                      key={k}
                    >
                      <th>{k}</th>
                      <td>
                        <pre>{displayValue(k, before[k])}</pre>
                      </td>
                      <td>
                        <pre>{displayValue(k, after[k])}</pre>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!keys.length && <p>Thao tác này không thay đổi dữ liệu hồ sơ.</p>}
          </>
        )}
      </State>
    </Modal>
  );
}
