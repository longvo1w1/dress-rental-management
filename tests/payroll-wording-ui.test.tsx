// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import PayrollBoard from "../web/features/payroll/PayrollBoard";
import { api } from "../web/infrastructure/api";
const fixture = vi.hoisted(() => ({
  status: 'DRAFT',
  admin: false,
  issues: [] as Record<string, unknown>[],
}));
vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    hasPermission: () => true,
    user: { roles: [{ code: fixture.admin ? 'ADMIN' : 'MANAGER' }] },
  }),
}));
vi.mock("../web/infrastructure/api", () => ({
  api: vi.fn(async (path: string) =>
    path.includes('action-validation')
      ? { blockers: [], warnings: [], missingConfigCount: 0 }
      : path === '/payroll-periods/period'
        ? { period: { status: fixture.status } }
        : {},
  ),
  download: vi.fn(),
}));
vi.mock("../web/features/attendance/AttendancePayrollReviews", () => ({ AttendancePayrollReviews: () => null }));
vi.mock("../web/features/workforce/WorkforceNavigation", () => ({ WorkforceNavigation: () => null }));
vi.mock("../web/shared/ui/components", () => ({
  PageTitle: ({ description }: { description: string }) => <p>{description}</p>,
  State: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  Form: () => null,
  Modal: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div>,
  string: () => '',
  useResource: (path: string) => {
    if (path === '/notifications') return { reload: vi.fn(), data: { items: [] } };
    const period = {
      _id: 'period',
      name: 'Nháp cũ',
      periodType: 'WEEKLY',
      from: '2026-10-05',
      to: '2026-10-11',
      status: fixture.status,
    };
    return {
      reload: vi.fn(),
      data: path.startsWith('/payroll-periods?')
        ? { items: [period] }
        : path.endsWith('attendance-check')
          ? {
              issues: fixture.issues,
              ready: !fixture.issues.length,
              summary: {
                total: fixture.issues.length,
                blocking: fixture.issues.length,
                warning: 0,
                info: 0,
              },
            }
          : path
            ? { period, entries: [], metrics: { missingConfigCount: 0 } }
            : undefined,
    };
  },
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  fixture.status = 'DRAFT';
  fixture.admin = false;
  fixture.issues = [];
});
function open() {
  render(
    <MemoryRouter>
      <PayrollBoard />
    </MemoryRouter>,
  );
  fireEvent.change(screen.getByRole('combobox', { name: '' }), { target: { value: 'period' } });
}
it('labels draft as estimated salary and sends through the existing review transitions', async () => {
  open();
  expect(
    screen.getByRole('option', { name: /Lương dự kiến tuần 05\/10–11\/10/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Nháp|DRAFT/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi duyệt bảng lương' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi bảng lương' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Gửi bảng lương' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/payroll-periods/period/send-to-admin', expect.anything()),
  );
  expect(vi.mocked(api).mock.calls.map((x) => x[0])).toEqual([
    '/payroll-periods/period/action-validation?action=approve',
    '/payroll-periods/period/send-to-admin',
  ]);
});
it('resubmits a returned payroll and shows Admin finalization actions only in review', async () => {
  fixture.status = 'RETURNED';
  open();
  expect(screen.getByRole('button', { name: 'Cập nhật lương dự kiến' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi lại bảng lương' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Gửi bảng lương' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Gửi bảng lương' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/payroll-periods/period/send-to-admin', expect.anything()),
  );
  expect(vi.mocked(api).mock.calls.map((x) => x[0])).not.toContain(
    '/payroll-periods/period/resume-correction',
  );
});
it('uses clear Admin action labels', () => {
  fixture.status = 'SUBMITTED_TO_ADMIN';
  fixture.admin = true;
  open();
  expect(screen.getByRole('button', { name: 'Trả lại' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Duyệt & chốt bảng lương' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Gửi duyệt bảng lương' })).not.toBeInTheDocument();
});

it('renders all three counted blockers and offers review links and an explicit recalculation', async () => {
  fixture.issues = ['attendance-one', 'attendance-two', 'period-source'].map((id, index) => ({
    id,
    state: 'STALE',
    blocking: true,
    severity: 'BLOCKING_CRITICAL',
    code: index < 2 ? 'ATTENDANCE_REVIEW_REQUIRED' : 'PAYROLL_RECALCULATION_REQUIRED',
    category: index < 2 ? 'ATTENDANCE' : 'PAYROLL',
    employeeName: '',
    employeeId: index < 2 ? `employee-${index}` : null,
    date: '2026-10-15',
    message: `Reason ${id}`,
    resolution: `Remediation ${id}`,
    entityId: id,
    payrollPeriodId: 'period',
    sourceVersion: { schedule: 4, review: 1 },
  }));
  open();
  expect(document.querySelectorAll('article.payroll-issue')).toHaveLength(3);
  for (const id of ['attendance-one', 'attendance-two', 'period-source']) {
    expect(screen.getByText(`Reason ${id}`, { exact: false })).toBeInTheDocument();
    expect(screen.queryByText(`Issue ID: ${id}`)).not.toBeInTheDocument();
  }
  expect(screen.getAllByRole('button', { name: 'Xử lý ngay' })).toHaveLength(2);
  expect(screen.queryByText(/NOT_RECORDED|ATTENDANCE_REVIEW_REQUIRED/)).not.toBeInTheDocument();
  expect(screen.queryByText('Chi tiết chẩn đoán')).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Tính lại lương dự kiến và kiểm tra blocking' }),
  );
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/payroll-periods/period/calculate', {
      method: 'POST',
      body: {},
    }),
  );
  expect(vi.mocked(api).mock.calls.some(([path]) => path.includes('payroll-review'))).toBe(false);
});

it('links an unallocated monthly salary to the monthly payroll board', () => {
  fixture.issues = [{
    id: 'monthly-allocation',
    state: 'PENDING',
    blocking: true,
    severity: 'BLOCKING_CRITICAL',
    category: 'SALARY',
    code: 'MONTHLY_WEEKLY_PRORATION_UNCONFIGURED',
    employeeId: 'employee',
    employeeName: 'QA',
    message: 'Nhân viên hưởng lương tháng.',
    resolution: 'Kiểm tra bảng lương tháng.',
  }];
  open();
  expect(screen.getByRole('link', { name: 'Mở bảng lương tháng' })).toHaveAttribute(
    'href',
    '/payroll?periodType=MONTHLY',
  );
});
