import { useRef, useState, type ReactNode } from 'react';
import { Modal } from "./components";

export type BusinessIssue = {
  code?: string;
  employeeName?: string;
  message: string;
  resolution?: string;
  status?: string;
};
export function BusinessWarningModal({
  title,
  description,
  warnings = [],
  blockers = [],
  confirmLabel,
  cancelLabel = 'Quay lại kiểm tra',
  loading = false,
  loadingLabel = 'Đang gửi...',
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description: string;
  warnings?: BusinessIssue[];
  blockers?: BusinessIssue[];
  confirmLabel: string;
  cancelLabel?: string;
  loading?: boolean;
  loadingLabel?: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const running = useRef(false);
  const pending = loading || busy;
  async function confirmAction() {
    if (running.current || pending || blockers.length) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể thực hiện. Vui lòng thử lại.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      title={title}
      className="business-warning-modal"
      close={() => {
        if (!pending) onClose();
      }}
    >
      <div
        className={`business-action-icon ${blockers.length ? 'danger' : 'warning'}`}
        aria-hidden="true"
      >
        !
      </div>
      <p>{description}</p>
      {children}
      {loading && <p role="status">Đang kiểm tra dữ liệu...</p>}
      {[
        { items: blockers, label: 'Lỗi cần xử lý', impact: 'Không thể tiếp tục', kind: 'danger' },
        { items: warnings, label: 'Cảnh báo', impact: 'Có thể tiếp tục', kind: 'warning' },
      ].map(
        (group) =>
          group.items.length > 0 && (
            <section key={group.kind} className={`business-issue-group ${group.kind}`}>
              <h3>
                {group.label} · {group.items.length}
              </h3>
              <ul>
                {group.items.map((issue, i) => (
                  <li key={`${issue.code ?? ''}-${i}`}>
                    {issue.employeeName && <strong>{issue.employeeName} — </strong>}
                    {issue.message}
                    <small>
                      {issue.status ?? (group.kind === 'danger' ? 'Cần xử lý' : 'Cần lưu ý')} ·{' '}
                      {group.impact}
                    </small>
                    {issue.resolution && <small>{issue.resolution}</small>}
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className="business-action-footer">
        <button disabled={pending} onClick={onClose}>
          {blockers.length ? 'Xem lỗi' : cancelLabel}
        </button>
        {!blockers.length && (
          <button className="primary" disabled={pending} onClick={() => void confirmAction()}>
            {pending ? loadingLabel : confirmLabel}
          </button>
        )}
      </div>
    </Modal>
  );
}
