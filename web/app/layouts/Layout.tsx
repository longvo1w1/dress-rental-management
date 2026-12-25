import { Suspense, useEffect, useRef, useState } from 'react';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import { visibleNavigation, isNavigationItemActive } from '../navigation';
import { TaskReminderBanner } from '../../features/workforce/InternalTasks';
import { PayrollApprovalBadge } from '../../features/payroll/PayrollApprovalQueue';
import { State } from '../../shared/ui/components';
import { workspaceFor } from '../workspace';

function SidebarControlIcon({ expanded }: { expanded: boolean }) {
  const Icon = expanded ? PanelLeftClose : PanelLeftOpen;
  return <Icon size={20} strokeWidth={1.9} aria-hidden="true" />;
}

export function Layout() {
  const auth = useAuth(),
    location = useLocation(),
    [open, setOpen] = useState(false),
    [compact, setCompact] = useState(() => window.innerWidth < 1200),
    [collapsed, setCollapsed] = useState(() => {
      const preference = localStorage.getItem('79-sidebar-collapsed');
      return preference === null ? location.pathname === '/rentals/new' : preference === 'true';
    }),
    [groups, setGroups] = useState<Record<string, boolean>>(() => {
      try {
        const saved: unknown = JSON.parse(
          localStorage.getItem(`79-nav-groups:${auth.user?._id ?? 'anonymous'}`) ?? '{}',
        );
        return saved && typeof saved === 'object' && !Array.isArray(saved)
          ? Object.fromEntries(
              Object.entries(saved).filter(([, value]) => typeof value === 'boolean'),
            )
          : {};
      } catch {
        return {};
      }
    }),
    [error, setError] = useState('');
  const sidebar = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1199px)');
    const update = () => {
      setCompact(media.matches);
      setOpen(false);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    setOpen(false);
    if (location.pathname === '/rentals/new' && localStorage.getItem('79-sidebar-collapsed') === null)
      setCollapsed(true);
  }, [location.pathname, location.search, location.hash]);
  useEffect(() => {
    if (!compact || !open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    sidebar.current?.querySelector<HTMLButtonElement>('.drawer-close')?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
      if (event.key !== 'Tab') return;
      const nodes = [
        ...Array.from(
          sidebar.current?.querySelectorAll<HTMLElement>('a[href], button, summary, select') ?? [],
        ),
      ].filter((x): x is HTMLElement => Boolean(x && x.getClientRects().length > 0));
      const first = nodes[0],
        last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    const back = () => setOpen(false);
    window.addEventListener('keydown', keyboard);
    window.addEventListener('popstate', back);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('popstate', back);
      previous?.focus();
    };
  }, [compact, open]);
  const toggle = () => {
    if (compact) setOpen((value) => !value);
    else
      setCollapsed((value) => {
        localStorage.setItem('79-sidebar-collapsed', String(!value));
        return !value;
      });
  };
  const workspace = auth.user ? workspaceFor(auth.user) : 'MANAGER',
    isPosWorkspace = workspace === 'RECEPTIONIST',
    sections = visibleNavigation(auth.hasPermission);
  return (
    <div
      className={`app responsive-shell ${!compact && collapsed ? 'sidebar-collapsed' : ''} workspace-${workspace.toLowerCase()}${location.pathname === '/rentals/new' || isPosWorkspace ? ' pos-mode' : ''}`}
    >
      {compact && open && (
        <button
          className="sidebar-backdrop"
          aria-label="Đóng menu bằng vùng nền"
          onClick={() => setOpen(false)}
        />
      )}
      <aside
        ref={sidebar}
        id="club-navigation"
        className={open ? 'open' : ''}
        inert={compact && !open}
        role={compact && open ? 'dialog' : undefined}
        aria-modal={compact && open ? true : undefined}
        aria-label="Menu điều hướng"
      >
        <Link className="brand" to="/">
          {auth.user?.preferences.logo ? (
            <img
              className="club-logo"
              src={auth.user.preferences.logo}
              alt={auth.user.preferences.clubName}
            />
          ) : (
            <>
              <strong>
                DR<span>●</span>
              </strong>
              <div>
                RENTAL<small>STORE MANAGEMENT</small>
              </div>
            </>
          )}
        </Link>
        {compact && open && (
          <button
            className="drawer-close"
            aria-label="Đóng bảng điều hướng"
            onClick={() => setOpen(false)}
          >
            <X size={20} aria-hidden="true" />
          </button>
        )}
        <div className="club-tag">
          <span className="club-tag-label">DRESS RENTAL</span>
          <b>
            {workspace === 'ADMIN'
              ? 'Quản trị'
              : workspace === 'MANAGER'
                ? 'Quản lý'
                : 'Cửa hàng'}
          </b>
        </div>
        <nav aria-label="Điều hướng chính">
          {sections.map((section) => {
            const active = section.items.some((item) =>
              isNavigationItemActive(item.path, location.pathname, location.search, location.hash),
            );
            return (
              <details
                className={`nav-section ${active ? 'active-parent' : ''}`}
                key={section.name}
                open={groups[section.name] ?? active}
              >
                <summary
                  title={section.name}
                  aria-label={section.name}
                  onClick={(event) => {
                    event.preventDefault();
                    if (!compact && collapsed) {
                      setCollapsed(false);
                      localStorage.setItem('79-sidebar-collapsed', 'false');
                    }
                    setGroups((previous) => {
                      const next = {
                        ...previous,
                        [section.name]: !(previous[section.name] ?? active),
                      };
                      localStorage.setItem(
                        `79-nav-groups:${auth.user?._id ?? 'anonymous'}`,
                        JSON.stringify(next),
                      );
                      return next;
                    });
                  }}
                >
                  <span className="nav-icon">
                    <section.icon aria-hidden="true" strokeWidth={1.8} />
                  </span>
                  {(!collapsed || compact) && (
                    <>
                      <span className="nav-label">{section.name}</span>
                      <ChevronDown
                        className="nav-chevron"
                        size={14}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    </>
                  )}
                </summary>
                <div>
                  {section.items.map((item) => (
                    <Link
                      title={item.name}
                      aria-label={item.name}
                      key={item.path}
                      to={item.path}
                      aria-current={
                        isNavigationItemActive(
                          item.path,
                          location.pathname,
                          location.search,
                          location.hash,
                        )
                          ? 'page'
                          : undefined
                      }
                      className={
                        isNavigationItemActive(
                          item.path,
                          location.pathname,
                          location.search,
                          location.hash,
                        )
                          ? 'active'
                          : undefined
                      }
                      onClick={() => setOpen(false)}
                    >
                      <span className="nav-icon">
                        <item.icon aria-hidden="true" strokeWidth={1.8} />
                      </span>
                      {(!collapsed || compact) && <span className="nav-label">{item.name}</span>}
                    </Link>
                  ))}
                  {section.name === 'Nhân sự' && (!collapsed || compact) && (
                    <PayrollApprovalBadge />
                  )}
                </div>
              </details>
            );
          })}
        </nav>
        {!sections.some((section) => section.name === 'Nhân sự') && (!collapsed || compact) && (
          <PayrollApprovalBadge />
        )}
        <div className="sidebar-foot">
          <span className="live-dot" /> Nền tảng vận hành cửa hàng
          <small>Dress Rental · Quản lý cửa hàng</small>
        </div>
      </aside>
      <div className="workspace">
        <header>
          <button
            className="mobile-menu"
            ref={trigger}
            aria-label={
              compact ? (open ? 'Đóng menu' : 'Mở menu') : collapsed ? 'Mở menu' : 'Thu gọn menu'
            }
            aria-expanded={compact ? open : !collapsed}
            aria-controls="club-navigation"
            onClick={toggle}
            title={
              compact ? (open ? 'Đóng menu' : 'Mở menu') : collapsed ? 'Mở menu' : 'Thu gọn menu'
            }
          >
            <SidebarControlIcon expanded={compact ? open : !collapsed} />
          </button>
          <div className="branch-picker">
            <small>CƠ SỞ ĐANG LÀM VIỆC</small>
            <select
              aria-label="Cơ sở đang làm việc"
              value={auth.user?.activeBranch ?? ''}
              onChange={(e) => {
                setError('');
                void auth.selectBranch(e.target.value).catch((e) => setError(e.message));
              }}
            >
              {!auth.user?.branches.length && <option value="">Chưa có cơ sở hoạt động</option>}
              {auth.user?.branches.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div className="account">
            <div className="avatar">{auth.user?.fullName.slice(0, 1)}</div>
            <details>
              <summary>{auth.user?.fullName}</summary>
              <div className="account-menu">
                <Link to="/change-password">Đổi mật khẩu</Link>
                <button onClick={() => void auth.logout().catch((e) => setError(e.message))}>
                  Đăng xuất
                </button>
              </div>
            </details>
          </div>
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <main>
          <TaskReminderBanner />
          <Suspense
            fallback={
              <State loading error="" retry={() => {}}>
                <></>
              </State>
            }
          >
            <Outlet />
          </Suspense>
        </main>
        <footer>
          DRESS RENTAL <span>Hệ thống quản lý cửa hàng chuyên nghiệp</span>
        </footer>
      </div>
    </div>
  );
}
