import { ArrowLeft, ChevronRight, Plus, Search, Shirt, ShoppingBag } from 'lucide-react';
import './categories.css';
import { MoneyInput } from '../../shared/ui/MoneyInput';
import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { Form, Modal, State, useResource } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { defaultCategories, type Category } from '../../../shared/rentals';
export function useCategories() {
  const auth = useAuth();
  const r = useResource<Category[]>('/wardrobe/categories', auth.user?.activeBranch);
  return { ...r, rows: r.data ?? defaultCategories };
}
export function CategoryManager({ close }: { close: () => void }) {
  const r = useCategories();
  const [target, pick] = useState<string | null>();
  const [query, search] = useState('');
  const [saving, lock] = useState(false);
  const fold = (v: string) =>
    v.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
  const rows = r.rows
    .filter((c) => fold(c.name).includes(fold(query.trim())))
    .sort((a, b) => Number(b.main) - Number(a.main) || a.name.localeCompare(b.name, 'vi'));
  const current = target === undefined ? rows[0] : r.rows.find((c) => c._id === target);
  return (
    <Modal
      className="cv-categories"
      title="Danh mục sản phẩm"
      close={() => {
        if (!saving) close();
      }}
    >
      <State {...r} retry={r.reload}>
        <div className="cat-layout" data-detail={target !== undefined}>
          <section className="cat-list" aria-label="Danh sách danh mục">
            <div className="cat-tools">
              <label>
                <Search size={16} aria-hidden />
                <input
                  type="search"
                  aria-label="Tìm danh mục"
                  placeholder="Tìm danh mục"
                  value={query}
                  disabled={saving}
                  onChange={(e) => {
                    search(e.target.value);
                    pick(undefined);
                  }}
                />
              </label>
              <button disabled={saving} className="cat-add" onClick={() => pick(null)}>
                <Plus size={16} />
                Thêm mới
              </button>
            </div>
            <div className="cat-scroll">
              {[true, false].map((main) => {
                const group = rows.filter((c) => c.main === main);
                const Icon = main ? Shirt : ShoppingBag;
                return (
                  group.length > 0 && (
                    <section key={String(main)}>
                      <h3>
                        <Icon size={16} />
                        {main ? 'Trang phục chính' : 'Phụ kiện'} <span>{group.length}</span>
                      </h3>
                      {group.map((c) => (
                        <button
                          className="cat-row"
                          key={c._id}
                          disabled={saving}
                          aria-pressed={current?._id === c._id}
                          onClick={() => pick(c._id)}
                        >
                          <span>{c.name}</span>
                          {!c.active && <small>Ngừng dùng</small>}
                          <ChevronRight size={16} />
                        </button>
                      ))}
                    </section>
                  )
                );
              })}
              {!rows.length && (
                <p role="status">{query ? 'Không tìm thấy danh mục.' : 'Chưa có danh mục.'}</p>
              )}
            </div>
          </section>
          <section className="cat-editor">
            <button className="cat-back" disabled={saving} onClick={() => pick(undefined)}>
              <ArrowLeft size={16} />
              Danh sách
            </button>
            <h3>{current ? 'Chỉnh sửa danh mục' : 'Tạo danh mục mới'}</h3>
            <Form
              key={current?._id ?? (target === null ? 'new' : 'search-' + query)}
              submit={current ? 'Lưu thay đổi' : 'Tạo danh mục'}
              onSave={async (d) => {
                lock(true);
                try {
                  await api('/wardrobe/categories', {
                    method: 'POST',
                    body: {
                      _id: current?._id,
                      name: d.get('name'),
                      main: d.get('group') === 'main',
                      active: d.has('active'),
                    },
                  });
                  close();
                } finally {
                  lock(false);
                }
              }}
            >
              <label>
                Tên danh mục
                <input
                  name="name"
                  required
                  maxLength={70}
                  pattern=".*\S.*"
                  defaultValue={current?.name ?? query.trim()}
                  placeholder="Ví dụ: Áo dài"
                />
              </label>
              <fieldset className="cat-groups">
                <legend>Nhóm sản phẩm</legend>
                <label>
                  <input
                    type="radio"
                    name="group"
                    value="main"
                    defaultChecked={current?.main ?? false}
                  />
                  <Shirt size={19} />
                  Trang phục chính
                </label>
                <label>
                  <input type="radio" name="group" value="extra" defaultChecked={!current?.main} />
                  <ShoppingBag size={19} />
                  Phụ kiện
                </label>
              </fieldset>
              <label className="cat-status">
                <span>
                  Đang sử dụng<small>Cho phép chọn khi thêm sản phẩm mới.</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  name="active"
                  defaultChecked={current?.active ?? true}
                />
              </label>
            </Form>
          </section>
        </div>
      </State>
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
