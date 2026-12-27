import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import {
  Modal,
  PageTitle,
  Pagination,
  State,
  Toast,
  useResource,
  useToast,
} from '../../shared/ui/components';
import {
  cash,
  conditions,
  categories,
  matchesProduct,
  type Product,
} from '../../../shared/rentals';
import { Thumbnail } from './Images';
import './wardrobe.css';
import { ProductEditor } from './ProductEditor';
export default function Wardrobe() {
  const auth = useAuth(),
    edit = auth.hasPermission('rentals.catalog'),
    [search, Q] = useState(''),
    [category, setCategory] = useState(''),
    [size, setSize] = useState(''),
    [condition, setCondition] = useState(''),
    [day, D] = useState(''),
    [missingOnly, setMissingOnly] = useState(false),
    [page, P] = useState(1),
    [modal, M] = useState(''),
    [editing, setEditing] = useState(false),
    [busy, lock] = useState(false),
    [focus, show] = useState(''),
    toast = useToast();
  function close() {
    if (!busy) {
      M('');
      setEditing(false);
      show('');
      r.reload();
    }
  }
  const r = useResource<Product[]>(
    '/wardrobe' + (day ? '?start=' + day + '&due=' + day : ''),
    auth.user?.activeBranch,
  );
  const rows =
      r.data?.filter(
        (p) =>
          (!missingOnly || !p.images.length) &&
          matchesProduct(p, search, category, size) &&
          (!condition || p.condition === condition),
      ) ?? [],
    currentPage = Math.min(page, Math.max(1, Math.ceil(rows.length / 20))),
    selected = r.data?.find((p) => p._id === modal);
  async function update(path: string, method: string, body?: unknown) {
    try {
      await api(path, { method, body });
      r.reload();
      toast.notify('Đã lưu');
    } catch (e) {
      toast.notify((e as Error).message);
    }
  }
  return (
    <>
      <PageTitle
        title="Kho trang phục"
        description="Kiểm tra lịch trống, hình ảnh và tình trạng từng món."
      >
        {edit && (
          <button
            className="primary"
            onClick={() => {
              setEditing(false);
              M('new');
            }}
          >
            Thêm sản phẩm
          </button>
        )}
      </PageTitle>
      <section className="panel form-grid">
        <label>
          Tìm sản phẩm
          <input
            type="search"
            value={search}
            placeholder="Mã, tên, màu hoặc size"
            onChange={(e) => {
              Q(e.target.value);
              P(1);
            }}
          />
        </label>
        <label>
          Loại sản phẩm
          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              P(1);
            }}
          >
            <option value="">Tất cả</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Size
          <input
            placeholder="Ví dụ M, XL, 38"
            value={size}
            onChange={(e) => {
              setSize(e.target.value);
              P(1);
            }}
          />
        </label>
        <label>
          Tình trạng
          <select
            disabled={!!day}
            value={day ? 'Sẵn sàng' : condition}
            onChange={(e) => {
              setCondition(e.target.value);
              P(1);
            }}
          >
            <option value="">Tất cả</option>
            {conditions.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Còn trống ngày
          <input
            type="date"
            value={day}
            onChange={(e) => {
              D(e.target.value);
              setCondition('');
              P(1);
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={missingOnly}
            onChange={(e) => {
              setMissingOnly(e.target.checked);
              P(1);
            }}
          />
          Chỉ hiện sản phẩm chưa có ảnh
        </label>
      </section>
      <State {...r} retry={r.reload} empty={!rows.length}>
        <div className="table-wrap wardrobe-table">
          <table>
            <thead>
              <tr>
                <th>Ảnh</th>
                <th>Sản phẩm</th>
                <th>Giá thuê</th>
                <th>Tình trạng</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.slice((currentPage - 1) * 20, currentPage * 20).map((p) => (
                <tr key={p._id}>
                  <td>
                    {edit ? (
                      <button
                        type="button"
                        onClick={() => {
                          M(p._id);
                          setEditing(!p.images.length);
                        }}
                        aria-label={(p.images.length ? 'Quản lý ảnh ' : 'Thêm ảnh ') + p.code}
                      >
                        {p.images.length ? (
                          <>
                            <Thumbnail id={p.images[0]} />
                            <small>{p.images.length} ảnh</small>
                          </>
                        ) : (
                          '+ Thêm ảnh'
                        )}
                      </button>
                    ) : p.images.length ? (
                      <Thumbnail id={p.images[0]} />
                    ) : (
                      'Chưa có ảnh'
                    )}
                    {edit && !!p.images.length && (
                      <button
                        onClick={() => {
                          M(p._id);
                          setEditing(true);
                        }}
                      >
                        + Thêm ảnh
                      </button>
                    )}
                  </td>
                  <td>
                    <button onClick={() => M(p._id)}>
                      {p.code} · {p.name}
                    </button>
                    <small>
                      {p.category} {p.size} {p.color}
                    </small>
                  </td>
                  <td>{cash(p.price)}</td>
                  <td>{p.condition}</td>
                  <td>
                    {p.condition === 'Sẵn sàng' && auth.hasPermission('rentals.create') && (
                      <Link className="button" to={'/rentals/new?item=' + p._id + '&wear=' + day}>
                        Chọn thuê
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </State>
      <Pagination page={currentPage} total={rows.length} setPage={P} />
      {modal === 'new' && edit && (
        <Modal title="Thêm sản phẩm" close={close}>
          <ProductEditor
            key={auth.user?.activeBranch}
            lock={lock}
            done={(id) => {
              D('');
              Q('');
              setCategory('');
              setCondition('');
              setSize('');
              P(1);
              setMissingOnly(false);
              M(id);
              r.reload();
            }}
          />
        </Modal>
      )}
      {selected && (
        <Modal title={selected.code + ' · ' + selected.name} close={close}>
          {editing && edit ? (
            <ProductEditor
              item={selected}
              lock={lock}
              done={() => {
                setEditing(false);
                r.reload();
                toast.notify('Đã lưu');
              }}
            />
          ) : (
            <>
              <p>
                Giá trị {cash(selected.value)} · {selected.note}
              </p>
              {edit && (
                <>
                  <button className="primary" onClick={() => setEditing(true)}>
                    Sửa sản phẩm và thêm ảnh
                  </button>
                  <small>Chọn nhiều ảnh cùng lúc. Ảnh đầu tiên là ảnh đại diện.</small>
                  <label>
                    Tình trạng
                    <select
                      value={selected.condition}
                      onChange={(e) =>
                        void update('/wardrobe/' + modal, 'PATCH', { condition: e.target.value })
                      }
                    >
                      {conditions.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {selected.images.length > 0 && (
                <section>
                  <img
                    alt="Xem ảnh lớn"
                    style={{ width: '100%', height: '35vh', objectFit: 'contain' }}
                    src={
                      '/api/rental-images/' +
                      (selected.images.includes(focus) ? focus : selected.images[0])
                    }
                  />
                  {selected.images.length > 1 && (
                    <div className="actions">
                      {[-1, 1].map((step) => (
                        <button
                          key={step}
                          onClick={() =>
                            show(
                              selected.images[
                                (Math.max(0, selected.images.indexOf(focus)) +
                                  step +
                                  selected.images.length) %
                                  selected.images.length
                              ],
                            )
                          }
                        >
                          {step < 0 ? 'Ảnh trước' : 'Ảnh sau'}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              )}
              {selected.images.map((id, i) => (
                <div key={id} className="actions">
                  <button aria-label={'Xem ảnh ' + (i + 1)} onClick={() => show(id)}>
                    <Thumbnail id={id} />
                  </button>
                  {edit && (
                    <>
                      {i > 0 && (
                        <button
                          onClick={() => {
                            const images = [...selected.images];
                            images.splice(i, 1);
                            images.splice(i - 1, 0, id);
                            void update('/wardrobe/' + modal, 'PATCH', { images });
                          }}
                        >
                          Dịch lên
                        </button>
                      )}
                      <button
                        disabled={i === 0}
                        onClick={() => void update('/wardrobe/' + modal, 'PATCH', { cover: id })}
                      >
                        {i ? 'Đưa lên đầu' : 'Ảnh đại diện'}
                      </button>
                      <button
                        onClick={() => {
                          if (confirm('Xóa ảnh này khỏi ' + selected.code + '?'))
                            void update('/rental-images/' + id, 'DELETE');
                        }}
                      >
                        Xóa ảnh
                      </button>
                    </>
                  )}
                </div>
              ))}
            </>
          )}
        </Modal>
      )}
      <Toast message={toast.message} />
    </>
  );
}
