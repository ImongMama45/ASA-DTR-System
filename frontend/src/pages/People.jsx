import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Trophy, Users } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useEmployees } from '../hooks/useEmployees';
import { fetchAttendanceLeaderboard } from '../hooks/useSync';
import AccountDialogs from '../components/AccountDialogs';
import { PageHero, Tabs } from '../components/PageKit';
import { SkelLines } from '../components/Skeleton';
import Toast from '../components/Toast';
import Employees from './Employees';
import UserManagement from './UserManagement';
import './Pages.css';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

/** Employee records and their login accounts, in one place. */
export default function People({ isOnline, initialTab = 'records' }) {
  const { authFetch, canViewUsers } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState(initialTab);
  const [focus, setFocus] = useState(null);       // { employee } or { account }: the row to highlight
  const [dialog, setDialog] = useState(null);     // open login-account dialog
  const [toast, setToast] = useState(null);

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  const { employees, isLoading } = useEmployees(isOnline);
  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    enabled: canViewUsers && isOnline,
    staleTime: 1000 * 60,
    retry: 1,
    queryFn: async () => {
      const res = await authFetch(`${API_BASE}/auth/users/`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return Array.isArray(data) ? data : [];
    },
  });
  const accounts = canViewUsers ? accountsQuery.data : undefined;

  const accountByEmployee = useMemo(
    () => new Map((accounts || []).filter(a => a.employee_id).map(a => [a.employee_id, a])), [accounts]);
  const active = employees.filter(e => e.is_active !== false);
  // Archived people cannot get a login; the server refuses it.
  const withoutLogin = useMemo(() => (accounts
    ? employees.filter(e => e.is_active !== false && !accountByEmployee.has(e.id)).sort((a, b) => a.name.localeCompare(b.name))
    : []), [accounts, employees, accountByEmployee]);

  // Records and accounts affect each other (archiving disables the login, a new
  // role shows on the record), so both are always refreshed together.
  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['employees'] });
    queryClient.invalidateQueries({ queryKey: ['accounts'] });
  }
  const notify = (message, type = 'success') => setToast({ type, message, key: Date.now() });
  const switchTab = id => { setFocus(null); setTab(id); };

  const tabs = [
    { id: 'records', label: 'Employees', icon: <Users size={16} />, count: active.length || null },
    ...(canViewUsers ? [{ id: 'accounts', label: 'Login accounts', icon: <KeyRound size={16} />, count: accounts?.length ?? null }] : []),
    { id: 'board', label: 'Leaderboard', icon: <Trophy size={16} /> },
  ];

  const stats = [
    { label: 'Active employees', value: isLoading ? null : active.length },
    { label: 'AM duty', value: isLoading ? null : active.filter(e => e.duty === 'AM').length },
    { label: 'PM duty', value: isLoading ? null : active.filter(e => e.duty === 'PM').length },
    ...(accounts || (canViewUsers && accountsQuery.isLoading)
      ? [{ label: 'Can sign in', value: accounts ? accounts.filter(a => a.is_active && a.has_usable_password).length : null }] : []),
  ];

  return (
    <div className="pg">
      <PageHero
        title={canViewUsers ? 'Employees & accounts' : 'Employees'}
        sub={canViewUsers ? 'Everyone on duty and the login each person uses. A change on one side updates the other.' : 'Everyone on duty, their office and schedule.'}
        stats={stats}
      />
      <Tabs label="Employees and accounts" tabs={tabs} value={tab} onChange={switchTab} />

      {tab === 'records' && (
        <Employees
          isOnline={isOnline} employees={employees} isLoading={isLoading}
          accountsLoaded={!!accounts} accountByEmployee={accountByEmployee}
          focusId={focus?.employee}
          onAccount={setDialog}
          onShowAccount={id => { setFocus({ account: id }); setTab('accounts'); }}
          notify={notify} refresh={refresh}
        />
      )}
      {tab === 'accounts' && canViewUsers && (
        <UserManagement
          isOnline={isOnline} accounts={accounts} employees={employees} withoutLogin={withoutLogin}
          loading={accountsQuery.isLoading} error={accountsQuery.error?.message}
          focusId={focus?.account}
          onAccount={setDialog}
          onShowEmployee={id => { setFocus({ employee: id }); setTab('records'); }}
          refresh={refresh} refreshing={accountsQuery.isFetching}
        />
      )}
      {tab === 'board' && <Leaderboard isOnline={isOnline} />}

      <AccountDialogs
        dialog={dialog} accounts={accounts || []} withoutLogin={withoutLogin}
        onClose={() => setDialog(null)}
        onDone={message => { setDialog(null); notify(message); refresh(); }}
      />
      {toast && <Toast key={toast.key} type={toast.type} message={toast.message} onClose={() => setToast(null)} />}
    </div>
  );
}

function Leaderboard({ isOnline }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['attendanceLeaderboard'],
    queryFn: fetchAttendanceLeaderboard,
    staleTime: 1000 * 60 * 10,
    enabled: isOnline,
  });
  if (!isOnline) return <div className="card pg-muted">The leaderboard needs an internet connection.</div>;
  if (isLoading) {
    return (
      <div className="pg-two">
        {['Most days present', 'Most on-time arrivals'].map(t => (
          <section className="card" key={t}><h2 className="card-title">{t}</h2><SkelLines rows={5} label="Loading the leaderboard" /></section>
        ))}
      </div>
    );
  }
  if (isError || !data) return <div className="card pg-muted">The leaderboard could not be loaded. Try again in a moment.</div>;
  return (
    <div className="pg-two">
      <RankCard title="Most days present" unit="day" rows={data.most_present} />
      <RankCard title="Most on-time arrivals" unit="time" rows={data.most_early} />
    </div>
  );
}

function RankCard({ title, unit, rows }) {
  const list = rows.filter(r => r.count > 0);
  const max = Math.max(1, ...list.map(r => r.count));
  return (
    <section className="card">
      <h2 className="card-title">{title}</h2>
      <p className="pg-card-sub">Last 30 days, top five.</p>
      {list.length === 0 ? <p className="pg-muted">No scans in the last 30 days.</p> : (
        <ol className="pg-rank">
          {list.map((r, i) => (
            <li key={r.name}>
              <span className="pg-rank-n">{i + 1}</span>
              <div>{r.name}<div className="pg-rank-bar" style={{ width: `${(r.count / max) * 100}%` }} /></div>
              <span><strong>{r.count}</strong> {unit}{r.count === 1 ? '' : 's'}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
