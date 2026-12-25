// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { PayrollNotifications } from "../web/features/payroll/PayrollNotifications";
const fixture = vi.hoisted(() => ({ role: 'ADMIN', selectBranch: vi.fn(async () => undefined) }));
vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    hasPermission: () => true,
    user: { _id: 'admin', activeBranch: 'A', roles: [{ code: fixture.role }] },
    selectBranch: fixture.selectBranch,
  }),
}));
vi.mock("../web/shared/ui/components", () => ({
  State: ({ children, error }: { children: React.ReactNode; error: string }) => (
    <>
      {error && <p role="alert">{error}</p>}
      {children}
    </>
  ),
  useResource: () => ({
    reload: vi.fn(),
    data: {
      items: [
        {
          _id: 'notice',
          branchId: 'B',
          type: 'PAYROLL_SUBMITTED_TO_ADMIN',
          title: 'Pending B',
          readAt: null,
          metadata: { href: '/payroll/approvals?periodId=period&branchId=B&periodType=MONTHLY' },
        },
      ],
    },
  }),
}));
function Location() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
function open() {
  render(
    <MemoryRouter initialEntries={['/payroll/approvals']}>
      <PayrollNotifications />
      <Location />
    </MemoryRouter>,
  );
}
afterEach(() => {
  cleanup();
  fixture.role = 'ADMIN';
  fixture.selectBranch.mockReset().mockResolvedValue(undefined);
});
it('switches assigned branch before opening a notification for an ordinary approver', async () => {
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Pending B' }));
  await waitFor(() => expect(fixture.selectBranch).toHaveBeenCalledWith('B'));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('periodId=period'));
  expect(screen.getByRole('status')).not.toHaveTextContent('branchId=');
});
it('keeps an authorized Super Admin cross-branch deep link', async () => {
  fixture.role = 'SUPER_ADMIN';
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Pending B' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('branchId=B'));
  expect(fixture.selectBranch).not.toHaveBeenCalled();
});
it('does not navigate if branch selection is denied', async () => {
  fixture.selectBranch.mockRejectedValueOnce(new Error('Branch denied'));
  open();
  fireEvent.click(screen.getByRole('link', { name: 'Pending B' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Branch denied'));
  expect(screen.getByRole('status')).not.toHaveTextContent('periodId=');
});
