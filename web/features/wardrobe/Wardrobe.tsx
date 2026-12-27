import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import {
  Field,
  Form,
  Modal,
  PageTitle,
  Pagination,
  State,
  Toast,
  useResource,
  useToast,
} from '../../shared/ui/components';
import { cash, conditions, categories, matchesProduct, type Product } from '../../../shared/rentals';
import { Thumbnail, Upload } from './Images';
export default function Wardrobe() {
  const auth = useAuth(),
    edit = auth.hasPermission('rentals.catalog'),
    [search, Q] = useState(''),
    [category, setCategory] = useState(''),
    [size, setSize] = useState(''),
    [condition, setCondition] = useState(''),
    [day, D] = useState(''),
    [page, P] = useState(1),
    [modal, M] = useState(''),
    toast = useToast();
  const r = useResource<Product[]>(
    '/wardrobe' + (day ? '?start=' + day + '&due=' + day : ''),
    auth.user?.activeBranch,
  );
  const rows =
      r.data?.filter((p) =>
        matchesProduct(p, search, category, size) && (!condition || p.condition === condition),
      ) ?? [],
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
          <button className="primary" onClick={() => M('new')}>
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
          <select value={category} onChange={(e) => { setCategory(e.target.value); P(1); }}>
            <option value="">Tất cả</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>
          Size
          <input placeholder="Ví dụ M, XL, 38" value={size} onChange={(e) => { setSize(e.target.value); P(1); }} />
        </label>
        <label>
          Tình trạng
          <select disabled={!!day} value={day ? 'Sẵn sàng' : condition}
            onChange={(e) => { setCondition(e.target.value); P(1); }}>
            <option value="">Tất cả</option>
            {conditions.map((c) => <option key={c}>{c}</option>)}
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
      </section>
      <State {...r} retry={r.reload} empty={!rows.length}>
        <div className="table-wrap">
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
              {rows.slice((page - 1) * 20, page * 20).map((p) => (
                <tr key={p._id}>
                  <td>
                    <Thumbnail id={p.images[0]} />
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
      <Pagination page={page} total={rows.length} setPage={P} />
      {modal === 'new' && (
        <Modal title="Thêm sản phẩm" close={() => M('')}>
          <Form
            submit="Lưu và thêm ảnh"
            onSave={async (d) => {
              const row = await api<Product>('/wardrobe', {
                method: 'POST',
                body: {
                  ...Object.fromEntries(d),
                  price: Number(d.get('price')),
                  value: Number(d.get('value')),
                },
              });
              D('');
              Q('');
              setSize('');
              setCondition('');
              setCategory('');
              P(1);
              M(row._id);
              r.reload();
            }}
          >
            <div className="form-grid">
              <Field name="code" label="Mã" required />
              <Field name="name" label="Tên sản phẩm" required />
              <label>
                Loại
                <select name="category">
                  {categories.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <Field name="size" label="Size" />
              <Field name="color" label="Màu" />
              <Field name="price" label="Giá thuê" type="number" required />
              <Field name="value" label="Giá trị" type="number" required />
              <label>
                Tình trạng
                <select name="condition">
                  {conditions.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <Field name="note" label="Ghi chú" />
            </div>
          </Form>
        </Modal>
      )}
      {selected && (
        <Modal title={selected.code + ' · ' + selected.name} close={() => M('')}>
          <p>
            Giá trị {cash(selected.value)} · {selected.note}
          </p>
          {edit && (
            <>
              <Upload subject={selected._id} kind="product" label="Thêm ảnh" reload={r.reload} />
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
          {selected.images.map((id, i) => (
            <div key={id} className="actions">
              <Thumbnail id={id} />
              {edit && (
                <>
                  <button onClick={() => void update('/wardrobe/' + modal, 'PATCH', { cover: id })}>
                    {i ? 'Đưa lên đầu' : 'Ảnh đại diện'}
                  </button>
                  <button onClick={() => void update('/rental-images/' + id, 'DELETE')}>
                    Xóa ảnh
                  </button>
                </>
              )}
            </div>
          ))}
        </Modal>
      )}
      <Toast message={toast.message} />
    </>
  );
}
