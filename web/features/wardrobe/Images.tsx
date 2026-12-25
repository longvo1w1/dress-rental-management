import { useState } from 'react';
import { api } from '../../infrastructure/api';
export function Upload({
  subject,
  kind,
  label,
  reload,
}: {
  subject: string;
  kind: string;
  label: string;
  reload: () => void;
}) {
  const [error, set] = useState(''),
    [busy, wait] = useState(false);
  return (
    <label>
      {label}
      <input
        disabled={busy}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={kind === 'product'}
        onChange={async (e) => {
          const input = e.currentTarget;
          wait(true);
          set('');
          try {
            for (const file of Array.from(input.files ?? []))
              await api('/rental-images/' + subject + '/' + kind, { method: 'POST', body: file });
          } catch (e) {
            set((e as Error).message);
          } finally {
            input.value = '';
            wait(false);
            reload();
          }
        }}
      />
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
export function Thumbnail({ id }: { id?: string }) {
  return id ? (
    <img
      src={'/api/rental-images/' + id}
      loading="lazy"
      alt="Ảnh trang phục"
      style={{ width: 100, maxWidth: '100%', height: 124, objectFit: 'contain' }}
    />
  ) : null;
}
