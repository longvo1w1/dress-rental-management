// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import AttendancePage from "../web/features/attendance/Attendance";

vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: {
      _id: 'employee-1',
      preferences: {},
      permissions: ['attendance.view', 'attendance.check_in'],
    },
    hasPermission: (permission: string) =>
      ['attendance.view', 'attendance.check_in', 'attendance.check_out'].includes(permission),
  }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([false, true])(
  'selects next unchecked shift after a processed shift (recognized without checkout=%s)',
  async (resolved) => {
    HTMLDialogElement.prototype.showModal = vi.fn();
    const now = new Date();
    const date = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
    const rows = [0, 1, 2].map((index) => ({
      status: index === 0 ? (resolved ? 'RESOLVED' : 'COMPLETED') : 'SCHEDULED',
      processingStatus: index === 0 && resolved ? 'RESOLVED' : undefined,
      recognizedMinutes: index === 0 && resolved ? 240 : undefined,
      schedule: {
        _id: `shift-${index}`,
        employeeId: 'employee-1',
        date,
        startTime: new Date(+now + (index - 1) * 4 * 3600000).toISOString(),
        endTime: new Date(+now + index * 4 * 3600000).toISOString(),
        assignment: `Position ${index}`,
      },
      attendance:
        index === 0
          ? {
              _id: 'attendance-first',
              checkInAt: new Date(+now - 4 * 3600000).toISOString(),
              checkOutAt: resolved ? null : now.toISOString(),
              status: 'PRESENT',
            }
          : null,
      adjustment: null,
      timing: { workedMinutes: 240 },
    }));
    const fetcher = vi.fn(
      async (url: RequestInfo | URL, options?: RequestInit) =>
        new Response(
          JSON.stringify(
            String(url).includes('attendance-periods')
              ? { items: [] }
              : options?.method === 'POST'
                ? {}
                : {
                    items: rows,
                    summary: {},
                    serverTime: now.toISOString(),
                    policy: {},
                    branchName: 'Demo',
                  },
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    vi.stubGlobal('fetch', fetcher);
    render(
      <MemoryRouter>
        <AttendancePage />
      </MemoryRouter>,
    );
    const select = await screen.findByRole('combobox', { name: 'Ca chấm công' });
    expect(select).toHaveValue('shift-1');
    fireEvent.change(select, { target: { value: 'shift-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vào ca' }));
    fireEvent.click(screen.getByText('Xác nhận vào ca', { selector: 'button' }));
    await waitFor(() =>
      expect(fetcher.mock.calls.some(([, options]) => options?.method === 'POST')).toBe(true),
    );
    const options = fetcher.mock.calls.find(([, options]) => options?.method === 'POST')![1]!;
    expect(JSON.parse(String(options.body)).scheduleId).toBe('shift-2');
  },
);

it('warns about required unfinished tasks and still allows checkout', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  const now = new Date();
  const row = {
    status: 'IN_PROGRESS',
    employee: { _id: 'employee-1', fullName: 'Nhân viên', employeeCode: 'EMP1' },
    schedule: {
      _id: 'schedule-1',
      employeeId: 'employee-1',
      date: now.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
      startTime: now.toISOString(),
      endTime: new Date(now.getTime() + 3600000).toISOString(),
      assignment: 'Quầy',
    },
    attendance: { _id: 'attendance-1', checkInAt: now.toISOString(), checkOutAt: null },
    adjustment: null,
    timing: {
      workedMinutes: 10,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      earlyCheckInMinutes: 0,
      lateCheckOutMinutes: 0,
      overtimeCandidateMinutes: 0,
    },
  };
  const board = {
    items: [row],
    summary: { scheduled: 1, working: 1, completed: 0, late: 0, absent: 0, issues: 0 },
    policy: {},
    serverTime: now.toISOString(),
    branchName: '79 Sports',
  };
  const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(
      new Response(
        JSON.stringify(
          String(input).includes('/required-tasks')
            ? { items: [{ _id: 'task', title: 'Bàn giao quầy' }] }
            : init?.method === 'POST'
              ? { _id: 'attendance-1' }
              : board,
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <MemoryRouter>
      <AttendancePage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Ra ca' }));
  await screen.findByText('Còn 1 công việc bắt buộc chưa hoàn thành.');
  expect(screen.getByText('Bàn giao quầy')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Xem công việc' })).toHaveAttribute('href', '/tasks');
  fireEvent.click(screen.getByRole('button', { name: 'Ra ca vẫn được' }));
  await waitFor(() =>
    expect(fetcher.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1),
  );
});

it('requires confirmation and prevents duplicate check-in submission', async () => {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
  const now = new Date(),
    start = new Date(now.getTime() - 10 * 60_000),
    end = new Date(now.getTime() + 4 * 3600_000);
  const board = {
    items: [
      {
        status: 'NOT_CHECKED_IN',
        employee: { _id: 'employee-1', fullName: 'Nhân viên', employeeCode: 'EMP1' },
        schedule: {
          _id: 'schedule-1',
          employeeId: 'employee-1',
          date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(now),
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          assignment: 'Ca quầy',
        },
        attendance: null,
        adjustment: null,
        timing: {
          workedMinutes: null,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          earlyCheckInMinutes: 0,
          lateCheckOutMinutes: 0,
          overtimeCandidateMinutes: 0,
          attendanceEarlyCheckInBufferMinutes: 30,
          attendanceLateCheckOutBufferMinutes: 30,
        },
      },
    ],
    summary: { scheduled: 1, working: 0, completed: 0, late: 0, absent: 0, issues: 1 },
    policy: { attendanceEarlyCheckInBufferMinutes: 30, attendanceLateCheckOutBufferMinutes: 30 },
    serverTime: now.toISOString(),
    branchName: '79 Sports - Cần Thơ',
  };
  let resolvePost!: (value: Response) => void;
  const postResponse = new Promise<Response>((resolve) => {
    resolvePost = resolve;
  });
  const fetcher = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return postResponse;
    return Promise.resolve(
      new Response(JSON.stringify(board), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <MemoryRouter>
      <AttendancePage />
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Vào ca' }));
  expect(screen.getByText('Bạn xác nhận bắt đầu ca làm việc này?')).toBeInTheDocument();
  expect(fetcher.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(0);

  const confirm = screen.getByText('Xác nhận vào ca', { selector: 'button' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  expect(confirm).toBeDisabled();
  expect(screen.getAllByText('Đang chấm công...', { selector: 'button' })).toHaveLength(2);
  for (const button of screen.getAllByText('Đang chấm công...', { selector: 'button' }))
    expect(button).toBeDisabled();
  expect(fetcher.mock.calls.filter((call) => call[1]?.method === 'POST')).toHaveLength(1);
  resolvePost(
    new Response(JSON.stringify({ _id: 'attendance-1' }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  await waitFor(() =>
    expect(screen.queryByText('Bạn xác nhận bắt đầu ca làm việc này?')).not.toBeInTheDocument(),
  );
});
