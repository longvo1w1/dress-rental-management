import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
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
  today,
  type Rental,
  matchesProduct,
  type Product,
} from '../../../shared/rentals';
import { Thumbnail } from './Images';
import './wardrobe.css';
import { useCategories, CategoryManager } from './Categories';
import {
  useRentalPeriod,
  Timeline,
  availability,
  album,
  ProductHistory,
  ProductCard,
} from './Availability';
import { ProductEditor } from './ProductEditor';
export default function Wardrobe() {
  const range = useRentalPeriod();
  const cats = useCategories(),
    categories = cats.rows.map((c) => c.name);
  const { pathname, search: query } = useLocation(),
    navigate = useNavigate();
  const [sort, orderBy] = useState('Ảnh trước');
  const [view, mode] = useState(
      pathname === '/calendar'
        ? 'Lịch'
        : localStorage.getItem('cv-mode') === 'Bảng'
          ? 'Bảng'
          : 'Lưới ảnh',
    ),
    [from, F] = useState(''),
    [until, U] = useState(''),
    [color, C] = useState(''),
    [min, L] = useState(''),
    [max, H] = useState(''),
    [photo, A] = useState(''),
    [only, O] = useState(false);
  const auth = useAuth(),
    edit = auth.hasPermission('rentals.catalog'),
    [search, Q] = useState(''),
    [category, setCategory] = useState(''),
    [size, setSize] = useState(''),
    [condition, setCondition] = useState(''),
    [day, D] = useState(''),
    [page, P] = useState(1),
    [modal, M] = useState(
      pathname === '/categories' ? 'categories' : new URLSearchParams(query).get('id') || '',
    ),
    [editing, setEditing] = useState(false),
    [busy, lock] = useState(false),
    [focus, show] = useState(''),
    toast = useToast();
  function close() {
    if (!busy) {
      if (pathname === '/categories') navigate('/products');
      M('');
      setEditing(false);
      show('');
      r.reload();
      cats.reload();
      calendar.reload();
    }
  }
  const calendar = useResource<Rental[]>('/rentals', auth.user?.activeBranch);
  const r = useResource<Product[]>('/wardrobe', auth.user?.activeBranch);
  const start = from || day || today(),
    end = until || day || start;
  const orders = calendar.data ?? [];
  const invalid = start > end || (!!day && (day < start || day > end));
  const stock = new Map<string, number>();
  const group = (p: Product) => JSON.stringify([p.modelId ?? p._id, p.size, p.color]);
  const status = (p: Product) => availability(p, orders, start, end);
  const href = (p: Product) =>
    '/rentals/new?item=' + p._id + '&wear=' + day + '&start=' + from + '&due=' + until;
  const counts = (p: Product) => stock.get(group(p)) ?? 0;
  for (const p of r.data ?? []) if (status(p) === 'Sẵn sàng') stock.set(group(p), counts(p) + 1);
  const rows = (r.data ?? [])
      .filter(
        (p) =>
          (!photo || (photo === 'yes') === !!album(p).length) &&
          matchesProduct(p, search, category, size) &&
          (!color ||
            matchesProduct({ ...p, code: '', name: '', category: '', size: '' }, color, '', '')) &&
          (!min || p.price >= Number(min)) &&
          (!max || p.price <= Number(max)) &&
          (!condition || p.condition === condition) &&
          (view === 'Lịch' ||
            (!invalid && (!(from || until || day || only) || status(p) === 'Sẵn sàng'))),
      )
      .sort((a, b) =>
        sort === 'Giá tăng'
          ? a.price - b.price
          : sort === 'Giá giảm'
            ? b.price - a.price
            : sort === 'Tên'
              ? a.name.localeCompare(b.name, 'vi')
              : Number(!!album(b).length) - Number(!!album(a).length),
      ),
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
    <div
      className={
        view === 'Lịch' ? 'workforce-page scheduling-workspace rental-scheduler' : undefined
      }
    >
      <PageTitle
        title={view === 'Lịch' ? 'Lịch thuê' : 'Kho trang phục'}
        description={
          view === 'Lịch'
            ? 'Chọn ô trống để tạo đơn hoặc chọn đơn đã đặt để xem chi tiết.'
            : 'Kiểm tra lịch trống, hình ảnh và tình trạng từng món.'
        }
      >
        {edit && pathname !== '/calendar' && (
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
      <div className="actions catalog-modes" hidden={pathname === '/calendar'}>
        {['Bảng', 'Lưới ảnh', 'Lịch'].map((v) => (
          <button
            key={v}
            className={view === v ? 'primary' : ''}
            onClick={() => {
              mode(v);
              if (v !== 'Lịch') localStorage.setItem('cv-mode', v);
              P(1);
            }}
          >
            {v}
          </button>
        ))}
        {auth.hasPermission('settings.update') && (
          <button onClick={() => M('categories')}>Danh mục</button>
        )}
      </div>
      {modal === 'categories' && <CategoryManager close={close} />}
      <section
        className={
          view === 'Lịch' ? 'scheduler-controls rental-filter' : 'panel form-grid cv-filters'
        }
      >
        {view === 'Lịch' && range.toolbar}
        <label>
          <span>Tìm sản phẩm</span>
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
        {view !== 'Lịch' && (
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
        )}
        <label>
          <span>Sắp xếp</span>
          <select
            value={sort}
            onChange={(e) => {
              orderBy(e.target.value);
              P(1);
            }}
          >
            {['Ảnh trước', 'Giá tăng', 'Giá giảm', 'Tên'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <details className="catalog-filters">
          <summary>Bộ lọc nâng cao</summary>
          <div className="form-grid">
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
                disabled={!!day && view !== 'Lịch'}
                value={day && view !== 'Lịch' ? 'Sẵn sàng' : condition}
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
              Màu sắc
              <input
                value={color}
                onChange={(e) => {
                  C(e.target.value);
                  P(1);
                }}
              />
            </label>
            <label>
              Ảnh
              <select
                value={photo}
                onChange={(e) => {
                  A(e.target.value);
                  P(1);
                }}
              >
                <option value="">Tất cả</option>
                <option value="yes">Có ảnh</option>
                <option value="no">Chưa có ảnh</option>
              </select>
            </label>
            <label>
              Giá từ
              <input type="number" min="0" value={min} onChange={(e) => L(e.target.value)} />
            </label>
            <label>
              Đến giá
              <input type="number" min="0" value={max} onChange={(e) => H(e.target.value)} />
            </label>
            {view !== 'Lịch' && (
              <>
                <label>
                  Ngày giao
                  <input type="date" value={from} onChange={(e) => F(e.target.value)} />
                </label>
                <label>
                  Ngày trả
                  <input type="date" value={until} onChange={(e) => U(e.target.value)} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={only} onChange={(e) => O(e.target.checked)} />
                  Còn trống
                </label>
                {invalid && <p role="alert">Ngày mặc phải nằm trong khoảng giao và trả.</p>}
              </>
            )}
          </div>
        </details>
        {(search ||
          category ||
          size ||
          condition ||
          color ||
          photo ||
          min ||
          max ||
          from ||
          until ||
          only ||
          day) && (
          <button
            onClick={() => {
              Q('');
              setCategory('');
              setSize('');
              setCondition('');
              C('');
              A('');
              L('');
              H('');
              F('');
              U('');
              O(false);
              D('');
              P(1);
            }}
          >
            Xóa bộ lọc
          </button>
        )}
      </section>
      <State
        loading={calendar.loading || r.loading}
        error={calendar.error || r.error}
        retry={() => {
          calendar.reload();
          r.reload();
        }}
        empty={!rows.length}
      >
        {view === 'Lịch' ? (
          <Timeline
            range={range}
            rows={rows.slice((currentPage - 1) * 20, currentPage * 20)}
            orders={orders}
          />
        ) : view === 'Lưới ảnh' ? (
          <div className="catalog-grid">
            {rows.slice((currentPage - 1) * 20, currentPage * 20).map((p) => (
              <ProductCard
                key={p._id}
                p={p}
                open={() => M(p._id)}
                href={href(p)}
                status={status(p)}
                count={counts(p)}
              />
            ))}
          </div>
        ) : (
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
                            setEditing(!album(p).length);
                          }}
                          aria-label={(album(p).length ? 'Quản lý ảnh ' : 'Thêm ảnh ') + p.code}
                        >
                          {album(p).length ? (
                            <>
                              <Thumbnail id={album(p)[0]} />
                              <small>{album(p).length} ảnh</small>
                            </>
                          ) : (
                            '+ Thêm ảnh'
                          )}
                        </button>
                      ) : album(p).length ? (
                        <Thumbnail id={album(p)[0]} />
                      ) : (
                        'Chưa có ảnh'
                      )}
                      {edit && !!album(p).length && (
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
                    <td>
                      {status(p)}
                      <small>Còn {counts(p)} chiếc</small>
                    </td>
                    <td>
                      {status(p) === 'Sẵn sàng' && auth.hasPermission('rentals.create') && (
                        <Link className="button" to={href(p)}>
                          Chọn thuê
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </State>
      <Pagination page={currentPage} total={rows.length} setPage={P} />
      {modal === 'new' && edit && (
        <Modal className="cv-drawer" title="Thêm sản phẩm" close={close}>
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
              A('');
              F('');
              U('');
              C('');
              L('');
              H('');
              O(false);
              M(id);
              r.reload();
            }}
          />
        </Modal>
      )}
      {selected && (
        <Modal className="cv-drawer" title={selected.code + ' · ' + selected.name} close={close}>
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
              <ProductHistory p={selected} orders={orders} />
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
              {!selected.images.length && selected.modelImages?.length ? (
                <div>
                  {selected.modelImages.map((id) => (
                    <Thumbnail key={id} id={id} />
                  ))}
                </div>
              ) : null}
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
    </div>
  );
}
