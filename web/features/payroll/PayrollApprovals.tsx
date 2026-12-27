import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from "../../app/providers/AuthProvider";
import { PageTitle } from "../../shared/ui/components";
import { PayrollApprovalQueue } from "./PayrollApprovalQueue";
import PayrollBoard from "./PayrollBoard";

export default function PayrollApprovals() {
  const auth = useAuth();
  const [params] = useSearchParams();
  if (!auth.hasPermission('payroll.finalize') && !auth.hasPermission('payroll.return'))
    return <Navigate to="/payroll" replace />;
  return (
    <>
      <PageTitle title="Duyệt & Chốt lương" description="Kiểm tra nguồn, trả lại hoặc chốt các bảng lương đã được gửi." />
      {params.has('periodId') ? <PayrollBoard /> : <PayrollApprovalQueue dedicated />}
    </>
  );
}
