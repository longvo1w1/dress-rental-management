import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import {
  Form,
  Field,
  Modal,
  State,
  PageTitle,
  Pagination,
  useResource,
} from '../../shared/ui/components';
import { Money, parseMoney } from '../wardrobe/Categories';
import { Payment } from '../rentals/NewOrder';
import { cash, displayDate, type Movement } from '../../../shared/rentals';
export function useLedger() {
  const auth = useAuth();
  return useResource<Movement[]>(
    auth.hasPermission('finance.view') ? '/rental-ledger' : '',
    auth.user?.activeBranch,
  );
}
export function totals(rows: Movement[], from = '', to = '9999') {
  const sum = (kind: string) =>
    rows
      .filter((x) => x.kind === kind && x.day >= from && x.day <= to)
      .reduce((n, x) => n + x.amount, 0);
  const orders = rows.filter((x) => x.kind === 'rent' && x.day >= from && x.day <= to);
  const makeup = orders.reduce((s, x) => s + (x.makeupFee ?? 0), 0);
  const firstWear = orders.reduce((s, x) => s + (x.firstWearFee ?? 0), 0);
  return {
    makeup,
    firstWear,
    rentalOnly: sum('rent') - makeup - firstWear,
    surcharge: sum('surcharge'),
    rent: sum('rent') + sum('surcharge'),
    held: sum('deposit') - sum('refund'),
    refund: sum('refund'),
    income: sum('income'),
    expense: sum('expense'),
  };
}
export default function Ledger() {
  const auth = useAuth(),
    r = useLedger(),
    [id, M] = useState(''),
    [page, P] = useState(1);
  const deposits = location.pathname === '/deposits',
    params = new URLSearchParams(location.search);
  const [from, F] = useState(params.get('day') || ''),
    [to, T] = useState(from),
    [kind, K] = useState(params.get('kind') || '');
  const rows = (r.data ?? []).filter(
    (x) =>
      (!deposits || ['deposit', 'refund'].includes(x.kind)) &&
      (!from || x.day >= from) &&
      (!to || x.day <= to) &&
      (!kind || kind === x.kind || (kind === 'revenue' && ['rent', 'surcharge'].includes(x.kind))),
  );
  const pageNo = Math.min(page, Math.max(1, Math.ceil(rows.length / 20)));
  const summary = totals(rows);
  return (
    <>
      <PageTitle
        title={deposits ? 'Tiền cọc' : 'Thu và chi'}
        description="Tiền thuê, thu khác và tiền cọc được theo dõi riêng."
      >
        {(auth.hasPermission('finance.create_expense') ||
          auth.hasPermission('finance.create_income')) && (
          <button className="primary" onClick={() => M(crypto.randomUUID())}>
            Ghi thu chi
          </button>
        )}
      </PageTitle>
      <div className="panel actions ledger-filters">
        <label>
          Từ ngày
          <input type="date" value={from} onChange={(e) => F(e.target.value)} />
        </label>
        <label>
          Đến ngày
          <input type="date" min={from} value={to} onChange={(e) => T(e.target.value)} />
        </label>
        <label>
          Loại
          <select value={kind} onChange={(e) => K(e.target.value)}>
            <option value="">Tất cả</option>
            {!deposits && (
              <>
                <option value="revenue">Thuê và phụ thu</option>
                <option value="rent">Thu đơn</option>
                <option value="surcharge">Phụ thu</option>
              </>
            )}
            <option value="deposit">Thu cọc</option>
            <option value="refund">Hoàn cọc</option>
          </select>
        </label>
        <button
          disabled={!rows.length}
          onClick={() => {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(
              new Blob(
                [
                  '\ufeffNgày,Loại,Mã đơn,Phương thức,Số tiền,Trong đó Makeup,Trong đó nước đầu\n' +
                    rows
                      .map((x) =>
                        [
                          x.day,
                          x.kind,
                          x.order ?? x.rentalId ?? '',
                          x.method,
                          x.amount,
                          x.makeupFee ?? 0,
                          x.firstWearFee ?? 0,
                        ].join(','),
                      )
                      .join('\n'),
                ],
                { type: 'text/csv' },
              ),
            );
            a.download = 'chouvie.csv';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          }}
        >
          Xuất CSV
        </button>
      </div>
      <section aria-label="Tổng hợp giao dịch" className="ledger-summary">
        {!deposits && (
          <div>
            Tổng thu đơn<strong>{cash(summary.rent)}</strong>
            <small>
              Makeup {cash(summary.makeup)} · Nước đầu {cash(summary.firstWear)}
            </small>
          </div>
        )}
        <div>
          Thu cọc<strong>{cash(summary.held + summary.refund)}</strong>
        </div>
        <div>
          Đã hoàn<strong>{cash(summary.refund)}</strong>
        </div>
        <div>
          Đang giữ toàn kỳ<strong>{cash(totals(r.data ?? []).held)}</strong>
        </div>
      </section>
      <State {...r} retry={r.reload} empty={!rows.length}>
        <div className="table-wrap ledger-list">
          <table>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Nội dung</th>
                <th>Phương thức</th>
                <th>Số tiền</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice((pageNo - 1) * 20, pageNo * 20).map((x) => (
                <tr key={x._id} data-kind={x.kind}>
                  <td>{displayDate(x.day)}</td>
                  <td>
                    {
                      {
                        rent: x.rentalId ? 'Đổi lịch' : 'Thu đơn',
                        surcharge: 'Phụ thu',
                        refund: 'Hoàn cọc',
                        deposit: 'Thu cọc',
                        income: 'Thu khác',
                        expense: 'Chi',
                      }[x.kind]
                    }{' '}
                    {x.note}{' '}
                    {(x.order || x.rentalId) &&
                      '#' + (x.order ?? x.rentalId)!.slice(-8).toUpperCase()}
                  </td>
                  <td>{x.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'}</td>
                  <td>{cash(x.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </State>
      <Pagination page={pageNo} total={rows.length} setPage={P} />
      {id && (
        <Modal title="Ghi thu chi" close={() => M('')}>
          <Form
            onSave={async (d) => {
              await api('/rental-ledger', {
                method: 'POST',
                body: { ...Object.fromEntries(d), _id: id, amount: parseMoney(d.get('amount')) },
              });
              M('');
              r.reload();
            }}
          >
            <label>
              Khoản
              <select name="kind">
                {auth.hasPermission('finance.create_income') && (
                  <option value="income">Thu khác</option>
                )}
                {auth.hasPermission('finance.create_expense') && (
                  <option value="expense">Chi</option>
                )}
              </select>
            </label>
            <Field label="Nội dung" name="note" required />
            <Money label="Số tiền" name="amount" required />
            <Payment />
          </Form>
        </Modal>
      )}
    </>
  );
}
