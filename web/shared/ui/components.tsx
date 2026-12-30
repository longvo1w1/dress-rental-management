import { Inbox, X } from 'lucide-react';
import { ClockInput } from './ClockInput';
import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { z } from 'zod';
import { HttpError } from '../../infrastructure/api';
import { initialSettings } from '../../../shared/validation';
import type { CurrentUser } from '../types/auth';
export { useResource } from '../../infrastructure/useResource';
export function State({
  data,
  loading,
  error,
  empty,
  emptyTitle = 'Chưa có dữ liệu',
  emptyDescription = 'Thêm mới hoặc điều chỉnh bộ lọc để bắt đầu.',
  retry,
  children,
}: {
  data?: unknown;
  loading: boolean;
  error: string;
  empty?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  retry: () => void;
  children: ReactNode;
}) {
  if (loading)
    return (
      <div className="skeleton" role="status" aria-label="Đang tải">
        <i />
        <i />
        <i />
      </div>
    );
  if (error && data == null)
    return (
      <div className="state error" role="alert">
        <p>{error}</p>
        <button onClick={retry}>Thử lại</button>
      </div>
    );
  if (empty)
    return (
      <div className="state">
        <span className="empty-icon">
          <Inbox size={23} aria-hidden />
        </span>
        <h3>{emptyTitle}</h3>
        <p>{emptyDescription}</p>
      </div>
    );
  return (
    <>
      {error && (
        <div className="state error" role="alert">
          <p>{error}</p>
          <button onClick={retry}>Thử lại</button>
        </div>
      )}
      {children}
    </>
  );
}
export function Modal({
  heading,
  title,
  children,
  close,
  className = '',
  embedded = false,
}: {
  heading?: ReactNode;
  title: string;
  children: ReactNode;
  close: () => void;
  className?: string;
  embedded?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  if (embedded) return <section className={className}>{children}</section>;
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      className={className}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            close();
        }
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="modal-head">
        <h2>{heading ?? title}</h2>
        <button type="button" className="icon-button" aria-label="Đóng" onClick={close}>
          <X size={18} aria-hidden />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  name,
  value = '',
  type = 'text',
  required = false,
  readOnly = false,
  onChange,
}: {
  label: string;
  name: string;
  value?: string | number;
  type?: string;
  required?: boolean;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  return (
    <label>
      {label}
      {required ? ' *' : ''}
      <ClockInput
        aria-label={label}
        name={name}
        defaultValue={onChange ? undefined : value}
        value={onChange ? value : undefined}
        onChange={onChange ? (event) => onChange(event.target.value) : undefined}
        type={type}
        required={required}
        readOnly={readOnly}
        autoComplete={type === 'password' ? 'new-password' : undefined}
        minLength={type === 'password' ? 12 : undefined}
        maxLength={type === 'password' ? 128 : undefined}
      />
    </label>
  );
}
export function Check({
  label,
  name,
  checked = false,
  disabled = false,
}: {
  label: string;
  name: string;
  checked?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className="check">
      <input type="checkbox" name={name} defaultChecked={checked} disabled={disabled} />
      {label}
    </label>
  );
}
export function Form({
  children,
  onSave,
  variant = 'standard',
  submit = 'Lưu thay đổi',
  disabled = false,
}: {
  children: ReactNode;
  onSave: (data: FormData) => Promise<void>;
  variant?: 'standard' | 'login';
  submit?: ReactNode;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const saving = useRef(false);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving.current || disabled) return;
    saving.current = true;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    try {
      await onSave(data);
    } catch (e) {
      setError(
        e instanceof z.ZodError
          ? e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n')
          : e instanceof HttpError && e.fields.length
            ? `${e.message}\n${e.fields.map((f) => `${f.path}: ${f.message}`).join('\n')}`
            : e instanceof Error
              ? e.message
              : 'Không thể lưu dữ liệu.',
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <form aria-busy={busy} onSubmit={(e) => void save(e)}>
      <fieldset disabled={busy}>{children}</fieldset>
      {variant === 'login' ? (
        <div className="cv-login-feedback" role="alert">
          {error}
        </div>
      ) : (
        error && (
          <div className="error form-error" role="alert">
            {error}
          </div>
        )
      )}
      <div className={variant === 'login' ? 'cv-login-submit' : 'form-footer'}>
        <button className="primary" disabled={busy || disabled}>
          {busy ? (variant === 'login' ? 'Đang đăng nhập...' : 'Đang lưu…') : submit}
        </button>
      </div>
    </form>
  );
}
export const string = (data: FormData, key: string) => String(data.get(key) ?? '');
export const formObject = (data: FormData) => Object.fromEntries(data.entries());
export function date(value: string | null, preferences?: CurrentUser['preferences']) {
  if (!value) return 'Chưa đăng nhập';
  const config = preferences ?? initialSettings;
  const instant = new Date(value);
  const parts = new Intl.DateTimeFormat(config.locale, {
    timeZone: config.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const part = (name: string) => parts.find((p) => p.type === name)?.value ?? '';
  const day =
    config.dateFormat === 'yyyy-MM-dd'
      ? `${part('year')}-${part('month')}-${part('day')}`
      : `${part('day')}/${part('month')}/${part('year')}`;
  const time = new Intl.DateTimeFormat(config.locale, {
    timeZone: config.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
  return `${day} ${time}`;
}
export function Badge({ active }: { active: boolean }) {
  return (
    <span className={`badge ${active ? 'active' : 'inactive'}`}>
      {active ? 'Hoạt động' : 'Đã khóa'}
    </span>
  );
}
export function Pagination({
  page,
  total,
  limit = 20,
  setPage,
}: {
  page: number;
  total: number;
  limit?: number;
  setPage: (p: number) => void;
}) {
  return (
    <div className="pagination">
      <span>
        {total} kết quả · Trang {page}/{Math.max(1, Math.ceil(total / limit))}
      </span>
      <div>
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>
          ← Trước
        </button>
        <button disabled={page * limit >= total} onClick={() => setPage(page + 1)}>
          Sau →
        </button>
      </div>
    </div>
  );
}
export function PageTitle({
  eyebrow = 'QUẢN LÝ CỬA HÀNG',
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div>{children}</div>
    </div>
  );
}
export function Toast({ message }: { message: string }) {
  return message ? (
    <div className="toast" role="status">
      ✓ {message}
    </div>
  ) : null;
}
export function useToast() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4500);
    return () => clearTimeout(timer);
  }, [message]);
  return { message, notify: setMessage };
}
export function Confirm({
  title,
  onConfirm,
  close,
  children,
}: {
  title: string;
  onConfirm: () => Promise<void>;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <Modal title={title} close={close}>
      <Form submit="Xác nhận" onSave={onConfirm}>
        <p>{children}</p>
      </Form>
    </Modal>
  );
}
