import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../../app/providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { settingsInput } from '../../../shared/validation';
import {
  Confirm,
  Field,
  Form,
  PageTitle,
  State,
  Toast,
  formObject,
  useResource,
  useToast,
} from '../../shared/ui/components';
import type { Settings } from '../../shared/types/auth';
const labels: Record<string, string> = {
  clubName: 'Tên cửa hàng',
  logo: 'Logo (URL HTTPS)',
  hotline: 'Hotline',
  email: 'Email',
  address: 'Địa chỉ',
  timezone: 'Múi giờ',
  currency: 'Tiền tệ',
  locale: 'Ngôn ngữ / Locale',
  dateFormat: 'Định dạng ngày',
  timeFormat: 'Định dạng giờ',
  defaultOpeningTime: 'Giờ mở cửa mặc định',
  defaultClosingTime: 'Giờ đóng cửa mặc định',
  customerCodePrefix: 'Tiền tố mã khách hàng',
  employeeCodePrefix: 'Tiền tố mã nhân viên',
  orderCodePrefix: 'Tiền tố mã đơn hàng',
  paymentCodePrefix: 'Tiền tố mã thanh toán',
};
const groups = [
  [
    'clubName',
    'logo',
    'hotline',
    'email',
    'address',
    'timezone',
    'currency',
    'locale',
    'dateFormat',
    'timeFormat',
  ],
  ['defaultOpeningTime', 'defaultClosingTime'],
  ['customerCodePrefix', 'employeeCodePrefix', 'orderCodePrefix', 'paymentCodePrefix'],
];
export function SettingsPage() {
  const r = useResource<Settings>('/settings'),
    auth = useAuth(),
    toast = useToast(),
    [tab, setTab] = useState(0),
    [revoke, setRevoke] = useState(false);
  return (
    <>
      <PageTitle
        title="Cấu hình hệ thống"
        description="Thông tin cửa hàng, vận hành và quy tắc mã chứng từ."
      >
        {auth.hasPermission('settings.update') && (
          <Link className="button" to="/integrations">
            Tích hợp · Cloudinary
          </Link>
        )}
      </PageTitle>
      <Toast message={toast.message} />
      <section className="panel settings-panel">
        <div className="tabs" role="tablist" aria-label="Nhóm cấu hình">
          {['Thông tin chung', 'Vận hành', 'Mã chứng từ', 'Bảo mật'].map((v, i) => (
            <button
              role="tab"
              aria-selected={tab === i}
              className={tab === i ? 'selected' : ''}
              key={v}
              onClick={() => setTab(i)}
            >
              {v}
            </button>
          ))}
        </div>
        <State {...r} retry={r.reload}>
          {r.data && (
            <>
              {tab === 3 ? (
                <section className="security-panel">
                  <h2>Bảo mật tài khoản</h2>
                  <p>Quản lý các thiết bị đang đăng nhập bằng tài khoản của bạn.</p>
                  <p>Đổi hoặc reset mật khẩu sẽ thu hồi các phiên hiện có.</p>
                  <button className="danger" onClick={() => setRevoke(true)}>
                    Đăng xuất tất cả thiết bị của tôi
                  </button>
                </section>
              ) : (
                <Form
                  key={r.data.version}
                  onSave={async (data) => {
                    if (!auth.hasPermission('settings.update')) return;
                    await api('/settings', {
                      method: 'PUT',
                      body: { ...settingsInput.parse(formObject(data)), version: r.data!.version },
                    });
                    r.reload();
                    await auth.reload();
                    toast.notify('Đã lưu cấu hình hệ thống.');
                  }}
                >
                  <fieldset disabled={!auth.hasPermission('settings.update')}>
                    {groups.map((keys, index) => (
                      <div key={index} className="form-grid" hidden={tab !== index}>
                        {keys.map((key) =>
                          ['dateFormat', 'timeFormat'].includes(key) ? (
                            <label key={key}>
                              {labels[key]}
                              <select
                                name={key}
                                defaultValue={
                                  key === 'timeFormat'
                                    ? 'HH:mm'
                                    : String(r.data![key as keyof Settings])
                                }
                              >
                                {(key === 'dateFormat'
                                  ? ['dd/MM/yyyy', 'yyyy-MM-dd']
                                  : ['HH:mm']
                                ).map((v) => (
                                  <option key={v}>{v}</option>
                                ))}
                              </select>
                            </label>
                          ) : (
                            <Field
                              key={key}
                              name={key}
                              label={labels[key]}
                              value={String(r.data![key as keyof Settings])}
                              type={
                                key.includes('Time')
                                  ? 'time'
                                  : key === 'email'
                                    ? 'email'
                                    : key === 'logo'
                                      ? 'url'
                                      : 'text'
                              }
                              required={
                                ['clubName', 'timezone', 'currency', 'locale'].includes(key) ||
                                key.endsWith('Prefix')
                              }
                            />
                          ),
                        )}
                      </div>
                    ))}
                  </fieldset>
                  {!auth.hasPermission('settings.update') && (
                    <p className="notice">Bạn có quyền xem cấu hình.</p>
                  )}
                </Form>
              )}
            </>
          )}
        </State>
      </section>
      {revoke && (
        <Confirm
          title="Đăng xuất mọi thiết bị?"
          close={() => setRevoke(false)}
          onConfirm={async () => {
            await api('/auth/revoke-sessions', { method: 'POST' });
            await auth.reload();
          }}
        >
          Bao gồm cả thiết bị bạn đang dùng. Bạn cần đăng nhập lại để tiếp tục.
        </Confirm>
      )}
    </>
  );
}
