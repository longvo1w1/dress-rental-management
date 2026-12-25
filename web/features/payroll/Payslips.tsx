import { useState } from 'react';
import { useAuth } from "../../app/providers/AuthProvider";
import { vnd } from "../../shared/business";
import { Modal, PageTitle, State, useResource } from "../../shared/ui/components";

type Payslip = {
  _id: string;
  status: 'FINALIZED' | 'PAID' | 'CONFIG_MISSING';
  publishedAt: string;
  snapshot: {
    period: { name: string; from: string; to: string };
    payType: string;
    workedMinutes: number;
    overtimeMinutes: number;
    basePay: number;
    overtimePay: number;
    allowances: number;
    bonus: number;
    commission: number;
    deductions: number;
    advances: number;
    adjustments: number;
    grossPay: number;
    netPay: number;
  };
};

export default function PayslipsPage() {
  const auth = useAuth();
  return <PayslipsContent key={`${auth.user?._id}-${auth.user?.activeBranch}`} />;
}
function PayslipsContent() {
  const auth = useAuth();
  const resource = useResource<{ items: Payslip[] }>(
      '/payslips/me',
      `${auth.user?._id}-${auth.user?.activeBranch}`,
    ),
    [selected, setSelected] = useState<Payslip | null>(null);
  return (
    <>
      <PageTitle
        eyebrow="HỒ SƠ CỦA TÔI"
        title="Phiếu lương"
        description="Chỉ hiển thị phiếu lương đã được chốt chính thức của bạn."
      />
      <State
        loading={resource.loading}
        error={resource.error}
        retry={resource.reload}
        empty={resource.data?.items.length === 0}
      >
        <div className="payslip-list">
          {resource.data?.items.map((item) => (
            <button key={item._id} onClick={() => setSelected(item)}>
              <span>
                {item.snapshot.period.from} – {item.snapshot.period.to}
              </span>
              <strong>
                {item.status === 'CONFIG_MISSING'
                  ? 'Chưa đủ cấu hình lương'
                  : vnd(item.snapshot.netPay)}
              </strong>
              <small>
                {item.status === 'CONFIG_MISSING'
                  ? 'Cần bổ sung'
                  : item.status === 'PAID'
                    ? 'Đã thanh toán'
                    : 'Đã chốt'}
              </small>
            </button>
          ))}
        </div>
      </State>
      {selected && (
        <Modal
          title={`Phiếu lương · ${selected.snapshot.period.name}`}
          close={() => setSelected(null)}
        >
          <div className="attendance-detail">
            {selected.status === 'CONFIG_MISSING' && (
              <p className="warning">
                <span>Trạng thái</span>
                <b>Chưa đủ cấu hình lương — số tiền chưa phải lương chính thức.</b>
              </p>
            )}
            <p>
              <span>Giờ làm</span>
              <b>{(selected.snapshot.workedMinutes / 60).toFixed(1)} giờ</b>
            </p>
            <p>
              <span>Thời gian OT</span>
              <b>{(selected.snapshot.overtimeMinutes / 60).toFixed(1)} giờ</b>
            </p>
            {selected.status !== 'CONFIG_MISSING' && (
              <>
                <p>
                  <span>Lương chính</span>
                  <b>{vnd(selected.snapshot.basePay)}</b>
                </p>
                <p>
                  <span>OT</span>
                  <b>{vnd(selected.snapshot.overtimePay)}</b>
                </p>
                <p>
                  <span>Phụ cấp</span>
                  <b>{vnd(selected.snapshot.allowances)}</b>
                </p>
                <p>
                  <span>Thưởng</span>
                  <b>{vnd(selected.snapshot.bonus + selected.snapshot.commission)}</b>
                </p>
                <p>
                  <span>Khấu trừ</span>
                  <b>{vnd(selected.snapshot.deductions + selected.snapshot.advances)}</b>
                </p>
                <p>
                  <span>Gross</span>
                  <b>{vnd(selected.snapshot.grossPay)}</b>
                </p>
                <p>
                  <span>Net</span>
                  <b>{vnd(selected.snapshot.netPay)}</b>
                </p>
              </>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
