import { useAuth } from '../../app/providers/AuthProvider';
import '../finance/financial-intelligence.css';
import { useState } from 'react';
import { PageTitle, State, useResource } from '../../shared/ui/components';
import { settlement } from '../../../shared/pricing/settlement';
import { cash, today, type Product, type Rental } from '../../../shared/rentals';
import { useLedger, totals } from '../finance/Ledger';
const localDate = (date: Date) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
function presetRange(preset: string) {
  const end = localDate(new Date());
  const start = new Date(`${end}T12:00:00+07:00`);
  if (preset === 'week') start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (preset === 'month') start.setDate(1);
  if (preset === 'quarter') {
    start.setMonth(Math.floor(start.getMonth() / 3) * 3);
    start.setDate(1);
  }
  if (preset === 'year') {
    start.setMonth(0);
    start.setDate(1);
  }
  return { from: localDate(start), to: end };
}
export default function Reports() {
  const auth = useAuth(),
    branchId = auth.user?.activeBranch ?? '',
    r = useLedger();
  const [range, setRange] = useState(presetRange('month'));
  const [preset, setPreset] = useState('month');
  const allowed = auth.hasPermission('rentals.view');
  const inventory = useResource<Product[]>(allowed ? '/wardrobe' : '', branchId);
  const orders = useResource<Rental[]>(allowed ? '/rentals' : '', branchId);
  const [popular, rank] = useState(true);
  const from = range.from || presetRange('month').from,
    to = range.to || today();
  const dayNumber = (d: string) => Math.floor(Date.parse(d) / 86400000);
  const days = dayNumber(to) - dayNumber(from) + 1;
  const paid = new Set(
    r.data?.filter((x) => x.kind === 'rent' && x.day >= from && x.day <= to).map((x) => x.order),
  );
  const changes = (r.data ?? []).filter(x=>x.kind==='rent' && x.rentalId && x.adjustments);
  const priced = (orders.data ?? [])
    .filter((o) => paid.has(o._id) && o.pricing)
    .map((o) => o.pricing!);
  const charges = (r.data ?? [])
    .filter((x) => x.day >= from && x.day <= to)
    .flatMap((x) => x.fees ?? []);
  const fees = (...kinds: string[]) =>
    charges.filter((x) => kinds.includes(x.kind)).reduce((n, x) => n + x.amount, 0);
  const sorted = (orders.data ?? [])
    .filter((o) => o.state !== 'review' && o.start && o.due)
    .sort((a, b) => a.start.localeCompare(b.start));
  const items = (inventory.data ?? [])
    .map((p) => {
      let pending = false,
        amount = 0,
        count = 0,
        used = 0,
        last = -Infinity;
      for (const o of sorted) {
        if (!o.items.includes(p._id)) continue;
        if (paid.has(o._id)) {
          count++;
          const line = o.pricing?.lines.find((x) => x.id === p._id);
          if(line?.net!==undefined)amount+=line.net;else if (line?.comboId || o.pricing?.discountTotal) pending = true;
          else amount += line?.price ?? o.lines.find((x) => x._id === p._id)?.price ?? 0;
        }
        for(const x of changes){
          if(x.rentalId!==o._id)continue;
          const delta=x.adjustments?.find(a=>a.item===p._id)?.amount??0;
          if(paid.has(o._id))amount-=delta;
          if(x.day>=from&&x.day<=to)amount+=delta;
        }
        const end = Math.min(dayNumber(o.due), dayNumber(to));
        used += Math.max(0, end - Math.max(dayNumber(o.start), dayNumber(from), last + 1) + 1);
        last = Math.max(last, end);
      }
      return {
        ...p,
        count,
        pending,
        amount,
        percent: days > 0 ? Math.round((used * 100) / days) : 0,
      };
    })
    .sort((a, b) => (popular ? -1 : 1) * (a.count - b.count));
  const s = totals(r.data ?? [], from, to);
  return (
    <div className="finance-command financial-intelligence">
      <PageTitle title="Báo cáo cửa hàng" description="Theo dõi doanh thu và dòng tiền theo kỳ." />{' '}
      <div className="finance-filters panel">
        {r.data && (
          <button
            disabled={days <= 0}
            onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(
                new Blob(
                  [
                    '\ufeffTừ ngày,Đến ngày,Tiền thuê,Makeup,Nước đầu,Phụ phí,Thu khác,Chi,Cọc đã thu,Cọc đã hoàn\n' +
                      [from, to, s.rentalOnly,s.makeup,s.firstWear,s.surcharge, s.income, s.expense, s.held + s.refund, s.refund].join(
                        ',',
                      ),
                  ],
                  { type: 'text/csv' },
                ),
              );
              a.download = 'chouvie-' + from + '-' + to + '.csv';
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Xuất báo cáo
          </button>
        )}
        <label>
          Kỳ báo cáo
          <select
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value);
              if (e.target.value !== 'custom') setRange(presetRange(e.target.value));
            }}
          >
            {[
              ['today', 'Hôm nay'],
              ['week', 'Tuần này'],
              ['month', 'Tháng này'],
              ['quarter', 'Quý này'],
              ['year', 'Năm nay'],
              ['custom', 'Tùy chỉnh'],
            ].map(([id, label]) => (
              <option value={id} key={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Từ ngày
          <input
            type="date"
            value={range.from}
            onChange={(e) => {
              setPreset('custom');
              setRange((old) => ({ ...old, from: e.target.value }));
            }}
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            value={range.to}
            onChange={(e) => {
              setPreset('custom');
              setRange((old) => ({ ...old, to: e.target.value }));
            }}
          />
        </label>
        <label>
          Chi nhánh
          <select value={branchId} onChange={(e) => void auth.selectBranch(e.target.value)}>
            {auth.user?.branches.map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            r.reload();
            inventory.reload();
            orders.reload();
          }}
        >
          Làm mới
        </button>
      </div>
      <State {...r} retry={r.reload} empty={!r.data}>
        <div className="finance-kpis">
          {Object.entries({
            'Doanh thu thuê': s.rentalOnly,
            'Doanh thu Makeup': s.makeup,
            'Phụ thu nước đầu': s.firstWear,
            'Phụ phí đã thu': s.surcharge,
            ...(allowed
              ? {
                  'Trước giảm giá · đơn mới': priced.reduce(
                    (n, p) =>
                      n +
                      p.rentalSubtotal +
                      p.lines.reduce((a, x) => a + x.shortDiscount, 0) +
                      p.combos.reduce((a, c) => a + c.saving, 0),
                    0,
                  ),
                  'Tiết kiệm combo': priced
                    .flatMap((p) => p.combos)
                    .reduce((n, c) => n + c.saving, 0),
                  'Trước coupon / ưu đãi váy': priced.reduce((n, p) => n + p.rentalSubtotal, 0),
                  'Giảm thuê ngắn ngày': priced
                    .flatMap((p) => p.lines)
                    .reduce((n, x) => n + x.shortDiscount, 0),
                  'Giá trị combo': priced.flatMap((p) => p.combos).reduce((n, c) => n + c.total, 0),
                  'Giảm nhiều váy': priced.reduce(
                    (n, p) => n + (p.promotionDiscount??(p.choice === 'TRIPLE' ? p.discountTotal : 0)),
                    0,
                  ),
                  'Giảm coupon': priced.reduce((n, p) => n + (p.couponDiscount??(p.coupon ? p.discountTotal : 0)), 0),
                  'Công nợ hiện tại': (orders.data ?? [])
                    .filter((o) => o.pricing)
                    .reduce((n, o) => n + settlement(o).balance, 0),
                }
              : {}),
            'Thu giao sớm': fees('EARLY_PICKUP_FEE'),
            'Thu trễ váy': fees('LATE_RETURN_FEE'),
            'Thu trễ phụ kiện': fees('ACCESSORY_LATE_FEE', 'JEWELRY_LATE_FEE'),
            'Thu khác': s.income,
            Chi: s.expense,
            'Hoàn cọc': s.refund,
            'Biến động cọc': s.held,
            'Cọc đang giữ hiện tại': totals(r.data ?? []).held,
            'Thu trừ chi, không gồm cọc': s.rent + s.income - s.expense,
          }).map(([k, v]) => (
            <article key={k} className="finance-kpi">
              <span>{k}</span>
              <strong>{cash(v)}</strong>
            </article>
          ))}
        </div>
        {allowed && (
          <section className="panel">
            <div className="report-heading">
              <h2>Hiệu quả từng sản phẩm</h2>
              <button onClick={() => rank(!popular)}>
                {popular ? 'Xem ít thuê trước' : 'Xem thuê nhiều trước'}
              </button>
            </div>
            <p>
              Doanh thu theo ngày thu tiền. Tỷ lệ đặt là số ngày có lịch trên tổng ngày trong kỳ,
              bao gồm đơn đã trả. Đơn mới phân bổ theo tỷ lệ giá thuê từng món. Phụ thu báo cáo riêng theo ngày thu.</p>
            {days > 0 ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Sản phẩm</th>
                      <th>Lượt</th>
                      <th>Doanh thu</th>
                      <th>Tỷ lệ đặt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((p) => (
                      <tr key={p._id}>
                        <td>
                          {p.code} · {p.name}
                        </td>
                        <td>{p.count}</td>
                        <td>{p.pending ? 'Chờ phân bổ' : cash(p.amount)}</td>
                        <td>{p.percent}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>Kiểm tra kỳ báo cáo.</p>
            )}
          </section>
        )}
      </State>
    </div>
  );
}
