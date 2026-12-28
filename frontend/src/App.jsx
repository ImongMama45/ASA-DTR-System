import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import Login from './pages/Login';

const queryClient = new QueryClient();
import Dashboard from './pages/Dashboard';
import { Loading, Skel, SkelLines } from './components/Skeleton';
import MemberDashboard from './pages/MemberDashboard';
import People from './pages/People';
import Generator from './pages/Generator';
import Review from './pages/Review';
import FundTracker from './pages/FundTracker';
import UserSettings from './pages/Settings';
import SystemSettings from './pages/SystemSettings';
import LiveAttendance from './pages/LiveAttendance';
import DataManagement from './pages/DataManagement';
import CameraModal from './components/CameraModal';
import ConfirmModal from './components/ConfirmModal';
import { useSync } from './hooks/useSync';
import { useOfflineScanSync } from './hooks/useOfflineScanSync';
import Toast from './components/Toast';
import { LayoutDashboard, Home, Users, Settings as SettingsIcon, Printer, Wallet, GraduationCap, UserCircle, Menu, X, ChevronRight, Activity, Camera, LogOut, Wifi, WifiOff, HardDrive } from 'lucide-react';
import './App.css';

const PAGE_LABELS = {
  dashboard: 'Dashboard',
  'my-dashboard': 'My Dashboard',
  employees: 'Employees & Accounts',
  generator: 'Generate DTR',
  review: 'Review & Export',
  funds: 'Fund Tracker',
  users: 'Employees & Accounts',
  settings: 'User Settings',
  'live-attendance': 'Live Attendance',
  'system-settings': 'System Settings',
  'data-management': 'Data & Storage',
};

// ─── Inner app — only rendered when authenticated ─────────────────────────────
function AuthenticatedApp() {
  const { user, logout, isSuperAdmin, canManageEmployees, canCreateDTR, canScanAttendance, canViewUsers, canManageStorage, settings } = useAuth();
  const { isOnline, isSyncing } = useSync();
  const offlineScans = useOfflineScanSync(isOnline);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  // Officers: any role other than Member gets the System Dashboard
  const isOfficer = !!user?.role && user?.role !== 'Member';
  const defaultPage = isOfficer ? 'dashboard' : 'my-dashboard';
  const [page, setPage] = useState(defaultPage);

  const navItems = [
    { type: 'header', label: 'OVERVIEW' },
    {
      id: 'dashboards',
      label: 'Dashboard',
      icon: <LayoutDashboard size={18} />,
      subItems: isOfficer ? [
        { id: 'dashboard', label: 'System' },
        { id: 'my-dashboard', label: 'Me' }
      ] : [],
      fallbackId: 'my-dashboard'
    },

    { type: 'header', label: 'EMPLOYEES' },
    { id: 'employees', label: canViewUsers ? 'Employees & Accounts' : 'Employees', icon: <Users size={18} /> },

    { type: 'header', label: 'FINANCE' },
    { id: 'funds', label: 'SA Fund', icon: <Wallet size={18} /> },

    { type: 'header', label: 'SYSTEM' },
    { id: 'live-attendance', label: 'Live Attendance', icon: <Activity size={18} /> },
    ...(canCreateDTR
      ? [
        { id: 'generator', label: 'Generate DTR', icon: <SettingsIcon size={18} /> },
        { id: 'review', label: 'Review & Export', icon: <Printer size={18} /> }]
      : []),
    { id: 'settings', label: 'User Settings', icon: <UserCircle size={18} /> },
    ...(isSuperAdmin
      ? [{ id: 'system-settings', label: 'System Settings', icon: <SettingsIcon size={18} /> }]
      : []),

    ...(canManageStorage
      ? [{ type: 'header', label: 'DATA' }, { id: 'data-management', label: 'Data & Storage', icon: <HardDrive size={18} /> }]
      : []),
  ];

  function navigate(id) {
    setPage(id);
    setSidebarOpen(false);
  }

  useEffect(() => {
    const handleNavigateTo = (e) => navigate(e.detail);
    window.addEventListener('navigate-to', handleNavigateTo);
    return () => window.removeEventListener('navigate-to', handleNavigateTo);
  }, []);

  function SidebarContent({ mobile }) {
    const [hoverDashboard, setHoverDashboard] = useState(false);
    const [popupTop, setPopupTop] = useState(0);
    const [imgError, setImgError] = useState(false);
    const hoverTimeout = useRef(null);

    const handleMouseEnter = (e) => {
      if (mobile) return;
      if (hoverTimeout.current) clearTimeout(hoverTimeout.current);
      if (e && e.currentTarget) setPopupTop(e.currentTarget.getBoundingClientRect().top);
      setHoverDashboard(true);
    };

    const handleMouseLeave = () => {
      if (mobile) return;
      hoverTimeout.current = setTimeout(() => {
        setHoverDashboard(false);
      }, 200);
    };

    return (
      <aside className={`sidebar ${mobile ? 'sidebar-mobile' : 'sidebar-desktop'}`}>
        {/* Brand */}
        <div className="sidebar-brand">
          <div className="sidebar-brand-icon">
            {settings?.logo_left_url ? (
              <img src={settings.logo_left_url} alt="Logo" style={{ width: 24, height: 24, objectFit: 'contain', borderRadius: 4 }} />
            ) : (
              <GraduationCap size={22} color="#fff" />
            )}
          </div>
          <div className="sidebar-brand-text">
            <div className="sidebar-brand-title">ASA System</div>
            <div className="sidebar-brand-sub">Alliance of Student Assistants</div>
          </div>
          {mobile && (
            <button className="sidebar-close-btn" onClick={() => setSidebarOpen(false)}>
              <X size={20} />
            </button>
          )}
        </div>

        {/* Nav */}
        <nav className="sidebar-nav">
          {navItems.map((n, idx) => {
            if (n.type === 'header') {
              return (
                <div key={`hdr-${idx}`} className="sidebar-section-label" style={{ marginTop: idx === 0 ? 0 : 20 }}>
                  {n.label}
                </div>
              );
            }
            if (n.subItems && n.subItems.length > 0) {
              const isActive = n.subItems.some(sub => sub.id === page);
              return (
                <div
                  key={n.id}
                  onMouseEnter={handleMouseEnter}
                  onMouseLeave={handleMouseLeave}
                  style={{ position: 'relative', display: 'flex', flexDirection: 'column' }}
                >
                  <button
                    className={`sidebar-nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => navigate(n.fallbackId || n.id)}
                  >
                    <span className="sidebar-nav-icon">{n.icon}</span>
                    <span className="sidebar-nav-label">{n.label}</span>
                    {(mobile ? true : (hoverDashboard || isActive)) && (
                      <ChevronRight
                        size={14}
                        className="sidebar-nav-arrow"
                        style={mobile ? {
                          transform: isActive ? 'rotate(90deg)' : 'none',
                          transition: 'transform 0.2s ease',
                          opacity: isActive ? 1 : 0.5
                        } : {}}
                      />
                    )}
                  </button>

                  {/* Desktop Pop-out */}
                  {!mobile && hoverDashboard && createPortal(
                    <div
                      onMouseEnter={() => handleMouseEnter()}
                      onMouseLeave={handleMouseLeave}
                      style={{
                        position: 'fixed',
                        left: 240,
                        top: popupTop - 6,
                        paddingLeft: 4,
                        paddingTop: 6,
                        paddingBottom: 6,
                        zIndex: 9999
                      }}>
                      <div style={{
                        background: '#1e293b',
                        border: '1px solid #334155',
                        borderRadius: 8,
                        boxShadow: '0 4px 20px rgba(0,0,0,0.25)',
                        width: 180,
                        overflow: 'hidden',
                        padding: 6
                      }}>
                        {n.subItems.map(sub => (
                          <button
                            key={sub.id}
                            className={`sidebar-nav-item ${page === sub.id ? 'active' : ''}`}
                            onClick={() => { setHoverDashboard(false); navigate(sub.id); }}
                            style={{ padding: '8px 12px', fontSize: 13, height: 'auto', marginBottom: 2 }}
                          >
                            {sub.label}
                          </button>
                        ))}
                      </div>
                    </div>,
                    document.body
                  )}

                  {/* Mobile Accordion */}
                  {mobile && isActive && (
                    <div style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                      paddingLeft: 34,
                      marginTop: 2,
                      marginBottom: 8
                    }}>
                      {n.subItems.map(sub => (
                        <button
                          key={sub.id}
                          className={`sidebar-nav-item ${page === sub.id ? 'active' : ''}`}
                          style={{ minHeight: 'auto', padding: '6px 12px', fontSize: '0.85rem', width: '100%', margin: 0 }}
                          onClick={() => navigate(sub.id)}
                        >
                          <span className="sidebar-nav-label" style={{ fontWeight: page === sub.id ? 600 : 400 }}>{sub.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <button
                key={n.id}
                className={`sidebar-nav-item ${page === n.id || (n.id === 'employees' && page === 'users') ? 'active' : ''}`}
                onClick={() => navigate(n.fallbackId || n.id)}
              >
                <span className="sidebar-nav-icon">{n.icon}</span>
                <span className="sidebar-nav-label">{n.label}</span>
              </button>
            );
          })}
          {!settings && isOnline && [0, 1, 2].map(i => <Skel key={i} dark w={`${70 - i * 12}%`} h={12} style={{ margin: '16px 12px' }} />)}
        </nav>

        {/* User card at bottom */}
        <div className="sidebar-user">
          <div className="sidebar-user-avatar">
            <div style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(255, 255, 255, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {user?.profile_pic && !imgError
                ? <img src={user.profile_pic} alt="Profile" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} onError={() => setImgError(true)} />
                : <UserCircle size={20} color="rgba(255,255,255,0.7)" />
              }
            </div>
          </div>
          <div className="sidebar-user-info">
            <div className="sidebar-user-name">{user?.employee_name || user?.username}</div>
            <div className="sidebar-user-role">{user?.role}</div>
          </div>
          <button className="sidebar-signout-btn" onClick={() => setShowLogoutModal(true)} title="Sign Out">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      </aside>
    );
  }

  return (
    <div className="app-shell">
      {/* Desktop sidebar — always visible on wide screens */}
      <Sidebar mobile={false} render={SidebarContent} />

      {/* Mobile: dim overlay + slide-in drawer */}
      {sidebarOpen && (
        <div className="sidebar-overlay" onClick={() => setSidebarOpen(false)} />
      )}
      {sidebarOpen && <Sidebar mobile={true} render={SidebarContent} />}

      {/* Right-hand panel: topbar + scrollable content */}
      <div className="app-body">
        <header className="app-topbar">
          <div className="topbar-left">
            <button className="hamburger-btn" onClick={() => setSidebarOpen(true)} aria-label="Open menu">
              <Menu size={20} />
            </button>
            <div className="topbar-page-title" key={page}>{(page === 'employees' && !canViewUsers) ? 'Employees' : PAGE_LABELS[page] || 'DTR System'}</div>
          </div>
          <div className="topbar-right">
            {canScanAttendance && (
              <button
                className="topbar-scan-btn"
                onClick={() => setIsCameraOpen(true)}
              >
                <Camera size={16} /> <span className="hide-mobile">Scan QR</span>
                {offlineScans.pendingMine > 0 && (
                  <span title={`${offlineScans.pendingMine} offline scan(s) waiting to sync`} style={{
                    marginLeft: 6, background: '#f59e0b', color: '#fff', borderRadius: 10,
                    padding: '0 6px', fontSize: 11, fontWeight: 700,
                  }}>{offlineScans.pendingMine}</span>
                )}
              </button>
            )}
            {isSyncing && <span className="status-badge syncing">↻ <span className="hide-mobile">Syncing…</span></span>}
            <span className={`status-badge ${isOnline ? 'online' : 'offline'}`} title={isOnline ? 'Online' : 'Offline'}>
              {isOnline ? <Wifi size={14} /> : <WifiOff size={14} />} <span className="hide-mobile">{isOnline ? 'Online' : 'Offline'}</span>
            </span>
            <button
              id="logout-btn"
              className="topbar-signout-btn"
              onClick={() => setShowLogoutModal(true)}
              title="Sign Out"
            >
              <LogOut size={14} /> <span className="hide-mobile">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="app-main">
          {/* Permissions arrive with the settings; until then these pages would be blank */}
          {!settings && isOnline && ['generator', 'review', 'system-settings', 'data-management'].includes(page) && (
            <div className="db">
              <Loading label="Loading" className="db-hero" style={{ display: 'block' }}><Skel dark w={190} h={20} /><Skel dark w={260} h={12} style={{ marginTop: 10 }} /></Loading>
              <section className="db-card"><SkelLines rows={6} /></section>
            </div>
          )}
          {page === 'dashboard' && isOfficer && <Dashboard isOnline={isOnline} setPage={setPage} />}
          {page === 'my-dashboard' && <MemberDashboard isOnline={isOnline} />}
          {(page === 'employees' || (page === 'users' && canViewUsers)) && <People isOnline={isOnline} initialTab={page === 'users' ? 'accounts' : 'records'} />}
          {page === 'generator' && canCreateDTR && <Generator isOnline={isOnline} onDone={() => setPage('review')} />}
          {page === 'review' && canCreateDTR && <Review isOnline={isOnline} />}
          {page === 'funds' && <FundTracker isOnline={isOnline} />}
          {page === 'settings' && <UserSettings />}
          {page === 'system-settings' && isSuperAdmin && <SystemSettings />}
          {page === 'live-attendance' && <LiveAttendance />}
          {page === 'data-management' && canManageStorage && <DataManagement isOnline={isOnline} />}
        </main>
      </div>

      <CameraModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        currentEmployeeId={user?.employee_id}
        isOnline={isOnline}
      />

      {offlineScans.lastSync && (
        <Toast
          type={offlineScans.lastSync.rejected ? 'warning' : 'success'}
          message={
            `Offline scans synced: ${offlineScans.lastSync.synced}` +
            (offlineScans.lastSync.rejected ? ` · ${offlineScans.lastSync.rejected} rejected (open the scanner to review)` : '')
          }
          onClose={offlineScans.clearLastSync}
        />
      )}

      <ConfirmModal
        isOpen={showLogoutModal}
        title="Sign Out"
        message={
          offlineScans.pendingMine > 0
            ? `You have ${offlineScans.pendingMine} offline scan(s) not yet synced. They stay on this device and will sync the next time YOU sign in here while online. Sign out anyway?`
            : 'Are you sure you want to sign out? Any unsaved changes may be lost.'
        }
        onConfirm={() => { setShowLogoutModal(false); logout(); }}
        onCancel={() => setShowLogoutModal(false)}
      />
    </div>
  );
}

// ─── Root — shows Login until authenticated ───────────────────────────────────
/* The sidebar body needs App's state but must keep its identity between renders,
   otherwise it is rebuilt each time and nothing in it can animate. */
function Sidebar({ mobile, render }) {
  return render({ mobile });
}

function AppInner() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="app-boot" role="status" aria-live="polite">
        <div className="app-boot-mark"><GraduationCap size={28} color="#fff" aria-hidden="true" /></div>
        <div>Opening ASA DTR System…</div>
        <div className="app-boot-bar" aria-hidden="true" />
      </div>
    );
  }

  if (!user) return <Login />;
  return <AuthenticatedApp />;
}

export default function App() {
  useEffect(() => {
    const handleOnline = () => queryClient.invalidateQueries({ queryKey: ['employees'] });
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <AppInner />
      </AuthProvider>
    </QueryClientProvider>
  );
}