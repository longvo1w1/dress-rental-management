import { PermissionGate, Protected } from './RouteGuards';
import { workspaceFor, landingFor } from '../workspace';
export { PermissionGate } from './RouteGuards';
export { Layout } from '../layouts/Layout';
import { lazy, useState } from 'react';
export { navigation, navigationSections } from '../navigation';
import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { api } from '../../infrastructure/api';
import { Form, Field, State, string } from '../../shared/ui/components';
const Reports = lazy(() => import('../../features/reports/Reports'));
const Ledger = lazy(() => import('../../features/finance/Ledger'));
const Customers = lazy(() => import('../../features/customers/Customers'));
const NewOrder = lazy(() => import('../../features/rentals/NewOrder'));
const Orders = lazy(() => import('../../features/rentals/Orders'));
const Wardrobe = lazy(() => import('../../features/wardrobe/Wardrobe'));
const Dashboard = lazy(() => import('../../features/dashboard/Dashboard'));
const PayrollApprovals = lazy(() => import('../../features/payroll/PayrollApprovals'));

const Employees = lazy(() =>
  import('../../features/employees/Employees').then((m) => ({ default: m.Employees })),
);
const Roles = lazy(() => import('../../features/rbac/Roles').then((m) => ({ default: m.Roles })));
const Branches = lazy(() =>
  import('../../features/branches/Branches').then((m) => ({ default: m.Branches })),
);
const SettingsPage = lazy(() =>
  import('../../features/settings/Settings').then((m) => ({ default: m.SettingsPage })),
);
const AuditLogs = lazy(() =>
  import('../../features/audit/Audit').then((m) => ({ default: m.AuditLogs })),
);
const Workforce = lazy(() => import('../../features/scheduling/WorkforceScheduler'));
const ShiftRequests = lazy(() => import('../../features/scheduling/ShiftRequests'));
const Attendance = lazy(() => import('../../features/attendance/Attendance'));
const Overtime = lazy(() => import('../../features/attendance/Overtime'));
const Payroll = lazy(() => import('../../features/payroll/PayrollBoard'));
const AttendancePenaltyPolicy = lazy(
  () => import('../../features/attendance/AttendancePenaltyPolicy'),
);
const Payslips = lazy(() => import('../../features/payroll/Payslips'));
const Tasks = lazy(() =>
  import('../../features/workforce/InternalTasks').then((m) => ({ default: m.InternalTasksPage })),
);
function Login() {
  const auth = useAuth();
  if (auth.user)
    return <Navigate to={auth.user.forcePasswordChange ? '/change-password' : '/'} replace />;
  return (
    <div className="login">
      <section className="login-story">
        <div className="brand">
          <strong>
            DR<span>●</span>
          </strong>
          <div>
            RENTAL<small>STORE MANAGEMENT</small>
          </div>
        </div>
        <span className="eyebrow">DRESS RENTAL</span>
        <h1>
          Mỗi ngày vận hành.
          <br />
          Một trải nghiệm
          <br />
          <em>chuyên nghiệp.</em>
        </h1>
        <p>Không gian làm việc dành cho đội ngũ Dress Rental.</p>
        <svg aria-hidden="true" width="210" viewBox="0 0 210 105" fill="none"
          stroke="currentColor" opacity=".22" strokeWidth="2">
          <path d="M94 20a11 11 0 1 1 16 10q-5 3-5 10L22 82q-9 7 2 7h162q11 0 2-7l-83-42" />
        </svg>
      </section>
      <section className="login-form">
        <span className="eyebrow">CHÀO MỪNG TRỞ LẠI</span>
        <h1>Đăng nhập</h1>
        <p>Sử dụng tài khoản nhân viên được cấp.</p>
        <Form
          submit="Đăng nhập →"
          onSave={async (data) => auth.login(string(data, 'username'), string(data, 'password'))}
        >
          <label>
            Username hoặc email
            <input name="username" required autoComplete="username" maxLength={254} />
          </label>
          <label>
            Mật khẩu
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
              maxLength={128}
            />
          </label>
        </Form>
        <small>Quên mật khẩu? Liên hệ người quản trị cửa hàng.</small>
      </section>
    </div>
  );
}
function ChangePassword() {
  const auth = useAuth(),
    navigate = useNavigate(),
    [done, setDone] = useState(false);
  if (auth.loading)
    return (
      <State loading error="" retry={() => {}}>
        <></>
      </State>
    );
  if (!auth.user && !done) return <Navigate to="/login" replace />;
  return (
    <div className="password-page">
      <span className="eyebrow">BẢO MẬT TÀI KHOẢN</span>
      <h1>{done ? 'Mật khẩu đã được đổi' : 'Đổi mật khẩu'}</h1>
      {done ? (
        <>
          <p>Các phiên đăng nhập đã được thu hồi. Hãy đăng nhập với mật khẩu mới.</p>
          <button className="primary" onClick={() => navigate('/login')}>
            Đăng nhập lại
          </button>
        </>
      ) : (
        <>
          <p>
            {auth.user?.forcePasswordChange
              ? 'Bạn cần đổi mật khẩu tạm thời trước khi sử dụng hệ thống.'
              : 'Sau khi đổi mật khẩu, tất cả các phiên sẽ được đăng xuất.'}
          </p>
          <Form
            onSave={async (data) => {
              if (string(data, 'newPassword') !== string(data, 'confirm'))
                throw new Error('Mật khẩu xác nhận không khớp.');
              await api('/auth/change-password', {
                method: 'POST',
                body: {
                  currentPassword: string(data, 'currentPassword'),
                  newPassword: string(data, 'newPassword'),
                },
              });
              setDone(true);
              await auth.reload();
            }}
          >
            <label>
              Mật khẩu hiện tại
              <input
                type="password"
                name="currentPassword"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
            <Field
              label="Mật khẩu mới (ít nhất 12 ký tự)"
              name="newPassword"
              type="password"
              required
            />
            <Field label="Xác nhận mật khẩu mới" name="confirm" type="password" required />
          </Form>
          <button onClick={() => void auth.logout()}>Đăng xuất</button>
        </>
      )}
    </div>
  );
}
function Home() {
  const auth = useAuth();
  if (auth.user) {
    const landing = landingFor(workspaceFor(auth.user), auth.hasPermission);
    if (landing === '/dashboard') return <AdminOverview />;
    if (landing) return <Navigate to={landing} replace />;
  }
  return (
    <div className="state">
      <h1>Tài khoản đã sẵn sàng</h1>
      <p>
        Chưa có module khả dụng cho vai trò của bạn trong giai đoạn này. Liên hệ quản trị viên để
        được cấp quyền.
      </p>
    </div>
  );
}
function AdminOverview() {
  return <Dashboard />;
}
export function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/change-password" element={<ChangePassword />} />
      <Route element={<Protected />}>
        <Route
          path="workforce"
          element={
            <PermissionGate permission="schedules.view">
              <Workforce />
            </PermissionGate>
          }
        />
        <Route
          path="workforce/attendance"
          element={
            <PermissionGate permission="attendance.view">
              <Attendance />
            </PermissionGate>
          }
        />
        <Route
          path="workforce/requests"
          element={
            <PermissionGate permission="schedules.view">
              <ShiftRequests />
            </PermissionGate>
          }
        />
        <Route
          path="workforce/overtime"
          element={
            <PermissionGate permission="overtime.view">
              <Overtime />
            </PermissionGate>
          }
        />
        <Route
          path="workforce/attendance-policy"
          element={
            <PermissionGate permission="attendance_penalty.view">
              <AttendancePenaltyPolicy />
            </PermissionGate>
          }
        />
        <Route
          path="payroll/approvals"
          element={
            <PermissionGate permission="payroll.view">
              <PayrollApprovals />
            </PermissionGate>
          }
        />
        <Route
          path="payroll"
          element={
            <PermissionGate permission="payroll.view">
              <Payroll />
            </PermissionGate>
          }
        />
        <Route
          path="my-payslips"
          element={
            <PermissionGate permission="payslip.view_self">
              <Payslips />
            </PermissionGate>
          }
        />
        <Route
          path="tasks"
          element={
            <PermissionGate permission="tasks.view">
              <Tasks />
            </PermissionGate>
          }
        />
        <Route
          path="products"
          element={
            <PermissionGate permission="rentals.view">
              <Wardrobe />
            </PermissionGate>
          }
        />
        <Route
          path="orders"
          element={
            <PermissionGate permission="rentals.view">
              <Orders />
            </PermissionGate>
          }
        />
        <Route
          path="rentals/new"
          element={
            <PermissionGate permission="rentals.create">
              <NewOrder />
            </PermissionGate>
          }
        />
        <Route
          path="customers"
          element={
            <PermissionGate permission="customers.view">
              <Customers />
            </PermissionGate>
          }
        />
        <Route
          path="expenses"
          element={
            <PermissionGate permission="finance.view">
              <Ledger />
            </PermissionGate>
          }
        />
        <Route
          path="reports"
          element={
            <PermissionGate permission="reports.view">
              <Reports />
            </PermissionGate>
          }
        />
        <Route index element={<Home />} />
        <Route
          path="dashboard"
          element={
            <PermissionGate permission="dashboard.view">
              <AdminOverview />
            </PermissionGate>
          }
        />
        <Route
          path="employees"
          element={
            <PermissionGate permission="employees.view">
              <Employees />
            </PermissionGate>
          }
        />
        <Route
          path="roles"
          element={
            <PermissionGate permission="roles.view">
              <Roles />
            </PermissionGate>
          }
        />
        <Route
          path="branches"
          element={
            <PermissionGate permission="branches.view">
              <Branches />
            </PermissionGate>
          }
        />
        <Route
          path="settings"
          element={
            <PermissionGate permission="settings.view">
              <SettingsPage />
            </PermissionGate>
          }
        />
        <Route
          path="audit-logs"
          element={
            <PermissionGate permission="audit.view">
              <AuditLogs />
            </PermissionGate>
          }
        />
        <Route
          path="*"
          element={
            <div className="state">
              <h1>404 · Không tìm thấy trang</h1>
              <Link to="/">Về tổng quan</Link>
            </div>
          }
        />
      </Route>
    </Routes>
  );
}
