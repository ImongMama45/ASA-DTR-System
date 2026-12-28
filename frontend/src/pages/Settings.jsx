import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Camera, KeyRound, Pencil } from 'lucide-react';
import Toast from '../components/Toast';
import ConfirmModal from '../components/ConfirmModal';
import { PasswordInput } from '../components/AccountDialogs';
import { Avatar, Dialog, Tabs } from '../components/PageKit';
import { SkelLines, SkelPeople, SkelTable } from '../components/Skeleton';
import { fetchEmployeeAttendance } from '../hooks/useSync';
import { formatUserId, MONTH_NAMES } from '../utils/dateUtils';
import './Pages.css';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

function getAuthHeaders() {
  const token = localStorage.getItem('access_token');
  return token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

async function apiFetch(endpoint, options = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers: {
      ...getAuthHeaders(),
      ...(options.headers || {})
    }
  });
  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(error.error || error.detail || 'API Request failed');
  }
  return res.json().catch(() => null);
}

const clock = v => { // "08:00" -> "8:00 AM"
  const [h, m] = String(v || '').split(':').map(Number);
  return Number.isNaN(h) || m == null ? '' : `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
};
const SCAN_LABEL = { AM_ARRIVAL: 'AM in', AM_DEPARTURE: 'AM out', PM_ARRIVAL: 'PM in', PM_DEPARTURE: 'PM out' };

export default function UserSettings() {
  const { user, fetchMe, settings } = useAuth();
  const [pwdOpen, setPwdOpen] = useState(false);
  const [toast, setToast] = useState({ isOpen: false, type: 'success', message: '' });

  const showToast = (type, message) => setToast({ isOpen: true, type, message });

  // Profile Picture state
  const [profilePic, setProfilePic] = useState(user?.profile_pic || null);
  const [savingPic, setSavingPic] = useState(false);
  const [pendingPic, setPendingPic] = useState(null);
  const [isPhotoViewerOpen, setIsPhotoViewerOpen] = useState(false);
  const fileInputRef = useRef(null);

  // Password state
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdStatus, setPwdStatus] = useState({ type: '', msg: '' });
  const [savingPwd, setSavingPwd] = useState(false);
  const [showPwd, setShowPwd] = useState(false);

  // Profile Edit state
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editFirstName, setEditFirstName] = useState('');
  const [editLastName, setEditLastName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editUsername, setEditUsername] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileStatus, setProfileStatus] = useState({ type: '', msg: '' });

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState({ isOpen: false, type: '', title: '', message: '' });

  const [logsTab, setLogsTab] = useState('activity'); // 'activity' | 'attendance'
  const [logs, setLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(true);

  // Colleagues state
  const [colleagues, setColleagues] = useState([]);
  const [loadingColleagues, setLoadingColleagues] = useState(true);

  useEffect(() => {
    fetchLogs();
    fetchColleagues();
  }, []);

  const fetchLogs = async () => {
    setLoadingLogs(true);
    try {
      const data = await apiFetch('/settings/activity-logs/');
      // Handles both a plain array and a DRF paginated {results: [...]} shape
      setLogs(Array.isArray(data) ? data : (data?.results || []));
    } catch (e) {
      console.error('[UserSettings] fetchLogs failed:', e);
      setLogs([]);
    }
    setLoadingLogs(false);
  };

  const fetchColleagues = async () => {
    setLoadingColleagues(true);
    try {
      const data = await apiFetch('/settings/colleagues/');
      setColleagues(data || []);
    } catch (e) {
      console.error(e);
      setColleagues([]);
    }
    setLoadingColleagues(false);
  };

  // My own scans, one month at a time
  const now = new Date();
  const [month, setMonth] = useState({ month: now.getMonth() + 1, year: now.getFullYear() });
  const [scans, setScans] = useState(null); // null = loading, 'error', or the records
  useEffect(() => {
    if (logsTab !== 'attendance' || !user?.employee_id) return;
    let live = true;
    setScans(null);
    fetchEmployeeAttendance(user.employee_id, month)
      .then(list => { if (live) setScans([...list].reverse()); })
      .catch(() => { if (live) setScans('error'); });
    return () => { live = false; };
  }, [logsTab, month, user?.employee_id]);
  const monthOptions = Array.from({ length: 6 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - i, 1));

  const handlePicChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) { showToast('error', 'Choose an image file.'); return; }
    const reader = new FileReader();
    reader.onload = async (event) => {
      const base64Str = event.target.result;
      setPendingPic(base64Str);
      setIsPhotoViewerOpen(false); // Explicitly ensure the photo viewer is closed
      setConfirmModal({
        isOpen: true,
        type: 'photo',
        title: 'Use this photo?',
        message: 'It replaces your current profile photo.'
      });
      // Clear file input so the same file can be selected again if canceled
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsDataURL(file);
  };

  const executePhotoSubmit = async () => {
    setConfirmModal({ ...confirmModal, isOpen: false });
    setSavingPic(true);
    try {
      await apiFetch('/settings/profile-pic/', {
        method: 'POST',
        body: JSON.stringify({ profile_pic: pendingPic })
      });
      setProfilePic(pendingPic);
      setPendingPic(null);
      await fetchMe(); // the sidebar photo comes from here
      showToast('success', 'Profile photo updated.');
      fetchLogs(); // refresh logs silently
    } catch (err) {
      showToast('error', err.message || 'Failed to save profile picture.');
    }
    setSavingPic(false);
  };

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setPwdStatus({ type: '', msg: '' });

    if (!oldPassword.trim() || !newPassword.trim() || !confirmPassword.trim()) {
      setPwdStatus({ type: 'error', msg: 'Please fill out all password fields.' });
      return;
    }

    if (newPassword !== confirmPassword) {
      setPwdStatus({ type: 'error', msg: 'New passwords do not match.' });
      return;
    }
    if (newPassword.length < 8) {
      setPwdStatus({ type: 'error', msg: 'Password must be at least 8 characters.' });
      return;
    }

    executePasswordSubmit();
  };

  const executePasswordSubmit = async () => {
    setSavingPwd(true);
    try {
      await apiFetch('/auth/change-password/', {
        method: 'PATCH',
        body: JSON.stringify({
          old_password: oldPassword,
          new_password: newPassword
        })
      });
      showToast('success', 'Password changed.');
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdOpen(false);
      fetchLogs();
    } catch (err) {
      setPwdStatus({ type: 'error', msg: err.message || 'The password could not be changed.' });
    }
    setSavingPwd(false);
  };

  // Try to use explicit first/last name if set, otherwise fallback to parsing employee_name or username
  let initialLastName = user?.last_name || '';
  let initialFirstName = user?.first_name || '';

  if (!initialLastName && !initialFirstName) {
    const nameParts = (user?.employee_name || user?.username || '').split(',').map(s => s.trim());
    initialLastName = nameParts.length > 1 ? nameParts[0] : '';
    initialFirstName = nameParts.length > 1 ? nameParts[1] : nameParts[0];
  }

  const lastName = initialLastName;
  const firstName = initialFirstName;

  useEffect(() => {
    if (isEditingProfile) {
      setEditFirstName(firstName);
      setEditLastName(lastName);
      setEditEmail(user?.email || '');
      setEditUsername(user?.username || '');
    }
  }, [isEditingProfile, firstName, lastName, user?.email, user?.username]);

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setProfileStatus({ type: '', msg: '' });

    if (!editFirstName.trim() || !editLastName.trim() || !editUsername.trim()) {
      setProfileStatus({ type: 'error', msg: 'First name, last name and username are required.' });
      return;
    }

    executeProfileSubmit();
  };

  const executeProfileSubmit = async () => {
    setSavingProfile(true);
    try {
      await apiFetch('/settings/update-profile-info/', {
        method: 'POST',
        body: JSON.stringify({
          first_name: editFirstName,
          last_name: editLastName,
          email: editEmail,
          username: editUsername
        })
      });
      await fetchMe(); // Silently update context and ui
      fetchLogs();     // Silently fetch new logs
      showToast('success', 'Profile saved.');
      setIsEditingProfile(false);
    } catch (err) {
      setProfileStatus({ type: 'error', msg: err.message || 'The profile could not be saved.' });
    }
    setSavingProfile(false);
  };

  const lateAfter = clock(user?.duty === 'PM' ? settings?.late_threshold_pm : settings?.late_threshold_am);
  const dutyText = !user?.duty ? 'Not set' : `${user.duty}${lateAfter ? `, late after ${lateAfter}` : ''}`;
  const startDateStr = user?.start_date
    ? new Date(`${user.start_date}T00:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : 'Not set';
  const fullName = [firstName, lastName].filter(Boolean).join(' ') || user?.username;
  // Same ID as on the Employees page when this login belongs to an employee.
  const idText = user?.employee_id
    ? formatUserId(user.employee_id, user.duty, user.start_date, user.date_joined)
    : formatUserId(user?.id, user?.duty, user?.date_joined);
  const closePwd = () => { setPwdOpen(false); setPwdStatus({ type: '', msg: '' }); setOldPassword(''); setNewPassword(''); setConfirmPassword(''); };

  // Scans grouped by day, newest day first
  const days = [];
  if (Array.isArray(scans)) {
    scans.forEach(r => {
      const d = new Date(r.timestamp);
      const key = d.toDateString();
      let day = days.find(x => x.key === key);
      if (!day) { day = { key, date: d, scans: {} }; days.push(day); }
      day.scans[r.scan_type] = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    });
  }

  return (
    <div className="pg">
      {toast.isOpen && <Toast type={toast.type} message={toast.message} onClose={() => setToast({ ...toast, isOpen: false })} />}

      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmLabel="Use photo"
        onCancel={() => { setConfirmModal({ ...confirmModal, isOpen: false }); setPendingPic(null); }}
        onConfirm={executePhotoSubmit}
      >
        {pendingPic && <img src={pendingPic} alt="New profile" style={{ display: 'block', width: 160, height: 160, borderRadius: '50%', objectFit: 'cover', margin: '0 auto' }} />}
      </ConfirmModal>

      <header className="pg-hero">
        <div className="us-head">
          <button type="button" className="us-photo" onClick={() => setIsPhotoViewerOpen(true)} aria-label="View or change your photo">
            <Avatar name={user?.employee_name || fullName} src={profilePic} />
            <span className="us-photo-cam"><Camera size={14} /></span>
          </button>
          <div className="pg-hero-text">
            <h1>{fullName}</h1>
            <p>{[user?.role, user?.office].filter(Boolean).join(', ')}{savingPic ? ' (saving photo…)' : ''}</p>
          </div>
        </div>
        <input type="file" accept="image/*" style={{ display: 'none' }} ref={fileInputRef} onChange={handlePicChange} />
        <div className="pg-hero-actions">
          <button type="button" className="btn" onClick={() => setPwdOpen(true)}><KeyRound size={16} /> Change password</button>
          <button type="button" className="btn btn-accent" onClick={() => { setProfileStatus({ type: '', msg: '' }); setIsEditingProfile(true); }}><Pencil size={15} /> Edit profile</button>
        </div>
      </header>

      <div className="us-grid">
        <div className="us-stack">
          <section className="card">
            <h2 className="card-title">Your details</h2>
            <dl className="us-fields">
              {[
                ['Username', user?.username], ['Email', user?.email || 'Not set'], ['ID', idText],
                ['Office', user?.office || 'Not assigned'], ['Duty', dutyText], ['Started', startDateStr],
              ].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          </section>

          <section className="card">
            <Tabs label="Your history" value={logsTab} onChange={setLogsTab} tabs={[
              { id: 'activity', label: 'Activity' },
              ...(user?.employee_id ? [{ id: 'attendance', label: 'Attendance' }] : []),
            ]} />
            <div style={{ paddingTop: 14 }}>
              {logsTab === 'activity' ? (
                loadingLogs ? <SkelLines rows={5} label="Loading your activity" />
                  : logs.length === 0 ? <p className="pg-muted">Changes you make to your account show up here.</p>
                    : (
                      <ul className="us-list us-scroll">
                        {logs.map(log => (
                          <li key={log.id}>
                            <span><strong>{log.action}</strong>{log.description && <span className="pg-sub" style={{ display: 'block' }}>{log.description}</span>}</span>
                            <span className="pg-sub" style={{ whiteSpace: 'nowrap' }}>{new Date(log.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                          </li>
                        ))}
                      </ul>
                    )
              ) : (
                <>
                  <select className="form-select" aria-label="Month" style={{ width: 'auto', marginBottom: 12 }} value={`${month.year}-${month.month}`}
                    onChange={e => { const [y, m] = e.target.value.split('-').map(Number); setMonth({ year: y, month: m }); }}>
                    {monthOptions.map(d => <option key={d.toISOString()} value={`${d.getFullYear()}-${d.getMonth() + 1}`}>{MONTH_NAMES[d.getMonth()]} {d.getFullYear()}</option>)}
                  </select>
                  {scans === null ? <SkelTable rows={7} cols={5} pad="13px 12px" label="Loading your attendance" />
                    : scans === 'error' ? <p className="pg-muted">Your attendance could not be loaded. Check your connection, then pick the month again.</p>
                      : days.length === 0 ? <p className="pg-muted">No scans in {MONTH_NAMES[month.month - 1]} {month.year}.</p>
                        : (
                          <div className="pg-table-wrap us-scroll">
                            <table className="pg-table">
                              <thead><tr><th>Day</th>{Object.values(SCAN_LABEL).map(l => <th key={l}>{l}</th>)}</tr></thead>
                              <tbody>
                                {days.map(d => (
                                  <tr key={d.key}>
                                    <td><strong>{d.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}</strong></td>
                                    {Object.keys(SCAN_LABEL).map(k => <td key={k}>{d.scans[k] || <span className="pg-sub">–</span>}</td>)}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                </>
              )}
            </div>
          </section>
        </div>

        <section className="card">
          <h2 className="card-title">In your office</h2>
          {loadingColleagues ? <SkelPeople rows={4} size={32} badge label="Loading people in your office" />
            : colleagues.length === 0 ? <p className="pg-muted">{user?.office ? 'No one else is assigned to your office.' : 'You are not assigned to an office yet.'}</p>
              : (
                <ul className="us-list">
                  {colleagues.map(c => (
                    <li key={c.id}>
                      <span className="pg-person"><Avatar name={c.name} size={32} /><span>{c.name}</span></span>
                      <span className={`badge badge-${(c.duty || 'AM').toLowerCase()}`}>{c.duty}</span>
                    </li>
                  ))}
                </ul>
              )}
        </section>
      </div>

      {isPhotoViewerOpen && (
        <Dialog title="Profile photo" icon={<Camera size={18} />} width={360} onClose={() => setIsPhotoViewerOpen(false)}
          footer={<button type="button" className="btn btn-primary" onClick={() => { setIsPhotoViewerOpen(false); fileInputRef.current.click(); }}>Choose a new photo</button>}>
          <div style={{ display: 'flex', justifyContent: 'center', fontSize: 40 }}><Avatar name={user?.employee_name || fullName} src={profilePic} size={240} /></div>
        </Dialog>
      )}

      {isEditingProfile && (
        <Dialog title="Edit profile" icon={<Pencil size={17} />} busy={savingProfile} onClose={() => setIsEditingProfile(false)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setIsEditingProfile(false)} disabled={savingProfile}>Cancel</button>
              <button type="submit" form="us-profile" className="btn btn-primary" disabled={savingProfile}>{savingProfile ? 'Saving…' : 'Save profile'}</button>
            </>
          )}>
          <form id="us-profile" onSubmit={handleProfileSubmit} noValidate>
            {profileStatus.msg && <div className="alert alert-danger" role="alert">{profileStatus.msg}</div>}
            <div className="form-grid">
              <label className="form-group"><span className="form-label">First name</span>
                <input className="form-input" value={editFirstName} onChange={e => setEditFirstName(e.target.value.toUpperCase())} /></label>
              <label className="form-group"><span className="form-label">Last name</span>
                <input className="form-input" value={editLastName} onChange={e => setEditLastName(e.target.value.toUpperCase())} /></label>
            </div>
            <label className="form-group"><span className="form-label">Email</span>
              <input type="email" className="form-input" value={editEmail} onChange={e => setEditEmail(e.target.value)} /></label>
            <label className="form-group"><span className="form-label">Username</span>
              <input className="form-input" autoComplete="username" value={editUsername} onChange={e => setEditUsername(e.target.value)} />
              <span className="pg-hint">You sign in with this.</span></label>
          </form>
        </Dialog>
      )}

      {pwdOpen && (
        <Dialog title="Change password" icon={<KeyRound size={18} />} busy={savingPwd} onClose={closePwd}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={closePwd} disabled={savingPwd}>Cancel</button>
              <button type="submit" form="us-password" className="btn btn-primary" disabled={savingPwd}>{savingPwd ? 'Saving…' : 'Change password'}</button>
            </>
          )}>
          <form id="us-password" onSubmit={handlePasswordSubmit} noValidate>
            {pwdStatus.msg && <div className="alert alert-danger" role="alert">{pwdStatus.msg}</div>}
            <label className="form-group"><span className="form-label">Current password</span>
              <PasswordInput autoComplete="current-password" value={oldPassword} onChange={setOldPassword} show={showPwd} onToggle={() => setShowPwd(v => !v)} /></label>
            <label className="form-group"><span className="form-label">New password (at least 8 characters)</span>
              <PasswordInput value={newPassword} onChange={setNewPassword} show={showPwd} onToggle={() => setShowPwd(v => !v)} /></label>
            <label className="form-group"><span className="form-label">Type the new password again</span>
              <PasswordInput value={confirmPassword} onChange={setConfirmPassword} show={showPwd} onToggle={() => setShowPwd(v => !v)} /></label>
          </form>
        </Dialog>
      )}
    </div>
  );
}
