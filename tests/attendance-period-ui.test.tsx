// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AttendancePeriods } from "../web/features/attendance/AttendancePeriods";
const fixture = vi.hoisted(() => ({ historical: false }));
vi.mock("../web/app/providers/AuthProvider", () => ({ useAuth: () => ({ hasPermission: () => true }) }));
vi.mock("../web/features/attendance/AttendancePayrollReviews", () => ({
  AttendancePayrollReviews: ({ readOnly }: { readOnly: boolean }) => (
    <p>{readOnly ? 'Lịch sử chỉ đọc' : 'Xử lý ngoại lệ'}</p>
  ),
}));
vi.mock("../web/shared/ui/components", () => ({
  useResource: (path: string) => {
    const period = {
      _id: 'period',
      from: '2026-10-05',
      to: '2026-10-11',
      ...(fixture.historical ? { snapshot: {} } : {}),
    };
    return {
      reload: vi.fn(),
      data:
        path === '/attendance-periods'
          ? { items: [period] }
          : path
            ? { period, evidence: { employeeCount: 18, exceptionCount: 4, unresolved: 0 } }
            : undefined,
    };
  },
}));
afterEach(() => {
  cleanup();
  fixture.historical = false;
});
it('shows source review without attendance approval actions or statuses', () => {
  render(<AttendancePeriods />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'period' } });
  expect(screen.getByText('Xử lý ngoại lệ')).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: /Chốt công|Gửi Admin|Trả lại/ }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText(/Chờ Admin chốt|Đã chốt công/)).not.toBeInTheDocument();
});
it('preserves historical evidence as read-only', () => {
  fixture.historical = true;
  render(<AttendancePeriods />);
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'period' } });
  expect(screen.getByText('Lịch sử chỉ đọc')).toBeInTheDocument();
});
