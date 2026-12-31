import { SlidersHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { api, HttpError } from '../../infrastructure/api';
import { useAuth } from '../../app/providers/AuthProvider';
import {
  Check,
  Field,
  Form,
  Modal,
  PageTitle,
  Pagination,
  State,
  string,
  useResource,
} from '../../shared/ui/components';
import {
  BranchSelect,
  Select,
  Status,
  labels,
  type C,
  type Tag,
  type Page,
} from '../../shared/business';
import { customerInput, sources } from '../../../shared/business';
export default function Customers() {
  const auth = useAuth(),
    [filter, setFilter] = useState(
      () => 'search=' + encodeURIComponent(new URLSearchParams(location.search).get('q') || ''),
    ),
    [page, setPage] = useState(1),
    [create, setCreate] = useState(false),
    [quick, setQuick] = useState<string | null>(null);
  const rentals = useResource<import('../../../shared/rentals').Rental[]>(
    auth.hasPermission('rentals.view') ? '/rentals' : '',
    auth.user?.activeBranch,
  );
  const r = useResource<Page<C>>(`/customers?${filter}&page=${page}`),
    tags = useResource<Tag[]>('/customer-tags');
  return (
    <>
      <PageTitle title="Khách hàng" description="Tìm theo tên, số điện thoại hoặc mã khách.">
        <div className="actions">
          {auth.hasPermission('customers.create') && (
            <button className="primary" onClick={() => setCreate(true)}>
              <Plus size={16} aria-hidden /> Thêm khách hàng
            </button>
          )}
        </div>
      </PageTitle>
      <section className="panel client-filter">
        <Form
          submit="Lọc khách hàng"
          onSave={async (d) => {
            setFilter(
              new URLSearchParams(
                [...d.entries()].filter(([, v]) => String(v)).map(([k, v]) => [k, String(v)]),
              ).toString(),
            );
            setPage(1);
          }}
        >
          <div className="form-grid">
            <Field name="search" label="Tên, SĐT hoặc mã khách" />
            <Select
              name="status"
              label="Trạng thái"
              values={['ACTIVE', 'INACTIVE', 'BLOCKED', 'MERGED']}
            >
              <option value="">Tất cả</option>
            </Select>
            <details>
              <summary>
                <SlidersHorizontal size={15} aria-hidden />
                Bộ lọc nâng cao
              </summary>
              <div className="form-grid">
                <BranchSelect name="branch" optional value="" />
                <Select name="source" label="Nguồn" values={sources}>
                  <option value="">Tất cả</option>
                </Select>
                <label>
                  Tag
                  <select name="tag">
                    <option value="">Tất cả</option>
                    {tags.data?.map((t) => (
                      <option key={t._id} value={t._id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Sắp xếp
                  <select name="sort">
                    <option value="createdAt">Ngày tạo</option>
                    <option value="fullName">Tên</option>
                    <option value="customerCode">Mã khách</option>
                    <option value="lastVisitAt">Lần đến gần nhất</option>
                  </select>
                </label>
                <label>
                  Thứ tự
                  <select name="direction">
                    <option value="desc">Giảm dần</option>
                    <option value="asc">Tăng dần</option>
                  </select>
                </label>
              </div>
            </details>
          </div>
        </Form>
      </section>
      <State {...r} retry={r.reload} empty={!r.data?.items.length} emptyTitle="Chưa có khách hàng">
        <div className="table-wrap client-list">
          <table>
            <thead>
              <tr>
                <th>Khách hàng</th>
                <th>Liên hệ</th>
                <th>Tag / nguồn</th>
                <th>Cơ sở</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {r.data?.items.map((c) => (
                <tr key={c._id}>
                  <td>
                    <div className="client-profile">
                      <span className="cv-avatar">{c.fullName.trim().split(' ').at(-1)?.[0]}</span>
                      <div>
                        <strong>{c.fullName}</strong>
                        <small>{c.customerCode}</small>
                      </div>
                    </div>
                    {rentals.data &&
                      (() => {
                        const list = rentals.data.filter((o) => o.customerId === c._id);
                        return (
                          <small>
                            {
                              list.filter((o) => o.state !== 'closed' && o.state !== 'review')
                                .length
                            }{' '}
                            đơn mở
                            {auth.hasPermission('finance.view') &&
                              ' · Thuê ' +
                                list
                                  .reduce(
                                    (s, o) =>
                                      s + (o.state === 'review' ? 0 : o.amount + (o.feePaid ?? 0)),
                                    0,
                                  )
                                  .toLocaleString('vi-VN') +
                                'đ · Cọc ' +
                                list
                                  .filter(
                                    (o) =>
                                      o.state === 'out' ||
                                      o.state === 'returned' ||
                                      (o.state === 'reserved' && o.depositReceipt),
                                  )
                                  .reduce((s, o) => s + o.deposit, 0)
                                  .toLocaleString('vi-VN') +
                                'đ'}
                          </small>
                        );
                      })()}
                  </td>
                  <td>
                    {c.phone || 'Không có SĐT'}
                    <small>{c.email}</small>
                  </td>
                  <td>
                    {c.tags
                      .map((id) => tags.data?.find((t) => t._id === id)?.name)
                      .filter(Boolean)
                      .join(', ') || '—'}
                    <small>{labels[c.source]}</small>
                  </td>
                  <td>{auth.user?.branches.find((b) => b._id === c.branchId)?.name}</td>
                  <td>
                    <Status value={c.status} />
                  </td>
                  <td>
                    <button onClick={() => setQuick(c._id)}>Hồ sơ</button>
                    {auth.hasPermission('rentals.view') && (
                      <Link className="button" to={'/orders?customer=' + c._id}>
                        Lịch sử thuê
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </State>
      <Pagination page={page} total={r.data?.total ?? 0} setPage={setPage} />
      {create && (
        <QuickCustomer
          close={() => setCreate(false)}
          saved={(customer) => {
            setCreate(false);
            setQuick(customer._id);
            r.reload();
          }}
        />
      )}
      {quick && (
        <QuickCustomer
          customer={r.data?.items.find((x) => x._id === quick)}
          close={() => setQuick(null)}
          saved={() => {
            setQuick(null);
            r.reload();
          }}
        />
      )}
    </>
  );
}
export function QuickCustomer({
  customer,
  close,
  saved,
}: {
  customer?: C;
  close: () => void;
  saved: (customer: C) => void;
}) {
  const auth = useAuth(),
    tags = useResource<Tag[]>('/customer-tags'),
    [full, setFull] = useState(!!customer),
    [duplicates, setDuplicates] = useState<
      Pick<C, '_id' | 'fullName' | 'phone' | 'customerCode'>[]
    >([]),
    navigate = useNavigate();
  return (
    <Modal title={customer ? 'Sửa hồ sơ khách' : 'Thêm khách nhanh'} close={close}>
      <Form
        submit={customer ? 'Lưu hồ sơ' : 'Tạo khách hàng'}
        onSave={async (d) => {
          const data = customerInput.parse({
            fullName: string(d, 'fullName'),
            phone: string(d, 'phone') || null,
            branchId: string(d, 'branchId'),
            tags: d.getAll('tags').map(String),
            source: string(d, 'source'),
            allowDuplicate: d.has('allowDuplicate'),
            ...(full
              ? {
                  email: string(d, 'email'),
                  birthday: string(d, 'birthday') || null,
                  gender: string(d, 'gender'),
                  avatar: string(d, 'avatar'),
                  address: string(d, 'address'),
                  note: string(d, 'note'),
                  status: string(d, 'status'),
                }
              : {}),
          });
          try {
            const c = await api<C>(`/customers${customer ? `/${customer._id}` : ''}`, {
              method: customer ? 'PUT' : 'POST',
              body: { ...data, ...(customer ? { version: customer.version } : {}) },
            });
            saved(c);
          } catch (e) {
            if (e instanceof HttpError && e.code === 'CUSTOMER_DUPLICATE')
              setDuplicates(
                await api(
                  `/customers/duplicates?${new URLSearchParams({ phone: data.phone ?? '', branchId: data.branchId ?? '' })}`,
                ),
              );
            throw e;
          }
        }}
      >
        <div className="form-grid">
          <Field name="fullName" label="Họ tên" value={customer?.fullName} required />
          <Field
            name="phone"
            label="Số điện thoại (không bắt buộc)"
            value={customer?.phone ?? ''}
          />
          <BranchSelect value={customer?.branchId} />
          <Select
            name="source"
            label="Nguồn khách"
            values={sources}
            value={customer?.source ?? 'WALK_IN'}
          />
        </div>
        <fieldset>
          <legend>Tag</legend>
          <State {...tags} retry={tags.reload}>
            {tags.data
              ?.filter((t) => t.active || customer?.tags.includes(t._id))
              .map((t) => (
                <label className="check" key={t._id}>
                  <input
                    type="checkbox"
                    name="tags"
                    value={t._id}
                    defaultChecked={customer?.tags.includes(t._id)}
                  />
                  {t.name}
                </label>
              ))}
          </State>
        </fieldset>
        {!full && (
          <button type="button" onClick={() => setFull(true)}>
            Thêm thông tin chi tiết
          </button>
        )}
        {full && (
          <>
            <div className="form-grid">
              <Field name="email" label="Email" type="email" value={customer?.email} />
              <Field
                name="birthday"
                label="Ngày sinh"
                type="date"
                value={customer?.birthday ?? ''}
              />
              <Select
                name="gender"
                label="Giới tính"
                values={['UNSPECIFIED', 'MALE', 'FEMALE', 'OTHER']}
                value={customer?.gender ?? 'UNSPECIFIED'}
              />
              <Select
                name="status"
                label="Trạng thái hồ sơ"
                values={['ACTIVE', 'INACTIVE', 'BLOCKED']}
                value={customer?.status === 'MERGED' ? 'INACTIVE' : (customer?.status ?? 'ACTIVE')}
              />
              <Field name="address" label="Địa chỉ" value={customer?.address} />
              <Field name="avatar" label="URL ảnh HTTPS" value={customer?.avatar} />
            </div>
            <label>
              Ghi chú
              <textarea name="note" defaultValue={customer?.note} />
            </label>
          </>
        )}
        {duplicates.length > 0 && (
          <section className="quote-card">
            <h3>Số điện thoại đã có hồ sơ</h3>
            {duplicates.map((c) => (
              <p key={c._id}>
                {c.customerCode} · {c.fullName} · {c.phone}{' '}
                <button
                  type="button"
                  onClick={() => {
                    close();
                    navigate(`/rentals/new?phone=${encodeURIComponent(c.phone ?? '')}`);
                  }}
                >
                  Dùng hồ sơ này
                </button>
              </p>
            ))}
            {auth.hasPermission('customers.duplicate_override') && (
              <Check name="allowDuplicate" label="Đã kiểm tra: đây là người khác, vẫn tạo/lưu" />
            )}
          </section>
        )}
      </Form>
    </Modal>
  );
}
