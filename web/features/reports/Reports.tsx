import { useAuth } from '../../app/providers/AuthProvider';
import '../finance/financial-intelligence.css';
import { useState } from 'react';
import { PageTitle, State } from '../../shared/ui/components';
import { cash } from '../../../shared/rentals';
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
  const s = totals(r.data ?? [], range.from, range.to || '9999');
  return (
    <div className="finance-command financial-intelligence">
      <PageTitle title="Báo cáo cửa hàng" description="Theo dõi doanh thu và dòng tiền theo kỳ." />{' '}
      <div className="finance-filters panel">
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
        <button onClick={r.reload}>Làm mới</button>
      </div>
      <State {...r} retry={r.reload} empty={!r.data}>
        <div className="finance-kpis">
          {Object.entries({
            'Doanh thu thuê': s.rent,
            'Thu khác': s.income,
            Chi: s.expense,
            'Hoàn cọc': s.refund,
            'Biến động cọc': s.held,
          }).map(([k, v]) => (
            <article key={k} className="finance-kpi">
              <span>{k}</span>
              <strong>{cash(v)}</strong>
            </article>
          ))}
        </div>
      </State>
    </div>
  );
}
