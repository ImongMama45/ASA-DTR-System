import { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock, RefreshCw, Search, UserCheck, UserCog, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { accountRights } from '../components/AccountDialogs';
import { Avatar, RowMenu } from '../components/PageKit';
import { Loading, SkelListRows } from '../components/Skeleton';
import { roleStyle } from '../utils/people';
import { formatUserId } from '../utils/dateUtils';

/** The "Login accounts" tab of Employees & accounts. */
export default function UserManagement({ isOnline, accounts, employees, withoutLogin, loading, error, focusId, onAccount, onShowEmployee, refresh, refreshing }) {
  const { user: me, isSuperAdmin } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('active');
  const [role, setRole] = useState('all');
  const [needsPassword, setNeedsPassword] = useState(false);
  const focusRef = useRef(null);

  // Arriving from an employee's row: make sure that account is visible.
  useEffect(() => {
    if (!focusId) return;
    setSearch(''); setStatus('all'); setRole('all'); setNeedsPassword(false);
    requestAnimationFrame(() => focusRef.current?.scrollIntoView({ block: 'center' }));
  }, [focusId]);

  if (!isOnline && !accounts) return <div className="alert alert-warning">You are offline. Login accounts can only be managed while online.</div>;
  if (error && !accounts) {
    return (
      <div className="alert alert-danger">
        The accounts could not be loaded: {error}{' '}
        <button type="button" className="pg-link" onClick={refresh}>Try again</button>
      </div>
    );
  }
  if (loading || !accounts) return <div className="pg-list pp-accounts"><Loading label="Loading accounts" /><SkelListRows cols={5} /></div>;

  const byId = new Map(employees.map(e => [e.id, e]));
  const roles = [...new Set(accounts.map(a => a.role))].sort();
  const noPassword = accounts.filter(a => a.is_active && !a.has_usable_password).length;
  const q = search.trim().toLowerCase();
  const rows = accounts
    .filter(a => (!q || [a.username, a.employee_name, a.role].some(v => (v || '').toLowerCase().includes(q)))
      && (status === 'all' || (status === 'active') === a.is_active)
      && (role === 'all' || (role === 'officers' ? a.role !== 'Member' : a.role === role))
      && (!needsPassword || !a.has_usable_password))
    .sort((a, b) => (a.employee_name || a.username).localeCompare(b.employee_name || b.username));

  return (
    <>
      {(withoutLogin.length > 0 || noPassword > 0) && (
        <div className="pg-chips">
          {withoutLogin.length > 0 && (
            <button type="button" className="pg-chip warn" disabled={!isOnline} onClick={() => onAccount({ type: 'create' })}>
              {withoutLogin.length} {withoutLogin.length === 1 ? 'employee has' : 'employees have'} no login
            </button>
          )}
          {noPassword > 0 && (
            <button type="button" className="pg-chip warn" aria-pressed={needsPassword} onClick={() => setNeedsPassword(v => !v)}>
              {noPassword} without a password
            </button>
          )}
        </div>
      )}

      <div className="pg-toolbar">
        <div className="pg-search">
          <Search size={16} />
          <input className="form-input" type="search" placeholder="Search name, username or role" aria-label="Search accounts"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="form-select" aria-label="Filter by role" value={role} onChange={e => setRole(e.target.value)}>
          <option value="all">All roles</option>
          <option value="officers">Officers only</option>
          {roles.map(r => <option key={r} value={r}>{r}</option>)}
        </select>
        <select className="form-select" aria-label="Filter by status" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="active">Active</option>
          <option value="inactive">Deactivated</option>
          <option value="all">Any status</option>
        </select>
        <div className="pg-toolbar-end">
          <button type="button" className="btn btn-outline" onClick={refresh} disabled={!isOnline || refreshing}>
            <RefreshCw size={15} className={refreshing ? 'spin' : ''} /> Refresh
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onAccount({ type: 'create' })} disabled={!isOnline}>
            <UserPlus size={16} /> Create login
          </button>
        </div>
      </div>

      <div className="pg-list pp-accounts">
        <div className="pg-list-head"><span>Username</span><span>Employee</span><span>Role</span><span>Sign-in</span><span /></div>
        {rows.map(a => {
          const emp = byId.get(a.employee_id);
          const can = accountRights(me, isSuperAdmin, a);
          return (
            <div key={a.id} ref={focusId === a.id ? focusRef : undefined}
              className={`pg-row ${a.is_active ? '' : 'is-off'} ${focusId === a.id ? 'is-focus' : ''}`}>
              <div className="pg-person">
                <Avatar name={a.employee_name} src={a.profile_pic} />
                <div className="pg-person-text">
                  <div className="pg-name">{a.username}</div>
                  {can.self && <div className="pg-sub">This is you</div>}
                </div>
              </div>
              <div className="pg-cell">
                {a.employee_id ? (
                  <>
                    <button type="button" className="pg-link" onClick={() => onShowEmployee(a.employee_id)}>{a.employee_name}</button>
                    <span className="pg-sub">{emp ? `${formatUserId(emp.id, emp.duty, emp.start, emp.createdAt)}, ${emp.duty} duty` : `${a.duty} duty`}</span>
                  </>
                ) : <span className="pg-sub">Not linked to an employee</span>}
              </div>
              <div className="pg-cell"><span className="badge" style={roleStyle(a.role)}>{a.role}</span></div>
              <div className="pg-cell">
                <span className={`pg-state ${!a.is_active ? '' : a.has_usable_password ? 'ok' : 'warn'}`}>
                  {!a.is_active ? 'Deactivated' : a.has_usable_password ? 'Active' : 'No password yet'}
                </span>
              </div>
              <div className="pg-row-actions">
                {can.password && (
                  <button type="button" className="pg-icon-btn" disabled={!isOnline} title={a.has_usable_password ? 'Reset password' : 'Set password'}
                    aria-label={`${a.has_usable_password ? 'Reset' : 'Set'} password for ${a.username}`} onClick={() => onAccount({ type: 'password', account: a })}>
                    <KeyRound size={17} />
                  </button>
                )}
                {can.role && (
                  <button type="button" className="pg-icon-btn" disabled={!isOnline} title="Change role" aria-label={`Change role of ${a.username}`}
                    onClick={() => onAccount({ type: 'role', account: a })}><UserCog size={17} /></button>
                )}
                <RowMenu label={`More actions for ${a.username}`} items={[
                  can.toggle && isOnline && (a.is_active
                    ? { label: 'Deactivate login', icon: <Lock size={15} />, danger: true, onClick: () => onAccount({ type: 'toggle', account: a }) }
                    : { label: 'Activate login', icon: <UserCheck size={15} />, onClick: () => onAccount({ type: 'toggle', account: a }) }),
                ]} />
              </div>
            </div>
          );
        })}
        {rows.length === 0 && <div className="empty-state">No accounts match. Clear the search or choose another filter.</div>}
      </div>
    </>
  );
}
