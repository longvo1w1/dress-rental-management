import type { ReactNode } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { State } from '../../shared/ui/components';
import { Layout } from '../layouts/Layout';

export function PermissionGate({
  permission,
  alternativePermission,
  children,
}: {
  permission: string;
  alternativePermission?: string;
  children: ReactNode;
}) {
  const auth = useAuth();
  return auth.hasPermission(permission) ||
    (alternativePermission && auth.hasPermission(alternativePermission)) ? (
    children
  ) : (
    <div className="state">
      <h1>403 · Không có quyền truy cập</h1>
      <p>Liên hệ quản trị viên nếu bạn cần quyền sử dụng chức năng này.</p>
      <Link to="/">Về tổng quan</Link>
    </div>
  );
}
export function Protected() {
  const { user, loading, error, reload } = useAuth();
  if (loading || error)
    return (
      <State loading={loading} error={error} retry={() => void reload()}>
        <></>
      </State>
    );
  if (!user) return <Navigate to="/login" replace />;
  if (user.forcePasswordChange) return <Navigate to="/change-password" replace />;
  return <Layout />;
}
