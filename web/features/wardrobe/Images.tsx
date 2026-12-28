import { Camera, ImagePlus } from 'lucide-react';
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
    [progress, status] = useState(''),
    [busy, wait] = useState(false);
  return (
    <label className="image-picker">
      <span>
        {kind === 'damage' ? <Camera size={18} aria-hidden /> : <ImagePlus size={18} aria-hidden />}
        {label}
      </span>
      <input
        aria-label={label}
        disabled={busy}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={kind === 'product'}
        onChange={async (e) => {
          const input = e.currentTarget;
          const files = Array.from(input.files ?? []);
          if (!files.length) return;
          wait(true);
          set('');
          const errors: string[] = [];
          let saved = 0;
          for (const [index, file] of files.entries()) {
            status('Đang tải ảnh ' + (index + 1) + '/' + files.length);
            const prefix = 'Ảnh ' + (index + 1) + ' · ';
            if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
              errors.push(prefix + 'Chọn JPG, PNG hoặc WebP.');
              continue;
            }
            if (!file.size || file.size > 8 * 1024 * 1024) {
              errors.push(prefix + 'Tệp trống hoặc vượt quá 8 MB.');
              continue;
            }
            try {
              await api('/rental-images/' + subject + '/' + kind, { method: 'POST', body: file });
              saved++;
            } catch (error) {
              errors.push(
                prefix + (error instanceof Error ? error.message : 'Không tải được ảnh.'),
              );
            }
          }
          input.value = '';
          wait(false);
          status('Đã lưu ' + saved + '/' + files.length + ' ảnh.');
          set(errors.join(' '));
          if (saved) reload();
        }}
      />
      <small>JPG, PNG, WebP · Tối đa 8 MB mỗi ảnh</small>
      {progress && <span role="status">{progress}</span>}
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
export function Thumbnail({ id }: { id?: string }) {
  return id ? (
    <img
      src={'/api/rental-images/' + id}
      srcSet={[96, 160, 320, 640]
        .map((w) => '/api/rental-images/' + id + '?w=' + w + ' ' + w + 'w')
        .join(', ')}
      sizes="auto, (max-width: 540px) 44vw, 240px"
      decoding="async"
      loading="lazy"
      alt="Ảnh trang phục"
      style={{ width: 100, maxWidth: '100%', height: 124, objectFit: 'contain' }}
    />
  ) : null;
}
