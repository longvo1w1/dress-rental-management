import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from "../../app/providers/AuthProvider";

type WorkforceArea = 'SCHEDULE' | 'PAYROLL';

const scheduleItems = [
  { to: '/workforce', label: 'Lịch làm việc', permission: 'schedules.view', end: true },
  { to: '/workforce/requests', label: 'Yêu cầu lịch', permission: 'schedules.view' },
  { to: '/workforce/attendance', label: 'Chấm công', permission: 'attendance.view' },
];

const payrollItems = [
  {
    to: '/payroll?periodType=WEEKLY',
    label: 'Bảng lương tuần',
    permission: 'payroll.view',
    end: true,
  },
  {
    to: '/payroll?periodType=MONTHLY',
    label: 'Bảng lương tháng',
    permission: 'payroll.view',
    end: true,
  },
  { to: '/workforce/overtime', label: 'OT', permission: 'overtime.view' },
  { to: '/workforce/attendance-policy', label: 'Cấu hình', permission: 'attendance_penalty.view' },
];

export function WorkforceNavigation({ area }: { area: WorkforceArea }) {
  const auth = useAuth();
  const location = useLocation();
  const items = area === 'SCHEDULE' ? scheduleItems : payrollItems;
  return (
    <nav
      className="workforce-subnav"
      aria-label={area === 'SCHEDULE' ? 'Lịch và chấm công' : 'Lương và tăng ca'}
    >
      {items
        .filter((item) => auth.hasPermission(item.permission))
        .map((item) => (
          <NavLink
            key={item.to}
            to={(() => {
              const target = new URL(item.to, 'https://local.invalid');
              const context = new URLSearchParams(location.search);
              for (const key of ['date', 'employeeId']) {
                const value = context.get(key);
                if (value) target.searchParams.set(key, value);
              }
              return target.pathname + target.search;
            })()}
            end={item.end}
            className={({ isActive }) =>
              isActive &&
              (!item.to.includes('?') ||
                new URLSearchParams(location.search).get('periodType') ===
                  new URLSearchParams(item.to.split('?')[1]).get('periodType') ||
                (!new URLSearchParams(location.search).has('periodType') &&
                  item.to.endsWith('WEEKLY')))
                ? 'active'
                : ''
            }
          >
            {item.label}
          </NavLink>
        ))}
    </nav>
  );
}
