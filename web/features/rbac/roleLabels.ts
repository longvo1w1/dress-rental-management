export const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: 'Siêu quản trị',
  OWNER: 'Chủ hệ thống / Chủ cơ sở',
  ADMIN: 'Quản trị viên',
  MANAGER: 'Quản lý',
  CASHIER: 'Lễ tân / Thu ngân / Kho',
  RECEPTIONIST: 'Lễ tân / Thu ngân / Kho',
  STAFF: 'Nhân viên cửa hàng',
  WAREHOUSE: 'Lễ tân / Thu ngân / Kho',
  EMPLOYEE: 'Nhân viên',
};

export const ROLE_DESCRIPTIONS: Record<string, string> = {
  SUPER_ADMIN: 'Toàn quyền quản trị hệ thống, cấu hình và dữ liệu trên tất cả chi nhánh.',
  OWNER: 'Theo dõi toàn bộ hoạt động kinh doanh, tài chính và vận hành cơ sở.',
  ADMIN: 'Quản trị người dùng, cấu hình và hoạt động hệ thống theo phạm vi được giao.',
  MANAGER: 'Quản lý nhân sự, lịch làm việc, chấm công, OT và duyệt bảng lương.',
  CASHIER: 'Phụ trách tiếp nhận khách, bán hàng tại quầy, thanh toán, công nợ và các thao tác kho cơ bản.',
  RECEPTIONIST: 'Phụ trách tiếp nhận khách, bán hàng tại quầy, thanh toán, công nợ và các thao tác kho cơ bản.',
  STAFF: 'Chuẩn bị trang phục, theo dõi ca làm việc và chấm công.',
  WAREHOUSE: 'Phụ trách tiếp nhận khách, bán hàng tại quầy, thanh toán, công nợ và các thao tác kho cơ bản.',
  EMPLOYEE: 'Thực hiện công việc và sử dụng các chức năng được phân quyền.',
};

const ROLE_ORDER = ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'MANAGER', 'CASHIER', 'RECEPTIONIST', 'STAFF', 'WAREHOUSE', 'EMPLOYEE'];

export const getRoleLabel = (code: string, fallback?: string) =>
  ROLE_LABELS[code.toUpperCase()] ?? fallback ?? 'Vai trò tùy chỉnh';

export const getRoleDescription = (code: string, fallback?: string) =>
  ROLE_DESCRIPTIONS[code.toUpperCase()] ?? fallback ?? 'Vai trò tùy chỉnh theo phạm vi quyền được cấp.';

export const compareRoleCodes = (left: string, right: string) => {
  const leftIndex = ROLE_ORDER.indexOf(left.toUpperCase());
  const rightIndex = ROLE_ORDER.indexOf(right.toUpperCase());
  return (leftIndex < 0 ? ROLE_ORDER.length : leftIndex) - (rightIndex < 0 ? ROLE_ORDER.length : rightIndex);
};
