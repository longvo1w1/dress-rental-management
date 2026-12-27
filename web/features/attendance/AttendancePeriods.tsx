import { useState } from 'react';
import { useAuth } from "../../app/providers/AuthProvider";
import { useResource } from "../../shared/ui/components";
import { AttendancePayrollReviews } from "./AttendancePayrollReviews";

// Historical/technical date-range containers, never an approval workflow.
export function AttendancePeriods() {
  const auth = useAuth();
  const list = useResource<{ items: Array<{ _id: string; from: string; to: string }> }>(
    '/attendance-periods',
  );
  const [selected, setSelected] = useState('');
  const detail = useResource<{
    period: { _id: string; from: string; to: string; snapshot?: unknown };
    evidence?: { employeeCount: number; exceptionCount: number; unresolved: number };
  }>(selected ? `/attendance-periods/${selected}` : '');
  if (!list.data?.items.length) return null;
  return (
    <section className="panel">
      <h2>Khoảng chấm công đã ghi nhận</h2>
      <p>Chấm công là dữ liệu nguồn. Kiểm tra và gửi Admin tại bảng lương tuần hoặc tháng.</p>
      <label>
        Khoảng thời gian{' '}
        <select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Chọn khoảng thời gian</option>
          {list.data.items.map((p) => (
            <option key={p._id} value={p._id}>
              {p.from} – {p.to}
            </option>
          ))}
        </select>
      </label>
      {detail.data?.evidence && (
        <p>
          Nhân viên: {detail.data.evidence.employeeCount} · Ngoại lệ:{' '}
          {detail.data.evidence.exceptionCount} · Chưa xử lý: {detail.data.evidence.unresolved}
        </p>
      )}
      {detail.data && auth.hasPermission('payroll.review') && (
        <AttendancePayrollReviews
          key={selected}
          periodId={selected}
          attendanceDomain
          names={{}}
          readOnly={Boolean(detail.data.period.snapshot)}
          onReviewed={detail.reload}
        />
      )}
    </section>
  );
}
