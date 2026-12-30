import { useEffect, useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { branchInput } from '../../../shared/validation';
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
  formObject,
  useResource,
  useToast,
} from '../../shared/ui/components';
import type { Branch } from '../../shared/types/auth';
type NetworkEntry = {
  ip: string;
  note: string;
  active: boolean;
  addedAt?: string;
  addedByName?: string;
};
type NetworkPolicy = { enabled: boolean; allowedCidrs: string[]; ipEntries: NetworkEntry[] };

function NetworkSecurity({
  branch,
  close,
  canManage,
}: {
  branch: Branch;
  close: () => void;
  canManage: boolean;
}) {
  const resource = useResource<NetworkPolicy>(`/branches/${branch._id}/network-policy`),
    toast = useToast(),
    [enabled, setEnabled] = useState(false),
    [entries, setEntries] = useState<NetworkEntry[]>([]),
    [cidrs, setCidrs] = useState(''),
    [test, setTest] = useState<{
      clientIp: string;
      allowed: boolean;
      matchedRule: string | null;
    } | null>(null);
  useEffect(() => {
    if (!resource.data) return;
    setEnabled(resource.data.enabled);
    setEntries(resource.data.ipEntries);
    setCidrs(resource.data.allowedCidrs.join('\n'));
  }, [resource.data]);
  const testIp = async (ip?: string) => {
    const result = await api<{ clientIp: string; allowed: boolean; matchedRule: string | null }>(
      `/branches/${branch._id}/network-policy/test`,
      { method: 'POST', body: ip ? { ip } : {} },
    );
    setTest(result);
    return result;
  };
  const activeCount = entries.filter((entry) => entry.active && entry.ip.trim()).length,
    cidrList = cidrs
      .split(/[\n,]+/)
      .map((value) => value.trim())
      .filter(Boolean),
    invalidStrict = enabled && activeCount === 0 && cidrList.length === 0;
  return (
    <Modal title={`Xác minh chấm công tại cửa hàng · ${branch.name}`} close={close}>
      <Toast message={toast.message} />
      <div className="form-stack">
        <label className="check">
          <input
            type="checkbox"
            disabled={!canManage}
            checked={enabled}
            onChange={(event) => setEnabled(event.currentTarget.checked)}
          />{' '}
          Yêu cầu Vào ca / Ra ca phải thực hiện tại cửa hàng
        </label>
        <p className="notice">
          Nhân viên vẫn có thể đăng nhập và sử dụng hệ thống từ bên ngoài. Chỉ thao tác Vào ca/Ra ca
          mới được kiểm tra mạng tại cửa hàng.
        </p>
        <div className="toolbar">
          <button
            type="button"
            disabled={!canManage}
            onClick={() => setEntries((items) => [...items, { ip: '', note: '', active: true }])}
          >
            ＋ Thêm IP
          </button>
          <button
            type="button"
            disabled={!canManage}
            onClick={() =>
              void api<NetworkPolicy>(`/branches/${branch._id}/network-policy/current-ip`, {
                method: 'POST',
              }).then((policy) => {
                setEntries(policy.ipEntries);
                toast.notify('Đã thêm IP hiện tại từ thông tin kết nối do máy chủ xác định.');
              })
            }
          >
            Thêm IP hiện tại
          </button>
          <button type="button" onClick={() => void testIp()}>
            Kiểm tra mạng hiện tại
          </button>
        </div>
        {test && (
          <p className={test.allowed ? 'success' : 'notice'}>
            <strong>IP hiện tại: {test.clientIp}</strong>
            <br />
            {test.allowed ? '✓ Có thể chấm công tại cửa hàng' : '✕ Không thuộc mạng chấm công'}
          </p>
        )}
        {test?.matchedRule && <p>Matched rule: {test.matchedRule}</p>}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>IP công cộng</th>
                <th>Ghi chú</th>
                <th>Ngày thêm</th>
                <th>Người thêm</th>
                <th>Trạng thái</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={`${entry.ip}-${index}`}>
                  <td>
                    <input
                      aria-label="IP công cộng"
                      disabled={!canManage}
                      value={entry.ip}
                      placeholder="113.161.xx.xx"
                      onChange={(event) =>
                        setEntries((items) =>
                          items.map((item, i) =>
                            i === index ? { ...item, ip: event.target.value } : item,
                          ),
                        )
                      }
                    />
                  </td>
                  <td>
                    <input
                      aria-label="Ghi chú IP"
                      disabled={!canManage}
                      value={entry.note}
                      placeholder="Wi-Fi cửa hàng"
                      onChange={(event) =>
                        setEntries((items) =>
                          items.map((item, i) =>
                            i === index ? { ...item, note: event.target.value } : item,
                          ),
                        )
                      }
                    />
                  </td>
                  <td>
                    {entry.addedAt
                      ? new Date(entry.addedAt).toLocaleDateString('vi-VN')
                      : 'Khi lưu'}
                  </td>
                  <td>{entry.addedByName ?? 'Bạn'}</td>
                  <td>
                    <label className="check">
                      <input
                        type="checkbox"
                        disabled={!canManage}
                        checked={entry.active}
                        onChange={(event) =>
                          setEntries((items) =>
                            items.map((item, i) =>
                              i === index ? { ...item, active: event.currentTarget.checked } : item,
                            ),
                          )
                        }
                      />{' '}
                      {entry.active ? 'Đang hoạt động' : 'Tạm tắt'}
                    </label>
                  </td>
                  <td>
                    <button type="button" onClick={() => void testIp(entry.ip)}>
                      Test IP
                    </button>{' '}
                    {canManage && (
                      <button
                        type="button"
                        className="danger"
                        onClick={() => setEntries((items) => items.filter((_, i) => i !== index))}
                      >
                        Xóa IP
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <label>
          IPv4 CIDR được phép
          <textarea
            rows={3}
            disabled={!canManage}
            value={cidrs}
            onChange={(event) => setCidrs(event.target.value)}
            placeholder="113.161.0.0/16"
          />
        </label>
        {cidrList.map((cidr) => (
          <p key={cidr}>
            {cidr}
            {/^\d+\.\d+\.\d+\.0\/24$/.test(cidr) && (
              <>
                {' '}
                — Cho phép toàn bộ IP từ {cidr.split('.').slice(0, 3).join('.')}.0 đến{' '}
                {cidr.split('.').slice(0, 3).join('.')}.255
              </>
            )}
          </p>
        ))}
        {invalidStrict && (
          <p className="error">
            Vui lòng thêm ít nhất một mạng được phép trước khi bật xác minh chấm công.
          </p>
        )}
        <div className="form-actions">
          <button type="button" onClick={close}>
            Đóng
          </button>
          {canManage && (
            <button
              className="primary"
              type="button"
              disabled={invalidStrict}
              onClick={() =>
                void api(`/branches/${branch._id}/network-policy`, {
                  method: 'PUT',
                  body: {
                    enabled,
                    ipEntries: entries
                      .filter((entry) => entry.ip.trim())
                      .map(({ ip, note, active }) => ({ ip: ip.trim(), note, active })),
                    allowedCidrs: cidrList,
                  },
                }).then(() => {
                  toast.notify('Đã lưu mạng xác minh chấm công tại cửa hàng.');
                  resource.reload();
                })
              }
            >
              Lưu xác minh chấm công
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
export function Branches() {
  const columns = ['Mã', 'Tên cơ sở', 'Địa chỉ', 'SĐT', 'Giờ hoạt động', 'Trạng thái', 'Thao tác'];
  const r = useResource<Branch[]>('/branches'),
    auth = useAuth(),
    toast = useToast(),
    [open, setOpen] = useState(false),
    [selected, setSelected] = useState<Branch | null>(null),
    [pending, setPending] = useState<Record<string, unknown> | null>(null),
    [networkBranch, setNetworkBranch] = useState<Branch | null>(null);
  async function save(body: Record<string, unknown>) {
    await api(selected ? `/branches/${selected._id}` : '/branches', {
      method: selected ? 'PUT' : 'POST',
      body,
    });
    setPending(null);
    setOpen(false);
    r.reload();
    await auth.reload();
    toast.notify('Đã lưu cơ sở.');
  }
  return (
    <>
      <PageTitle title="Cơ sở" description="Không gian vận hành và phạm vi truy cập của đội ngũ.">
        {auth.hasPermission('branches.create') && (
          <button
            className="primary"
            onClick={() => {
              setSelected(null);
              setOpen(true);
            }}
          >
            ＋ Thêm cơ sở
          </button>
        )}
      </PageTitle>
      <Toast message={toast.message} />
      <section className="panel">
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
                {r.data?.map((b) => (
                  <tr key={b._id}>
                    <td data-label={columns[0]} className="code">
                      {b.code}
                    </td>
                    <td data-label={columns[1]}>
                      <strong>{b.name}</strong>
                      <small>{b.timezone}</small>
                    </td>
                    <td data-label={columns[2]}>{b.address || '—'}</td>
                    <td data-label={columns[3]}>{b.phone || '—'}</td>
                    <td data-label={columns[4]}>
                      {b.openingTime}–{b.closingTime}
                    </td>
                    <td data-label={columns[5]}>
                      <Badge active={b.active} />
                    </td>
                    <td data-label={columns[6]}>
                      <button
                        onClick={() => {
                          setSelected(b);
                          setOpen(true);
                        }}
                      >
                        {auth.hasPermission('branches.update') ? 'Xem / Sửa' : 'Xem'}
                      </button>
                      {auth.hasPermission('branch.network_policy.view') && (
                        <button onClick={() => setNetworkBranch(b)}>Chấm công tại cửa hàng</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </State>
      </section>
      {open && (
        <Modal title={selected ? 'Thông tin cơ sở' : 'Thêm cơ sở'} close={() => setOpen(false)}>
          <Form
            submit={selected && !auth.hasPermission('branches.update') ? 'Đóng' : 'Lưu cơ sở'}
            onSave={async (data) => {
              if (selected && !auth.hasPermission('branches.update')) {
                setOpen(false);
                return;
              }
              const body = {
                ...branchInput.parse({
                  ...formObject(data),
                  active:
                    selected && !auth.hasPermission('branches.disable')
                      ? selected.active
                      : data.has('active'),
                }),
                ...(selected ? { version: selected.version } : {}),
              };
              if (selected?.active && !body.active) {
                setPending(body);
                return;
              }
              await save(body);
            }}
          >
            <div className="form-grid">
              {[
                ['code', 'Mã', selected?.code ?? '', 'text'],
                ['name', 'Tên cơ sở', selected?.name ?? '', 'text'],
                ['address', 'Địa chỉ', selected?.address ?? '', 'text'],
                ['phone', 'SĐT', selected?.phone ?? '', 'tel'],
                ['email', 'Email', selected?.email ?? '', 'email'],
                [
                  'timezone',
                  'Múi giờ',
                  selected?.timezone ?? auth.user?.preferences.timezone ?? '',
                  'text',
                ],
                [
                  'openingTime',
                  'Giờ mở cửa',
                  selected?.openingTime ?? auth.user?.preferences.defaultOpeningTime ?? '',
                  'time',
                ],
                [
                  'closingTime',
                  'Giờ đóng cửa',
                  selected?.closingTime ?? auth.user?.preferences.defaultClosingTime ?? '',
                  'time',
                ],
              ].map(([name, label, value, type]) => (
                <Field
                  key={name}
                  name={name}
                  label={label}
                  value={value}
                  type={type}
                  required={['code', 'name', 'timezone', 'openingTime', 'closingTime'].includes(
                    name,
                  )}
                  readOnly={!!selected && !auth.hasPermission('branches.update')}
                />
              ))}
            </div>
            <Check
              name="active"
              label="Cơ sở đang hoạt động"
              checked={selected?.active ?? true}
              disabled={!!selected && !auth.hasPermission('branches.disable')}
            />
            <p className="hint">Giờ đóng cửa nhỏ hơn giờ mở cửa được hiểu là hoạt động qua đêm.</p>
          </Form>
        </Modal>
      )}
      {pending && (
        <Confirm title="Khóa cơ sở?" close={() => setPending(null)} onConfirm={() => save(pending)}>
          Nhân viên sẽ không thể chọn cơ sở này cho các thao tác mới. Dữ liệu lịch sử được giữ
          nguyên.
        </Confirm>
      )}
      {networkBranch && (
        <NetworkSecurity
          branch={networkBranch}
          canManage={auth.hasPermission('branch.network_policy.manage')}
          close={() => setNetworkBranch(null)}
        />
      )}
    </>
  );
}
