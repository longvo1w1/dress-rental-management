import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { roleInput } from '../../../shared/validation';
import { catalog } from '../../../shared/permissions';
import {
  Badge,
  Check,
  Confirm,
  Field,
  Form,
  Modal,
  PageTitle,
  State,
  Toast,
  string,
  useResource,
  useToast,
} from '../../shared/ui/components';
import type { Role } from '../../shared/types/auth';
import { compareRoleCodes, getRoleDescription, getRoleLabel } from './roleLabels';
import {
  getPermissionDescription,
  getPermissionLabel,
  getPermissionModuleLabel,
} from './permissionLabels';
const normalizeSearch = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('vi');
export function PermissionEditor({
  value,
  onChange,
  disabled = false,
  allowed,
}: {
  value: string[];
  onChange: (p: string[]) => void;
  disabled?: boolean;
  allowed: string[];
}) {
  const [search, setSearch] = useState('');
  const visible = Object.entries(catalog)
    .map(([module, actions]) => ({
      module,
      codes: actions
        .map((a) => `${module}.${a}`)
        .filter((p) =>
          normalizeSearch(
            `${getPermissionLabel(p)} ${getPermissionDescription(p)} ${getPermissionModuleLabel(module)}`,
          ).includes(normalizeSearch(search)),
        ),
    }))
    .filter((v) => v.codes.length);
  function toggle(codes: string[], checked: boolean) {
    onChange(
      checked
        ? [...new Set([...value, ...codes.filter((p) => allowed.includes(p))])]
        : value.filter((p) => !codes.includes(p)),
    );
  }
  return (
    <section className="permission-editor">
      <div className="filters">
        <input
          aria-label="Tìm quyền"
          placeholder="Tìm module hoặc quyền…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" disabled={disabled} onClick={() => onChange(allowed)}>
          Chọn tất cả
        </button>
        <button type="button" disabled={disabled} onClick={() => onChange([])}>
          Bỏ chọn
        </button>
        <span>{value.length} quyền</span>
      </div>
      {visible.map(({ module, codes }) => (
        <details
          className="permission-group"
          key={module}
          open={!!search || ['employees', 'roles', 'branches'].includes(module)}
        >
          <summary>
            {getPermissionModuleLabel(module)}{' '}
            <small>
              {value.filter((p) => p.startsWith(`${module}.`)).length}/
              {catalog[module as keyof typeof catalog].length}
            </small>
          </summary>
          <label className="check">
            <input
              type="checkbox"
              disabled={disabled}
              checked={codes.every((p) => value.includes(p))}
              onChange={(e) => toggle(codes, e.target.checked)}
            />
            Chọn cả nhóm
          </label>
          <div>
            {codes.map((p) => (
              <label className="check" key={p}>
                <input
                  type="checkbox"
                  checked={value.includes(p)}
                  disabled={disabled || !allowed.includes(p)}
                  onChange={(e) => toggle([p], e.target.checked)}
                />
                <span>
                  {getPermissionLabel(p)}
                  <small>{getPermissionDescription(p)}</small>
                </span>
              </label>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}
export function Roles() {
  const columns = ['Vai trò', 'Nhân viên', 'Số quyền', 'Trạng thái', 'Thao tác'];
  const r = useResource<Role[]>('/roles'),
    auth = useAuth(),
    toast = useToast(),
    [editing, setEditing] = useState<Role | null>(null),
    [open, setOpen] = useState(false),
    [clone, setClone] = useState(false),
    [search, setSearch] = useState(''),
    [grants, setGrants] = useState<string[]>([]),
    [toggle, setToggle] = useState<Role | null>(null);
  const close = () => setOpen(false);
  function edit(role: Role | null, copy = false) {
    setEditing(role);
    setClone(copy);
    setGrants(role?.permissions ?? []);
    setOpen(true);
  }
  const readOnly = !!editing && !clone && (editing.isSystem || !auth.hasPermission('roles.update'));
  const visibleRoles = [...(r.data ?? [])]
    .sort((a, b) => compareRoleCodes(a.code, b.code))
    .filter((role) =>
      normalizeSearch(
        `${getRoleLabel(role.code, role.name)} ${getRoleDescription(role.code, role.description)}`,
      ).includes(normalizeSearch(search.trim())),
    );
  return (
    <>
      <PageTitle
        title="Vai trò & quyền"
        description="Cấp đúng quyền cho từng vị trí trong đội ngũ."
      >
        {auth.hasPermission('roles.create') && (
          <button className="primary" onClick={() => edit(null)}>
            ＋ Tạo vai trò
          </button>
        )}
      </PageTitle>
      <Toast message={toast.message} />
      <section className="panel">
        <div className="filters">
          <input
            aria-label="Tìm vai trò"
            placeholder="Tìm Thu ngân, Quản lý, Nhân viên kho…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <State {...r} retry={r.reload} empty={!r.data?.length}>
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
                {visibleRoles.map((role) => (
                  <tr key={role._id}>
                    <td data-label={columns[0]}>
                      <strong>{getRoleLabel(role.code, role.name)}</strong>
                      {role.isSystem && (
                        <span className="system-tag" title="Vai trò mặc định của hệ thống.">
                          Hệ thống
                        </span>
                      )}
                      <small>{getRoleDescription(role.code, role.description)}</small>
                    </td>
                    <td data-label={columns[1]}>{role.employeeCount}</td>
                    <td data-label={columns[2]}>{role.permissions.length}</td>
                    <td data-label={columns[3]}>
                      <Badge active={role.active} />
                    </td>
                    <td data-label={columns[4]}>
                      <select
                        aria-label={`Thao tác ${getRoleLabel(role.code, role.name)}`}
                        value=""
                        onChange={(e) =>
                          e.target.value === 'toggle'
                            ? setToggle(role)
                            : edit(role, e.target.value === 'clone')
                        }
                      >
                        <option value="">Thao tác…</option>
                        <option value="edit">
                          {role.isSystem ? 'Xem quyền hệ thống' : 'Xem / Sửa'}
                        </option>
                        {auth.hasPermission('roles.create') && (
                          <option value="clone">Nhân bản</option>
                        )}
                        {!role.isSystem && auth.hasPermission('roles.update') && (
                          <option value="toggle">
                            {role.active ? 'Khóa vai trò' : 'Mở vai trò'}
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
      </section>
      {open && (
        <Modal
          title={clone ? 'Nhân bản vai trò' : editing ? 'Chi tiết vai trò' : 'Tạo vai trò'}
          close={close}
        >
          <Form
            submit={readOnly ? 'Đóng' : 'Lưu vai trò'}
            onSave={async (data) => {
              if (readOnly) {
                close();
                return;
              }
              const body = roleInput.parse({
                name: string(data, 'name'),
                code: string(data, 'code'),
                description: string(data, 'description'),
                active: data.has('active'),
                permissions: grants,
              });
              await api(editing && !clone ? `/roles/${editing._id}` : '/roles', {
                method: editing && !clone ? 'PUT' : 'POST',
                body: { ...body, ...(editing && !clone ? { version: editing.version } : {}) },
              });
              close();
              r.reload();
              toast.notify('Đã lưu vai trò và quyền.');
            }}
          >
            <div className="form-grid">
              <Field
                label="Tên vai trò"
                name="name"
                value={
                  editing
                    ? `${getRoleLabel(editing.code, editing.name)}${clone ? ' (bản sao)' : ''}`
                    : ''
                }
                required
                readOnly={readOnly}
              />
              {!(editing?.isSystem && !clone) && (
                <Field
                  label="Mã nội bộ"
                  name="code"
                  value={editing ? (clone ? 'VAI_TRO_TUY_CHINH' : editing.code) : ''}
                  required
                  readOnly={readOnly}
                />
              )}
            </div>
            <label>
              Mô tả
              <textarea
                name="description"
                defaultValue={editing ? getRoleDescription(editing.code, editing.description) : ''}
                readOnly={readOnly}
              />
            </label>
            <Check
              label="Hoạt động"
              name="active"
              checked={editing?.active ?? true}
              disabled={readOnly}
            />
            {readOnly && (
              <p className="notice">
                Vai trò hệ thống được bảo vệ. Nhân bản để tạo vai trò tùy chỉnh.
              </p>
            )}
            <PermissionEditor
              value={grants}
              onChange={setGrants}
              disabled={readOnly}
              allowed={auth.user?.permissions ?? []}
            />
          </Form>
        </Modal>
      )}
      {toggle && (
        <Confirm
          title={toggle.active ? 'Khóa vai trò?' : 'Mở vai trò?'}
          close={() => setToggle(null)}
          onConfirm={async () => {
            const {
              _id: _id,
              isSystem: _isSystem,
              employeeCount: _employeeCount,
              createdAt: _createdAt,
              updatedAt: _updatedAt,
              version,
              ...body
            } = toggle;
            await api(`/roles/${toggle._id}`, {
              method: 'PUT',
              body: { ...body, active: !toggle.active, version },
            });
            setToggle(null);
            r.reload();
            toast.notify('Đã cập nhật vai trò.');
          }}
        >
          Quyền hiệu lực của nhân viên có vai trò này sẽ thay đổi ngay.
        </Confirm>
      )}
    </>
  );
}
