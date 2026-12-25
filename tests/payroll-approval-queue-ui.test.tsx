// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { PayrollApprovalQueue } from "../web/features/payroll/PayrollApprovalQueue";
const fixture = vi.hoisted(() => ({ role: 'ADMIN', permission: true }));
vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    hasPermission: () => fixture.permission,
    user: { roles: [{ code: fixture.role }], activeBranch: 'A', branches: [] },
  }),
}));
vi.mock("../web/shared/ui/components", () => ({
  State: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useResource: () => ({
    loading: false,
    error: '',
    reload: vi.fn(),
    data: {
      items: [
        {
          _id: 'week',
          name: 'Tuần gửi duyệt',
          from: '2026-10-05',
          to: '2026-10-11',
          branchId: 'A',
          branchName: 'Cần Thơ',
          periodType: 'WEEKLY',
          status: 'SUBMITTED_TO_ADMIN',
          managerName: 'Manager A',
          employeeCount: 2,
          gross: 200000,
          deduction: 10000,
          net: 190000,
          warningCount: 1,
          blockerCount: 0,
        },
        {
          _id: 'month',
          name: 'Tháng gửi duyệt',
          from: '2026-10-01',
          to: '2026-10-31',
          branchId: 'B',
          branchName: 'Branch B',
          periodType: 'MONTHLY',
          status: 'SUBMITTED_TO_ADMIN',
          managerName: 'Manager B',
          employeeCount: 1,
          gross: 6000000,
          deduction: 0,
          net: 6000000,
          warningCount: 0,
          blockerCount: 1,
        },
        {
          _id: 'done',
          name: 'Kỳ đã chốt',
          from: '2026-09-01',
          to: '2026-09-30',
          branchId: 'A',
          periodType: 'MONTHLY',
          status: 'FINALIZED',
          managerName: 'Manager A',
          employeeCount: 1,
          gross: 1,
          deduction: 0,
          net: 1,
        },
      ],
    },
  }),
}));
afterEach(() => {
  cleanup();
  fixture.role = 'ADMIN';
  fixture.permission = true;
});
function open() {
  render(
    <MemoryRouter initialEntries={['/payroll?view=approvals']}>
      <PayrollApprovalQueue />
    </MemoryRouter>,
  );
}
it.each(['ADMIN', 'SUPER_ADMIN'])('shows the shared weekly/monthly queue for %s', (role) => {
  fixture.role = role;
  open();
  expect(screen.getByRole('cell', { name: /Tuần gửi duyệt/ })).toBeInTheDocument();
  expect(screen.getByRole('cell', { name: /Tháng gửi duyệt/ })).toBeInTheDocument();
  expect(screen.queryByRole('cell', { name: /Kỳ đã chốt/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Loại'), { target: { value: 'MONTHLY' } });
  expect(screen.queryByRole('cell', { name: /Tuần gửi duyệt/ })).not.toBeInTheDocument();
  expect(screen.getByRole('cell', { name: /Tháng gửi duyệt/ })).toBeInTheDocument();
});
it('hides queue without an approval grant', () => {
  fixture.role = 'MANAGER';
  fixture.permission = false;
  open();
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
});
it('shows the inbox for a custom delegated approver', () => {
  fixture.role = 'CUSTOM_APPROVER';
  open();
  expect(screen.getByRole('cell', { name: /Tuần gửi duyệt/ })).toBeInTheDocument();
});
it('requires permission and switches to finalized history', () => {
  fixture.permission = false;
  open();
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  cleanup();
  fixture.permission = true;
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Đã chốt' }));
  expect(screen.getByRole('cell', { name: /Kỳ đã chốt/ })).toBeInTheDocument();
  expect(screen.queryByRole('cell', { name: /Tuần gửi duyệt/ })).not.toBeInTheDocument();
});
