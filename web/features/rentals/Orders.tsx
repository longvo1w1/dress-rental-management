import { Alerts, Activity } from './Activity';
import './order-detail.css';
import { Phone, CalendarClock } from 'lucide-react';
import { ReviewOrder } from './ReviewOrder';
import { excelIdentity, needsReview } from '../../../shared/rental-review';
import { EditSchedule } from './EditSchedule';
import { MoneyInput, parseMoney } from '../../shared/ui/MoneyInput';
import { Coupons } from './Coupons';
import { Receipt } from './Receipt';
import { EventPanel, useQuote } from './Pricing';
import { settlement, type EventQuote } from '../../../shared/pricing/settlement';
import { ChevronRight, CalendarDays, List, Shirt, Plus } from 'lucide-react';
import { OrderCalendar } from './OrderCalendar';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import {
  Form,
  Modal,
  Field,
  PageTitle,
  Pagination,
  State,
  Toast,
  useResource,
  useToast,
} from '../../shared/ui/components';
import { Payment } from './NewOrder';
import { Thumbnail, Upload } from '../wardrobe/Images';
import {
  cash,
  displayDate,
  inspectionResults as conditions,
  pendingDamage,
  today,
  type Rental,
} from '../../../shared/rentals';
export function matchesJob(o: Rental, job: string) {
  const now = today(),
    pending = o.state === 'reserved' && o.start <= now;
  switch (job) {
    case 'Giao hôm nay':
      return pending && o.start === now;
    case 'Cần giao':
      return pending && o.region === 'LOCAL';
    case 'Gửi tỉnh':
      return pending && o.region !== 'LOCAL';
    case 'Cần chuẩn bị':
      return pending && !o.prepared;
    case 'Cần giặt':
    case 'Cần sửa':
      return (
        o.state === 'reserved' &&
        o.work?.some((w) => !w.doneAt && w.label.startsWith(job === 'Cần giặt' ? 'Giặt' : 'Sửa'))
      );
    case 'Hẹn trả':
      return o.state === 'out' && o.due === now;
    default:
      return state(o) === job;
  }
}
export function state(o: Rental) {
  if (!o.items.length && o.pricing?.makeupFee && o.state === 'reserved') return 'Chờ Makeup';
  if (o.state === 'review') return 'Chờ đối soát';
  if (o.state === 'out' && o.results && Object.keys(o.results).length) return 'Đã trả một phần';
  if (o.pendingFees?.length) return 'Chờ đối soát';
  if (o.pricing && o.state === 'returned' && settlement(o).balance) return 'Chờ thu phụ phí';
  return pendingDamage(o)
    ? 'Chờ xử lý'
    : o.state === 'reserved'
      ? o.prepared
        ? 'Chờ giao'
        : 'Cần chuẩn bị'
      : o.state === 'out'
        ? o.due < today()
          ? 'Quá hạn'
          : 'Đang thuê'
        : o.state === 'returned' &&
            o.deposit &&
            !o.pendingFees?.length &&
            (!o.pricing || !settlement(o).balance)
          ? 'Chờ hoàn cọc'
          : 'Hoàn tất';
}
export function Summary({ o }: { o: Rental }) {
  return (
    <>
      <strong>
        {o.fullName}
        {o.phone && ' · ' + o.phone}
      </strong>
      <small>
        {o.pricing?.makeupFee ? 'Makeup · ' : ''}
        {o.lines.map((p) => [p.code, p.name, p.size, p.color].filter(Boolean).join(' ')).join(', ')}
      </small>
      <p>
        {!o.items.length && o.pricing?.makeupFee
          ? 'Hẹn'
          : o.excel || o.region === 'UNKNOWN'
            ? 'Lấy'
            : o.region === 'LOCAL'
              ? 'Giao'
              : 'Gửi ' +
                { NORTH: 'miền Bắc', CENTRAL: 'miền Trung', SOUTH: 'miền Nam' }[o.region]}{' '}
        {displayDate(o.start) || 'Chưa rõ'}
        {(o.items.length > 0 || !o.pricing?.makeupFee) && (
          <> · Trả {displayDate(o.due) || 'Chưa rõ'}</>
        )}
      </p>
      <Alerts o={o} />
      {!o.prepared && <b>{o.wash && 'Giặt: ' + o.wash}</b>}
    </>
  );
}
function Detail({ o, close, reload }: { o: Rental; close: () => void; reload: () => void }) {
  const auth = useAuth(),
    can = auth.hasPermission,
    photos = useResource<{ _id: string; kind: string }[]>(
      '/rentals/' + o._id + '/photos',
      auth.user?.activeBranch,
    );
  const [show, V] = useState(''),
    reserved = o.state === 'reserved',
    out = o.state === 'out';
  const action =
    !out && pendingDamage(o)
      ? 'resolve'
      : reserved
        ? o.prepared
          ? 'handover'
          : 'prepare'
        : out
          ? 'inspect'
          : o.state === 'returned' &&
              o.deposit &&
              !o.pendingFees?.length &&
              (!o.pricing || !settlement(o).balance)
            ? 'refund'
            : '';
  const serviceOnly = !o.items.length && !!o.pricing?.makeupFee;
  const front = photos.data?.some((p) => p.kind === 'front');
  const back = photos.data?.some((p) => p.kind === 'back');
  const checkingId = photos.loading || !photos.data || !!photos.error;
  const missingId = o.identity && (checkingId || !front || !back);
  const labels = {
    prepare: 'Hoàn thành công việc',
    resolve: 'Xác nhận đã xử lý',
    handover: serviceOnly
      ? 'Hoàn tất Makeup'
      : o.deposit && !o.depositReceipt
        ? 'Đã thu cọc và giao đủ'
        : 'Đã giao đủ',
    inspect: 'Hoàn tất kiểm tra',
    refund: 'Xác nhận hoàn cọc',
  };
  const checking = action === 'inspect' && can('rentals.inspect');
  const handing = !serviceOnly && action === 'handover' && can('rentals.handover');
  const [returning, setReturning] = useState<string[]>([]);
  const [paymentId] = useState(() => crypto.randomUUID());
  const [returnTime, setReturnTime] = useState('');
  const actualReturnAt =
    checking && returnTime ? new Date(returnTime + '+07:00').toISOString() : undefined;
  const ids = checking && o.pricing ? returning : o.items;
  const quote = useQuote<EventQuote>(
    o.pricing && (handing || (checking && ids.length))
      ? '/rentals/' + o._id + (handing ? '/handover-quote' : '/return-quote')
      : '',
    { items: ids, actualReturnAt },
  );
  const event = quote.data;
  const uploads = (
    <div className="order-uploads">
      {reserved &&
        o.identity &&
        can('rentals.handover') &&
        ['front', 'back']
          .filter((k) => !photos.data?.some((p) => p.kind === k))
          .map((k) => (
            <Upload
              key={k}
              subject={o._id}
              kind={k}
              label={'CCCD mặt ' + (k === 'front' ? 'trước' : 'sau')}
              reload={photos.reload}
            />
          ))}
      {out && can('rentals.inspect') && (
        <Upload subject={o._id} kind="damage" label="Ảnh hư hỏng" reload={photos.reload} />
      )}
      {((reserved && can('rentals.handover')) || (out && can('rentals.inspect'))) && (
        <Upload
          subject={o._id}
          kind={reserved ? 'out' : 'in'}
          label="Ảnh bằng chứng"
          reload={photos.reload}
        />
      )}
      <small>JPG, PNG, WebP · Tối đa 8 MB mỗi ảnh</small>
    </div>
  );
  return (
    <Modal
      className="cv-drawer booking-detail"
      title={state(o)}
      close={close}
      heading={
        <span className="order-heading">
          Đơn #{o._id.slice(-8).toUpperCase()}
          <span className={state(o) === 'Quá hạn' ? 'late' : ''}>{state(o)}</span>
        </span>
      }
    >
      <section className="order-overview">
        <div className="order-contact">
          <strong>{o.fullName || 'Chưa có tên khách'}</strong>
          {o.phone && (
            <a href={'tel:' + o.phone}>
              <Phone size={14} />
              {o.phone}
            </a>
          )}
        </div>
        <ReviewOrder o={o} reload={reload} />
        <div className="booking-window">
          <div className="booking-window-title">
            <strong>
              <CalendarClock size={18} />
              {serviceOnly ? 'Lịch Makeup' : 'Lịch thuê'}
            </strong>
            {reserved && o.pricing && !o.excel && can('rentals.create') && (
              <EditSchedule o={o} reload={reload} />
            )}
          </div>
          <div className="booking-days">
            {o.region !== 'LOCAL' && o.region !== 'UNKNOWN' && !o.excel && (
              <span>
                Gửi {{ NORTH: 'miền Bắc', CENTRAL: 'miền Trung', SOUTH: 'miền Nam' }[o.region]}
                <b>{displayDate(o.start)}</b>
              </span>
            )}
            <span>
              {serviceOnly ? 'Ngày hẹn' : o.excel ? 'Ngày lấy' : 'Khách nhận'}
              <b>{displayDate(o.receive || o.start) || 'Chưa rõ'}</b>
            </span>
            {!serviceOnly && (!o.excel || !!o.wear) && (
              <span>
                Ngày mặc<b>{displayDate(o.wear) || 'Chưa rõ'}</b>
              </span>
            )}
            {!serviceOnly && (
              <span>
                Hẹn trả<b>{displayDate(o.due) || 'Chưa rõ'}</b>
              </span>
            )}
          </div>
          {!!o.scheduleHistory?.length && (
            <details>
              <summary>Lịch sử đổi lịch ({o.scheduleHistory.length})</summary>
              {[...o.scheduleHistory].reverse().map((h) => (
                <p key={h.at}>
                  {displayDate(h.receive)} – {displayDate(h.due)} · {cash(h.amount)} · {h.by} ·{' '}
                  {new Date(h.at).toLocaleString('vi-VN', {
                    timeZone: 'Asia/Ho_Chi_Minh',
                    hour12: false,
                  })}
                </p>
              ))}
            </details>
          )}
        </div>
        <div className="order-money">
          <div>
            {o.excel ? 'Tổng đơn' : 'Đã thu tiền đơn'}
            <strong>
              {(o.reviewEdit ? o.reviewEdit.bill === null : o.excel?.missingTotal)
                ? o.excel?.rawTotal || 'Chưa ghi'
                : cash(o.amount)}
            </strong>
          </div>
          <div>
            {settlement(o).held > 0
              ? 'Cọc đang giữ'
              : reserved && o.deposit
                ? 'Chưa nhận cọc'
                : 'Tiền cọc'}
            <strong>
              {o.excel && !o.deposit
                ? o.reviewEdit?.collateral || o.excel.deposit || 'Chưa ghi'
                : cash(o.deposit)}
            </strong>
          </div>
        </div>
        {!!o.lines.length && (
          <section className="booking-items" aria-label="Món đã chọn">
            {o.lines.map((p) => (
              <div key={p._id}>
                <div className="booking-thumb">
                  {p.images[0] ? <Thumbnail id={p.images[0]} /> : <Shirt size={21} aria-hidden />}
                </div>
                <span>
                  <strong>{p.name}</strong>
                  <small>{[p.code, p.size, p.color].filter(Boolean).join(' · ')}</small>
                </span>
              </div>
            ))}
          </section>
        )}

        {o.excel && !o.lines.length && (
          <p>{[o.excel.main, o.excel.extra].filter(Boolean).join(' · ')}</p>
        )}
        {!!o.pricing?.makeupFee && (
          <p>
            Makeup · {displayDate(o.wear)} · {cash(o.pricing.makeupFee)}
          </p>
        )}
        {o.pricing?.firstWear?.map((x) => (
          <p key={x.item}>
            Nước đầu · {o.lines.find((p) => p._id === x.item)?.code} · {cash(x.amount)} {x.note}
          </p>
        ))}
        {o.alteration && <p>Chỉnh sửa: {o.alteration}</p>}
        {o.wash && <p>Giặt: {o.wash}</p>}
        {o.excel ? (
          <details>
            <summary>
              Excel · {o.excel.sheet} · dòng {o.excel.row}
            </summary>
            <p>
              {o.excel.originalStatus ?? 'Đã giao'} · Phí thuê: {o.excel.paid || 'Chưa ghi'} · Cọc:{' '}
              {o.excel.deposit || 'Chưa ghi'}
            </p>
            {o.excel.originalDates && <p>Ngày gốc · {o.excel.originalDates.join(' – ')}</p>}
            {o.excel.main && <p>Mã trong file · {o.excel.main}</p>}
            {o.excel.extra && <p>Phụ kiện: {o.excel.extra}</p>}
          </details>
        ) : (
          <small>
            {o.channel} ·{' '}
            {[
              'Đã đặt',
              o.work?.length && 'Chuẩn bị',
              o.prepared && 'Sẵn sàng giao',
              o.deliveredAt && 'Đã giao',
              o.receivedAt && 'Đã nhận trả',
              o.results && (o.state === 'out' ? 'Đã trả một phần' : 'Đã kiểm tra'),
              o.state === 'closed' && !pendingDamage(o) && 'Hoàn tất',
            ]
              .filter(Boolean)
              .join(' → ')}
          </small>
        )}
      </section>
      {!o.excel && (o.channel === 'Online' || o.region !== 'LOCAL') && (
        <p>Địa chỉ nhận hàng · {o.address || 'Chưa ghi địa chỉ'}</p>
      )}
      {!o.excel && o.region !== 'LOCAL' && (
        <div>
          <p>
            Vận chuyển ·{' '}
            {[
              o.carrier,
              o.trackingCode,
              o.shippingFee != null ? cash(o.shippingFee) : '',
              o.shippingNote,
            ]
              .filter(Boolean)
              .join(' · ') || 'Chưa có thông tin'}
          </p>
        </div>
      )}
      <p>
        {o.handover} {o.inspection}
      </p>
      {o.excel && excelIdentity(o.reviewEdit?.collateral ?? o.excel.deposit) && (
        <p>
          CCCD hai mặt · Ghi nhận từ Excel ·{' '}
          {checkingId
            ? 'Chưa xác minh tệp ảnh'
            : front && back
              ? 'Đã có đủ hai tệp'
              : front
                ? 'Thiếu mặt sau'
                : back
                  ? 'Thiếu mặt trước'
                  : 'Chưa có tệp ảnh trên đơn'}
        </p>
      )}
      {o.identity && (
        <div className="id-check" data-complete={!missingId} role="status">
          <strong>
            CCCD ·{' '}
            {photos.error
              ? 'Không kiểm tra được ảnh'
              : checkingId
                ? 'Đang kiểm tra…'
                : front && back
                  ? 'Đã có đủ hai mặt'
                  : front
                    ? 'Thiếu mặt sau'
                    : back
                      ? 'Thiếu mặt trước'
                      : 'Chưa có ảnh'}
          </strong>
          {photos.error ? (
            <button type="button" onClick={photos.reload}>
              Thử lại
            </button>
          ) : (
            !checkingId && (
              <small>
                Mặt trước {front ? '✓ Đã có' : '· Chưa có'} · Mặt sau{' '}
                {back ? '✓ Đã có' : '· Chưa có'}
              </small>
            )
          )}
          {reserved && missingId && <small>Cần đủ ảnh hai mặt trên đơn này trước khi giao.</small>}
        </div>
      )}
      {!o.identity && !o.excel && reserved && !serviceOnly && (
        <small>Đơn này không yêu cầu CCCD.</small>
      )}

      <Activity o={o} />
      {!!o.deposit && o.pricing && (
        <p>
          Đã nhận {cash(o.depositReceipt?.amount ?? (reserved ? 0 : o.deposit))} · Đã hoàn{' '}
          {cash(settlement(o).refunded)} · Có thể hoàn{' '}
          {cash(action === 'refund' ? settlement(o).held : 0)}
        </p>
      )}
      {o.depositReceipt && (
        <p>
          Nhận cọc · {o.depositReceipt.by} ·{' '}
          {new Date(o.depositReceipt.at).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            hour12: false,
          })}{' '}
          · {o.depositReceipt.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'} ·{' '}
          {o.depositReceipt.note}
        </p>
      )}
      {reserved &&
        !!o.deposit &&
        !o.depositReceipt &&
        o.pricing &&
        o.pricing.policy.collectAtBooking !== false &&
        can('rentals.handover') && (
          <details>
            <summary>Thu cọc trước khi giao · {cash(o.deposit)}</summary>
            <Form
              submit={'Xác nhận đã nhận ' + cash(o.deposit)}
              onSave={async (d) => {
                await api('/rentals/' + o._id + '/deposit', {
                  method: 'POST',
                  body: {
                    depositAmount: o.deposit,
                    depositMethod: d.get('depositMethod'),
                    depositNote: d.get('depositNote'),
                  },
                });
                reload();
              }}
            >
              <label>
                Hình thức
                <select name="depositMethod">
                  <option value="CASH">Tiền mặt</option>
                  <option value="TRANSFER">Chuyển khoản</option>
                </select>
              </label>
              <label>
                Ghi chú
                <input name="depositNote" />
              </label>
            </Form>
          </details>
        )}
      <Receipt o={o} collect={can('finance.create_income')} reload={reload} />
      {quote.error && <p role="alert">{quote.error}</p>}
      {!serviceOnly && reserved && !handing && can('rentals.handover') && uploads}
      {photos.data?.map((p) => (
        <div className="actions" key={p._id}>
          {
            {
              front: 'CCCD trước',
              back: 'CCCD sau',
              damage: 'Ảnh hư hỏng',
              in: 'Ảnh trả',
              out: 'Ảnh giao',
            }[p.kind]
          }{' '}
          ✓
          {can(['front', 'back'].includes(p.kind) ? 'rentals.identity' : 'rentals.evidence') && (
            <>
              <button onClick={() => V(show === p._id ? '' : p._id)}>Xem / ẩn</button>
              {show === p._id && (
                <img
                  style={{ maxWidth: '100%' }}
                  src={'/api/rental-images/' + p._id}
                  alt="Ảnh riêng tư"
                />
              )}
              <button
                onClick={async () => {
                  if (confirm('Xóa ảnh này?')) {
                    await api('/rental-images/' + p._id, { method: 'DELETE' });
                    photos.reload();
                  }
                }}
              >
                Xóa
              </button>
            </>
          )}
        </div>
      ))}
      {o.prepared && !!o.work?.length && (
        <details className="print-preview">
          <summary>Đã chuẩn bị · {o.work.length} việc</summary>
          {o.work.map((t) => (
            <p key={t.id}>
              {o.lines.find((x) => x._id === t.item)?.code} · {t.label} · {t.doneBy}
            </p>
          ))}
        </details>
      )}
      {!o.prepared &&
        o.work?.map((task) => (
          <div key={task.id} className="panel prep-step">
            <Thumbnail id={o.lines.find((p) => p._id === task.item)?.images[0]} />
            <strong>
              {o.lines.find((p) => p._id === task.item)?.code} · {task.label}
            </strong>
            {task.doneAt ? (
              <p>Đã xong · {task.doneBy}</p>
            ) : (
              can('rentals.prepare') && (
                <Form
                  submit={'Hoàn thành · ' + task.label}
                  onSave={async () => {
                    await api('/rentals/' + o._id + '/prepare', {
                      method: 'POST',
                      body: { task: task.id },
                    });
                    reload();
                  }}
                >
                  <span />
                </Form>
              )
            )}
          </div>
        ))}
      {o.deliveredAt && (
        <p>
          Giao · {o.deliveredBy} ·{' '}
          {new Date(o.deliveredAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            hour12: false,
          })}
        </p>
      )}
      {o.receivedAt && (
        <p>
          Nhận · {o.receivedBy} ·{' '}
          {new Date(o.receivedAt).toLocaleString('vi-VN', {
            timeZone: 'Asia/Ho_Chi_Minh',
            hour12: false,
          })}
        </p>
      )}
      {pendingDamage(o) && (
        <p role="alert">Còn món thiếu hoặc hư hỏng. Cần xử lý trước khi hoàn cọc.</p>
      )}
      {o.resolution && (
        <p>
          Đã xử lý · {o.resolution} · {o.resolvedBy}
        </p>
      )}
      {action &&
      action !== 'prepare' &&
      can('rentals.' + (action === 'resolve' ? 'refund' : action)) ? (
        <Form
          submit={labels[action]}
          disabled={
            (handing && missingId) ||
            (serviceOnly
              ? o.start > today()
              : o.pricing
                ? (handing || checking) && (!event || (handing && !!event.issues.length))
                : handing && o.start !== today())
          }
          onSave={async (d) => {
            try {
              await api('/rentals/' + o._id + '/' + action, {
                method: 'POST',
                body: {
                  method: d.get('method'),
                  shippingNote: d.get('shippingNote') ?? undefined,
                  carrier: d.get('carrier') ?? undefined,
                  trackingCode: d.get('trackingCode') ?? undefined,
                  shippingFee: d.get('shippingFee') ? parseMoney(d.get('shippingFee')) : undefined,
                  address: d.get('address') ?? undefined,
                  note: d.get('note') ?? '',
                  actualReturnAt,
                  eventToken: event?.token,
                  paymentId,
                  results: Object.fromEntries(ids.map((k) => [k, d.get(k)])),
                },
              });
              reload();
            } catch (e) {
              quote.refresh();
              throw e;
            }
          }}
        >
          {handing && !!o.deposit && !o.depositReceipt && (
            <p role="alert">Chưa nhận cọc · Thu đủ {cash(o.deposit)} trước khi giao.</p>
          )}
          {action === 'resolve' && (
            <>
              <p>{o.lines.map((p) => p.code + ' · ' + o.results?.[p._id]).join(', ')}</p>
              <Field name="note" label="Cách xử lý" required />
            </>
          )}
          {action === 'handover' && o.region !== 'LOCAL' && (
            <>
              <label>
                Địa chỉ nhận hàng
                <input
                  name="address"
                  required={o.channel === 'Online'}
                  defaultValue={o.address}
                  maxLength={1000}
                />
              </label>
              <label>
                Đơn vị vận chuyển
                <input name="carrier" defaultValue={o.carrier} />
              </label>
              <label>
                Mã vận đơn
                <input name="trackingCode" defaultValue={o.trackingCode} />
              </label>
              <label>
                Phí vận chuyển (đ)
                <MoneyInput name="shippingFee" defaultValue={o.shippingFee} />
              </label>
              <label>
                Ghi chú vận chuyển
                <input name="shippingNote" defaultValue={o.shippingNote} maxLength={1000} />
              </label>
            </>
          )}
          {!serviceOnly && (action === 'handover' || out) && (
            <>
              {checking && o.pricing && can('pricing_policies.reconcile') && (
                <label>
                  Giờ nhận trả thực tế (Việt Nam)
                  <input
                    type="datetime-local"
                    value={returnTime}
                    onChange={(e) => setReturnTime(e.target.value)}
                  />
                  <small>Để trống để ghi nhận thời điểm xác nhận.</small>
                </label>
              )}
              <h3 className="check-heading">
                {out ? 'Kiểm tra khi nhận trả' : 'Xác nhận giao hàng'}{' '}
                <small>{o.lines.length} món</small>
              </h3>
              {o.lines.map((p) => (
                <label key={p._id} className="inspection-piece">
                  <Thumbnail id={p.images[0]} />
                  <span>
                    <strong>{p.name}</strong>
                    <small>{[p.code, p.size, p.color].filter(Boolean).join(' · ')}</small>
                  </span>
                  {out ? (
                    o.results?.[p._id] ? (
                      <b>Đã trả · {o.results[p._id]}</b>
                    ) : (
                      <select
                        name={p._id}
                        required={!o.pricing}
                        onChange={(e) =>
                          setReturning(
                            e.target.value
                              ? [...new Set([...returning, p._id])]
                              : returning.filter((id) => id !== p._id),
                          )
                        }
                        defaultValue=""
                      >
                        <option value="">{o.pricing ? 'Chưa trả' : 'Chọn tình trạng'}</option>
                        {conditions.map((k) => (
                          <option key={k} value={k}>
                            {k === 'Sẵn sàng' ? 'Đầy đủ' : k}
                          </option>
                        ))}
                      </select>
                    )
                  ) : (
                    <input type="checkbox" name={p._id} value="OK" required />
                  )}
                </label>
              ))}
              {checking && !o.pricing && o.due && o.due < today() && (
                <p role="alert">
                  Đơn cũ quá hạn, thiếu chính sách gốc. Đối chiếu phụ thu thủ công trước khi xác
                  nhận.
                </p>
              )}
              {event && <EventPanel o={o} q={event} out={out} />}
              {handing && !!event?.amount && (
                <label>
                  <input required type="checkbox" /> Đã thu phụ phí {cash(event.amount)}
                </label>
              )}
              {(checking || handing) && uploads}
              <label className="order-note">
                Ghi chú
                <textarea
                  rows={2}
                  name="note"
                  placeholder={
                    out ? 'Ghi nhận tình trạng hoặc món còn thiếu…' : 'Ghi chú giao hàng…'
                  }
                />
              </label>
            </>
          )}
          {(action === 'refund' ||
            (action === 'handover' && ((!!o.deposit && !o.depositReceipt) || !!event?.amount))) && (
            <Payment />
          )}
        </Form>
      ) : (
        o.lines.map((p) => (
          <p key={p._id}>
            {[p.code, p.name, p.size, p.color, o.results?.[p._id]].filter(Boolean).join(' · ')}
          </p>
        ))
      )}
    </Modal>
  );
}
export default function Orders() {
  const handover = window.location.pathname === '/handover';
  const auth = useAuth(),
    [params, setParams] = useSearchParams(),
    calendar = !handover && params.get('view') === 'calendar',
    [id, M] = useState(params.get('id') ?? ''),
    [status, setStatus] = useState(params.get('status') ?? ''),
    [search, Q] = useState(''),
    [day, D] = useState(''),
    [page, P] = useState(1),
    toast = useToast();
  const r = useResource<Rental[]>('/rentals', auth.user?.activeBranch),
    rows =
      r.data?.filter(
        (o) =>
          (!handover || o.state === 'reserved' || o.state === 'out') &&
          (!params.get('customer') || params.get('customer') === o.customerId) &&
          (!params.get('job') || matchesJob(o, params.get('job')!)) &&
          (!status || (status === 'Cần kiểm tra' ? needsReview(o) : state(o) === status)) &&
          (calendar ||
            !day ||
            (o.start && o.due && o.start <= o.due
              ? o.start <= day && day <= o.due
              : day === (o.start || o.due))) &&
          [
            o._id,
            o._id.slice(-8),
            '#' + o._id.slice(-8),
            o.fullName,
            o.phone,
            o.phone.replace(/^\+84/, '0'),
            o.shippingNote,
            o.pricing?.makeupFee ? 'Makeup' : '',
            o.excel?.main,
            o.excel?.extra,
            ...o.lines.map((x) => x.code + ' ' + x.name),
          ]
            .join(' ')
            .toLowerCase()
            .includes(search.toLowerCase()),
      ) ?? [],
    selected = r.data?.find((x) => x._id === id);
  return (
    <>
      <PageTitle
        title={handover ? 'Giao nhận' : 'Đơn thuê'}
        description="Theo dõi từ khi nhận đơn đến khi hoàn cọc."
      >
        {!handover && auth.hasPermission('settings.update') && <Coupons />}
        {auth.hasPermission('rentals.create') && (
          <Link className="button primary" to="/rentals/new">
            <Plus size={16} aria-hidden /> Tạo đơn thuê
          </Link>
        )}
      </PageTitle>
      {!handover && (
        <nav aria-label="Chế độ đơn thuê" className="segmented order-modes">
          {['Danh sách', 'Lịch thuê'].map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={calendar === !!i}
              className={calendar === !!i ? 'active' : ''}
              onClick={() => {
                const next = new URLSearchParams(params);
                if (i) next.set('view', 'calendar');
                else next.delete('view');
                next.delete('id');
                setParams(next);
                P(1);
              }}
            >
              {i ? <CalendarDays size={16} aria-hidden /> : <List size={16} aria-hidden />}
              {label}
            </button>
          ))}
        </nav>
      )}
      {(params.has('customer') || params.has('job')) && (
        <Link className="button" to="/orders">
          {params.get('job') ?? 'Lịch sử khách hàng'} · Xem tất cả đơn
        </Link>
      )}
      <div className="panel form-grid cv-order-filters">
        <label>
          Trạng thái
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              P(1);
            }}
          >
            <option value="">Tất cả</option>
            {[
              'Chờ đối soát',
              'Cần kiểm tra',
              'Chờ xử lý',
              'Cần chuẩn bị',
              'Chờ giao',
              'Chờ Makeup',
              'Đang thuê',
              'Quá hạn',
              'Đã trả một phần',
              'Chờ thu phụ phí',
              'Chờ hoàn cọc',
              'Hoàn tất',
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label>
          Tìm đơn
          <input
            type="search"
            placeholder={
              calendar ? 'Tên khách, SĐT, mã đơn hoặc trang phục' : 'Mã đơn, khách, SĐT hoặc mã món'
            }
            onChange={(e) => {
              Q(e.target.value);
              P(1);
            }}
          />
        </label>
        {!calendar && (
          <label>
            Ngày thuê
            <input
              type="date"
              onChange={(e) => {
                D(e.target.value);
                P(1);
              }}
            />
          </label>
        )}
      </div>
      {calendar ? (
        <State {...r} retry={r.reload}>
          <OrderCalendar orders={rows} open={M} status={state} />
        </State>
      ) : (
        <>
          <State {...r} retry={r.reload} empty={!rows.length}>
            <div className="table-wrap booking-list">
              <table>
                <thead>
                  <tr>
                    <th>Khách hàng</th>
                    <th>Trang phục & phụ kiện</th>
                    <th>Lịch thuê</th>
                    <th>Tiền thuê</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice((page - 1) * 20, page * 20).map((o) => {
                    const first = o.lines[0],
                      image = first?.images[0];
                    const label = state(o);
                    return (
                      <tr
                        key={o._id}
                        onClick={(event) => {
                          const selected = window.getSelection();
                          if (
                            event.detail &&
                            selected &&
                            !selected.isCollapsed &&
                            event.currentTarget.contains(selected.anchorNode)
                          )
                            return;
                          M(o._id);
                        }}
                      >
                        <td>
                          <button className="booking-name">{o.fullName}</button>
                          <small>{o.phone || 'Chưa có SĐT'}</small>
                          <small>#{o._id.slice(-8).toUpperCase()}</small>
                          {needsReview(o) && o.reviewEdit && <small>Đã lưu một phần</small>}
                        </td>
                        <td>
                          <div className="booking-piece">
                            {image ? (
                              <Thumbnail id={image} />
                            ) : (
                              <span className="missing-photo">
                                <Shirt size={19} aria-hidden />
                              </span>
                            )}
                            <div>
                              <strong>
                                {first?.name ||
                                  o.excel?.main ||
                                  (o.pricing?.makeupFee ? 'Makeup lẻ' : 'Chưa ghi trang phục')}
                              </strong>
                              <small>
                                {[first?.code, first?.size, first?.color]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                              {!!o.pricing?.makeupFee && first && <small>+ Makeup</small>}
                              {!!o.pricing?.firstWearFee && <small>+ Nước đầu</small>}
                              {o.lines.slice(1).map((p) => (
                                <small key={p._id}>
                                  + {p.name} · {p.code}
                                </small>
                              ))}
                              <Alerts o={o} />
                              {!o.prepared && o.wash && (
                                <small className="booking-note">
                                  {[o.wash && 'Giặt: ' + o.wash].filter(Boolean).join(' · ')}
                                </small>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          <span>
                            {!o.items.length && o.pricing?.makeupFee
                              ? 'Hẹn Makeup'
                              : o.region === 'LOCAL' || o.excel
                                ? 'Lấy'
                                : 'Gửi'}{' '}
                            {displayDate(o.start) || '—'}
                          </span>
                          {(o.items.length > 0 || !o.pricing?.makeupFee) && (
                            <small>Trả {displayDate(o.due) || '—'}</small>
                          )}
                          {o.items.length > 0 && o.wear && <small>Mặc {displayDate(o.wear)}</small>}
                          {o.region !== 'UNKNOWN' && o.region !== 'LOCAL' && (
                            <small>
                              {
                                { SOUTH: 'Miền Nam', CENTRAL: 'Miền Trung', NORTH: 'Miền Bắc' }[
                                  o.region
                                ]
                              }
                            </small>
                          )}
                        </td>
                        <td>
                          {(o.reviewEdit ? o.reviewEdit.bill === null : o.excel?.missingTotal)
                            ? 'Chưa rõ'
                            : cash(o.amount)}
                        </td>
                        <td>
                          <button
                            className="booking-status"
                            data-tone={
                              label === 'Quá hạn'
                                ? 'danger'
                                : o.state === 'review' || !o.prepared
                                  ? 'amber'
                                  : o.state === 'closed'
                                    ? 'muted'
                                    : o.state === 'out'
                                      ? 'mint'
                                      : 'blue'
                            }
                            aria-label={label + ' · ' + o.fullName}
                          >
                            {label}
                            <ChevronRight aria-hidden size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </State>
          <Pagination page={page} total={rows.length} setPage={P} />
        </>
      )}
      {selected && (
        <Detail
          key={selected._id}
          o={selected}
          close={() => M('')}
          reload={() => {
            M('');
            r.reload();
            toast.notify('Đã cập nhật đơn');
          }}
        />
      )}
      <Toast message={toast.message} />
    </>
  );
}
