import type { ReactNode } from 'react';
import { useAuth } from "../app/providers/AuthProvider";
import { date } from "./ui/components";
import type { Json } from "../../shared/business";
import type {
  Customer,
  CustomerTag,
  CustomerNote,
  Timeline,
} from "../../server/shared/contracts/customers";
export type C = Json<Customer>;
export type Tag = Json<CustomerTag>;
export type Note = Json<CustomerNote>;
export type Event = Json<Timeline>;
export type Page<T> = { items: T[]; total: number; page: number; limit: number };
export const vnd = (n: number) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(n);
export const labels: Record<string, string> = {

  ACTIVE: 'Hoạt động',
  INACTIVE: 'Ngừng hoạt động',
  BLOCKED: 'Bị chặn',
  MERGED: 'Đã hợp nhất',
  PENDING: 'Chờ kích hoạt',
  PAUSED: 'Đóng băng',
  EXPIRED: 'Hết hạn',
  CANCELLED: 'Đã hủy',
  COMPLETED: 'Đã dùng hết',
  UNPAID: 'Chưa thanh toán',
  PARTIAL: 'Thanh toán một phần',
  PAID: 'Đã thanh toán',
  WALK_IN: 'Khách vãng lai',
  FACEBOOK: 'Facebook',
  TIKTOK: 'TikTok',
  REFERRAL: 'Giới thiệu',
  EVENT: 'Sự kiện',
  OTHER: 'Khác',
  ACCESS: 'Vé vào sân',
  EQUIPMENT_RENTAL: 'Thuê dụng cụ',
  COACHING: 'Huấn luyện',
  FIXED: 'Giá cố định',
  PER_HOUR: 'Theo giờ',
  PER_USE: 'Theo lượt',
  UNLIMITED: 'Không giới hạn',
  LIMITED_USES: 'Giới hạn tổng lượt',
  LIMITED_PER_DAY: 'Giới hạn mỗi ngày',
  LIMITED_PER_WEEK: 'Giới hạn mỗi tuần',
  CUSTOM: 'Tùy chỉnh',
  DAYS: 'Ngày',
  WEEKS: 'Tuần',
  MONTHS: 'Tháng',
  YEARS: 'Năm',
  CUSTOM_DATE: 'Ngày cụ thể',
  PURCHASE_DATE: 'Ngày mua',
  FIRST_USE: 'Lần sử dụng đầu',
  DAY: 'Ngày',
  WEEK: 'Tuần',
  MONTH: 'Tháng',
  THREE_MONTH: 'Ba tháng',
  SIX_MONTH: 'Sáu tháng',
  YEAR: 'Năm',
  MALE: 'Nam',
  FEMALE: 'Nữ',
  UNSPECIFIED: 'Chưa cung cấp',
  DRAFT: 'Bản nháp',
  OPEN: 'Đang mở',
  CLOSED: 'Đã đóng',
  REVIEWING: 'Chờ duyệt',
  REVIEW: 'Chờ duyệt',
  SUBMITTED: 'Chờ duyệt',
  POSTED: 'Đã ghi kho',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
  LOCKED: 'Đã khóa',
  PUBLISHED: 'Đã công bố',
  REGISTRATION_OPEN: 'Đang nhận đăng ký',
  REGISTRATION_CLOSED: 'Đã đóng đăng ký',
  CHECKED_IN: 'Đã check-in',
  ASSIGNED: 'Đã phân công',
  SCHEDULED: 'Đã xếp lịch',
  CONFIRMED: 'Đã xác nhận',
  IN_PROGRESS: 'Đang thực hiện',
  READY: 'Sẵn sàng',
  WAITING: 'Đang chờ',
  PLAYING: 'Đang chơi',
  LEFT: 'Đã rời sân',
  MOVED: 'Đã chuyển',
  LOW: 'Thấp',
  NORMAL: 'Bình thường',
  HIGH: 'Cao',
  URGENT: 'Khẩn cấp',
  MONTHLY: 'Theo tháng',
  HOURLY: 'Theo giờ',
  DAILY: 'Theo ngày',
  SHIFT: 'Theo ca',
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
  CARD: 'Thẻ',
  CREATE: 'Tạo mới',
  UPDATE: 'Cập nhật',
  DELETE: 'Xóa',
  CANCEL: 'Hủy',
  APPROVE: 'Duyệt',
  REJECT: 'Từ chối',
  PUBLISH: 'Công bố',
  CHECK_IN: 'Check-in',
  CHECK_OUT: 'Check-out',
  INTERNAL: 'Nội bộ',
  OPERATIONS: 'Vận hành',
  MAINTENANCE: 'Bảo trì',
  INCIDENT: 'Sự cố',
  LEAD: 'Khách hàng tiềm năng',
  CONTACTED: 'Đã liên hệ',
  QUALIFIED: 'Đủ điều kiện',
  PROPOSAL: 'Đã gửi đề xuất',
  NEGOTIATION: 'Đang thương lượng',
  WON: 'Thành công',
  LOST: 'Không thành công',
  PEAK: 'Cao điểm',
  OFF_PEAK: 'Thấp điểm',
  PREPAID: 'Trả trước',
  PAY_ON_USE: 'Trả khi sử dụng',
  NET_7: 'Công nợ 7 ngày',
  NET_15: 'Công nợ 15 ngày',
  NET_30: 'Công nợ 30 ngày',
  INFO: 'Thông tin',
  WARNING: 'Cảnh báo',
  CRITICAL: 'Nghiêm trọng',
  RECEIPT: 'Nhập kho',
  SALE: 'Bán hàng',
  ADJUSTMENT: 'Điều chỉnh',
  DAMAGE: 'Hư hỏng',
  LOSS: 'Thất thoát',
  RETURN: 'Trả hàng',
  TRANSFER: 'Điều chuyển',
};
export const vi = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '—';
  const text = String(value);
  if (labels[text]) return labels[text];
  return text
    .replaceAll('_', ' ')
    .toLocaleLowerCase('vi-VN')
    .replace(/^./u, (letter) => letter.toLocaleUpperCase('vi-VN'));
};
export function Status({ value }: { value: string }) {
  return (
    <span className={`badge ${value === 'ACTIVE' || value === 'PAID' ? 'active' : 'inactive'}`}>
      {vi(value)}
    </span>
  );
}
export function When({ value }: { value: string | null }) {
  const { user } = useAuth();
  return <>{value ? date(value, user?.preferences) : '—'}</>;
}
export function Select({
  name,
  label,
  values,
  value = '',
  required = false,
  children,
}: {
  name: string;
  label: string;
  values: readonly string[];
  value?: string;
  required?: boolean;
  children?: ReactNode;
}) {
  return (
    <label>
      {label}
      <select aria-label={label} name={name} defaultValue={value} required={required}>
        {children}
        {values.map((v) => (
          <option key={v} value={v}>
            {vi(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
export function BranchSelect({
  value,
  name = 'branchId',
  optional = false,
}: {
  value?: string;
  name?: string;
  optional?: boolean;
}) {
  const { user } = useAuth();
  return (
    <label>
      Cơ sở
      <select
        aria-label="Cơ sở"
        name={name}
        defaultValue={value ?? user?.activeBranch ?? ''}
        required={!optional}
      >
        {optional && <option value="">Tất cả cơ sở</option>}
        {user?.branches.map((b) => (
          <option key={b._id} value={b._id}>
            {b.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function BranchChecks({ selected = [] }: { selected?: string[] }) {
  const { user } = useAuth();
  return (
    <fieldset>
      <legend>Cơ sở áp dụng</legend>
      {user?.branches.map((b) => (
        <label className="check" key={b._id}>
          <input
            type="checkbox"
            name="branchIds"
            value={b._id}
            defaultChecked={selected.includes(b._id)}
          />
          {b.name}
        </label>
      ))}
    </fieldset>
  );
}
