import { MoneyInput } from '../../shared/ui/MoneyInput';
import { ChevronLeft, ChevronRight, ImageOff, Pencil, Trash2 } from 'lucide-react';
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
  isGarment,
  type Product,
} from '../../../shared/rentals';
import { Thumbnail } from './Images';
import './wardrobe.css';
import { useCategories, CategoryManager } from './Categories';
import {
  availability,
  album,
  ProductHistory,
  ProductCard,
  openProductFromSurface,
} from './Availability';
import { ProductEditor } from './ProductEditor';
export default function Wardrobe() {
  const cats = useCategories(),
    categories = cats.rows.map((c) => c.name);
  const { pathname, search: query } = useLocation(),
    navigate = useNavigate();
  const [sort, orderBy] = useState('Ảnh trước');
  const [view, mode] = useState(localStorage.getItem('cv-mode') === 'Bảng' ? 'Bảng' : 'Lưới ảnh'),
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
    [review, check] = useState(false),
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
          (!review || (!isGarment(p) && (p.pricingType === 'OTHER' || !p.pricingType))) &&
          (!photo || (photo === 'yes') === !!album(p).length) &&
          matchesProduct(p, search, category, size) &&
          (!color ||
            matchesProduct({ ...p, code: '', name: '', category: '', size: '' }, color, '', '')) &&
          (!min || p.price >= Number(min)) &&
          (!max || p.price <= Number(max)) &&
          (!condition || p.condition === condition) &&
          !invalid &&
          (!(from || until || day || only) || status(p) === 'Sẵn sàng'),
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
  const photos = selected ? album(selected) : [];
  const index = Math.max(0, photos.indexOf(focus));
  const activePhoto = photos[index];
  const name = selected?.name.replace(/^(.+?)\s*[-·]\s+/, (prefix, code) =>
    code.trim() === selected.code ? '' : prefix,
  );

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
    <div>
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
      <div className="actions catalog-modes">
        {['Bảng', 'Lưới ảnh'].map((v) => (
          <button
            key={v}
            className={view === v ? 'primary' : ''}
            onClick={() => {
              mode(v);
              localStorage.setItem('cv-mode', v);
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
      <section className="panel form-grid cv-filters">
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
          <label>
            <input
              type="checkbox"
              checked={review}
              onChange={(e) => {
                check(e.target.checked);
                P(1);
              }}
            />{' '}
            Cần kiểm tra nhóm giá
          </label>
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
              <MoneyInput value={min} onValue={L} />
            </label>
            <label>
              Đến giá
              <MoneyInput value={max} onValue={H} />
            </label>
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
        {view === 'Lưới ảnh' ? (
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
                  <tr
                    key={p._id}
                    className="product-surface"
                    onClick={(e) => openProductFromSurface(e.target, () => M(p._id))}
                  >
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
                    <td>{p.price ? cash(p.price) : 'Chưa có giá'}</td>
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
        <Modal
          className={editing ? 'cv-drawer' : 'cv-drawer item-detail'}
          title={selected.code + ' · ' + selected.name}
          heading={
            <>
              {!editing && <span className="item-code">{selected.code}</span>}
              {name || selected.name}
            </>
          }
          close={close}
        >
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
            <div className="item-content">
              <section className="item-gallery" aria-label="Ảnh sản phẩm">
                <div className="item-stage">
                  {activePhoto ? (
                    <img alt="Xem ảnh lớn" src={'/api/rental-images/' + activePhoto} />
                  ) : (
                    <span>
                      <ImageOff size={26} />
                      Chưa có ảnh
                    </span>
                  )}
                  {photos.length > 1 && (
                    <>
                      {[-1, 1].map((step) => (
                        <button
                          key={step}
                          aria-label={step < 0 ? 'Ảnh trước' : 'Ảnh sau'}
                          onClick={() =>
                            show(photos[(index + step + photos.length) % photos.length])
                          }
                        >
                          {step < 0 ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
                        </button>
                      ))}
                      <small>
                        {index + 1} / {photos.length}
                      </small>
                    </>
                  )}
                </div>
                {photos.length > 1 && (
                  <div className="item-strip">
                    {photos.map((id, i) => (
                      <button
                        key={id}
                        aria-label={'Xem ảnh ' + (i + 1)}
                        aria-pressed={i === index}
                        onClick={() => show(id)}
                      >
                        <Thumbnail id={id} />
                      </button>
                    ))}
                  </div>
                )}
                {edit && selected.images.length > 0 && (
                  <div className="item-tools">
                    {index === 0 ? (
                      <span>Ảnh đại diện</span>
                    ) : (
                      <>
                        <button
                          onClick={() => {
                            const images = [...selected.images];
                            images.splice(index, 1);
                            images.splice(index - 1, 0, activePhoto);
                            void update('/wardrobe/' + modal, 'PATCH', { images });
                          }}
                        >
                          Dịch lên
                        </button>
                        <button
                          onClick={() =>
                            void update('/wardrobe/' + modal, 'PATCH', { cover: activePhoto })
                          }
                        >
                          Đưa lên đầu
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => {
                        if (confirm('Xóa ảnh này khỏi ' + selected.code + '?'))
                          void update('/rental-images/' + activePhoto, 'DELETE');
                      }}
                    >
                      <Trash2 size={15} /> Xóa ảnh
                    </button>
                  </div>
                )}
              </section>
              <section className="item-info">
                <div className="item-prices">
                  <div>
                    Giá thuê<strong>{selected.price ? cash(selected.price) : 'Chưa có giá'}</strong>
                  </div>
                  <div>
                    Giá trị<strong>{cash(selected.value)}</strong>
                  </div>
                </div>
                <dl>
                  {[
                    ['Danh mục', selected.category],
                    ['Kích cỡ', selected.size],
                    ['Màu sắc', selected.color],
                    ['Ghi chú', selected.note],
                  ].map(
                    ([label, v]) =>
                      v && (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{v}</dd>
                        </div>
                      ),
                  )}
                </dl>
                <label>
                  Tình trạng
                  {edit ? (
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
                  ) : (
                    <strong>{selected.condition}</strong>
                  )}
                </label>
                <ProductHistory p={selected} orders={orders} />
                {edit && (
                  <button className="primary" onClick={() => setEditing(true)}>
                    <Pencil size={16} />
                    Sửa sản phẩm và thêm ảnh
                  </button>
                )}
              </section>
            </div>
          )}
        </Modal>
      )}
      <Toast message={toast.message} />
    </div>
  );
}
