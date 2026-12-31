import { type Rental, needsAlteration, cash, displayDate } from '../../../shared/rentals';
const labels: Record<string, string> = {
  RESERVE: 'Tạo và chốt đơn',
  RENT: 'Thu tiền thuê',
  DEPOSIT: 'Nhận cọc',
  PREPARE: 'Cập nhật chuẩn bị',
  HANDOVER: 'Giao trang phục',
  IDENTITY: 'Kiểm tra đủ hai mặt CCCD',
  INSPECT: 'Nhận lại trang phục',
  RESOLVE: 'Xử lý hư hỏng',
  REFUND: 'Hoàn cọc',
  EXCEL_REVIEW: 'Đối soát Excel',
  RESCHEDULE: 'Đổi lịch',
  SURCHARGE_PAYMENT: 'Thu phụ phí',
  RECONCILE: 'Duyệt phí',
};
export function Alerts({ o }: { o: Rental }) {
  return (
    <>
      {needsAlteration(o) && (
        <strong
          style={{
            display: 'block',
            color: '#ae2334',
            background: '#fff1f2',
            borderRadius: 6,
            padding: 4,
          }}
        >
          ✂ Cần sửa · {o.alteration.slice(0, 60)} · {displayDate(o.alterBy || o.start)}{' '}
          {o.alterOwner}
        </strong>
      )}
      {o.evening && (
        <small>
          Lấy sớm từ {o.pricing?.policy.eveningTime} · {displayDate(o.start)}
        </small>
      )}
    </>
  );
}
export function Activity({ o }: { o: Rental }) {
  const unknown = 'Chưa có dữ liệu';
  return (
    <section>
      <Alerts o={o} />
      <p>
        Tạo bởi {o.pricing?.confirmedBy || unknown} · Giao bởi {o.deliveredBy || unknown} · Nhận bởi{' '}
        {o.receivedBy || unknown}
      </p>
      <details>
        <summary>Lịch sử hoạt động</summary>
        {!o.activity?.length && <p>{unknown}</p>}
        {o.activity?.map((a, i) => {
          const amount =
            a.action === 'RENT'
              ? a.after.amount
              : a.action === 'DEPOSIT' || a.action === 'REFUND'
                ? a.after.deposit
                : a.action === 'SURCHARGE_PAYMENT'
                  ? Number(a.after.feePaid) - Number(a.before?.feePaid ?? 0)
                  : undefined;
          return (
            <p key={i}>
              <small>
                {new Date(a.at).toLocaleString('vi-VN', {
                  timeZone: 'Asia/Ho_Chi_Minh',
                  hour12: false,
                })}
              </small>
              <br />
              <b>{a.by}</b> · {labels[a.action] ?? a.action}{' '}
              {typeof amount === 'number' && cash(amount)} {a.reason}
            </p>
          );
        })}
      </details>
    </section>
  );
}
