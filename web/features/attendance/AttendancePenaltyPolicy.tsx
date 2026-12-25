import { useEffect, useState } from 'react';
import { api } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, PageTitle, useResource } from "../../shared/ui/components";
import { WorkforceNavigation } from "../workforce/public/WorkforceNavigation";
import type { z } from 'zod';
import { attendancePenaltyPolicyInput, type PenaltyRule } from "../../../shared/attendance-penalty";
type Policy = z.infer<typeof attendancePenaltyPolicyInput>;
const initial: Policy = {
  version: 0,
  effectiveFrom: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }),
  minuteRounding: 'CEIL',
  latePenaltyEnabled: false,
  earlyLeavePenaltyEnabled: false,
  lateRules: [],
  earlyLeaveRules: [],
  missingCheckIn: { enabled: true, handling: 'MANAGER_REVIEW', explanation: '', amount: 0 },
  missingCheckOut: { enabled: true, handling: 'MANAGER_REVIEW', explanation: '', amount: 0 },
  active: false,
  reason: '',
};
export default function AttendancePenaltyPolicy() {
  const auth = useAuth(),
    resource = useResource<{ current: Policy | null; history: Policy[] }>(
      '/attendance-penalty-policy',
    );
  const [policy, setPolicy] = useState<Policy>(initial),
    [notice, setNotice] = useState(''),
    [saved, setSaved] = useState(JSON.stringify(initial));
  useEffect(() => {
    const next = resource.data?.current
      ? {
          ...initial,
          ...resource.data.current,
          missingCheckIn: { ...initial.missingCheckIn, ...resource.data.current.missingCheckIn },
          missingCheckOut: { ...initial.missingCheckOut, ...resource.data.current.missingCheckOut },
          reason: '',
        }
      : initial;
    setPolicy(next);
    setSaved(JSON.stringify(next));
  }, [resource.data]);
  const dirty = JSON.stringify(policy) !== saved;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const manage = auth.hasPermission('attendance_penalty.manage');
  const fields = (
    <fieldset disabled={!manage}>
      <label>
        <input
          type="checkbox"
          checked={policy.active}
          onChange={(e) => setPolicy({ ...policy, active: e.target.checked })}
        />{' '}
        Bật chính sách phạt
      </label>
      <label>
        Ngày hiệu lực
        <input
          type="date"
          value={policy.effectiveFrom}
          onChange={(e) => setPolicy({ ...policy, effectiveFrom: e.target.value })}
          required
        />
      </label>
      <p>
        Chưa có quy tắc phạt tiền được phê duyệt: hệ thống không tạo mới khoản phạt tiền kỷ luật.
        Mức tiền lịch sử chỉ để đối chiếu.
      </p>
      <p>
        Làm tròn lên phút phạt: trễ 3 phút 24 giây = 4 phút. Mức phạt đã tạo giữ nguyên khi đổi
        policy.
      </p>
      {(['late', 'earlyLeave'] as const).map((type) => {
        const key = type === 'late' ? 'lateRules' : 'earlyLeaveRules',
          enableKey = type === 'late' ? 'latePenaltyEnabled' : 'earlyLeavePenaltyEnabled';
        const update = (index: number, patch: Partial<PenaltyRule>) =>
          setPolicy({
            ...policy,
            [key]: policy[key].map((rule, i) => (i === index ? { ...rule, ...patch } : rule)),
          });
        return (
          <section key={type} className="panel">
            <h3>{type === 'late' ? 'PHẠT ĐI TRỄ' : 'PHẠT VỀ SỚM'}</h3>
            <label>
              <input
                type="checkbox"
                checked={policy[enableKey]}
                onChange={(e) => setPolicy({ ...policy, [enableKey]: e.target.checked })}
              />{' '}
              Bật phạt {type === 'late' ? 'đi trễ' : 'về sớm'}
            </label>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Từ phút</th>
                    <th>Đến phút (trống = không giới hạn)</th>
                    <th>Số tiền (VND)</th>
                    <th>Nội dung</th>
                    <th>Bật</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {policy[key].map((rule, index) => (
                    <tr key={rule.ruleId}>
                      <td>
                        <input
                          aria-label={`${type} từ phút ${index + 1}`}
                          type="number"
                          min="0"
                          value={rule.fromMinutes}
                          onChange={(e) => update(index, { fromMinutes: Number(e.target.value) })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`${type} đến phút ${index + 1}`}
                          type="number"
                          min="0"
                          value={rule.toMinutes ?? ''}
                          onChange={(e) =>
                            update(index, {
                              toMinutes: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`${type} tiền ${index + 1}`}
                          type="number"
                          min="0"
                          step="1"
                          value={rule.amount}
                          onChange={(e) => update(index, { amount: Number(e.target.value) })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`${type} nội dung ${index + 1}`}
                          value={rule.note}
                          minLength={3}
                          onChange={(e) => update(index, { note: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          aria-label={`${type} bật ${index + 1}`}
                          type="checkbox"
                          checked={rule.active}
                          onChange={(e) => update(index, { active: e.target.checked })}
                        />
                      </td>
                      <td>
                        {manage && (
                          <button
                            type="button"
                            onClick={() =>
                              setPolicy({
                                ...policy,
                                [key]: policy[key].filter((_, i) => i !== index),
                              })
                            }
                          >
                            Bỏ mức
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {manage && (
              <button
                type="button"
                onClick={() =>
                  setPolicy({
                    ...policy,
                    [key]: [
                      ...policy[key],
                      {
                        ruleId: crypto.randomUUID(),
                        fromMinutes: 1,
                        toMinutes: null,
                        amount: 0,
                        note: type === 'late' ? 'Đi trễ' : 'Về sớm',
                        active: true,
                      },
                    ],
                  })
                }
              >
                + Thêm mức
              </button>
            )}
          </section>
        );
      })}
      {(['missingCheckIn', 'missingCheckOut'] as const).map((key) => (
        <section className="panel" key={key}>
          <h3>
            {key === 'missingCheckIn'
              ? 'PHẠT KHÔNG CHẤM CÔNG VÀO CA'
              : 'PHẠT KHÔNG CHẤM CÔNG RA CA'}
          </h3>
          <label>
            <input
              type="checkbox"
              checked={policy[key].enabled}
              onChange={(e) =>
                setPolicy({ ...policy, [key]: { ...policy[key], enabled: e.target.checked } })
              }
            />
            {key === 'missingCheckIn' ? 'Bật phạt thiếu giờ vào' : 'Bật phạt thiếu giờ ra'}
          </label>
          <label>
            Số tiền phạt mỗi ca (VND)
            <input
              type="number"
              min="0"
              step="1"
              value={policy[key].amount}
              onChange={(e) =>
                setPolicy({ ...policy, [key]: { ...policy[key], amount: Number(e.target.value) } })
              }
            />
          </label>
          <label>
            Cách xử lý
            <select
              value={policy[key].handling}
              onChange={(e) =>
                setPolicy({
                  ...policy,
                  [key]: {
                    ...policy[key],
                    handling: e.target.value as 'MANAGER_REVIEW' | 'REMINDER',
                  },
                })
              }
            >
              <option value="MANAGER_REVIEW">Yêu cầu Manager xác nhận công</option>
              <option value="REMINDER">Nhắc bổ sung bằng chứng</option>
            </select>
          </label>
          <label>
            Nội dung
            <textarea
              maxLength={500}
              value={policy[key].explanation}
              onChange={(e) =>
                setPolicy({ ...policy, [key]: { ...policy[key], explanation: e.target.value } })
              }
            />
          </label>
          <p>
            Không tự tạo giờ chấm công, giờ tính lương hoặc khoản phạt tiền. Công thiếu bằng chứng
            vẫn cần quyết định hợp lệ trước khi trả lương.
          </p>
        </section>
      ))}
      {manage && (
        <label>
          Lý do thay đổi
          <textarea
            value={policy.reason}
            minLength={3}
            required
            onChange={(e) => setPolicy({ ...policy, reason: e.target.value })}
          />
        </label>
      )}
    </fieldset>
  );
  return (
    <>
      <WorkforceNavigation area="PAYROLL" />
      <PageTitle
        eyebrow="NHÂN SỰ · LƯƠNG & OT"
        title="Cấu hình chấm công / phạt"
        description="Phạt chỉ áp dụng sau quyết định không chấp nhận. Base lương giữ theo ca hoặc lương tháng."
      />
      {resource.error && <p role="alert">{resource.error}</p>}
      {notice && <p className="success">{notice}</p>}
      {manage ? (
        <Form
          submit="Lưu phiên bản policy"
          onSave={async () => {
            const body = {
              version: policy.version,
              effectiveFrom: policy.effectiveFrom,
              minuteRounding: policy.minuteRounding,
              active: policy.active,
              latePenaltyEnabled: policy.latePenaltyEnabled,
              earlyLeavePenaltyEnabled: policy.earlyLeavePenaltyEnabled,
              lateRules: policy.lateRules,
              earlyLeaveRules: policy.earlyLeaveRules,
              missingCheckIn: policy.missingCheckIn,
              missingCheckOut: policy.missingCheckOut,
              reason: policy.reason,
            };
            const validation = attendancePenaltyPolicyInput.safeParse(body);
            if (!validation.success)
              throw new Error(validation.error.issues.map((issue) => issue.message).join(' '));
            await api('/attendance-penalty-policy', { method: 'POST', body });
            setNotice('Đã lưu policy. Các deduction đã tạo được giữ nguyên.');
            resource.reload();
          }}
        >
          {fields}
        </Form>
      ) : (
        fields
      )}
      <p>
        {dirty ? 'Có thay đổi chưa lưu · ' : ''}
        Phiên bản hiện tại: {resource.data?.current?.version ?? 'Chưa cấu hình'} ·{' '}
        {resource.data?.history.length ?? 0} phiên bản được lưu.
      </p>
    </>
  );
}
