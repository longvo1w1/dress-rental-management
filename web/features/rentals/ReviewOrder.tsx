import { useState } from 'react';
import { PencilLine, X } from 'lucide-react';
import {
  reviewIssues,
  reviewDefaults,
  needsReview,
  type ReviewInput,
} from '../../../shared/rental-review';
import {
  matchesProduct,
  displayDate,
  today,
  type Rental,
  type Product,
} from '../../../shared/rentals';
import { Form, Modal, useResource } from '../../shared/ui/components';
import { MoneyInput, parseMoney } from '../../shared/ui/MoneyInput';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import './review-order.css';

const deliveries = {
  unknown: 'Chưa xác định',
  waiting: 'Chưa giao',
  out: 'Đang giao / đang thuê',
  returned: 'Đã trả',
};
const payments = {
  unknown: 'Chưa xác nhận',
  paid: 'Đã thu đủ',
  partial: 'Thu một phần',
  unpaid: 'Chưa thu',
};
export function ReviewOrder({ o, reload }: { o: Rental; reload: () => void }) {
  const [open, show] = useState(false);
  const auth = useAuth();
  const edit = o.reviewEdit;
  if (!o.excel || (!needsReview(o) && !edit)) return null;
  return (
    <div className="review-banner" data-finished={!!edit?.finish}>
      <strong>{edit?.finish ? 'Đã đối soát' : edit ? 'Đang đối soát' : 'Cần kiểm tra'}</strong>
      {!edit?.finish && <div>{reviewIssues(reviewDefaults(o)) || 'Chờ xác nhận đã trả'}</div>}

      {edit && (
        <>
          <div>
            {deliveries[edit.delivery]} {edit.returned && displayDate(edit.returned)} ·{' '}
            {payments[edit.paid]} · Cọc {edit.collateral || 'chưa rõ'}
          </div>
          {edit.note && <p>{edit.note}</p>}
          <small>
            {edit.by} · {new Date(edit.at).toLocaleString('vi-VN')}
          </small>
        </>
      )}
      {needsReview(o) && auth.hasPermission('rentals.create') && (
        <button onClick={() => show(true)}>
          <PencilLine size={15} /> Cập nhật đối soát
        </button>
      )}
      {open && <ReviewForm o={o} close={() => show(false)} reload={reload} />}
    </div>
  );
}
function ReviewForm({ o, close, reload }: { o: Rental; close: () => void; reload: () => void }) {
  const auth = useAuth(),
    branch = auth.user?.activeBranch;
  const editable = o.state === 'review' || o.state === 'closed';
  const initial = reviewDefaults(o);
  const [dates, setDates] = useState({
    start: initial.start,
    wear: initial.wear,
    due: initial.due,
    returned: initial.returned,
  });
  const [phone, setPhone] = useState(initial.phone ?? ''),
    [name, setName] = useState(initial.fullName),
    [customer, link] = useState(initial.customerId);
  const [ids, setIds] = useState(initial.items),
    [search, find] = useState('');
  const [status, setStatus] = useState(initial.delivery),
    [finish, confirm] = useState(false);
  const [details, setDetails] = useState({
    bill: initial.bill,
    paid: initial.paid,
    collateral: initial.collateral,
    channel: initial.channel,
    address: initial.address,
  });
  const [saving, lock] = useState(false);
  const stock = useResource<Product[]>(editable ? '/wardrobe' : '', branch);
  const matches = useResource<{ _id: string; customerCode: string; fullName: string }[]>(
    phone.trim().length >= 7 && auth.hasPermission('customers.create')
      ? '/customers/duplicates?phone=' + encodeURIComponent(phone.trim())
      : '',
    branch,
  );
  const canFinish = editable && status === 'returned' && auth.hasPermission('rentals.inspect');
  const options = stock.data
    ?.filter((p) => !ids.includes(p._id) && matchesProduct(p, search, '', ''))
    .slice(0, 6);
  return (
    <Modal
      title="Cập nhật đối soát"
      className="review-dialog"
      close={() => {
        if (!saving) close();
      }}
    >
      <div className="review-meta">
        #{o._id.slice(-8).toUpperCase()} · {o.excel?.sheet} · dòng {o.excel?.row}
      </div>
      <div className="review-reasons">
        {reviewIssues({
          ...initial,
          ...dates,
          ...details,
          delivery: status,
          phone,
          fullName: name,
          items: ids,
        }) || 'Chờ xác nhận đã trả'}
      </div>
      <Form
        submit={finish ? 'Xác nhận đã trả và hoàn tất' : 'Lưu từng phần'}
        onSave={async (d) => {
          lock(true);
          try {
            const body = {
              ...Object.fromEntries(d),
              revision: initial.revision,
              customerId: customer,
              fullName: name,
              phone,
              items: ids,
              delivery: status,
              bill: editable ? (d.get('bill') ? parseMoney(d.get('bill')) : null) : initial.bill,
              start: editable ? d.get('start') : initial.start,
              wear: editable ? d.get('wear') : initial.wear,
              due: editable ? d.get('due') : initial.due,
              finish,
            };
            await api('/rentals/' + o._id + '/excel-review', { method: 'POST', body });
            reload();
          } finally {
            lock(false);
          }
        }}
      >
        <section>
          <h3>Khách hàng</h3>
          <div className="review-grid">
            <label>
              Số điện thoại
              <input
                type="tel"
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  link('');
                }}
              />
            </label>
            <label>
              Tên khách
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  link('');
                }}
              />
            </label>
          </div>
          {!!matches.data?.length && (
            <label>
              Liên kết khách hàng
              <select
                value={customer}
                onChange={(e) => {
                  link(e.target.value);
                  const c = matches.data?.find((v) => v._id === e.target.value);
                  if (c) setName(c.fullName);
                }}
              >
                <option value="">Chọn đúng khách theo số điện thoại</option>
                {matches.data.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.customerCode} · {c.fullName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {matches.error && <small role="alert">{matches.error}</small>}
          {finish && !customer && (
            <small>Nếu chưa có khách trùng số, hệ thống sẽ tạo hồ sơ khi hoàn tất.</small>
          )}
        </section>
        <section>
          <h3>Lịch thuê và giao nhận</h3>
          <div className="review-grid">
            <label>
              Kênh đặt
              <select
                name="channel"
                value={details.channel}
                onChange={(e) =>
                  setDetails({ ...details, channel: e.target.value as ReviewInput['channel'] })
                }
              >
                {['Chưa ghi', 'Online', 'Tại cửa hàng'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
            <label>
              Khu vực
              <select name="region" defaultValue={initial.region}>
                {Object.entries({
                  UNKNOWN: 'Chưa rõ',
                  LOCAL: 'Tại cửa hàng',
                  SOUTH: 'Miền Nam',
                  CENTRAL: 'Miền Trung',
                  NORTH: 'Miền Bắc',
                }).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Địa chỉ
            <input
              name="address"
              value={details.address}
              onChange={(e) => setDetails({ ...details, address: e.target.value })}
            />
          </label>
          <div className="review-grid">
            {(['start', 'wear', 'due', 'returned'] as const).map((k, i) => (
              <label key={k} className="review-date">
                {['Ngày lấy', 'Ngày mặc', 'Hẹn trả', 'Ngày trả thực tế'][i]}
                <input
                  type="date"
                  name={k}
                  disabled={!editable && k !== 'returned'}
                  max={finish && k === 'returned' ? today() : undefined}
                  value={dates[k]}
                  onChange={(e) => setDates({ ...dates, [k]: e.target.value })}
                />
                <small className="review-day" aria-hidden="true">
                  {dates[k] ? displayDate(dates[k]) : 'Chưa ghi'}
                </small>
              </label>
            ))}
          </div>
          <label>
            Trạng thái giao nhận
            <select
              disabled={!editable}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as ReviewInput['delivery']);
                confirm(false);
              }}
            >
              {Object.entries(deliveries).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </section>
        {editable && (
          <section>
            <h3>Trang phục và phụ kiện</h3>
            <small>
              Excel · {[o.excel?.main, o.excel?.extra].filter(Boolean).join(' · ') || 'Chưa ghi mã'}
            </small>
            {ids.map((id) => {
              const p = stock.data?.find((x) => x._id === id) ?? o.lines.find((x) => x._id === id);
              return (
                <div className="review-item" key={id}>
                  <span>
                    {p ? [p.code, p.name, p.size, p.color].filter(Boolean).join(' · ') : id}
                  </span>
                  <button
                    type="button"
                    aria-label={'Bỏ ' + p?.code}
                    onClick={() => setIds(ids.filter((x) => x !== id))}
                  >
                    <X size={16} />
                  </button>
                </div>
              );
            })}
            <input
              aria-label="Tìm món thuê"
              type="search"
              placeholder="Tìm theo mã, tên hoặc size"
              value={search}
              onChange={(e) => find(e.target.value)}
            />
            {stock.error && <small role="alert">{stock.error}</small>}
            {search.trim() &&
              (options?.length ? (
                options.map((p) => (
                  <button
                    key={p._id}
                    className="review-match"
                    type="button"
                    onClick={() => {
                      setIds([...ids, p._id]);
                      find('');
                    }}
                  >
                    + {[p.code, p.name, p.size, p.color].filter(Boolean).join(' · ')}
                  </button>
                ))
              ) : (
                <small>{stock.loading ? 'Đang tìm…' : 'Không tìm thấy món phù hợp'}</small>
              ))}
          </section>
        )}
        <section>
          <h3>Thông tin đối chiếu</h3>
          <small>Giữ nguyên sổ thu chi, tiền cọc và dữ liệu Excel gốc.</small>
          <small>
            Excel · Phí thuê {o.excel?.paid || 'chưa ghi'} · Cọc {o.excel?.deposit || 'chưa ghi'}
          </small>
          <div className="review-grid">
            {editable && (
              <label>
                Tổng đơn (đ)
                <MoneyInput
                  name="bill"
                  value={details.bill === null ? '' : String(details.bill)}
                  onValue={(v) => setDetails({ ...details, bill: v ? Number(v) : null })}
                />
              </label>
            )}
            <label>
              Phí thuê
              <select
                name="paid"
                value={details.paid}
                onChange={(e) =>
                  setDetails({ ...details, paid: e.target.value as ReviewInput['paid'] })
                }
              >
                {Object.entries(payments).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label>
            Thông tin cọc
            <input
              name="collateral"
              value={details.collateral}
              onChange={(e) => setDetails({ ...details, collateral: e.target.value })}
              placeholder="Số tiền, CCCD hoặc không cọc"
            />
          </label>
          <label>
            Ghi chú
            <textarea name="note" maxLength={1000} rows={2} defaultValue={initial.note} />
          </label>
          {canFinish ? (
            <label className="review-confirm">
              <input type="checkbox" checked={finish} onChange={(e) => confirm(e.target.checked)} />
              Đã nhận lại đủ các món và kiểm tra thông tin. Hoàn tất đối soát.
            </label>
          ) : (
            <small>
              {editable
                ? 'Lưu từng phần vẫn giữ đơn chờ đối soát. Chỉ hoàn tất sau khi khách đã trả đủ.'
                : 'Đơn đang xử lý giữ nguyên lịch, tồn kho và trạng thái. Dùng luồng nhận trả để hoàn tất.'}
            </small>
          )}
        </section>
      </Form>
    </Modal>
  );
}
