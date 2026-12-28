import { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, UserCog, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { DEFAULT_ROLES, USERNAME_RE, suggestUsername } from '../utils/people';
import { Dialog } from './PageKit';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

/** What the signed-in person may do to a login account (the server enforces the same). */
export function accountRights(me, isSuperAdmin, account) {
  if (!account) return {};
  const self = account.id === me?.id;
  const reachable = isSuperAdmin || account.role !== 'SuperAdmin';
  return { self, password: reachable, role: reachable && !self, toggle: isSuperAdmin && !self };
}

export function useRoleOptions() {
  const { settings, isSuperAdmin } = useAuth();
  return (settings?.available_roles?.length ? settings.available_roles : DEFAULT_ROLES.map(name => ({ name })))
    .filter(r => isSuperAdmin || r.name !== 'SuperAdmin');
}

export function PasswordInput({ value, onChange, show, onToggle, ...rest }) {
  return (
    <span className="pg-password">
      <input className="form-input" type={show ? 'text' : 'password'} autoComplete="new-password"
        value={value} onChange={e => onChange(e.target.value)} {...rest} />
      <button type="button" onClick={onToggle} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}

/**
 * Every login-account action, usable from an employee's row or from the accounts tab.
 * dialog: { type: 'create' | 'password' | 'role' | 'toggle', account?, employee? }
 */
export default function AccountDialogs({ dialog, accounts, withoutLogin, onClose, onDone }) {
  if (!dialog) return null;
  const key = `${dialog.type}-${dialog.account?.id || ''}-${dialog.employee?.id || ''}`;
  const props = { key, ...dialog, onClose, onDone };
  if (dialog.type === 'create') return <CreateAccount {...props} accounts={accounts} withoutLogin={withoutLogin} />;
  if (dialog.type === 'password') return <SetPassword {...props} />;
  if (dialog.type === 'role') return <SetRole {...props} />;
  return <ToggleAccount {...props} />;
}

function useAccountRequest() {
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(path, body, done) {
    setBusy(true); setError('');
    try {
      const res = await authFetch(`${API_BASE}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The server refused this (HTTP ${res.status}).`);
      setBusy(false);
      done(data);
    } catch (e) {
      setBusy(false);
      setError(e.message === 'Failed to fetch' ? 'Could not reach the server. Check your connection and try again.' : e.message);
    }
  }
  return { busy, error, setError, send };
}

const Problem = ({ text }) => text ? <div className="alert alert-danger" role="alert">{text}</div> : null;
const nameOf = a => a.employee_name || a.username;

function Buttons({ busy, onClose, label, icon, danger, disabled, onClick }) {
  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onClick} disabled={busy || disabled}>
        {icon}{busy ? 'Saving…' : label}
      </button>
    </>
  );
}

function CreateAccount({ employee, accounts, withoutLogin, onClose, onDone }) {
  const roles = useRoleOptions();
  const { busy, error, setError, send } = useAccountRequest();
  const [employeeId, setEmployeeId] = useState(employee ? String(employee.id) : '');
  const [username, setUsername] = useState(employee ? suggestUsername(employee.name) : '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('Member');
  const [show, setShow] = useState(false);

  function submit() {
    const u = username.trim();
    if (!u) return setError('Username is required.');
    if (!USERNAME_RE.test(u)) return setError('Username can only use letters, numbers and @ . + - _ (no spaces).');
    if (accounts.some(a => a.username.toLowerCase() === u.toLowerCase())) return setError(`Username "${u}" is already taken.`);
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    send('/auth/users/create/', { username: u, password, role, employee_id: employeeId ? Number(employeeId) : null },
      d => onDone(`Login "${d.username}" created${d.employee_id ? ` for ${d.employee_name}` : ''}.`));
  }

  return (
    <Dialog title="Create login" icon={<UserPlus size={18} />} onClose={onClose} busy={busy}
      footer={<Buttons busy={busy} onClose={onClose} label="Create login" onClick={submit} />}>
      <Problem text={error} />
      <label className="form-group">
        <span className="form-label">For which employee?</span>
        <select className="form-select" value={employeeId} onChange={e => {
          const emp = withoutLogin.find(x => x.id === Number(e.target.value));
          setEmployeeId(e.target.value);
          if (emp) setUsername(suggestUsername(emp.name));
        }}>
          <option value="">No one (standalone account)</option>
          {withoutLogin.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
      </label>
      <label className="form-group">
        <span className="form-label">Username</span>
        <input className="form-input" placeholder="sa_juan" value={username} autoComplete="off"
          onChange={e => setUsername(e.target.value.replace(/\s/g, ''))} />
      </label>
      <label className="form-group">
        <span className="form-label">Password (at least 8 characters)</span>
        <PasswordInput value={password} onChange={setPassword} show={show} onToggle={() => setShow(s => !s)} />
      </label>
      <label className="form-group">
        <span className="form-label">Role</span>
        <select className="form-select" value={role} onChange={e => setRole(e.target.value)}>
          {roles.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
        </select>
      </label>
    </Dialog>
  );
}

function SetPassword({ account, onClose, onDone }) {
  const { busy, error, setError, send } = useAccountRequest();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [show, setShow] = useState(false);
  const verb = account.has_usable_password ? 'Reset password' : 'Set password';

  function submit() {
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== again) return setError('The two passwords do not match.');
    send(`/auth/set-password/${account.id}/`, { password }, () => onDone(`New password saved for ${nameOf(account)}.`));
  }

  return (
    <Dialog title={verb} icon={<KeyRound size={18} />} onClose={onClose} busy={busy}
      footer={<Buttons busy={busy} onClose={onClose} label={verb} onClick={submit} />}>
      <p>Choose a new password for <strong>{nameOf(account)}</strong> ({account.username}), then tell them what it is.</p>
      <Problem text={error} />
      <label className="form-group">
        <span className="form-label">New password (at least 8 characters)</span>
        <PasswordInput value={password} onChange={setPassword} show={show} onToggle={() => setShow(s => !s)} />
      </label>
      <label className="form-group">
        <span className="form-label">Type it again</span>
        <PasswordInput value={again} onChange={setAgain} show={show} onToggle={() => setShow(s => !s)} />
        {again && again !== password && <span className="pg-field-error">Passwords do not match yet.</span>}
      </label>
    </Dialog>
  );
}

function SetRole({ account, onClose, onDone }) {
  const roles = useRoleOptions();
  const { busy, error, send } = useAccountRequest();
  const [role, setRole] = useState(account.role);
  return (
    <Dialog title="Change role" icon={<UserCog size={18} />} onClose={onClose} busy={busy}
      footer={<Buttons busy={busy} onClose={onClose} label="Change role" disabled={role === account.role}
        onClick={() => send(`/auth/set-role/${account.id}/`, { role }, () => onDone(`${nameOf(account)} is now ${role}.`))} />}>
      <p><strong>{nameOf(account)}</strong> is currently {account.role}. The role decides which pages they can open and change.</p>
      <Problem text={error} />
      <label className="form-group">
        <span className="form-label">New role</span>
        <select className="form-select" value={role} onChange={e => setRole(e.target.value)}>
          {roles.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
          {!roles.some(r => r.name === role) && <option value={role}>{role}</option>}
        </select>
      </label>
    </Dialog>
  );
}

function ToggleAccount({ account, onClose, onDone }) {
  const { busy, error, send } = useAccountRequest();
  const off = account.is_active;
  const who = nameOf(account);
  return (
    <Dialog title={off ? 'Deactivate login' : 'Activate login'} icon={off ? <Lock size={18} /> : <CheckCircle2 size={18} />}
      onClose={onClose} busy={busy}
      footer={<Buttons busy={busy} onClose={onClose} danger={off} label={off ? 'Deactivate' : 'Activate'}
        onClick={() => send(`/auth/toggle-active/${account.id}/`, { is_active: !off },
          () => onDone(`${who} ${off ? 'can no longer sign in' : 'can sign in again'}.`))} />}>
      <Problem text={error} />
      <p>
        <strong>{who}</strong> {off ? 'will no longer be able to sign in.' : 'will be able to sign in again.'}
        {account.employee_id ? (off ? ' Their employee record is archived too.' : ' Their employee record becomes active too.') : ''}
      </p>
    </Dialog>
  );
}
