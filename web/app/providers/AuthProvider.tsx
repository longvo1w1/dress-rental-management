import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setRequestBranch } from "../../infrastructure/api";
import type { CurrentUser } from "../../shared/types/auth";
type Auth = {
  user: CurrentUser | null;
  loading: boolean;
  error: string;
  reload: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (p: string) => boolean;
  canAccessBranch: (id: string) => boolean;
  selectBranch: (id: string) => Promise<void>;
};
const AuthContext = createContext<Auth | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<CurrentUser | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  function updateUser(value: CurrentUser | null) {
    setRequestBranch(value?.activeBranch ?? null);
    setUser(value);
  }
  async function reload() {
    try {
      updateUser(await api<CurrentUser>('/auth/me'));
      setError('');
    } catch (e) {
      updateUser(null);
      if (e instanceof Error && !('status' in e && e.status === 401))
        setError('Không thể kết nối máy chủ. Vui lòng thử lại.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
    const expired = () => updateUser(null),
      required = () => setUser((u) => (u ? { ...u, forcePasswordChange: true } : u));
    window.addEventListener('auth-expired', expired);
    window.addEventListener('password-required', required);
    return () => {
      window.removeEventListener('auth-expired', expired);
      window.removeEventListener('password-required', required);
    };
  }, []);
  const value: Auth = {
    user,
    loading,
    error,
    reload,
    login: async (username, password) => {
      updateUser(
        await api<CurrentUser>('/auth/login', { method: 'POST', body: { username, password } }),
      );
      setError('');
    },
    logout: async () => {
      try {
        await api('/auth/logout', { method: 'POST' });
      } finally {
        updateUser(null);
      }
    },
    hasPermission: (p) => user?.permissions.includes(p) ?? false,
    canAccessBranch: (id) => !!user && (user.allBranches || user.branchIds.includes(id)),
    selectBranch: async (branchId) =>
      updateUser(
        await api<CurrentUser>('/auth/active-branch', { method: 'PUT', body: { branchId } }),
      ),
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider required');
  return value;
}
