import { MoneyInput } from '../../shared/ui/MoneyInput';
import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { Form, Field, Modal, State, useResource } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { defaultCategories, type Category } from '../../../shared/rentals';
export function useCategories() {
  const auth = useAuth();
  const r = useResource<Category[]>('/wardrobe/categories', auth.user?.activeBranch);
  return { ...r, rows: r.data ?? defaultCategories };
}
export function CategoryManager({ close }: { close: () => void }) {
  const r = useCategories();
  const [current, pick] = useState<Category>();
  return (
    <Modal title="Danh mục sản phẩm" close={close}>
      <State {...r} retry={r.reload}>
        <div className="actions">
          {r.rows.map((c) => (
            <button key={c._id} onClick={() => pick(c)}>
              {c.name}
              {!c.active ? ' · Ngừng dùng' : ''}
            </button>
          ))}
        </div>
      </State>
      <button onClick={() => pick(undefined)}>+ Danh mục mới</button>
      <Form
        key={current?._id ?? 'new'}
        submit={current ? 'Cập nhật' : 'Tạo danh mục'}
        onSave={async (d) => {
          await api('/wardrobe/categories', {
            method: 'POST',
            body: {
              _id: current?._id,
              name: d.get('name'),
              main: d.get('group') === 'main',
              active: !d.has('off'),
            },
          });
          close();
        }}
      >
        <Field name="name" label="Tên danh mục" value={current?.name} required />
        <label>
          Nhóm
          <select name="group" defaultValue={current?.main ? 'main' : 'extra'}>
            <option value="extra">Phụ kiện</option>
            <option value="main">Trang phục chính</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" name="off" defaultChecked={current?.active === false} />
          Ngừng dùng cho sản phẩm mới
        </label>
      </Form>
    </Modal>
  );
}
export { parseMoney } from '../../shared/ui/MoneyInput';
export function Money({
  name,
  label,
  value,
  required = false,
}: {
  name: string;
  label: string;
  value?: number;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <MoneyInput name={name} required={required} defaultValue={value} />
    </label>
  );
}
