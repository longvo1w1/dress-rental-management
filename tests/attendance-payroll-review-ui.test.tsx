// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AttendancePayrollReviews } from "../web/features/attendance/AttendancePayrollReviews";
import { api } from "../web/infrastructure/api";
HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close = function () {
  this.removeAttribute('open');
};
const fixture = vi.hoisted(() => ({
  scheduleId: 'schedule',
  employeeId: 'employee',
  date: '2026-10-10',
  signature: 'a'.repeat(64),
  reviewVersion: 0,
  scheduledPaidMinutes: 420,
  paidMinutes: 420,
  exceptions: ['LATE'],
  reviewStatus: 'PENDING',
  lateMinutes: 3,
  lateSeconds: 204,
  latePenaltyMinutes: 4,
  earlyLeaveSeconds: 0,
  earlyLeavePenaltyMinutes: 0,
  startTime: '2026-10-10T07:00:00+07:00',
  endTime: '2026-10-10T14:00:00+07:00',
  checkInAt: '2026-10-10T07:03:24+07:00',
  checkOutAt: '2026-10-10T14:00:00+07:00',
  earlyLeaveMinutes: 0,
  review: null,
}));
const grants = vi.hoisted(() => ({ adjust: true, review: true }));
vi.mock("../web/app/providers/AuthProvider", () => ({
  useAuth: () => ({
    hasPermission: (p: string) =>
      p === 'payroll.adjust' ? grants.adjust : p === 'payroll.review' ? grants.review : true,
  }),
}));
vi.mock("../web/infrastructure/api", async (original) => ({
  ...(await original<typeof import("../web/infrastructure/api")>()),
  api: vi.fn(async () => ({})),
}));
vi.mock("../web/shared/ui/components", async (original) => ({
  ...(await original<typeof import("../web/shared/ui/components")>()),
  useResource: () => ({
    loading: false,
    error: '',
    reload: vi.fn(),
    data: {
      items: [{ ...fixture }],
    },
  }),
}));
afterEach(() => {
  grants.adjust = true;
  grants.review = true;
  cleanup();
  vi.mocked(api).mockClear();
  Object.assign(fixture, {
    exceptionResolution: undefined,
    exceptionStatus: undefined,
    processingStatus: undefined,
    reviewStale: false,
    signature: 'a'.repeat(64),
    reviewVersion: 0,
    exceptions: ['LATE'],
    checkOutAt: '2026-10-10T14:00:00+07:00',
    lateMinutes: 3,
    lateSeconds: 204,
    latePenaltyMinutes: 4,
    earlyLeaveMinutes: 0,
    earlyLeaveSeconds: 0,
    earlyLeavePenaltyMinutes: 0,
  });
});

it('a review-only user sees actual work, proposed minutes and a single completion action without custom payroll adjustment', async () => {
  grants.adjust = false;
  render(<AttendancePayrollReviews periodId="period" names={{}} onReviewed={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Xử lý' }));
  expect(screen.getByRole('radio', { name: /Công nhận đúng giờ thực tế/ })).toBeChecked();
  expect(
    screen.queryByRole('option', { name: 'Điều chỉnh số phút được công nhận' }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Lý do'), {
    target: { value: 'Confirm completed actual evidence' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/employee-schedules/schedule/payroll-review',
      expect.objectContaining({
        body: expect.objectContaining({ workCreditBasis: 'ACTUAL', action: 'ACCEPT_ATTENDANCE' }),
      }),
    ),
  );
  const body = vi.mocked(api).mock.calls.at(-1)![1]!.body as Record<string, unknown>;
  expect(body).not.toHaveProperty('confirmScheduledWork');
  expect(body).not.toHaveProperty('checkInAt');
  expect(body).not.toHaveProperty('checkOutAt');
});

it('a targeted readiness action opens the exact stale review even with no current exceptions', () => {
  Object.assign(fixture, {
    exceptions: [],
    reviewStale: true,
    exceptionResolution: { visible: true, blocking: true, state: 'STALE', owner: 'MANAGER' },
  });
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{}}
      onReviewed={() => {}}
      requestedReview={{ scheduleId: 'schedule', requestId: 'open-one' }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Cần xử lý (1)' })).toBeVisible();
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' })).toBeVisible();
  expect(screen.queryByText('Đã xử lý hết ngoại lệ bắt buộc')).not.toBeInTheDocument();
});

it('separates resolved review history and brings a stale decision back to the pending group', () => {
  Object.assign(fixture, {
    exceptionStatus: 'ACCEPTED',
    processingStatus: 'RESOLVED',
    reviewStale: false,
  });
  const props = { periodId: 'period', names: {}, onReviewed: () => {} };
  const { rerender } = render(<AttendancePayrollReviews {...props} />);
  expect(screen.getByText('Đã xử lý hết ngoại lệ bắt buộc')).toBeVisible();
  expect(
    screen.queryByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Đã xử lý (1)' }));
  expect(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ })).toBeVisible();
  Object.assign(fixture, {
    exceptionStatus: 'PENDING_REVIEW',
    processingStatus: 'PENDING',
    reviewStale: true,
  });
  rerender(<AttendancePayrollReviews {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Cần xử lý (1)' }));
  expect(screen.getByText('Cần Manager duyệt lại')).toBeVisible();
});
it('preserves the review reason across same-branch source refresh and conflict', async () => {
  const props = { periodId: 'period', names: { employee: 'Employee' }, onReviewed: () => {} };
  const { rerender } = render(<AttendancePayrollReviews {...props} sourceVersion={1} />);
  fireEvent.click(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }));
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Keep this reason' } });
  fixture.signature = 'b'.repeat(64);
  fixture.reviewVersion = 1;
  rerender(<AttendancePayrollReviews {...props} sourceVersion={2} />);
  expect(screen.getByLabelText('Lý do')).toHaveValue('Keep this reason');
  expect(screen.getByRole('alert')).toHaveTextContent('Nguồn chấm công đã thay đổi');
  vi.mocked(api).mockRejectedValueOnce(new Error('VERSION_CONFLICT'));
  fireEvent.submit(screen.getByLabelText('Lý do').closest('form')!);
  await waitFor(() => expect(screen.getByText('VERSION_CONFLICT')).toBeVisible());
  expect(screen.getByLabelText('Lý do')).toHaveValue('Keep this reason');
});
it('shows penalty minutes only in the table and exact seconds in read-only details', () => {
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{ employee: 'EMP000018' }}
      onReviewed={() => {}}
      readOnly
    />,
  );
  expect(screen.getByRole('table')).toHaveTextContent('Đi trễ · 4 phút');
  expect(screen.getByRole('table')).not.toHaveTextContent('giây');
  expect(screen.getByRole('table')).not.toHaveTextContent('Về sớm');
  expect(screen.getAllByRole('cell')[1]).not.toHaveTextContent('0 phút');
  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('07:03:24');
  expect(screen.getByRole('dialog')).toHaveTextContent('07:00:00');
  expect(screen.getByRole('dialog')).toHaveTextContent('3 phút 24 giây');
});
it('shows a sub-minute delay as one minute alongside missing checkout', () => {
  Object.assign(fixture, {
    exceptions: ['LATE', 'MISSING_CHECKOUT'],
    lateMinutes: 0,
    lateSeconds: 15,
    latePenaltyMinutes: 1,
  });
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{ employee: 'EMP000011' }}
      onReviewed={() => {}}
    />,
  );
  expect(screen.getByRole('table')).toHaveTextContent('Đi trễ · 1 phút');
  expect(screen.getByRole('table')).toHaveTextContent('Thiếu check-out');
  expect(screen.getAllByRole('cell')[1]).not.toHaveTextContent('0 phút');
  expect(screen.getByRole('table')).not.toHaveTextContent('giây');
});
it('hides zero timing exceptions and displays only the real early departure', () => {
  Object.assign(fixture, {
    exceptions: ['LATE', 'EARLY_LEAVE'],
    lateMinutes: 0,
    lateSeconds: 0,
    latePenaltyMinutes: 0,
    earlyLeaveMinutes: 12,
    earlyLeaveSeconds: 720,
    earlyLeavePenaltyMinutes: 12,
  });
  render(<AttendancePayrollReviews periodId="period" names={{}} onReviewed={() => {}} />);
  expect(screen.getByRole('table')).toHaveTextContent('Về sớm · 12 phút');
  expect(screen.getByRole('table')).not.toHaveTextContent('Đi trễ');
  expect(screen.getAllByRole('cell')[1]).not.toHaveTextContent('0 phút');
});
it('keeps accepting attendance separate from changing paid time', async () => {
  const onReviewed = vi.fn();
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{ employee: 'EMP000018' }}
      onReviewed={onReviewed}
    />,
  );
  expect(screen.getByText('Chờ Manager xử lý')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }));
  fireEvent.click(screen.getByRole('radio', { name: /Công nhận đủ công ca/ }));
  fireEvent.change(screen.getByLabelText('Lý do'), {
    target: { value: 'Chấp nhận đi trễ, giữ công ca' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/employee-schedules/schedule/payroll-review', {
      method: 'POST',
      body: {
        version: 0,
        requestId: expect.any(String),
        signature: 'a'.repeat(64),
        status: 'ACCEPTED',
        action: 'ACCEPT_ATTENDANCE',
        workCreditBasis: 'SCHEDULED',
        confirmScheduledWork: true,
        approvedPaidMinutes: null,
        deductionAmount: 0,
        reason: 'Chấp nhận đi trễ, giữ công ca',
      },
    }),
  );
  expect(onReviewed).toHaveBeenCalledOnce();
});
it('sends approved paid minutes with a reason and keeps raw timestamps out of the request', async () => {
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{ employee: 'EMP000018' }}
      onReviewed={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }));
  fireEvent.change(screen.getByLabelText('Quyết định'), {
    target: { value: 'ATTENDANCE_TIME_ADJUSTMENT' },
  });
  fireEvent.change(screen.getByLabelText('Bắt đầu được công nhận · Ngày'), {
    target: { value: '2026-10-10' },
  });
  fireEvent.change(screen.getByLabelText('Bắt đầu được công nhận · Giờ (24h)'), {
    target: { value: '07:00' },
  });
  fireEvent.change(screen.getByLabelText('Kết thúc được công nhận · Ngày'), {
    target: { value: '2026-10-10' },
  });
  fireEvent.change(screen.getByLabelText('Kết thúc được công nhận · Giờ (24h)'), {
    target: { value: '14:00' },
  });
  fireEvent.change(screen.getByLabelText('Phút công được công nhận'), { target: { value: '390' } });
  fireEvent.change(screen.getByLabelText('Lý do'), {
    target: { value: 'Điều chỉnh công được xác nhận' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith('/employee-schedules/schedule/payroll-review', {
      method: 'POST',
      body: {
        version: 0,
        signature: 'a'.repeat(64),
        status: 'APPROVED',
        action: 'ATTENDANCE_TIME_ADJUSTMENT',
        requestId: expect.any(String),
        resolution: {
          startAt: '2026-10-10T00:00:00Z',
          endAt: '2026-10-10T07:00:00Z',
          paidMinutes: 390,
        },
        approvedPaidMinutes: 390,
        deductionAmount: 0,
        reason: 'Điều chỉnh công được xác nhận',
      },
    }),
  );
});

it('requires explicit recognition without prefilled end time for missing checkout', () => {
  fixture.exceptions = ['MISSING_CHECKOUT'];
  fixture.checkOutAt = null as unknown as string;
  render(<AttendancePayrollReviews periodId="period" names={{}} onReviewed={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Giữ nguyên công ca:/ }));
  expect(screen.getByLabelText('Kết thúc được công nhận · Ngày')).toHaveValue('');
  expect(screen.getByLabelText('Kết thúc được công nhận · Giờ (24h)')).toHaveValue('');
  expect(screen.getByLabelText('Phút công được công nhận')).toHaveValue(420);
  fireEvent.change(screen.getByLabelText('Lý do'), { target: { value: 'Evidence verified' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' }));
  expect(api).not.toHaveBeenCalled();
});

it('confirms full scheduled work deliberately without a fabricated checkout input', async () => {
  fixture.exceptions = ['MISSING_CHECKOUT'];
  fixture.checkOutAt = null as unknown as string;
  render(<AttendancePayrollReviews periodId="period" names={{}} onReviewed={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /Xử lý|Duyệt lại|Xem quyết định/ }));
  const checkbox = screen.getByRole('checkbox', { name: /Giữ nguyên công ca:/ });
  expect(checkbox).toBeChecked();
  expect(screen.queryByLabelText('Kết thúc được công nhận · Ngày')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Lý do'), {
    target: { value: 'Verified full scheduled work' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận công và hoàn tất review' }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith(
      '/employee-schedules/schedule/payroll-review',
      expect.objectContaining({
        body: expect.objectContaining({ confirmScheduledWork: true, action: 'ACCEPT_ATTENDANCE' }),
      }),
    ),
  );
  const body = vi.mocked(api).mock.calls.at(-1)![1]!.body as Record<string, unknown>;
  expect(body).not.toHaveProperty('resolution');
  expect(body).not.toHaveProperty('checkOutAt');
});

it('allows a correction request for locked payroll and reports pending instead of approved', async () => {
  vi.mocked(api).mockResolvedValueOnce({
    status: 'PENDING_CORRECTION',
    message: 'Đã ghi nhận đề xuất, chưa sửa kỳ khóa.',
  });
  render(
    <AttendancePayrollReviews
      periodId="period"
      names={{}}
      onReviewed={() => {}}
      readOnly
      correctionOnly
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu điều chỉnh' }));
  fireEvent.change(screen.getByLabelText('Lý do'), {
    target: { value: 'Correction evidence verified' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu điều chỉnh' }));
  expect(await screen.findByRole('status')).toHaveTextContent('chưa sửa kỳ khóa');
});
