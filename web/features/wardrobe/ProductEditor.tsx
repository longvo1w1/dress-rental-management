import { groups, classify } from '../../../shared/pricing/types';
import { useEffect, useState, useRef } from 'react';
import { Field, Form } from '../../shared/ui/components';
import { api } from '../../infrastructure/api';
import { conditions, type Product } from '../../../shared/rentals';
import { useAuth } from '../../app/providers/AuthProvider';

import { Money, parseMoney, useCategories } from './Categories';
type Pick = { file: File; url: string; id?: string; error?: string };
export function ProductEditor({
  item,
  done,
  lock,
}: {
  item?: Product;
  done: (id: string) => void;
  lock: (busy: boolean) => void;
}) {
  const [id] = useState(() => item?._id ?? crypto.randomUUID());
  const categories = useCategories()
    .rows.filter((c) => c.active || c.name === item?.category)
    .map((c) => c.name);
  const [variants, setVariants] = useState<string[]>([]);
  const [files, setFiles] = useState<Pick[]>([]);
  const [progress, setProgress] = useState('');
  const [saved, setSaved] = useState(false);
  const [cover, setCover] = useState('');
  const urls = useRef(new Set<string>());
  const branch = useAuth().user?.activeBranch;
  useEffect(() => {
    const all = urls.current;
    return () => all.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  function choose(input: HTMLInputElement | DataTransfer) {
    const next = Array.from(input.files ?? []).map((file) => {
      const url = URL.createObjectURL(file);
      urls.current.add(url);
      return { file, url };
    });
    if (!item && !files.length && next.length) setCover(next[0].url);
    setFiles([...files, ...next]);
    if ('value' in input) input.value = '';
  }
  async function save(d: FormData, only?: string) {
    lock(true);
    try {
      if (!saved) {
        const values = {
          ...Object.fromEntries(d),
          borrowable: d.has('borrowable'),
          pricingType: d.get('pricingType') || classify(String(d.get('category'))),
          price: parseMoney(d.get('price')),
          value: parseMoney(d.get('value')),
          cost: d.get('cost') ? parseMoney(d.get('cost')) : undefined,
          quantity: Number(d.get('quantity') || 1),
          variants: variants.map((k) => ({
            size: d.get(k + 'size'),
            color: d.get(k + 'color') || d.get('color'),
            quantity: Number(d.get(k + 'qty')),
          })),
        };
        await api(item ? '/wardrobe/' + id : '/wardrobe', {
          method: item ? 'PATCH' : 'POST',
          body: item ? { product: values } : { ...values, id },
          expectedBranch: branch,
        });
        setSaved(true);
      }
      const queue = files.map((f) => ({ ...f }));
      for (const [i, f] of queue.entries()) {
        if (f.id || (only && f.url !== only)) continue;
        setProgress('Đang tải ảnh ' + (i + 1) + '/' + queue.length);
        try {
          if (
            !['image/jpeg', 'image/png', 'image/webp'].includes(f.file.type) ||
            !f.file.size ||
            f.file.size > 8388608
          )
            throw Error('Chọn JPG, PNG hoặc WebP từ 1 byte đến 8 MB.');
          f.id = (
            await api<{ _id: string }>('/rental-images/' + id + '/product', {
              method: 'POST',
              body: f.file,
              expectedBranch: branch,
            })
          )._id;
          f.error = '';
        } catch (e) {
          f.error = (e as Error).message;
        }
        setFiles(queue.map((x) => ({ ...x })));
      }
      setProgress('');
      if (queue.some((f) => !f.id)) return;
      const chosen = queue.find((f) => f.url === cover);
      if (chosen?.id)
        await api('/wardrobe/' + id, {
          method: 'PATCH',
          body: { cover: chosen.id },
          expectedBranch: branch,
        });
      done(id);
    } finally {
      lock(false);
    }
  }
  return (
    <Form
      submit={saved ? 'Thử lại ảnh chưa lưu' : item ? 'Lưu thay đổi' : 'Lưu sản phẩm'}
      onSave={save}
    >
      <div
        className="cv-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!saved) choose(e.dataTransfer);
        }}
      >
        <h3>Hình ảnh · Kéo thả hoặc chọn tệp</h3>{' '}
        <label>
          Chọn ảnh sản phẩm
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => choose(e.currentTarget)}
          />
        </label>
        <label>
          Chụp ảnh
          <input
            type="file"
            capture="environment"
            accept="image/*"
            onChange={(e) => choose(e.currentTarget)}
          />
        </label>
        <small>JPG, PNG, WebP · Tối đa 8 MB mỗi ảnh</small>
        {files.map((f, i) => (
          <div className="actions wardrobe-preview" key={f.url}>
            <img
              src={f.url}
              alt={f.file.name}
              width="80"
              height="96"
              style={{ objectFit: 'contain' }}
            />
            <button type="button" aria-pressed={cover === f.url} onClick={() => setCover(f.url)}>
              {cover === f.url ? 'Ảnh đại diện' : 'Chọn làm đại diện'}
            </button>
            {!saved && i > 0 && (
              <button
                type="button"
                onClick={() => {
                  const next = files.slice();
                  next.splice(i, 1);
                  next.splice(i - 1, 0, f);
                  setFiles(next);
                }}
              >
                Di chuyển lên
              </button>
            )}
            {f.id ? (
              <small>Đã lưu</small>
            ) : (
              <button
                type="button"
                onClick={() => {
                  const rest = files.filter((x) => x !== f);
                  setFiles(rest);
                  if (cover === f.url) setCover(rest[0]?.url ?? '');
                  URL.revokeObjectURL(f.url);
                  urls.current.delete(f.url);
                }}
              >
                Bỏ ảnh
              </button>
            )}
            {f.error && (
              <button
                disabled={!!progress}
                type="button"
                onClick={() => void save(new FormData(), f.url).catch(() => setProgress(''))}
              >
                Thử lại ảnh này
              </button>
            )}
            {f.error && (
              <span role="alert">
                {f.file.name} · {f.error}
              </span>
            )}
          </div>
        ))}
        {progress && <p role="status">{progress}</p>}
      </div>
      <h3>Thông tin sản phẩm</h3>{' '}
      <fieldset disabled={saved}>
        <div className="form-grid">
          <Field
            value={item?.code ?? 'SP-' + id.slice(0, 8).toUpperCase()}
            name="code"
            label="Mã"
            required
          />
          <Field value={item?.name} name="name" label="Tên sản phẩm" required />
          <label>
            Loại
            <select defaultValue={item?.category} name="category">
              {categories.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <Field value={item?.size} name="size" label="Size" />
          <Field value={item?.color} name="color" label="Màu" />
          <h3 style={{ gridColumn: '1/-1' }}>Giá và tồn kho</h3>
          <label>
            Nhóm tính giá
            <select name="pricingType" defaultValue={item?.pricingType ?? ''}>
              <option value="">Theo loại chuẩn khi tạo</option>
              {Object.entries(groups).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input type="checkbox" name="borrowable" defaultChecked={item?.borrowable ?? true} />{' '}
            Cho mượn trang sức kèm váy
          </label>
          <Money value={item?.price} name="price" label="Giá thuê niêm yết (đ)" required />
          <Money value={item?.value} name="value" label="Giá trị sản phẩm (đ)" required />
          <label>
            Tình trạng
            <select defaultValue={item?.condition} name="condition">
              {conditions.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {!item && (
            <label>
              Số chiếc
              <input type="number" min="1" max="100" name="quantity" defaultValue="1" required />
            </label>
          )}
        </div>
        {!item && (
          <>
            {variants.map((k) => (
              <section className="panel form-grid" key={k}>
                <Field name={k + 'size'} label="Size bổ sung" required />
                <Field name={k + 'color'} label="Màu khác" />
                <label>
                  Số chiếc
                  <input
                    name={k + 'qty'}
                    required
                    type="number"
                    defaultValue="1"
                    min="1"
                    max="100"
                  />
                </label>
                <button type="button" onClick={() => setVariants(variants.filter((x) => x !== k))}>
                  Bỏ biến thể
                </button>
              </section>
            ))}
            <button type="button" onClick={() => setVariants([...variants, crypto.randomUUID()])}>
              + Thêm size hoặc màu
            </button>
          </>
        )}
        <details>
          <summary>Giá nhập, vị trí kho và ghi chú</summary>
          <div className="form-grid">
            <Money value={item?.cost} name="cost" label="Giá nhập (đ)" />
            <Field name="location" label="Vị trí kho" value={item?.location} />
            <Field value={item?.note} name="note" label="Ghi chú" />
          </div>
        </details>
      </fieldset>
    </Form>
  );
}
