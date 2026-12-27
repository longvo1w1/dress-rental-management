import type { useAuth } from './providers/AuthProvider';
import { navigation } from './navigation';

export type Workspace = 'ADMIN' | 'MANAGER' | 'RECEPTIONIST';
export function workspaceFor(user: NonNullable<ReturnType<typeof useAuth>['user']>): Workspace {
  const roleCodes = new Set(user.roles.map((role) => role.code));
  if (roleCodes.has('SUPER_ADMIN') || roleCodes.has('ADMIN') || roleCodes.has('OWNER'))
    return 'ADMIN';
  if (roleCodes.has('MANAGER')) return 'MANAGER';

  if (roleCodes.has('RECEPTIONIST') || roleCodes.has('CASHIER') || roleCodes.has('WAREHOUSE'))
    return 'RECEPTIONIST';

  if (user.permissions.includes('rentals.view')) return 'RECEPTIONIST';
  return 'MANAGER';
}
export function landingFor(workspace: Workspace, hasPermission: (permission: string) => boolean) {
  const preferred = {
    ADMIN: { path: '/dashboard', name: 'Tổng quan', permission: 'dashboard.view', icon: '◈' },
    MANAGER: {
      path: '/dashboard',
      name: 'Tổng quan',
      permission: 'dashboard.view',
      icon: '▦',
    },

    RECEPTIONIST: { path: '/orders', name: 'Bán hàng', permission: 'rentals.view', icon: '₫' },
  };
  if (hasPermission(preferred[workspace].permission)) return preferred[workspace].path;
  return (
    navigation.find((item) =>
      [item.permission, ...(item.additionalPermissions ?? [])].every(hasPermission),
    )?.path ?? null
  );
}
