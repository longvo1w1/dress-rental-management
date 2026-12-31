import { useState } from 'react';
import { Temporal } from '@js-temporal/polyfill';
import {
  CalendarDays,
  ShieldCheck,
  Clock3,
  Gift,
  ShoppingBag,
  Truck,
  History,
  Calculator,
} from 'lucide-react';
import { PageTitle, useResource } from '../../shared/ui/components';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { config, type Config, type Revision } from '../../../shared/pricing/config';
import { groups } from '../../../shared/pricing/types';
import { Editor, feeNames } from './Controls';
import { Simulator } from './Simulator';
import './policies.css';
const tabs = [
  'Giá thuê',
  'Tiền cọc và CCCD',
  'Phụ thu',
  'Khuyến mãi',
  'Phụ kiện và trang sức',
  'Vận chuyển',
  'Lịch sử',
  'Tính thử giá',
];
const icons = [CalendarDays, ShieldCheck, Clock3, Gift, ShoppingBag, Truck, History, Calculator];
const names: Record<keyof Config, string> = {
  ...feeNames,
  makeupSingle: 'Makeup lẻ',
  makeupDress: 'Makeup kèm váy',
  firstWearA: 'Nước đầu · mức 1',
  firstWearB: 'Nước đầu · mức 2',
  standardDays: 'Ngày tiêu chuẩn',
  allowLong: 'Thuê dài ngày',
  adjustments: 'Mốc giá',
  substituteId: 'CCCD thay cọc tại cửa hàng',
  groupLate: 'Phí trễ theo nhóm',
  collectAtBooking: 'Nhận cọc trước khi giao',
  eveningEnabled: 'Lấy tối hôm trước',
  eveningTime: 'Giờ miễn phí',
  depositEnabled: 'Thu cọc',
  threshold: 'Ngưỡng cọc',
  deposit: 'Tiền cọc',
  inclusive: 'Tính cả ngưỡng',
  byItem: 'Cọc từng váy',
  basis: 'Cơ sở giá',
  lowId: 'CCCD dưới ngưỡng',
  accessoryId: 'CCCD phụ kiện',
  discount: 'Giảm nhiều váy',
  quantity: 'Số váy',
  exact: 'Đúng số lượng',
  percentage: 'Mức giảm (%)',
  excluded: 'Loại trừ',
  stack: 'Kèm coupon',
  from: 'Từ ngày',
  to: 'Đến ngày',
  waive: 'Miễn trễ',
  minimum: 'Số váy tối thiểu',
  waiverDays: 'Ngày miễn',
  actual: 'Tính từ thực nhận',
  waiverGroups: 'Nhóm miễn',
  allowAccessories: 'Cho kèm phụ kiện',
  allowCoupon: 'Cho dùng mã',
  prices: 'Giá lẻ',
  multiple: 'Cộng dồn combo',
  combos: 'Combo',
  lend: 'Cho mượn',
  freeJewels: 'Số món miễn phí',
  jewel: 'Trang sức',
  excess: 'Vượt hạn mức',
  chargeBorrowed: 'Phí trễ đồ mượn',
  lead: 'Ngày gửi trước',
  addressRequired: 'Địa chỉ bắt buộc',
  carrierRequired: 'Đơn vị bắt buộc',
  trackingRequired: 'Vận đơn bắt buộc',
  shippingDeposit: 'Cọc tỉnh',
};
const words: Record<string, string> = {
  ...groups,
  LIST: 'Niêm yết',
  NET: 'Sau giảm',
  VALUE: 'Giá trị',
  STANDARD: 'Tiêu chuẩn',
  SOUTH: 'Nam',
  CENTRAL: 'Trung',
  NORTH: 'Bắc',
  enabled: 'Áp dụng',
  perItem: 'Theo món',
  bands: 'Bậc',
  from: 'Từ',
  to: 'Đến',
  rate: 'Phí',
  days: 'Ngày',
  delta: 'Điều chỉnh',
  price: 'Giá',
  a: 'Món',
  b: 'Kèm',
};
function show(x: unknown): string {
  if (x === null) return 'Không giới hạn';
  if (Array.isArray(x)) return x.map(show).join(' / ') || '—';
  if (typeof x === 'object')
    return Object.entries(x)
      .map(([k, v]) => (words[k] ?? k) + ' ' + show(v))
      .join(' · ');
  return typeof x === 'boolean'
    ? x
      ? 'Bật'
      : 'Tắt'
    : typeof x === 'number'
      ? x.toLocaleString('vi-VN')
      : words[String(x)] || String(x || '—');
}
const stamp = (value?: string) =>
  value?.startsWith('1970')
    ? 'Mặc định'
    : value
      ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
      : 'Chưa áp dụng';
const path = '/pricing-policies';
const labels = {
  ACTIVE: 'Đang áp dụng',
  SCHEDULED: 'Đã hẹn',
  DRAFT: 'Bản nháp',
  ARCHIVED: 'Đã lưu trữ',
};
function Workspace({ active, reload }: { active: Revision; reload: () => void }) {
  const auth = useAuth(),
    can = (v: string) => auth.hasPermission('pricing_policies.' + v);
  const history = useResource<Revision[]>(
    can('history') ? path + '/history' : '',
    auth.user?.activeBranch,
  );
  const [tab, T] = useState(0),
    [draft, D] = useState<Revision>(),
    [c, C] = useState(active.config),
    [note, N] = useState(''),
    [when, W] = useState(''),
    [msg, M] = useState(''),
    [busy, B] = useState(false),
    [left, L] = useState(active._id),
    [right, R] = useState('');
  const [requestId, reset] = useState(() => crypto.randomUUID());
  const check = config.safeParse(c),
    dirty =
      JSON.stringify(c) !== JSON.stringify(draft?.config ?? active.config) ||
      note !== (draft?.note ?? '');
  const rows = history.data ?? [],
    edit = draft ? can('update') : can('create');
  const from = rows.find((x) => x._id === left) ?? active,
    to = rows.find((x) => x._id === right)?.config ?? c;
  const changed = (Object.keys(names) as (keyof Config)[]).filter(
    (k) => JSON.stringify(from.config[k]) !== JSON.stringify(to[k]),
  );
  const available = tabs
    .map((_, i) => i)
    .filter((i) => i < 6 || can(i === 6 ? 'history' : 'simulate'));
  function load(x?: Revision) {
    D(x);
    C(x?.config ?? active.config);
    N(x?.note ?? '');
    reset(crypto.randomUUID());
    W('');
    M('');
    R('');
  }
  async function run(fn: () => Promise<void>) {
    B(true);
    M('');
    try {
      await fn();
      history.reload();
    } catch (e) {
      M((e as Error).message);
    } finally {
      B(false);
    }
  }
  async function save() {
    if (!check.success || !note.trim()) return M('Kiểm tra cấu hình và nhập ghi chú thay đổi.');
    const x = await api<Revision>(path + (draft ? '/' + draft._id : ''), {
      method: draft ? 'PATCH' : 'POST',
      body: { note, config: c, base: active._id },
    });
    load(x);
    M('Đã lưu nháp ' + x.version);
  }
  async function publish() {
    if (
      !draft ||
      dirty ||
      !confirm(
        'Áp dụng phiên bản ' +
          draft.version +
          ' cho đơn mới ' +
          (when ? 'theo lịch đã chọn' : 'ngay bây giờ') +
          '? Đơn đã chốt giữ nguyên.',
      )
    )
      return;
    const effectiveAt = when
      ? Temporal.PlainDateTime.from(when).toZonedDateTime('Asia/Ho_Chi_Minh').toInstant().toString()
      : undefined;
    await api(path + '/' + draft._id + '/publish', {
      method: 'POST',
      body: { requestId, base: active._id, effectiveAt },
    });
    load();
    M(when ? 'Đã hẹn áp dụng' : 'Đã áp dụng');
    reload();
  }
  return (
    <div className="rp">
      <PageTitle
        title="Chính sách cho thuê"
        description="Thiết lập giá thuê, tiền cọc, ưu đãi và các khoản phụ thu của cửa hàng."
      >
        {can('simulate') && (
          <button className="primary" onClick={() => T(7)}>
            <Calculator size={17} />
            Tính thử giá
          </button>
        )}
      </PageTitle>
      <div className="rp-meta">
        <strong>Đang áp dụng · {active.version}</strong>
        <span>
          {stamp(active.effectiveAt)} · {active.publishedBy}
        </span>
        {draft && <b>Nháp {draft.version}</b>}
        {dirty && <b>Chưa lưu</b>}
      </div>
      <div className="rp-body">
        <nav aria-label="Nhóm chính sách">
          {available.map((i) => {
            const Icon = icons[i];
            return (
              <button key={i} aria-pressed={tab === i} onClick={() => T(i)}>
                <Icon size={17} />
                {tabs[i]}
              </button>
            );
          })}
        </nav>
        <select
          aria-label="Nhóm chính sách"
          value={tab}
          onChange={(e) => T(Number(e.target.value))}
        >
          {available.map((i) => (
            <option key={i} value={i}>
              {tabs[i]}
            </option>
          ))}
        </select>
        <section className="panel rp-editor">
          <h2>{tabs[tab]}</h2>
          <p className="rp-help" title="Giá và biểu phí được lưu riêng trong từng đơn.">
            Chỉ thay đổi đơn mới khi áp dụng. Đơn đã chốt giữ nguyên chính sách.
          </p>
          {tab < 6 && (
            <fieldset disabled={!edit || busy}>
              <Editor
                tab={tab}
                c={c}
                set={(v) => {
                  C(v);
                  M('');
                }}
              />
            </fieldset>
          )}
          {!check.success && (
            <p role="alert">
              {check.error.issues
                .map(
                  (e) =>
                    names[e.path[0] as keyof Config] +
                    ' · ' +
                    (e.code === 'custom' ? e.message : 'Kiểm tra giá trị và giới hạn'),
                )
                .join(' · ')}
            </p>
          )}
          {tab === 7 && check.success && <Simulator c={c} />}
          {tab === 6 && (
            <>
              <div className="rp-grid">
                {[left, right].map((v, i) => (
                  <label key={i}>
                    {i ? 'So với' : 'Phiên bản'}
                    <select value={v} onChange={(e) => (i ? R : L)(e.target.value)}>
                      {!!i && <option value="">Đang chỉnh sửa</option>}
                      {rows.map((r) => (
                        <option key={r._id} value={r._id}>
                          {r.version} · {labels[r.status!]}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              {changed.length ? (
                changed.map((k) => (
                  <div className="rp-diff" key={k}>
                    <strong>{names[k]}</strong>
                    <span>{show(from.config[k])}</span>
                    <b>→ {show(to[k])}</b>
                  </div>
                ))
              ) : (
                <p>Hai cấu hình giống nhau.</p>
              )}
              {history.error && <p role="alert">{history.error}</p>}
              {rows.map((r) => (
                <article className="rp-history" key={r._id}>
                  <strong>
                    {r.version} · {labels[r.status!]}
                  </strong>
                  <p>{r.note}</p>
                  <small>
                    {r.createdBy} · {stamp(r.createdAt)}
                    <br />
                    {r.publishedBy} {stamp(r.effectiveAt)}
                  </small>
                  <div className="rp-pills">
                    <button onClick={() => R(r._id)}>So sánh</button>
                    {r.status === 'DRAFT' && r.base === active._id && (
                      <button
                        onClick={() => {
                          load(r);
                          T(0);
                        }}
                      >
                        Mở nháp
                      </button>
                    )}
                    {can('create') && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            if (dirty && !confirm('Thay nội dung chưa lưu?')) return;
                            const row = await api<Revision>(path + '/' + r._id + '/restore', {
                              method: 'POST',
                              body: { base: active._id, note: 'Sao chép từ ' + r.version },
                            });
                            load(row);
                            T(0);
                          })
                        }
                      >
                        {r.status === 'ARCHIVED' ? 'Khôi phục thành nháp' : 'Sao chép thành nháp'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </>
          )}
          {tab < 6 && edit && (
            <label className="rp-note">
              Ghi chú thay đổi
              <input
                maxLength={500}
                value={note}
                placeholder="Nêu lý do và phạm vi thay đổi"
                onChange={(e) => N(e.target.value)}
              />
            </label>
          )}
        </section>
      </div>
      {msg && <p role="status">{msg}</p>}
      {tab !== 6 && tab !== 7 && (edit || can('publish')) && (
        <footer className="rp-bar">
          <button disabled={busy} onClick={() => load()}>
            Hủy thay đổi
          </button>
          {can('history') && (
            <button
              onClick={() => {
                R('');
                L(active._id);
                T(6);
              }}
            >
              So sánh
            </button>
          )}
          {edit && (
            <button
              disabled={busy || !check.success || !dirty}
              className="primary"
              onClick={() => run(save)}
            >
              Lưu nháp
            </button>
          )}
          {draft && can('publish') && (
            <>
              <input
                aria-label="Ngày áp dụng theo giờ Việt Nam"
                type="datetime-local"
                value={when}
                onChange={(e) => W(e.target.value)}
              />
              <button disabled={busy || dirty} onClick={() => run(publish)}>
                {when ? 'Hẹn ngày áp dụng' : 'Áp dụng ngay'}
              </button>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
export default function Policies() {
  const r = useResource<Revision>(path + '/current', useAuth().user?.activeBranch);
  // Keep unsaved edits across scheduled activation. The server checks the base on save.
  return r.data ? (
    <Workspace key={r.data._id} active={r.data} reload={r.reload} />
  ) : (
    <p>{r.error || 'Đang tải chính sách…'}</p>
  );
}
