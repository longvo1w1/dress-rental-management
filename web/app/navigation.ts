import {
  LayoutDashboard,
  ListTodo,
  CalendarDays,
  Users,
  ShoppingCart,
  Wallet,
  ContactRound,
  UserRoundCog,
  CalendarCheck,
  Fingerprint,
  Timer,
  Banknote,
  FileText,
  Package,
  Warehouse,
  ClipboardCheck,
  ChartNoAxesCombined,
  Settings,
  Building2,
  ShieldCheck,
  ScrollText,
  type LucideIcon,
} from 'lucide-react';

export type NavigationItem = {
  path: string;
  name: string;
  permission: string;
  alternativePermissions?: string[];
  additionalPermissions?: string[];
  anyPermissions?: string[];
  icon: LucideIcon;
};
export type NavigationSection = { name: string; icon: LucideIcon; items: NavigationItem[] };
const item = (
  path: string,
  name: string,
  permission: string,
  icon: LucideIcon,
): NavigationItem => ({ path, name, permission, icon });

// Route grants must match App's PermissionGate; secondary view grants are additive.
export const navigationSections: NavigationSection[] = [
  {
    name: 'Tổng quan',
    icon: LayoutDashboard,
    items: [item('/dashboard', 'Tổng quan', 'dashboard.view', LayoutDashboard)],
  },
  {
    name: 'Vận hành',
    icon: ShoppingCart,
    items: [
      item('/orders', 'Đơn thuê', 'rentals.view', ListTodo),
      item('/rentals/new', 'Tạo đơn thuê', 'rentals.create', ShoppingCart),
      item('/handover', 'Giao nhận', 'rentals.view', ClipboardCheck),
    ],
  },
  {
    name: 'Sản phẩm',
    icon: Warehouse,
    items: [
      item('/products', 'Kho trang phục', 'rentals.view', Package),
      {
        ...item('/categories', 'Danh mục', 'settings.update', ListTodo),
        additionalPermissions: ['rentals.view'],
      },
      item('/care', 'Giặt và sửa', 'rentals.view', ClipboardCheck),
    ],
  },
  {
    name: 'Khách hàng',
    icon: Users,
    items: [item('/customers', 'Khách hàng', 'customers.view', ContactRound)],
  },
  {
    name: 'Thu chi',
    icon: Wallet,
    items: [
      item('/expenses', 'Thu chi', 'finance.view', Wallet),
      item('/finance/pending-fees','Chờ đối soát','pricing_policies.reconcile',ClipboardCheck),
      item('/deposits', 'Tiền cọc', 'finance.view', Banknote),
    ],
  },
  {
    name: 'Nhân sự',
    icon: UserRoundCog,
    items: [
      item('/employees', 'Nhân viên', 'employees.view', Users),
      item('/workforce', 'Lịch làm việc', 'schedules.view', CalendarDays),
      item('/workforce/attendance', 'Chấm công', 'attendance.view', Fingerprint),
      item('/workforce/overtime', 'Tăng ca', 'overtime.view', Timer),
      item('/payroll', 'Bảng lương', 'payroll.view', Banknote),
      {
        ...item('/payroll/approvals', 'Duyệt & Chốt lương', 'payroll.view', ClipboardCheck),
        anyPermissions: ['payroll.finalize', 'payroll.return'],
      },
      item('/my-payslips', 'Phiếu lương cá nhân', 'payslip.view_self', FileText),
      item('/workforce/requests', 'Đăng ký lịch tuần', 'schedules.view', CalendarCheck),
      item('/tasks', 'Công việc nội bộ', 'tasks.view', ListTodo),
      item(
        '/workforce/attendance-policy',
        'Chính sách chấm công',
        'attendance_penalty.view',
        ShieldCheck,
      ),
    ],
  },
  {
    name: 'Báo cáo',
    icon: ChartNoAxesCombined,
    items: [item('/reports', 'Báo cáo cửa hàng', 'reports.view', ChartNoAxesCombined)],
  },
  {
    name: 'Quản trị',
    icon: Settings,
    items: [
      item('/branches', 'Cơ sở', 'branches.view', Building2),
      item('/roles', 'Vai trò và quyền', 'roles.view', UserRoundCog),
      item('/audit-logs', 'Nhật ký hệ thống', 'audit.view', ScrollText),
      {
        ...item('/integrations', 'Tích hợp', 'settings.update', Settings),
        additionalPermissions: ['settings.view'],
      },
      item('/settings/rental-policies','Chính sách cho thuê','pricing_policies.view',ClipboardCheck),
      item('/settings', 'Cấu hình hệ thống', 'settings.view', Settings),
    ],
  },
];

export const navigation = navigationSections.flatMap((section) =>
  section.items.map((entry) => ({ ...entry, group: section.name })),
);
export function visibleNavigation(hasPermission: (permission: string) => boolean) {
  return navigationSections
    .map((section) => ({
      ...section,
      items: section.items.filter(
        (entry) =>
          [entry.permission, ...(entry.alternativePermissions ?? [])].some(hasPermission) &&
          (entry.additionalPermissions ?? []).every(hasPermission) &&
          (!entry.anyPermissions || entry.anyPermissions.some(hasPermission)),
      ),
    }))
    .filter((section) => section.items.length > 0);
}
export function isNavigationItemActive(path: string, pathname: string, search = '', hash = '') {
  const target = new URL(path, 'https://navigation.local');
  if (pathname !== target.pathname && !pathname.startsWith(`${target.pathname}/`)) return false;
  if (target.pathname === '/workforce') return pathname === '/workforce';
  if (target.pathname === '/payroll') return pathname === '/payroll';
  if (target.pathname === '/bookings')
    return (
      (new URLSearchParams(search).get('tab') === 'FIXED') ===
      (target.searchParams.get('tab') === 'FIXED')
    );
  if (target.pathname === '/inventory') return hash === target.hash;
  return true;
}
