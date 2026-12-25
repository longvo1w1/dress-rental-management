import { formatTime24, formatDateTime24 } from "../../shared/time-format";
import { useEffect, useRef, useState } from 'react';
import { api } from "../../infrastructure/api";
import { Form, Modal, useResource } from "../../shared/ui/components";
import { useAuth } from "../../app/providers/AuthProvider";
import { ClockInput } from "../../shared/ui/ClockInput";
import { Temporal } from '@js-temporal/polyfill';
import { actualWorkCredit } from "../../../shared/work-credit";
import "../../shared/styles/attendance-review.css";

type ReviewItem = {
  exceptionResolution?: { visible: boolean; blocking: boolean; state: string; owner: string };
  reviewState?: string;
  approvalOwner?: string;
  reviewExplanation?: string | null;
  disciplinePolicy?: {
    version: number;
    effectiveFrom: string;
    instructions: Array<{ handling: string; explanation: string }>;
  } | null;
  staleChanges?: string[];
  previousReview?: ReviewItem['review'];
  reviewerName?: string | null;
  sourceChange?: { actorName?: string; createdAt: string; action: string } | null;
  processingStatus?: string;
  reviewStale?: boolean;
  scheduleId: string;
  employeeId: string;
  employeeName?: string;
  employeeCode?: string;
  date: string;
  signature: string;
  reviewVersion: number;
  scheduledPaidMinutes: number;
  actualPresenceMinutes?: number;
  paidMinutes: number;
  exceptions: string[];
  reviewStatus: string;
  lateMinutes: number;
  lateSeconds?: number;
  earlyLeaveSeconds?: number;
  startTime?: string;
  endTime?: string;
  checkInAt?: string | null;
  checkOutAt?: string | null;
  latePenaltyMinutes?: number;
  earlyLeavePenaltyMinutes?: number;
  exceptionStatus?: string;
  penaltyDeductions?: Array<{
    exceptionType: string;
    amount: number;
    configuredAmount?: number;
    financialTreatment?: string;
    note: string;
    ruleVersion: number;
  }>;
  earlyLeaveMinutes: number;
  review: null | {
    workCreditBasis?: 'ACTUAL' | 'SCHEDULED';
    sourceEvidence?: {
      start: string;
      end: string;
      paidMinutes: number;
      records: Array<{ in: string | null; out: string | null }>;
    };
    resolution?: { source: string; startAt: string; endAt: string; paidMinutes: number };
    action: string;
    reason: string;
    reviewedBy: string;
    reviewedAt?: string;
    deductionAmount: number;
    approvedPaidMinutes: number | null;
  };
};
export type AttendanceReviewSnapshot = {
  items: ReviewItem[];
  timezone?: string;
  evaluatedAt?: string;
};
const status: Record<string, string> = {
  ACCEPTED: 'Đã chấp nhận',
  PENDING_REVIEW: 'Chờ Manager xử lý',
  PENDING: 'Chờ Manager xử lý',
  APPROVED: 'Manager đã duyệt',
  REJECTED: 'Không chấp nhận',
  WAIVED: 'Bỏ qua',
};
const exception: Record<string, string> = {
  LATE: 'Đi trễ',
  EARLY_LEAVE: 'Về sớm',
  MISSING_CHECKIN: 'Thiếu check-in',
  MISSING_CHECKOUT: 'Thiếu check-out',
  MISSING_ATTENDANCE: 'Chưa có chấm công',
  ATTENDANCE_EXCEPTION: 'Vắng / nghỉ phép',
  DUPLICATE_ATTENDANCE: 'Trùng chấm công',
};
const actionLabel: Record<string, string> = {
  APPLY_PENALTY: 'Áp policy phạt',
  ACCEPT_ATTENDANCE: 'Công nhận công',
  ATTENDANCE_TIME_ADJUSTMENT: 'Điều chỉnh phút công được công nhận',
  DEDUCTION: 'Khấu trừ tiền',
  ABSENT: 'Xác nhận vắng',
  PAID_LEAVE: 'Nghỉ phép có lương',
};
function timingMinutes(item: ReviewItem, type: string) {
  return type === 'LATE'
    ? (item.latePenaltyMinutes ?? Math.ceil((item.lateSeconds ?? item.lateMinutes * 60) / 60))
    : (item.earlyLeavePenaltyMinutes ??
        Math.ceil((item.earlyLeaveSeconds ?? item.earlyLeaveMinutes * 60) / 60));
}
function visibleExceptions(item: ReviewItem) {
  return item.exceptions.flatMap((type) => {
    const timed = type === 'LATE' || type === 'EARLY_LEAVE';
    const minutes = timed ? timingMinutes(item, type) : null;
    return timed && !minutes ? [] : [{ type, label: exception[type] ?? type, minutes }];
  });
}
function ExactTiming({
  item,
  timezone = 'Asia/Ho_Chi_Minh',
}: {
  item: ReviewItem;
  timezone?: string;
}) {
  const clock = (value?: string | null) =>
    value
      ? formatTime24(
          new Date(value),
          {
            timeZone: timezone,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          },
          'vi-VN',
        )
      : 'Chưa có';
  const duration = (seconds: number) => `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`;
  return (
    <dl>
      <dt>Ca</dt>
      <dd>
        {clock(item.startTime)} → {clock(item.endTime)}
      </dd>
      <dt>Check-in thực tế</dt>
      <dd>{clock(item.checkInAt)}</dd>
      <dt>Check-out thực tế</dt>
      <dd>{clock(item.checkOutAt)}</dd>
      {!!item.lateSeconds && (
        <>
          <dt>Chênh lệch đi trễ thực tế</dt>
          <dd>{duration(item.lateSeconds)}</dd>
        </>
      )}
      {!!item.earlyLeaveSeconds && (
        <>
          <dt>Chênh lệch về sớm thực tế</dt>
          <dd>{duration(item.earlyLeaveSeconds)}</dd>
        </>
      )}
    </dl>
  );
}
export function AttendancePayrollReviews({
  periodId,
  names,
  onReviewed,
  readOnly = false,
  correctionOnly = false,
  attendanceDomain = false,
  branchId,
  sourceVersion,
  requestedReview,
  reviewSnapshot,
  useReadinessSnapshot = false,
  snapshotError,
}: {
  periodId: string;
  names: Record<string, string>;
  onReviewed: () => void;
  readOnly?: boolean;
  correctionOnly?: boolean;
  attendanceDomain?: boolean;
  branchId?: string;
  sourceVersion?: number;
  requestedReview?: { scheduleId: string; requestId: string };
  reviewSnapshot?: AttendanceReviewSnapshot;
  useReadinessSnapshot?: boolean;
  snapshotError?: string;
}) {
  const auth = useAuth(),
    fetched = useResource<AttendanceReviewSnapshot>(
      useReadinessSnapshot
        ? ''
        : `/${attendanceDomain ? 'attendance-periods' : 'payroll-periods'}/${periodId}/attendance-reviews${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`,
      `${auth.user?.activeBranch ?? ''}:${sourceVersion ?? ''}`,
    );
  const resource = useReadinessSnapshot
    ? {
        data: reviewSnapshot ?? null,
        loading: !reviewSnapshot,
        error: snapshotError ?? '',
        reload: onReviewed,
      }
    : fetched;
  const [selected, setSelected] = useState<ReviewItem | null>(null),
    [inspecting, setInspecting] = useState<ReviewItem | null>(null),
    [action, setAction] = useState('ACCEPT_ATTENDANCE'),
    [refreshing, setRefreshing] = useState(false),
    [override, setOverride] = useState(false);
  const [requestId, setRequestId] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewGroup, setReviewGroup] = useState<'PENDING' | 'RESOLVED'>('PENDING');
  const [confirmScheduledWork, setConfirmScheduledWork] = useState(false);
  const [workCreditBasis, setWorkCreditBasis] = useState<'ACTUAL' | 'SCHEDULED'>('SCHEDULED');
  const [customMinutes, setCustomMinutes] = useState(0);
  const resolved = (item: ReviewItem) =>
    item.exceptionResolution
      ? !item.exceptionResolution.blocking
      : item.processingStatus === 'RESOLVED' ||
        (!item.reviewStale && ['ACCEPTED', 'REJECTED'].includes(item.exceptionStatus ?? ''));
  function openReview(item: ReviewItem) {
    setSelected(item);
    const actual = actualWorkCredit(item);
    setWorkCreditBasis(actual ? 'ACTUAL' : 'SCHEDULED');
    setCustomMinutes(actual?.paidMinutes ?? item.scheduledPaidMinutes);
    setConfirmScheduledWork(
      Number.isSafeInteger(item.scheduledPaidMinutes) &&
        item.scheduledPaidMinutes >= 0 &&
        Boolean(item.startTime && item.endTime),
    );
    setRequestId(crypto.randomUUID());
    setAction('ACCEPT_ATTENDANCE');
    setOverride(false);
  }
  const handledRequest = useRef('');
  useEffect(() => {
    if (
      !requestedReview ||
      handledRequest.current === requestedReview.requestId ||
      !auth.hasPermission('payroll.review') ||
      (readOnly && !correctionOnly)
    )
      return;
    const item = resource.data?.items.find((row) => row.scheduleId === requestedReview.scheduleId);
    if (!item) return;
    handledRequest.current = requestedReview.requestId;
    setReviewGroup('PENDING');
    openReview(item);
  }, [requestedReview, resource.data]);
  const needsResolution = Boolean(
    selected &&
    !['ABSENT', 'PAID_LEAVE', 'APPLY_PENALTY'].includes(action) &&
    (action === 'ATTENDANCE_TIME_ADJUSTMENT' ||
      (workCreditBasis !== 'ACTUAL' &&
        selected.exceptions.some((e) =>
          ['MISSING_ATTENDANCE', 'MISSING_CHECKIN', 'MISSING_CHECKOUT'].includes(e),
        ))),
  );
  const actualProposal = selected ? actualWorkCredit(selected) : null;
  const proposedMinutes = !selected
    ? 0
    : action === 'ABSENT'
      ? 0
      : action === 'ATTENDANCE_TIME_ADJUSTMENT' ||
          (action === 'ACCEPT_ATTENDANCE' &&
            workCreditBasis === 'SCHEDULED' &&
            !confirmScheduledWork)
        ? customMinutes
        : action === 'ACCEPT_ATTENDANCE' && workCreditBasis === 'ACTUAL'
          ? (actualProposal?.paidMinutes ?? 0)
          : selected.scheduledPaidMinutes;
  useEffect(() => {
    setRefreshing(false);
  }, [resource.data]);
  return (
    <section className="panel payroll-issues attendance-review">
      <h3>Review ngoại lệ chấm công</h3>
      <p className="muted">
        Lương cơ bản theo ca đã xếp. Đi trễ / về sớm không tự trừ lương. Ca thiếu chấm công chờ
        quyết định, chưa chốt tiền.
      </p>
      {resource.error && <p role="alert">{resource.error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="scheduler-controls" aria-label="Nhóm review">
        <button aria-pressed={reviewGroup === 'PENDING'} onClick={() => setReviewGroup('PENDING')}>
          Cần xử lý ({resource.data?.items.filter((item) => !resolved(item)).length ?? '…'})
        </button>
        <button
          aria-pressed={reviewGroup === 'RESOLVED'}
          onClick={() => setReviewGroup('RESOLVED')}
        >
          Đã xử lý ({resource.data?.items.filter(resolved).length ?? '…'})
        </button>
      </div>
      {resource.data && !resource.data.items.some((item) => !resolved(item)) && (
        <p role="status">Đã xử lý hết ngoại lệ bắt buộc</p>
      )}
      {resource.data?.items.length === 0 && <p>Không có ngoại lệ.</p>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nhân viên / ngày</th>
              <th>Ngoại lệ</th>
              <th>Dự kiến / Thực tế</th>
              <th>Review</th>
              <th>Người phụ trách / thời điểm duyệt</th>
              <th>Quyết định</th>
            </tr>
          </thead>
          <tbody>
            {resource.data?.items
              .filter((item) => resolved(item) === (reviewGroup === 'RESOLVED'))
              .map((item) => (
                <tr key={item.scheduleId}>
                  <td>
                    {item.employeeName
                      ? `${item.employeeName} ${item.employeeCode ?? ''}`
                      : (names[item.employeeId] ?? 'Nhân viên')}
                    <br />
                    {item.date}
                    {item.startTime && item.endTime && (
                      <small>
                        Ca{' '}
                        {formatTime24(
                          new Date(item.startTime),
                          { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                          'vi-VN',
                        )}
                        –
                        {formatTime24(
                          new Date(item.endTime),
                          { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                          'vi-VN',
                        )}
                      </small>
                    )}
                  </td>
                  <td>
                    {visibleExceptions(item).map(({ type, label, minutes }) => (
                      <div key={type}>
                        {label}
                        {minutes !== null && <> · {minutes} phút</>}
                      </div>
                    ))}
                    {item.exceptions.includes('MISSING_ATTENDANCE') && (
                      <small>Hành động: Xác nhận công / vắng</small>
                    )}
                  </td>
                  <td>
                    <strong>{item.scheduledPaidMinutes} phút dự kiến</strong>
                    <small>
                      Vào{' '}
                      {item.checkInAt
                        ? formatTime24(
                            new Date(item.checkInAt),
                            { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                            'vi-VN',
                          )
                        : 'Chưa có'}
                    </small>
                    <small>
                      Ra{' '}
                      {item.checkOutAt
                        ? formatTime24(
                            new Date(item.checkOutAt),
                            { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                            'vi-VN',
                          )
                        : 'Chưa có'}
                    </small>
                    <small>
                      {actualWorkCredit(item)?.actualMinutes ?? 'Chưa đủ dữ liệu'}
                      {actualWorkCredit(item) ? ' phút thực tế' : ''}
                    </small>
                  </td>
                  <td>
                    <span className="badge">
                      {item.reviewStale
                        ? 'Cần Manager duyệt lại'
                        : item.reviewState === 'APPROVED'
                          ? 'Manager đã duyệt · cần xác nhận công'
                          : item.processingStatus === 'RESOLVED'
                            ? 'Đã xử lý'
                            : status[item.exceptionStatus ?? item.reviewStatus]}
                    </span>
                    {item.reviewExplanation && <p>{item.reviewExplanation}</p>}
                    {item.disciplinePolicy?.instructions.map((instruction, index) => (
                      <p key={index}>
                        Chính sách v{item.disciplinePolicy!.version} ·{' '}
                        {instruction.handling === 'REMINDER'
                          ? 'Nhắc bổ sung bằng chứng'
                          : 'Manager xác nhận công'}
                        {instruction.explanation ? `: ${instruction.explanation}` : ''}
                      </p>
                    ))}
                    {item.staleChanges?.length ? (
                      <small>
                        Thay đổi:{' '}
                        {item.staleChanges
                          .map(
                            (key) =>
                              (
                                ({
                                  start: 'Giờ bắt đầu ca',
                                  end: 'Giờ kết thúc ca',
                                  status: 'Trạng thái ca',
                                  paidMinutes: 'Phút công sau nghỉ',
                                  records: 'Giờ vào/ra, trạng thái hoặc điều chỉnh chấm công',
                                }) as Record<string, string>
                              )[key] ?? key,
                          )
                          .join(', ')}
                      </small>
                    ) : null}
                    {item.sourceChange && (
                      <small>
                        Audit gần nhất: {item.sourceChange.actorName ?? 'Không rõ người thao tác'} ·{' '}
                        {formatDateTime24(
                          new Date(item.sourceChange.createdAt),
                          { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                          'vi-VN',
                        )}
                        . Đối chiếu chi tiết nguồn trước khi duyệt.
                      </small>
                    )}
                    {item.penaltyDeductions?.map((p) => (
                      <div key={p.exceptionType}>
                        {p.note}: {(p.configuredAmount ?? p.amount).toLocaleString('vi-VN')}đ
                        (policy v{p.ruleVersion})
                        {p.financialTreatment === 'REVIEW_ONLY' && (
                          <small>Lưu để xem xét · không khấu trừ lương</small>
                        )}
                      </div>
                    ))}
                  </td>
                  <td>
                    Manager{item.reviewerName && <small>Người duyệt: {item.reviewerName}</small>}
                    {item.review?.reviewedAt && (
                      <small>
                        {formatDateTime24(
                          new Date(item.review.reviewedAt),
                          { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                          'vi-VN',
                        )}
                      </small>
                    )}
                  </td>
                  <td>
                    {item.previousReview && (
                      <details>
                        <summary>Quyết định cũ — không còn hiệu lực</summary>
                        {actionLabel[item.previousReview.action]} · {item.previousReview.reason}
                        {item.previousReview.reviewedAt && (
                          <p>
                            {formatDateTime24(
                              new Date(item.previousReview.reviewedAt),
                              { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                              'vi-VN',
                            )}
                          </p>
                        )}
                      </details>
                    )}
                    {item.review && (
                      <>
                        <strong>
                          {item.review.workCreditBasis === 'ACTUAL'
                            ? 'Công nhận đúng giờ thực tế'
                            : actionLabel[item.review.action]}
                        </strong>
                        <br />
                        {item.review.action === 'ATTENDANCE_TIME_ADJUSTMENT'
                          ? `${item.review.approvedPaidMinutes} phút được duyệt · `
                          : item.review.action === 'DEDUCTION'
                            ? `${item.review.deductionAmount.toLocaleString('vi-VN')}đ · `
                            : ''}
                        {item.review.reason}
                        {item.review.resolution && (
                          <div>
                            {item.review.resolution.paidMinutes} phút được công nhận · Công do
                            Manager xác nhận
                          </div>
                        )}
                      </>
                    )}
                    {(!readOnly || correctionOnly) && auth.hasPermission('payroll.review') && (
                      <button
                        disabled={resource.loading || refreshing}
                        onClick={() => (resolved(item) ? setInspecting(item) : openReview(item))}
                      >
                        {correctionOnly
                          ? 'Yêu cầu điều chỉnh'
                          : item.reviewState === 'APPROVED'
                            ? 'Bổ sung xác nhận công'
                            : item.reviewStale
                              ? 'Duyệt lại'
                              : resolved(item)
                                ? 'Xem quyết định'
                                : 'Xử lý'}
                      </button>
                    )}
                    <button onClick={() => setInspecting(item)}>Chi tiết</button>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {inspecting && (
        <Modal title="Chi tiết thời gian chấm công" close={() => setInspecting(null)}>
          <ExactTiming item={inspecting} timezone={resource.data?.timezone} />
          {(inspecting.review ?? inspecting.previousReview) && (
            <section>
              <h4>Quyết định đã lưu</h4>
              <p>{actionLabel[(inspecting.review ?? inspecting.previousReview)!.action]}</p>
              <p>
                {(inspecting.review ?? inspecting.previousReview)!.approvedPaidMinutes ??
                  inspecting.paidMinutes}{' '}
                phút được công nhận
              </p>
              <p>{(inspecting.review ?? inspecting.previousReview)!.reason}</p>
              <p>{inspecting.reviewerName ?? 'Chưa xác minh tên người duyệt'}</p>
            </section>
          )}
          {auth.hasPermission('audit.view') && (
            <details>
              <summary>Chi tiết chẩn đoán</summary>
              <dl>
                <dt>Ca</dt>
                <dd>{inspecting.scheduleId}</dd>
                <dt>Phiên bản review</dt>
                <dd>{inspecting.reviewVersion}</dd>
                <dt>Nguồn</dt>
                <dd className="review-signature">{inspecting.signature}</dd>
              </dl>
            </details>
          )}
        </Modal>
      )}
      {selected && (
        <Modal title="Quyết định công ca" close={() => setSelected(null)}>
          <p>
            Không thay đổi giờ chấm công gốc. Đây là quyết định công được công nhận để tính lương.
          </p>
          {!readOnly && auth.hasPermission('attendance.adjust') && (
            <a
              href={`/workforce/attendance?date=${selected.date}&timestampScheduleId=${selected.scheduleId}`}
            >
              Sửa giờ chấm công thực tế
            </a>
          )}
          <p>
            Một lần xác nhận lưu quyết định, xử lý các ngoại lệ của ca và cập nhật công, lương dự
            kiến.
          </p>
          {selected.reviewState === 'APPROVED' && (
            <p>
              Đây là bổ sung có kiểm soát cho quyết định cũ thiếu dữ liệu công, không phải bước
              duyệt thứ hai của quyết định hoàn chỉnh.
            </p>
          )}
          {selected.previousReview && (
            <section className="review-source-change">
              <h4>Quyết định trước và nguồn hiện tại</h4>
              <p>{selected.previousReview.reason}. Quyết định cũ được giữ trong lịch sử audit.</p>
              {selected.previousReview.sourceEvidence ? (
                <dl>
                  <dt>Công ca trước → hiện tại</dt>
                  <dd>
                    {selected.previousReview.sourceEvidence.paidMinutes} →{' '}
                    {selected.scheduledPaidMinutes} phút
                  </dd>
                  <dt>Lịch trước</dt>
                  <dd>
                    {formatDateTime24(
                      new Date(selected.previousReview.sourceEvidence.start),
                      { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                      'vi-VN',
                    )}{' '}
                    →{' '}
                    {formatDateTime24(
                      new Date(selected.previousReview.sourceEvidence.end),
                      { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                      'vi-VN',
                    )}
                  </dd>
                  <dt>Giờ vào / ra trước</dt>
                  <dd>
                    {selected.previousReview.sourceEvidence.records.map((r, index) => (
                      <p key={index}>
                        {r.in
                          ? formatDateTime24(
                              new Date(r.in),
                              { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                              'vi-VN',
                            )
                          : 'Thiếu giờ vào'}{' '}
                        →{' '}
                        {r.out
                          ? formatDateTime24(
                              new Date(r.out),
                              { timeZone: resource.data?.timezone ?? 'Asia/Ho_Chi_Minh' },
                              'vi-VN',
                            )
                          : 'Thiếu giờ ra'}
                      </p>
                    ))}
                  </dd>
                </dl>
              ) : (
                <p>
                  Quyết định cũ chưa lưu bằng chứng nguồn chi tiết. Không thể xác minh trường thay
                  đổi; cần đối chiếu chứng từ trước khi xác nhận.
                </p>
              )}
            </section>
          )}
          {resource.data?.items.some(
            (item) =>
              item.scheduleId === selected.scheduleId &&
              (item.signature !== selected.signature ||
                item.reviewVersion !== selected.reviewVersion),
          ) && (
            <p role="alert">
              Nguồn chấm công đã thay đổi. Nội dung nhập được giữ lại; hãy đóng và mở lại quyết định
              để kiểm tra nguồn mới trước khi lưu.
            </p>
          )}
          <Form
            submit={correctionOnly ? 'Gửi yêu cầu điều chỉnh' : 'Xác nhận công và hoàn tất review'}
            onSave={async (data) => {
              setRefreshing(true);
              try {
                if (needsResolution && !(confirmScheduledWork && action === 'ACCEPT_ATTENDANCE')) {
                  const timezone = resource.data?.timezone ?? 'Asia/Ho_Chi_Minh';
                  const from = Temporal.PlainDateTime.from(
                    String(data.get('recognizedStart')),
                  ).toZonedDateTime(timezone, { disambiguation: 'reject' }).epochMilliseconds;
                  const to = Temporal.PlainDateTime.from(
                    String(data.get('recognizedEnd')),
                  ).toZonedDateTime(timezone, { disambiguation: 'reject' }).epochMilliseconds;
                  const minutes = Number(data.get('recognizedPaidMinutes'));
                  if (
                    !Number.isSafeInteger(minutes) ||
                    minutes < 0 ||
                    minutes > selected.scheduledPaidMinutes ||
                    to <= from ||
                    minutes > Math.floor((to - from) / 60000) ||
                    from < +new Date(selected.startTime!) ||
                    to > +new Date(selected.endTime!)
                  )
                    throw new Error(
                      'Kiểm tra khoảng công được công nhận và số phút sau nghỉ; phút công không được vượt khoảng giờ đã xác minh hoặc công ca.',
                    );
                }
                const result = await api<{ status?: string; message?: string }>(
                  `/employee-schedules/${selected.scheduleId}/payroll-review${branchId ? `?branchId=${encodeURIComponent(branchId)}` : ''}`,
                  {
                    method: 'POST',
                    body: {
                      version: selected.reviewVersion,
                      signature: selected.signature,
                      requestId,
                      ...(action === 'ACCEPT_ATTENDANCE' &&
                      (workCreditBasis === 'ACTUAL' || confirmScheduledWork)
                        ? { workCreditBasis }
                        : {}),
                      ...(confirmScheduledWork &&
                      action === 'ACCEPT_ATTENDANCE' &&
                      workCreditBasis === 'SCHEDULED'
                        ? { confirmScheduledWork: true }
                        : {}),
                      ...(needsResolution &&
                      !(
                        confirmScheduledWork &&
                        action === 'ACCEPT_ATTENDANCE' &&
                        workCreditBasis === 'SCHEDULED'
                      )
                        ? {
                            resolution: {
                              startAt: Temporal.PlainDateTime.from(
                                String(data.get('recognizedStart')),
                              )
                                .toZonedDateTime(resource.data?.timezone ?? 'Asia/Ho_Chi_Minh', {
                                  disambiguation: 'reject',
                                })
                                .toInstant()
                                .toString(),
                              endAt: Temporal.PlainDateTime.from(String(data.get('recognizedEnd')))
                                .toZonedDateTime(resource.data?.timezone ?? 'Asia/Ho_Chi_Minh', {
                                  disambiguation: 'reject',
                                })
                                .toInstant()
                                .toString(),
                              paidMinutes: Number(data.get('recognizedPaidMinutes')),
                            },
                          }
                        : {}),
                      status:
                        action === 'APPLY_PENALTY'
                          ? 'REJECTED'
                          : action === 'ACCEPT_ATTENDANCE'
                            ? 'ACCEPTED'
                            : 'APPROVED',
                      action,
                      approvedPaidMinutes:
                        action === 'ATTENDANCE_TIME_ADJUSTMENT'
                          ? Number(
                              data.get(needsResolution ? 'recognizedPaidMinutes' : 'paidMinutes'),
                            )
                          : null,
                      deductionAmount: action === 'DEDUCTION' ? Number(data.get('deduction')) : 0,
                      reason: String(data.get('reason')),
                      ...(override && action === 'APPLY_PENALTY'
                        ? {
                            penaltyOverrides: (['LATE', 'EARLY_LEAVE'] as const)
                              .filter((type) => selected.exceptions.includes(type))
                              .map((exceptionType) => ({
                                exceptionType,
                                amount: Number(data.get(`override-${exceptionType}`)),
                                note: String(data.get('reason')),
                              })),
                          }
                        : {}),
                    },
                  },
                );
                setNotice(
                  result.status === 'PENDING_CORRECTION'
                    ? (result.message ?? 'Đã gửi yêu cầu điều chỉnh kỳ đã khóa.')
                    : 'Đã đồng bộ kết quả duyệt công và dữ liệu lương nháp.',
                );
                setSelected(null);
                if (!useReadinessSnapshot) resource.reload();
                onReviewed();
              } catch (error) {
                setRefreshing(false);
                throw error;
              }
            }}
          >
            {correctionOnly && (
              <p>
                Kỳ lương đã khóa. Thao tác này gửi đề xuất để Admin xét duyệt điều chỉnh trong kỳ
                nháp sau đó, không sửa bảng công hoặc lương đã khóa.
              </p>
            )}
            <p>
              Ca gốc: {selected.scheduledPaidMinutes} phút. Timestamp chấm công và ca gốc được giữ
              nguyên.
            </p>
            <section className="review-comparison" aria-label="So sánh công ca">
              <div>
                <span>Lịch dự kiến</span>
                <strong>{selected.scheduledPaidMinutes} phút</strong>
              </div>
              <div>
                <span>Chấm công thực tế</span>
                <strong>
                  {actualProposal ? `${actualProposal.actualMinutes} phút` : 'Chưa đủ dữ liệu'}
                </strong>
              </div>
              <div>
                <span>Sẽ được tính lương</span>
                <strong aria-live="polite">{proposedMinutes} phút</strong>
              </div>
            </section>
            <ExactTiming item={selected} timezone={resource.data?.timezone} />
            <details>
              <summary>Giờ chính xác</summary>
              <ExactTiming item={selected} timezone={resource.data?.timezone} />
            </details>
            <label>
              Quyết định
              <select value={action} onChange={(e) => setAction(e.target.value)}>
                <option value="ACCEPT_ATTENDANCE">Công nhận giờ công</option>
                {selected.exceptions.some((type) =>
                  [
                    'LATE',
                    'EARLY_LEAVE',
                    'MISSING_CHECKIN',
                    'MISSING_CHECKOUT',
                    'MISSING_ATTENDANCE',
                  ].includes(type),
                ) && (
                  <option value="APPLY_PENALTY">
                    Ghi nhận vi phạm theo policy (không tạo phạt tiền)
                  </option>
                )}
                {auth.hasPermission('payroll.adjust') && (
                  <>
                    <option value="ATTENDANCE_TIME_ADJUSTMENT">
                      Điều chỉnh số phút được công nhận
                    </option>
                    <option value="DEDUCTION">Khấu trừ tiền</option>
                  </>
                )}
                <option value="ABSENT">Xác nhận vắng — không tính công</option>
                <option value="PAID_LEAVE">Nghỉ phép có lương — giữ công ca</option>
              </select>
            </label>
            {action === 'ACCEPT_ATTENDANCE' && (
              <fieldset className="review-basis">
                <legend>Chọn số công được công nhận</legend>
                {actualProposal && (
                  <label>
                    <input
                      type="radio"
                      name="creditBasis"
                      checked={workCreditBasis === 'ACTUAL'}
                      onChange={() => setWorkCreditBasis('ACTUAL')}
                    />
                    Công nhận đúng giờ thực tế · {actualProposal.paidMinutes} phút sau nghỉ
                  </label>
                )}
                <label>
                  <input
                    type="radio"
                    name="creditBasis"
                    checked={workCreditBasis === 'SCHEDULED'}
                    onChange={() => {
                      setWorkCreditBasis('SCHEDULED');
                      setConfirmScheduledWork(true);
                    }}
                  />
                  Công nhận đủ công ca theo chính sách · {selected.scheduledPaidMinutes} phút
                </label>
                <p>
                  Giờ ngoài ca dùng quy trình OT riêng. Nghỉ không lương theo cấu hình ca được loại
                  khỏi phút công; timestamp gốc không thay đổi.
                </p>
              </fieldset>
            )}
            {action === 'APPLY_PENALTY' && (
              <p>
                Phút phạt:{' '}
                {visibleExceptions(selected)
                  .filter((entry) => entry.minutes !== null)
                  .map((entry) => `${entry.label} ${entry.minutes} phút`)
                  .join(' · ')}
                . Base không bị giảm; tiền phạt là deduction riêng.
              </p>
            )}
            {action === 'APPLY_PENALTY' && auth.hasPermission('attendance_penalty.override') && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={override}
                    onChange={(e) => setOverride(e.target.checked)}
                  />{' '}
                  Override mức phạt được duyệt riêng
                </label>
                {override &&
                  (['LATE', 'EARLY_LEAVE'] as const)
                    .filter((type) => selected.exceptions.includes(type))
                    .map((type) => (
                      <label key={type}>
                        Mức phạt {type === 'LATE' ? 'đi trễ' : 'về sớm'} (VND)
                        <input
                          name={`override-${type}`}
                          type="number"
                          step="1"
                          min="0"
                          required
                          defaultValue={
                            selected.penaltyDeductions?.find((p) => p.exceptionType === type)
                              ?.amount ?? 0
                          }
                        />
                      </label>
                    ))}
              </>
            )}
            {needsResolution &&
              action === 'ACCEPT_ATTENDANCE' &&
              workCreditBasis === 'SCHEDULED' && (
                <label>
                  <input
                    type="checkbox"
                    checked={confirmScheduledWork}
                    onChange={(e) => setConfirmScheduledWork(e.target.checked)}
                  />
                  Giữ nguyên công ca: {selected.scheduledPaidMinutes} phút sau nghỉ. Lưu quyết định
                  là xác nhận đã làm đủ công ca. Bỏ chọn để nhập công thực tế được xác minh. Giữ
                  nguyên giờ chấm công gốc.
                </label>
              )}
            {needsResolution && !(confirmScheduledWork && action === 'ACCEPT_ATTENDANCE') && (
              <fieldset>
                <legend>Xác nhận công được công nhận</legend>
                <p>
                  Giờ theo {resource.data?.timezone ?? 'Asia/Ho_Chi_Minh'}. Giữ nguyên giờ chấm công
                  gốc; không tự lấy giờ kết thúc ca. Phút công phải trừ nghỉ không lương; ngoài ca
                  duyệt OT riêng.
                </p>
                <label>
                  Bắt đầu được công nhận
                  <ClockInput
                    aria-label="Bắt đầu được công nhận"
                    name="recognizedStart"
                    type="datetime-local"
                    required
                  />
                </label>
                <label>
                  Kết thúc được công nhận
                  <ClockInput
                    aria-label="Kết thúc được công nhận"
                    name="recognizedEnd"
                    type="datetime-local"
                    required
                  />
                </label>
                <label>
                  Phút công được công nhận
                  <input
                    name="recognizedPaidMinutes"
                    type="number"
                    min="0"
                    step="1"
                    max={selected.scheduledPaidMinutes}
                    defaultValue={customMinutes}
                    onChange={(e) => setCustomMinutes(Number(e.target.value))}
                    required
                  />
                </label>
              </fieldset>
            )}
            {action === 'ATTENDANCE_TIME_ADJUSTMENT' && !needsResolution && (
              <label>
                Phút công được duyệt
                <input
                  name="paidMinutes"
                  type="number"
                  min="0"
                  max={selected.scheduledPaidMinutes}
                  defaultValue={selected.scheduledPaidMinutes}
                  required
                />
              </label>
            )}
            {action === 'DEDUCTION' && (
              <label>
                Số tiền khấu trừ (VND)
                <input name="deduction" type="number" min="0" step="1" required />
              </label>
            )}
            <label>
              Lý do
              <textarea name="reason" minLength={3} required />
            </label>
          </Form>
        </Modal>
      )}
    </section>
  );
}
