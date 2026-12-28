import { MoneyInput, parseMoney } from '../../shared/ui/MoneyInput';
import { useState } from 'react';
import { api } from '../../infrastructure/api';
import { Form, Modal, useResource } from '../../shared/ui/components';
import { useAuth } from '../../app/providers/AuthProvider';
import type { Coupon } from '../../../shared/pricing/types';
type Row = Coupon & { orders: string[] };
export function Coupons() {
  const [generation, reset] = useState(0),
    [open, toggle] = useState(false),
    [row, edit] = useState<Row>();
  const list = useResource<Row[]>(open ? '/coupons' : '', useAuth().user?.activeBranch);
  return (
    <>
      <button onClick={() => toggle(true)}>Mã giảm giá</button>
      {open && (
        <Modal
          className="cv-drawer"
          title="Mã giảm giá"
          close={() => {
            toggle(false);
            edit(undefined);
          }}
        >
          {list.error && <p role="alert">{list.error}</p>}
          {list.data?.map((x) => (
            <section className="price-box" key={x._id}>
              <div className="price-row">
                <b>
                  {x.code} · {x.name}
                </b>
                <button type="button" onClick={() => edit(x)}>
                  Chỉnh sửa
                </button>
              </div>
              <small>
                {x.active ? 'Đang bật' : 'Tạm ngừng'} · {x.uses} lần dùng · {x.createdBy} ·{' '}
                {new Date(x.createdAt).toLocaleDateString('vi-VN')}
              </small>
              {x.orders.map((id) => (
                <a key={id} href={'/orders?id=' + id}>
                  {' '}
                  #{id.slice(-8)}{' '}
                </a>
              ))}
            </section>
          ))}
          <h3>{row ? 'Chỉnh sửa ' + row.code : 'Tạo mã'}</h3>
          {row && <button onClick={() => edit(undefined)}>Tạo mã khác</button>}
          <Form
            key={row?._id ?? generation}
            submit="Lưu mã"
            onSave={async (d) => {
              await api('/coupons' + (row ? '/' + row._id : ''), {
                method: row ? 'PATCH' : 'POST',
                body: {
                  ...Object.fromEntries(d),
                  revision: row?.revision,
                  value: parseMoney(d.get('value')),
                  active: d.has('active'),
                  from: d.get('from') || undefined,
                  to: d.get('to') || undefined,
                },
              });
              edit(undefined);
              reset((x) => x + 1);
              list.reload();
            }}
          >
            <div className="form-grid">
              <label>
                Mã
                <input
                  name="code"
                  required
                  pattern={'[a-zA-Z0-9_\\-]{1,40}'}
                  defaultValue={row?.code}
                />
              </label>
              <label>
                Tên chương trình
                <input name="name" required defaultValue={row?.name} />
              </label>
              <CouponValue row={row} />
              <label>
                Từ ngày
                <input type="date" name="from" defaultValue={row?.from} />
              </label>
              <label>
                Đến ngày
                <input type="date" name="to" defaultValue={row?.to} />
              </label>
              <label>
                Ghi chú
                <input name="note" defaultValue={row?.note} />
              </label>
              <label>
                <input name="active" type="checkbox" defaultChecked={row?.active ?? true} /> Kích
                hoạt
              </label>
            </div>
          </Form>
        </Modal>
      )}
    </>
  );
}

function CouponValue({ row }: { row?: Row }) {
  const [kind, change] = useState<string>(row?.type ?? 'FIXED_AMOUNT');
  return (
    <>
      <label>
        Loại
        <select name="type" value={kind} onChange={(e) => change(e.target.value)}>
          <option value="FIXED_AMOUNT">Số tiền (đ)</option>
          <option value="PERCENTAGE">Phần trăm</option>
        </select>
      </label>
      <label>
        Giá trị
        {kind === 'FIXED_AMOUNT' ? (
          <MoneyInput
            min={1}
            required
            name="value"
            defaultValue={row?.type === kind ? row.value : undefined}
          />
        ) : (
          <input
            type="number"
            min={1}
            max={100}
            required
            name="value"
            defaultValue={row?.type === kind ? row.value : undefined}
          />
        )}
      </label>
    </>
  );
}
