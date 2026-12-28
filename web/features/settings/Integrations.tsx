import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { PageTitle, State, useResource } from '../../shared/ui/components';
type Info = {
  cloud?: string;
  folder: string;
  total: number;
  remote: number;
  pending: number;
  failed: number;
  probe: number;
  last?: { checkedAt: string; online: boolean; bytes?: number; limit?: number };
};
export default function Integrations() {
  const path = '/integrations/cloudinary',
    r = useResource<Info>(path, useAuth().user?.activeBranch),
    d = r.data;
  const [message, set] = useState(''),
    [busy, wait] = useState(false);
  async function run(action: string) {
    wait(true);
    set('Đang xử lý…');
    try {
      await api(path + '/' + action, { method: 'POST', body: {} });
      set(
        action === 'upload'
          ? 'Đã tải lên và đọc lại ảnh PNG qua đường dẫn ký số. Ảnh tự xóa sau một giờ.'
          : 'Thao tác thành công.',
      );
    } catch (e) {
      set((e as Error).message);
    } finally {
      wait(false);
      r.reload();
    }
  }
  return (
    <>
      <PageTitle title="Tích hợp" description="Lưu trữ hình ảnh" />
      <State {...r} retry={r.reload}>
        {d ? (
          <section className="panel">
            <h2>Cloudinary · {d.cloud || 'Chưa cấu hình'}</h2>
            <p>
              {d.cloud ? 'Cloudinary · ' + d.folder : 'MongoDB mã hóa'} ·{' '}
              {d.last
                ? (d.last.online ? 'Đã kết nối' : 'Không kết nối được') +
                  ' · ' +
                  new Date(d.last.checkedAt).toLocaleString('vi-VN')
                : 'Chưa kiểm tra'}
            </p>
            <p>
              Chi nhánh · {d.total} ảnh sản phẩm · {d.remote} trên Cloudinary · {d.probe} ảnh thử
            </p>
            <p>
              Toàn hệ thống · {d.pending} ảnh trong hàng đợi xóa · {d.failed} lỗi
            </p>
            {d.last?.bytes != null && (
              <p>
                Dung lượng tài khoản · {d.last.bytes.toLocaleString('vi-VN')} /{' '}
                {d.last.limit?.toLocaleString('vi-VN') ?? 'không rõ hạn mức'} byte
              </p>
            )}
            <div className="actions">
              {[
                ['check', 'Kiểm tra kết nối', true],
                ['upload', 'Upload ảnh thử', !d.probe],
                ['remove', 'Xóa ảnh thử', !!d.probe],
                ['retry', 'Thử lại tác vụ lỗi', !!d.failed],
              ].map(([action, label, enabled]) => (
                <button
                  key={String(action)}
                  className={action === 'check' ? 'primary' : ''}
                  disabled={busy || !d.cloud || !enabled}
                  onClick={() => void run(String(action))}
                >
                  {label}
                </button>
              ))}
            </div>
            <p role="status">{message}</p>
            <details>
              <summary>Hướng dẫn cấu hình</summary>
              <p>
                Chọn Dynamic folders. Thiết lập CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY và
                CLOUDINARY_API_SECRET trong môi trường máy chủ. Giữ nguyên RENTAL_IMAGE_KEY. Khởi
                động lại, kiểm tra kết nối, tải thử rồi xóa ảnh thử. Chỉ ảnh sản phẩm mới dùng
                Cloudinary.
              </p>
            </details>
          </section>
        ) : (
          <></>
        )}
      </State>
    </>
  );
}
