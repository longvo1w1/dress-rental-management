import { useState, useEffect } from 'react';
import { api } from '../../infrastructure/api';
import { type Rental, cash, displayDate } from '../../../shared/rentals';
import type { Price } from '../../../shared/pricing/engine';
import { settlement, type EventQuote } from '../../../shared/pricing/settlement';
import { useAuth } from '../../app/providers/AuthProvider';
export type Offer = Price & { token: string; rule: { identity: boolean; deposit: number } | null };
export function useQuote<T>(path: string, body: unknown) {
  const branch = useAuth().user?.activeBranch;
  const [revision, reload] = useState(0);
  const key = JSON.stringify([branch, path, body, revision]);
  const [result, set] = useState<{ key: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<T>(path, { method: 'POST', body: JSON.parse(key)[2], signal: controller.signal })
        .then((data) => {
          if (!controller.signal.aborted) set({ key, data });
        })
        .catch((e) => {
          if (!controller.signal.aborted) set({ key, error: e.message });
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, path]);
  return { ...(result?.key === key ? result : {}), refresh: () => reload((n) => n + 1) };
}
export function Breakdown({ q, o }: { q: Offer; o: Rental['lines'] }) {
  return (
    <section className="price-box" aria-live="polite">
      <small>
        Chính sách {q.policy.version} · {q.days} ngày
      </small>
      {q.lines.map((x) => (
        <div key={x.id} className="price-row">
          <span>
            {o.find((i) => i._id === x.id)?.code}
            {x.shortDiscount > 0 && (
              <small>
                Niêm yết {cash(x.list)} · {q.days} ngày · −{cash(x.shortDiscount)}
              </small>
            )}
          </span>
          <strong>
            {x.comboId
              ? 'Trong combo'
              : x.price === null
                ? 'Chờ duyệt'
                : x.mode === 'BORROWED_WITH_DRESS'
                  ? 'Mượn miễn phí'
                  : cash(x.price)}
          </strong>
        </div>
      ))}
      {q.combos.map((c) => (
        <div key={c.id} className="price-row">
          <span>
            {c.items.map((id) => o.find((i) => i._id === id)?.code).join(' + ')}
            <small>Tiết kiệm {cash(c.saving)}</small>
          </span>
          <strong>{cash(c.total)}</strong>
        </div>
      ))}
      {q.issues.map((x) => (
        <p key={x} role="alert">
          {x}
        </p>
      ))}
      <div className="price-row">
        Tạm tính<strong>{cash(q.rentalSubtotal)}</strong>
      </div>
      {q.discountBasis != null &&
        q.discountBasis !== q.dressRentalTotal &&
        q.tripleDressDiscountEligible && (
          <small>Ưu đãi gửi tỉnh tính trên niêm yết {cash(q.discountBasis)}</small>
        )}
      {q.extraDays > 0 && (
        <div className="price-row">
          Thuê thêm {q.extraDays} ngày<strong>{cash(q.extraFee)}</strong>
        </div>
      )}
      {!q.issues.length && (
        <>
          <div className="price-row">
            Giảm giá
            <strong>
              {q.discountTotal > 0 ? '−' : ''}
              {cash(q.discountTotal)}
            </strong>
          </div>
          <div className="price-row">
            Tiền thuê<strong>{cash(q.netRentalTotal)}</strong>
          </div>
          {!!q.makeupFee && (
            <div className="price-row">
              Makeup<strong>{cash(q.makeupFee)}</strong>
            </div>
          )}
          {q.firstWear?.map((x) => (
            <div key={x.item} className="price-row">
              Nước đầu · {o.find((p) => p._id === x.item)?.code}
              <strong>{cash(x.amount)}</strong>
            </div>
          ))}
          {!!(q.makeupFee || q.firstWearFee) && (
            <div className="price-row">
              Tổng cần thu<strong>{cash(q.total)}</strong>
            </div>
          )}
        </>
      )}
      {q.dressLateFeeWaiverEligible && (
        <small>
          Miễn trả trễ đến ngày thứ {q.policy.waiverDays} theo chính sách {q.policy.version}.
        </small>
      )}
    </section>
  );
}
export function EventPanel({ o, q, out }: { o: Rental; q: EventQuote; out: boolean }) {
  const policy = o.pricing!.policy;
  const s = settlement(o);
  return (
    <section className="price-box">
      <strong>
        {out ? 'Nhận trả' : 'Giao thực tế'} · {displayDate(q.day)}
      </strong>
      {q.freeReturnThrough && <p>Miễn trả trễ váy đến hết {displayDate(q.freeReturnThrough)}.</p>}
      <small>
        Chính sách {policy.version} · Hẹn trả {displayDate(o.due)} · Giữ cọc {cash(s.held)}
      </small>
      {!out && o.evening && q.lines.some((x) => x.earlyDays > 0) && (
        <p role="alert">Chưa đến giờ miễn phí {policy.eveningTime}. Kiểm tra phụ thu lấy sớm.</p>
      )}
      {q.lines.map((x) => (
        <div className="price-row" key={x.id}>
          <span>
            {o.lines.find((l) => l._id === x.id)?.code}
            <small>
              {out
                ? 'Trễ ' +
                  x.actualLateDays +
                  ' · Miễn ' +
                  x.waivedLateDays +
                  ' · Tính phí ' +
                  x.chargeableLateDays +
                  ' ngày'
                : 'Sớm ' + x.earlyDays + ' ngày'}
            </small>
          </span>
          <strong>{x.pending?.length ? 'Chờ duyệt' : cash(x.earlyFee + x.lateFee)}</strong>
        </div>
      ))}
      {policy.id && (
        <small>
          Váy ·{' '}
          {(out ? policy.late : policy.early).bands
            .map((b) => cash(b.rate) + '/ngày từ ngày ' + b.from)
            .join(' · ')}
        </small>
      )}
      {q.issues.map((x) => (
        <p role="alert" key={x}>
          {x}
        </p>
      ))}
      {q.conflicts.length > 0 && (
        <p role="alert">Kiểm tra đơn tiếp theo #{q.conflicts.join(', #')}</p>
      )}
      {q.amount !== null && (
        <>
          <div className="price-row">
            Phụ thu lần này<strong>{cash(q.amount)}</strong>
          </div>
          {out && (
            <>
              <div className="price-row">
                Đã thanh toán<strong>{cash(s.paid)}</strong>
              </div>
              <div className="price-row">
                Còn thu sau nhận trả<strong>{cash(s.balance + q.amount)}</strong>
              </div>
              <div className="price-row">
                Cọc giữ riêng<strong>{cash(s.held)}</strong>
              </div>
            </>
          )}
          {!out && (
            <div className="price-row">
              Thu hôm nay gồm cọc
              <strong>{cash((o.depositReceipt ? 0 : o.deposit) + q.amount)}</strong>
            </div>
          )}
        </>
      )}
    </section>
  );
}
