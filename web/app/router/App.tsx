import { ArrowRight, Eye, EyeOff } from 'lucide-react';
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
const RentalPolicies=lazy(()=>import('../../features/policies/Policies'))
const FeeReview=lazy(()=>import('../../features/policies/FeeReview'))
const Integrations = lazy(() => import('../../features/settings/Integrations'));
const Care = lazy(() => import('../../features/rentals/Care'));
function Login() {
  const [visible, show] = useState(false);
  const auth = useAuth();
  if (auth.user)
    return <Navigate to={auth.user.forcePasswordChange ? '/change-password' : '/'} replace />;
  return (
    <main className="cv-login">
      <img src="/atelier.webp" alt="" fetchPriority="high" />
      <section>
        <div className="wordmark">
          Chouvie<i>.</i>
        </div>
        <h1>Đăng nhập</h1>
        <p>Sử dụng tài khoản nhân viên được cấp.</p>
        <Form
          variant="login"
          submit={
            <>
              Đăng nhập
              <ArrowRight aria-hidden="true" size={18} />
            </>
          }
          onSave={async (data) => auth.login(string(data, 'username'), string(data, 'password'))}
        >
          <div className="cv-login-field">
            <label htmlFor="login-username">Tên đăng nhập hoặc email</label>
            <input
              id="login-username"
              name="username"
              required
              autoComplete="username"
              maxLength={254}
            />
          </div>
          <div className="cv-login-field">
            <label htmlFor="login-password">Mật khẩu</label>
            <div className="cv-password-control">
              <input
                id="login-password"
                name="password"
                type={visible ? 'text' : 'password'}
                required
                autoComplete="current-password"
                maxLength={128}
              />
              <button
                type="button"
                className="cv-eye"
                aria-pressed={visible}
                aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                onClick={() => show(!visible)}
              >
                {visible ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
          </div>
        </Form>
        <small>Quên mật khẩu? Liên hệ người quản trị cửa hàng.</small>
      </section>
    </main>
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
        {' '}
        <Route
          path="calendar"
          element={
            <PermissionGate permission="rentals.view">
              <Navigate to="/orders?view=calendar" replace />
            </PermissionGate>
          }
        />
        <Route
          path="categories"
          element={
            <PermissionGate permission="settings.update">
              <PermissionGate permission="rentals.view">
                <Wardrobe key="categories" />
              </PermissionGate>
            </PermissionGate>
          }
        />
        <Route
          path="care"
          element={
            <PermissionGate permission="rentals.view">
              <Care key="care" />
            </PermissionGate>
          }
        />
        <Route
          path="handover"
          element={
            <PermissionGate permission="rentals.view">
              <Orders key="handover" />
            </PermissionGate>
          }
        />
        <Route
          path="deposits"
          element={
            <PermissionGate permission="finance.view">
              <Ledger key="deposits" />
            </PermissionGate>
          }
        />
        <Route
          path="integrations"
          element={
            <PermissionGate permission="settings.update">
              <PermissionGate permission="settings.view">
                <Integrations key="integrations" />
              </PermissionGate>
            </PermissionGate>
          }
        />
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
        <Route path="settings/rental-policies" element={<PermissionGate permission="pricing_policies.view"><RentalPolicies/></PermissionGate>}/>
<Route path="finance/pending-fees" element={<PermissionGate permission="pricing_policies.reconcile"><FeeReview/></PermissionGate>}/>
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
