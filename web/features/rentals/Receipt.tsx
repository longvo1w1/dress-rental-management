import { Alerts } from './Activity';
import { MoneyInput, parseMoney } from '../../shared/ui/MoneyInput';
import { createPortal } from 'react-dom';
import { cash, displayDate, type Rental } from '../../../shared/rentals';
import { dateAt } from '../../../shared/pricing/duration';
import { settlement } from '../../../shared/pricing/settlement';
import { useState } from 'react';
import { api } from '../../infrastructure/api';
import { Form } from '../../shared/ui/components';
import { Payment } from './NewOrder';
export function Receipt({
  o,
  collect,
  reload,
}: {
  o: Rental;
  collect: boolean;
  reload: () => void;
}) {
  const [id, setId] = useState(() => crypto.randomUUID());
  const price = o.pricing;
  if (!price) return null;
  const s = settlement(o);
  const code = (k: string) => o.lines.find((x) => x._id === k)?.code;
  const receipt = (
    <article className="receipt">
      <h3>RENT BY CHOUVIE</h3>
      <p>
        #{o._id.slice(-8).toUpperCase()} · {displayDate(dateAt(price.confirmedAt))} · {price.days}{' '}
        ngày
      </p>
      <strong>
        {o.fullName} · {o.phone}
      </strong>
      <p>
        {!o.items.length && price.makeupFee ? (
          'Hẹn Makeup ' + displayDate(o.wear)
        ) : (
          <>
            <Alerts o={o} />
            Nhận {displayDate(o.receive ?? o.start)} · Mặc {displayDate(o.wear)} · Hẹn trả{' '}
            {displayDate(o.due)}
          </>
        )}
      </p>
      {o.deliveredAt && <p>Đã giao {displayDate(dateAt(o.deliveredAt))}</p>}
      {price.lines.map((x) => {
        const p = o.lines.find((i) => i._id === x.id)!,
          t = o.tracking?.[x.id];
        return (
          <section key={x.id}>
            <strong>
              {p.name} · {p.code} {p.size} {p.color}
            </strong>
            <div>
              Niêm yết {cash(x.list)} {x.shortDiscount > 0 && ' · Giảm ' + cash(x.shortDiscount)} ·{' '}
              {x.comboId
                ? 'Theo combo'
                : x.mode === 'BORROWED_WITH_DRESS'
                  ? 'Mượn miễn phí'
                  : cash(x.price!)}
            </div>
            {t && (
              <div>
                {t.actualReturnAt ? 'Trả ' + displayDate(dateAt(t.actualReturnAt)) : 'Đang thuê'} ·
                Lấy sớm {cash(t.earlyFee)} · Trễ {t.actualLateDays} ngày, miễn {t.waivedLateDays} ·{' '}
                {t.pending?.length ? 'Chờ đối soát' : cash(t.lateFee)}
              </div>
            )}
          </section>
        );
      })}
      {price.extraDays > 0 && (
        <p>
          Thuê thêm {price.extraDays} ngày · {cash(price.extraFee)}
        </p>
      )}
      {o.shippingFee != null && (
        <p>
          Vận chuyển riêng · {o.carrier} {o.trackingCode} · {cash(o.shippingFee)}
        </p>
      )}
      {price.combos.map((c) => (
        <p key={c.id}>
          {c.items.map(code).join(' + ')} · {cash(c.total)} · Tiết kiệm {cash(c.saving)}
        </p>
      ))}
      <p>
        Tạm tính {cash(price.rentalSubtotal)} ·{' '}
        {price.coupon?.code ?? (price.choice === 'TRIPLE' ? 'Ưu đãi nhiều váy' : 'Giảm giá')}{' '}
        {price.discountTotal ? '−' : ''}
        {cash(price.discountTotal)}
      </p>
      {o.pendingFees?.length ? <b>Chờ đối soát phụ thu · Số liệu tạm tính</b> : null}
      {Object.entries({
        'Tiền thuê': price.netRentalTotal ?? o.amount,
        ...(price.makeupFee ? { Makeup: price.makeupFee } : {}),
        ...Object.fromEntries(
          (price.firstWear ?? []).map((x, i) => [
            'Nước đầu ' + (i + 1) + ' · ' + code(x.item),
            x.amount,
          ]),
        ),
        'Phụ thu': s.surchargeTotal,
        'Tổng tiền': s.finalRentalTotal,
        'Đã thu': s.paid,
        'Còn lại': s.balance,
        'Cọc đã thu': s.held + s.refunded,
        'Cọc đang giữ': s.held,
        'Đã hoàn cọc': s.refunded,
      }).map(([key, value]) => (
        <div className="price-row" key={key}>
          {key}
          <strong>{cash(value)}</strong>
        </div>
      ))}
    </article>
  );
  return (
    <>
      <details className="print-preview">
        <summary>Xem phiếu thuê và quyết toán</summary>
        {receipt}
        {createPortal(<div className="chouvie-print">{receipt}</div>, document.body)}
        <button type="button" onClick={() => window.print()}>
          In / Lưu PDF
        </button>
      </details>
      {o.pendingFees?.map((x) => (
        <p role="alert" key={x}>
          {x}
        </p>
      ))}
      {s.balance > 0 && (
        <section className="price-box">
          <strong>Còn phải thu {cash(s.balance)}</strong>
          {collect && (
            <Form
              key={s.balance}
              submit="Xác nhận thu phụ phí"
              onSave={async (d) => {
                await api('/rentals/' + o._id + '/payments', {
                  method: 'POST',
                  body: {
                    method: d.get('method'),
                    amount: parseMoney(d.get('amount')),
                    balance: s.balance,
                    paymentId: id,
                  },
                });
                setId(crypto.randomUUID());
                reload();
              }}
            >
              <label>
                Thu đợt này (đ)
                <MoneyInput
                  min={1}
                  max={s.balance}
                  required
                  name="amount"
                  defaultValue={s.balance}
                />
              </label>
              <Payment />
            </Form>
          )}
        </section>
      )}
    </>
  );
}
