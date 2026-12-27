// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import AttendancePage from "../web/features/attendance/Attendance";
const fixture = vi.hoisted(() => ({ pending: true }));
vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { _id: 'manager', preferences: {}, activeBranch: 'branch', branches: [] },
    hasPermission: () => true,
  }),
}));
vi.mock("../web/shared/ui/components", async (original) => ({
  ...(await original<typeof import("../web/shared/ui/components")>()),
  useResource: (path: string) => ({
    loading: false,
    error: '',
    reload: vi.fn(),
    data: path.startsWith('/attendance?')
      ? {
          items: [
            {
              status: 'MISSING_CHECKOUT',
              schedule: {
                _id: 'shift',
                employeeId: 'employee',
                date: '2026-10-14',
                startTime: '2026-10-14T06:00:00+07:00',
                endTime: '2026-10-14T10:00:00+07:00',
                assignment: 'QA',
              },
              employee: { _id: 'employee', fullName: 'Synthetic Employee', employeeCode: 'QA01' },
              attendance: {
                _id: 'punch',
                checkInAt: '2026-10-14T06:00:00+07:00',
                checkOutAt: null,
                status: 'PRESENT',
              },
              adjustment: fixture.pending
                ? {
                    _id: 'request',
                    reason: 'Missing proposed end',
                    status: 'PENDING',
                    checkInAt: '2026-10-14T06:00:00+07:00',
                    checkOutAt: null,
                  }
                : null,
              timing: {
                workedMinutes: null,
                lateMinutes: 0,
                earlyLeaveMinutes: 0,
                earlyCheckInMinutes: 0,
                lateCheckOutMinutes: 0,
                overtimeCandidateMinutes: 0,
              },
            },
          ],
          summary: {},
          serverTime: '2026-10-16T05:00:00Z',
          policy: {},
          branchName: 'QA',
        }
      : { items: [] },
  }),
}));
afterEach(() => {
  cleanup();
  fixture.pending = true;
});
function open() {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  render(
    <MemoryRouter
      initialEntries={['/workforce/attendance?date=2026-10-14&timestampScheduleId=shift']}
    >
      <AttendancePage />
    </MemoryRouter>,
  );
}
it('cannot approve an incomplete timestamp request and gives the separate work-credit route', () => {
  open();
  expect(screen.getByRole('button', { name: 'Duyệt' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Từ chối' })).toBeEnabled();
  expect(screen.getByRole('link', { name: 'Mở quyết định công ca' })).toHaveAttribute(
    'href',
    '/payroll?reviewScheduleId=shift&workDate=2026-10-14',
  );
  expect(screen.getByRole('alert')).toHaveTextContent('không thể duyệt sửa giờ');
});
it('requires both actual timestamps in the separate correction form, without schedule defaults', () => {
  fixture.pending = false;
  open();
  fireEvent.click(screen.getByText('Sửa giờ chấm công thực tế', { selector: 'summary' }));
  const dialog = screen.getByRole('dialog');
  const dates = dialog.querySelectorAll('input[type="date"]');
  expect(dates.length).toBeGreaterThanOrEqual(2);
  for (const input of dates) {
    expect(input).toBeRequired();
    expect(input).toHaveValue('');
  }
});
