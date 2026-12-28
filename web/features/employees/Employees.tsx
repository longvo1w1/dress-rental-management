import { useHrBranchScope } from '../workforce/public/useHrBranchScope';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { employeeInput, employeeUpdate, assignmentInput } from '../../../shared/validation';
import {
  Badge,
  Check,
  Confirm,
  Field,
  Form,
  Modal,
  PageTitle,
  Pagination,
  State,
  Toast,
  date,
  formObject,
  string,
  useResource,
  useToast,
} from '../../shared/ui/components';
import type { Branch, Employee, Page, Role } from '../../shared/types/auth';
import { compareRoleCodes, getRoleLabel } from '../rbac/public/roleLabels';
import { getPermissionDescription, getPermissionLabel } from '../rbac/public/permissionLabels';
import { EmployeeTasks } from '../workforce/public/InternalTasks';
type Options = { branches: Branch[]; roles: Pick<Role, '_id' | 'name' | 'code' | 'active'>[] };
export function Employees() {
  const branch = useHrBranchScope();
  return <EmployeesContent key={branch} />;
}
function EmployeesContent() {
  const columns = [
    'Mã NV',
    'Nhân viên',
    'SĐT',
    'Cơ sở',
    'Vai trò',
    'Trạng thái',
    'Đăng nhập gần nhất',
    'Thao tác',
  ];
  const auth = useAuth(),
    [urlParams] = useSearchParams(),
    toast = useToast(),
    [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [role, setRole] = useState(''),
    [branch, setBranch] = useState(''),
    [status, setStatus] = useState(''),
    [sort, setSort] = useState('createdAt'),
    [direction, setDirection] = useState('desc');
  const params = new URLSearchParams({ page: String(page), search, sort, direction });
  if (role) params.set('role', role);
  if (branch) params.set('branch', branch);
  if (status) params.set('status', status);
  const r = useResource<Page<Employee>>(`/employees?${params}`, auth.user?.activeBranch),
    options = useResource<Options>('/employee-options', auth.user?.activeBranch);
  const [selected, setSelected] = useState<Employee | null>(null),
    [mode, setMode] = useState<'create' | 'edit' | 'detail' | 'assign' | 'reset' | 'status' | null>(
      null,
    ),
    requestedEmployeeId = urlParams.get('employeeId');
  useEffect(() => {
    let live = true;
    if (!requestedEmployeeId) return;
    api<Employee>(`/employees/${requestedEmployeeId}`)
      .then((employee) => {
        if (!live) return;
        setSelected(employee);
        setMode('detail');
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [requestedEmployeeId]);
  const close = () => {
      setSelected(null);
      setMode(null);
    },
    saved = () => {
      close();
      r.reload();
      toast.notify('Đã cập nhật nhân viên.');
    };
  function action(value: string, user: Employee) {
    setSelected(user);
    setMode(value as typeof mode);
  }
  return (
    <>
      <PageTitle title="Nhân viên" description="Quản lý đội ngũ, quyền truy cập và cơ sở làm việc.">
        {auth.hasPermission('employees.create') && auth.hasPermission('roles.assign') && (
          <button className="primary" onClick={() => setMode('create')}>
            ＋ Thêm nhân viên
          </button>
        )}
      </PageTitle>
      <Toast message={toast.message} />
      <section className="panel">
        <div className="filters">
          <input
            aria-label="Tìm nhân viên"
            placeholder="Tìm tên, username, mã NV, SĐT…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          <select
            aria-label="Lọc vai trò"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả vai trò</option>
            {[...(options.data?.roles ?? [])]
              .sort((a, b) => compareRoleCodes(a.code, b.code))
              .map((r) => (
                <option key={r._id} value={r._id}>
                  {getRoleLabel(r.code, r.name)}
                </option>
              ))}
          </select>
          <select
            aria-label="Lọc cơ sở"
            value={branch}
            onChange={(e) => {
              setBranch(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả cơ sở</option>
            {options.data?.branches.map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Lọc trạng thái"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Mọi trạng thái</option>
            <option value="ACTIVE">Hoạt động</option>
            <option value="INACTIVE">Đã khóa</option>
          </select>
          <select
            aria-label="Sắp xếp"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
          >
            <option value="createdAt">Ngày tạo</option>
            <option value="fullName">Họ tên</option>
            <option value="employeeCode">Mã NV</option>
            <option value="lastLoginAt">Đăng nhập gần nhất</option>
          </select>
          <button
            aria-label="Đổi chiều sắp xếp"
            onClick={() => setDirection((v) => (v === 'asc' ? 'desc' : 'asc'))}
          >
            {direction === 'asc' ? '↑' : '↓'}
          </button>
        </div>
        <State
          loading={r.loading || options.loading}
          error={r.error || options.error}
          retry={() => {
            r.reload();
            options.reload();
          }}
          empty={!r.data?.items.length}
        >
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
                {r.data?.items.map((user) => (
                  <tr key={user._id}>
                    <td data-label={columns[0]} className="code">
                      {user.employeeCode}
                    </td>
                    <td data-label={columns[1]}>
                      <button className="text-button" onClick={() => action('detail', user)}>
                        {user.fullName}
                      </button>
                      <small>{user.username}</small>
                    </td>
                    <td data-label={columns[2]}>{user.phone || '—'}</td>
                    <td data-label={columns[3]}>
                      {user.allBranches
                        ? 'Tất cả cơ sở'
                        : user.branchIds
                            .map(
                              (id) => options.data?.branches.find((b) => b._id === id)?.name ?? id,
                            )
                            .join(', ')}
                    </td>
                    <td data-label={columns[4]}>
                      {user.roleIds
                        .map((id) => {
                          const assignedRole = options.data?.roles.find((r) => r._id === id);
                          return assignedRole
                            ? getRoleLabel(assignedRole.code, assignedRole.name)
                            : 'Vai trò không còn tồn tại';
                        })
                        .join(', ')}
                    </td>
                    <td data-label={columns[5]}>
                      <Badge active={user.status === 'ACTIVE'} />
                    </td>
                    <td data-label={columns[6]}>
                      {date(user.lastLoginAt, auth.user?.preferences)}
                    </td>
                    <td data-label={columns[7]}>
                      <select
                        aria-label={`Thao tác ${user.fullName}`}
                        value=""
                        onChange={(e) => action(e.target.value, user)}
                      >
                        <option value="">Thao tác…</option>
                        <option value="detail">Xem chi tiết</option>
                        {auth.hasPermission('employees.update') && (
                          <option value="edit">Sửa thông tin</option>
                        )}
                        {auth.hasPermission('roles.assign') && (
                          <option value="assign">Phân quyền / Cơ sở</option>
                        )}
                        {auth.hasPermission('employees.reset_password') && (
                          <option value="reset">Reset mật khẩu</option>
                        )}
                        {auth.hasPermission('employees.disable') && (
                          <option value="status">
                            {user.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở tài khoản'}
                          </option>
                        )}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </State>
        <Pagination page={page} total={r.data?.total ?? 0} setPage={setPage} />
      </section>
      {(mode === 'create' || mode === 'edit') && (
        <Modal
          title={mode === 'create' ? 'Thêm nhân viên' : 'Sửa thông tin nhân viên'}
          close={close}
        >
          <State loading={options.loading} error={options.error} retry={options.reload}>
            <Form
              onSave={async (data) => {
                if (mode === 'create') {
                  const raw: Record<string, unknown> = {
                    ...formObject(data),
                    roleIds: data.getAll('roleIds'),
                    branchIds: data.getAll('branchIds'),
                    allBranches: data.has('allBranches'),
                    forcePasswordChange: data.has('forcePasswordChange'),
                  };
                  delete raw.employeeCode;
                  await api('/employees', { method: 'POST', body: employeeInput.parse(raw) });
                } else {
                  const raw = formObject(data);
                  delete raw.employeeCode;
                  await api(`/employees/${selected!._id}`, {
                    method: 'PATCH',
                    body: { ...employeeUpdate.parse(raw), version: selected!.version },
                  });
                }
                saved();
              }}
            >
              <div className="form-grid">
                <Field
                  label="Mã nhân viên"
                  name="employeeCode"
                  value={selected?.employeeCode ?? 'Tự động khi lưu'}
                  readOnly
                />
                <Field label="Họ tên" name="fullName" value={selected?.fullName} required />
                <Field label="Username" name="username" value={selected?.username} required />
                <Field label="Email" name="email" type="email" value={selected?.email} />
                <Field label="Số điện thoại" name="phone" type="tel" value={selected?.phone} />
                <Field
                  label="Ảnh đại diện (URL HTTPS)"
                  name="avatar"
                  type="url"
                  value={selected?.avatar}
                />
              </div>
              <label>
                Ghi chú
                <textarea name="note" defaultValue={selected?.note ?? ''} maxLength={2000} />
              </label>
              {mode === 'create' && (
                <>
                  <Assignments options={options.data!} />
                  <label>
                    Trạng thái
                    <select name="status">
                      <option value="ACTIVE">Hoạt động</option>
                      <option value="INACTIVE">Đã khóa</option>
                    </select>
                  </label>
                  <Field
                    label="Mật khẩu tạm thời"
                    name="temporaryPassword"
                    type="password"
                    required
                  />
                  <Check
                    name="forcePasswordChange"
                    label="Bắt buộc đổi mật khẩu khi đăng nhập lần đầu"
                    checked
                  />
                </>
              )}
            </Form>
          </State>
        </Modal>
      )}
      {mode === 'assign' && selected && (
        <Modal title={`Phân quyền · ${selected.fullName}`} close={close}>
          <State loading={options.loading} error={options.error} retry={options.reload}>
            <Form
              onSave={async (data) => {
                await api(`/employees/${selected._id}/assignments`, {
                  method: 'PUT',
                  body: {
                    ...assignmentInput.parse({
                      roleIds: data.getAll('roleIds'),
                      branchIds: data.getAll('branchIds'),
                      allBranches: data.has('allBranches'),
                    }),
                    version: selected.version,
                  },
                });
                saved();
              }}
            >
              <p>Thay đổi quyền sẽ thu hồi tất cả phiên đăng nhập của nhân viên.</p>
              <Assignments options={options.data!} user={selected} />
            </Form>
          </State>
        </Modal>
      )}
      {mode === 'reset' && selected && (
        <Modal title={`Reset mật khẩu · ${selected.fullName}`} close={close}>
          <Form
            submit="Reset mật khẩu và thu hồi phiên"
            onSave={async (data) => {
              await api(`/employees/${selected._id}/reset-password`, {
                method: 'POST',
                body: {
                  temporaryPassword: string(data, 'temporaryPassword'),
                  version: selected.version,
                },
              });
              saved();
            }}
          >
            <p>
              Nhân viên phải đổi mật khẩu này khi đăng nhập lại. Cung cấp mật khẩu cho nhân viên qua
              kênh riêng.
            </p>
            <Field name="temporaryPassword" label="Mật khẩu tạm thời" type="password" required />
          </Form>
        </Modal>
      )}
      {mode === 'status' && selected && (
        <Confirm
          title={selected.status === 'ACTIVE' ? 'Khóa tài khoản?' : 'Mở tài khoản?'}
          close={close}
          onConfirm={async () => {
            await api(`/employees/${selected._id}/status`, {
              method: 'PUT',
              body: {
                status: selected.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
                version: selected.version,
              },
            });
            saved();
          }}
        >
          Thay đổi trạng thái của {selected.fullName}. Các phiên hiện có sẽ bị thu hồi; lịch sử
          nghiệp vụ được giữ nguyên.
        </Confirm>
      )}
      {mode === 'detail' && selected && (
        <EmployeeDetail id={selected._id} options={options.data} close={close} action={action} />
      )}
    </>
  );
}
function Assignments({ options, user }: { options: Options; user?: Employee }) {
  const auth = useAuth();
  return (
    <>
      <div className="form-grid">
        <div>
          <h3>Cơ sở *</h3>
          <div className="check-list">
            {options.branches
              .filter((b) => b.active || user?.branchIds.includes(b._id))
              .map((b) => (
                <label className="check" key={b._id}>
                  <input
                    type="checkbox"
                    name="branchIds"
                    value={b._id}
                    defaultChecked={user?.branchIds.includes(b._id)}
                  />
                  {b.name}
                  {!b.active ? ' (đã khóa)' : ''}
                </label>
              ))}
          </div>
        </div>
        <div>
          <h3>Vai trò *</h3>
          <div className="check-list">
            {[...options.roles]
              .sort((a, b) => compareRoleCodes(a.code, b.code))
              .filter(
                (r) => (r.active || user?.roleIds.includes(r._id)) && r.code !== 'SUPER_ADMIN',
              )
              .map((r) => (
                <label className="check" key={r._id}>
                  <input
                    type="checkbox"
                    name="roleIds"
                    value={r._id}
                    defaultChecked={user?.roleIds.includes(r._id)}
                  />
                  {getRoleLabel(r.code, r.name)}
                  {!r.active ? ' (đã khóa)' : ''}
                </label>
              ))}
          </div>
        </div>
      </div>
      {auth.user?.allBranches && (
        <Check
          name="allBranches"
          label="Truy cập tất cả cơ sở (kể cả cơ sở tạo sau)"
          checked={user?.allBranches}
        />
      )}
    </>
  );
}
function EmployeeDetail({
  id,
  options,
  close,
  action,
}: {
  id: string;
  options: Options | null;
  close: () => void;
  action: (mode: string, user: Employee) => void;
}) {
  const r = useResource<Employee>(`/employees/${id}`),
    auth = useAuth();
  const [detailTab, setDetailTab] = useState<'PROFILE' | 'TASKS'>('PROFILE');
  return (
    <Modal title="Chi tiết nhân viên" close={close}>
      <nav className="internal-task-tabs" aria-label="Chi tiết nhân viên">
        <button
          className={detailTab === 'PROFILE' ? 'active' : ''}
          onClick={() => setDetailTab('PROFILE')}
        >
          Hồ sơ
        </button>
        {auth.hasPermission('tasks.manage') && (
          <button
            className={detailTab === 'TASKS' ? 'active' : ''}
            onClick={() => setDetailTab('TASKS')}
          >
            Công việc
          </button>
        )}
      </nav>
      {detailTab === 'TASKS' ? (
        <EmployeeTasks employeeId={id} />
      ) : (
        <>
          <State {...r} retry={r.reload}>
            {r.data && (
              <>
                <div className="detail-heading">
                  <div className="avatar large">{r.data.fullName[0]}</div>
                  <div>
                    <h2>{r.data.fullName}</h2>
                    <p>
                      {r.data.employeeCode} · {r.data.username}
                    </p>
                  </div>
                  <Badge active={r.data.status === 'ACTIVE'} />
                </div>
                <dl className="details">
                  {Object.entries({
                    Email: r.data.email || '—',
                    'Số điện thoại': r.data.phone || '—',
                    'Cơ sở': r.data.allBranches
                      ? 'Tất cả'
                      : r.data.branchIds
                          .map((id) => options?.branches.find((b) => b._id === id)?.name ?? id)
                          .join(', '),
                    'Vai trò': r.data.roleIds
                      .map((id) => {
                        const assignedRole = options?.roles.find((r) => r._id === id);
                        return assignedRole
                          ? getRoleLabel(assignedRole.code, assignedRole.name)
                          : 'Vai trò không còn tồn tại';
                      })
                      .join(', '),
                    'Đăng nhập gần nhất': date(r.data.lastLoginAt, auth.user?.preferences),
                    'Ghi chú': r.data.note || '—',
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                {auth.hasPermission('salary_structure.view') && <SalaryPanel employee={r.data} />}
                <h3>Quyền hiệu lực ({r.data.permissions?.length})</h3>
                <div className="permission-tags">
                  {r.data.permissions?.map((p) => (
                    <span key={p} title={getPermissionDescription(p)}>
                      {getPermissionLabel(p)}
                    </span>
                  ))}
                </div>
                <div className="detail-actions">
                  {[
                    ['employees.update', 'edit', 'Sửa'],
                    ['roles.assign', 'assign', 'Vai trò & cơ sở'],
                    ['employees.reset_password', 'reset', 'Reset mật khẩu'],
                    ['employees.disable', 'status', 'Khóa / Mở'],
                  ].map(
                    ([p, mode, label]) =>
                      auth.hasPermission(p) && (
                        <button key={mode} onClick={() => action(mode, r.data!)}>
                          {label}
                        </button>
                      ),
                  )}
                  {auth.hasPermission('audit.view') && (
                    <Link to={`/audit-logs?entityId=${id}`} onClick={close}>
                      Xem lịch sử audit →
                    </Link>
                  )}
                </div>
              </>
            )}
          </State>
        </>
      )}
    </Modal>
  );
}

type SalaryStructure = {
  _id: string;
  branchId: string;
  version: number;
  payType: string;
  baseAmount: number;
  monthlySalary?: number;
  hourlyRate?: number;
  shiftRate?: number;
  standardWorkingDays: number;
  overtimeRate: number;
  allowances: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason?: string;
};
type SalaryPayslip = {
  _id: string;
  netPay: number;
  grossPay: number;
  status: string;
  period?: { name: string };
};
type SalaryProfile = {
  current: SalaryStructure | null;
  branch: { _id: string; name: string } | null;
  history: SalaryStructure[];
  payslips: SalaryPayslip[];
};
const salaryLabels: Record<string, string> = {
  MONTHLY: 'Lương tháng',
  HOURLY: 'Lương theo giờ',
  SHIFT: 'Lương theo ca',
  HYBRID: 'Lương kết hợp',
  DAILY: 'Lương theo ngày',
};
const moneyVi = (value: number | undefined) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value ?? 0);
function SalaryPanel({ employee }: { employee: Employee }) {
  const auth = useAuth(),
    [urlParams] = useSearchParams(),
    profile = useResource<SalaryProfile>(`/employees/${employee._id}/salary-profile`),
    [editing, setEditing] = useState(false);
  const current = profile.data?.current;
  useEffect(() => {
    if (urlParams.get('tab') === 'salary' && profile.data)
      document.getElementById('employee-salary-profile')?.scrollIntoView({ block: 'start' });
  }, [profile.data, urlParams]);
  return (
    <section id="employee-salary-profile" className="salary-profile">
      <div className="section-heading">
        <div>
          <h3>Lương</h3>
          <p>Cấu hình riêng, lịch sử hiệu lực và phiếu lương của nhân viên.</p>
        </div>
        {auth.hasPermission('salary_structure.manage') && (
          <button onClick={() => setEditing(true)}>+ Thiết lập mức lương mới</button>
        )}
      </div>
      <State loading={profile.loading} error={profile.error} empty={false} retry={profile.reload}>
        {profile.data && (
          <>
            <h4>Cấu hình hiện tại</h4>
            {current ? (
              <dl className="details">
                {Object.entries({
                  'Loại lương': salaryLabels[current.payType] ?? current.payType,
                  'Lương tháng': current.monthlySalary
                    ? moneyVi(current.monthlySalary)
                    : 'Không áp dụng',
                  'Đơn giá giờ': current.hourlyRate
                    ? `${moneyVi(current.hourlyRate)}/giờ`
                    : 'Không áp dụng',
                  'Đơn giá ca': current.shiftRate
                    ? `${moneyVi(current.shiftRate)}/ca`
                    : 'Không áp dụng',
                  OT: `${moneyVi(current.overtimeRate)}/giờ`,
                  'Phụ cấp cố định': moneyVi(current.allowances),
                  'Hiệu lực từ': current.effectiveFrom,
                  'Hiệu lực đến': current.effectiveTo ?? 'Hiện tại',
                  Version: current.version,
                  Branch: profile.data.branch?.name ?? current.branchId,
                }).map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <div className="state">
                <p>Chưa thiết lập loại lương cho nhân viên này.</p>
              </div>
            )}
            <h4>Lịch sử thay đổi</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Hiệu lực</th>
                    <th>Loại lương</th>
                    <th>Mức chính</th>
                    <th>Đơn giá OT</th>
                    <th>Phụ cấp</th>
                    <th>Lý do</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.data.history.map((x) => (
                    <tr key={x._id}>
                      <td>
                        {x.effectiveFrom} → {x.effectiveTo ?? 'Hiện tại'}
                      </td>
                      <td>{salaryLabels[x.payType] ?? x.payType}</td>
                      <td>
                        {moneyVi(
                          x.payType === 'MONTHLY'
                            ? x.monthlySalary
                            : x.payType === 'HOURLY'
                              ? x.hourlyRate
                              : x.payType === 'SHIFT'
                                ? x.shiftRate
                                : x.baseAmount,
                        )}
                      </td>
                      <td>
                        {x.overtimeRate > 0 ? `${moneyVi(x.overtimeRate)}/giờ` : 'Chưa cấu hình'}
                      </td>
                      <td>{moneyVi(x.allowances)}</td>
                      <td>{x.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h4>Phiếu lương</h4>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Kỳ lương</th>
                    <th>Tổng thu nhập</th>
                    <th>Thực nhận</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.data.payslips.map((x) => (
                    <tr key={x._id}>
                      <td>{x.period?.name ?? '—'}</td>
                      <td>{moneyVi(x.grossPay)}</td>
                      <td>
                        <b>{moneyVi(x.netPay)}</b>
                      </td>
                      <td>{x.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </State>
      {editing && (
        <Modal title={`Thiết lập lương · ${employee.fullName}`} close={() => setEditing(false)}>
          <Form
            submit="Lưu cấu hình"
            onSave={async (d) => {
              const payType = string(d, 'payType');
              await api('/salary-structures', {
                method: 'POST',
                body: {
                  employeeId: employee._id,
                  payType,
                  monthlySalary: Number(d.get('monthlySalary') ?? 0),
                  hourlyRate: Number(d.get('hourlyRate') ?? 0),
                  shiftRate: Number(d.get('shiftRate') ?? 0),
                  standardWorkingDays: Number(d.get('standardWorkingDays') ?? 26),
                  overtimeRate: Number(d.get('overtimeRate') ?? 0),
                  allowances: Number(d.get('allowances') ?? 0),
                  allowanceItems: [],
                  reason: string(d, 'reason'),
                  effectiveFrom: string(d, 'effectiveFrom'),
                  effectiveTo: null,
                },
              });
              setEditing(false);
              profile.reload();
            }}
          >
            <label>
              Loại lương
              <select name="payType" required>
                <option value="MONTHLY">Lương tháng</option>
                <option value="HOURLY">Lương theo giờ</option>
                <option value="SHIFT">Lương theo ca</option>
                <option value="HYBRID">Lương kết hợp</option>
              </select>
            </label>
            <label>
              Lương tháng
              <input
                name="monthlySalary"
                type="number"
                min="0"
                defaultValue={current?.monthlySalary ?? 0}
              />
            </label>
            <label>
              Đơn giá giờ
              <input
                name="hourlyRate"
                type="number"
                min="0"
                defaultValue={current?.hourlyRate ?? 0}
              />
            </label>
            <label>
              Đơn giá ca
              <input
                name="shiftRate"
                type="number"
                min="0"
                defaultValue={current?.shiftRate ?? 0}
              />
            </label>
            <label>
              Số công chuẩn
              <input
                name="standardWorkingDays"
                type="number"
                min="1"
                max="31"
                defaultValue={current?.standardWorkingDays ?? 26}
              />
            </label>
            <label>
              Đơn giá OT/giờ
              <input
                name="overtimeRate"
                type="number"
                min="0"
                defaultValue={current?.overtimeRate ?? 0}
              />
            </label>
            <label>
              Phụ cấp cố định
              <input
                name="allowances"
                type="number"
                min="0"
                defaultValue={current?.allowances ?? 0}
              />
            </label>
            <label>
              Hiệu lực từ
              <input name="effectiveFrom" type="date" required />
            </label>
            <label>
              Lý do thay đổi
              <textarea
                name="reason"
                required
                minLength={3}
                placeholder="Thiết lập ban đầu hoặc điều chỉnh lương"
              />
            </label>
          </Form>
        </Modal>
      )}
    </section>
  );
}
