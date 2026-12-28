import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Building2, ChevronRight, Clock, HardDrive, Loader2, Palette, Plus, Save, Shield, Sliders, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import ConfirmModal from '../components/ConfirmModal';
import { Dialog, PageHero } from '../components/PageKit';
import { Loading, Skel } from '../components/Skeleton';
import Toast from '../components/Toast';
import './Pages.css';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const ALL_CAPABILITIES = [
  { key: 'can_manage_employees', label: 'Manage employees', hint: 'Add, edit, archive, QR cards' },
  { key: 'can_view_users', label: 'Manage logins', hint: 'Accounts, passwords, roles' },
  { key: 'can_create_dtr', label: 'Create DTRs', hint: 'Generate, review and export' },
  { key: 'can_scan_attendance', label: 'Scan QR', hint: 'Record attendance' },
  { key: 'can_manage_funds', label: 'Manage funds', hint: 'Payments, deposits, withdrawals' },
  { key: 'can_manage_storage', label: 'Manage storage', hint: 'Photos and uploads' },
  { key: 'can_access_system_settings', label: 'System admin', hint: 'This page, and full control of accounts' },
];

const Problem = ({ text }) => text ? <div className="alert alert-danger" role="alert">{text}</div> : null;

function SaveBar({ saving, onSave, dirty }) {
  if (!dirty && !saving) return null;
  return (
    <div className="ss-save">
      <span>Unsaved changes</span>
      <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving}>
        {saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}{saving ? 'Saving…' : 'Save changes'}
      </button>
    </div>
  );
}

/** Save state shared by every tab; reports unsaved edits to the page. */
function useSave(onSave, onDirty) {
  const [dirty, setDirtyState] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const setDirty = useCallback(v => { setDirtyState(v); onDirty(v); }, [onDirty]);
  async function save(patch) {
    setSaving(true); setError('');
    try { await onSave(patch); setDirty(false); } catch (e) { setError(e.message); } finally { setSaving(false); }
  }
  return { dirty, setDirty, saving, error, setError, save };
}

// ── Branding ──────────────────────────────────────────────────────────────────
function LogoSlot({ label, url, busy, onUpload, onRemove }) {
  const ref = useRef(null);
  return (
    <div>
      <strong>{label}</strong>
      <div className="ss-logo">{url ? <img src={url} alt={label} /> : 'No logo yet'}</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn btn-outline" onClick={() => ref.current?.click()} disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}{busy ? 'Working…' : url ? 'Replace' : 'Upload'}
        </button>
        {url && <button type="button" className="pg-icon-btn danger" onClick={onRemove} disabled={busy} aria-label={`Remove ${label}`} title="Remove"><Trash2 size={16} /></button>}
      </div>
      <input ref={ref} type="file" accept="image/*" style={{ display: 'none' }}
        onChange={e => { const f = e.target.files[0]; if (f) onUpload(f); e.target.value = ''; }} />
    </div>
  );
}

function BrandingTab({ settings, onRefresh, onSave, onDirty }) {
  const { authFetch } = useAuth();
  const [uploading, setUploading] = useState({ left: false, right: false });
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const s = useSave(onSave, onDirty);
  const [verifierName, setVerifierName] = useState(settings?.verifier_name || '');
  const [verifierPosition, setVerifierPosition] = useState(settings?.verifier_position || '');

  async function upload(side, file) {
    setError('');
    setUploading(u => ({ ...u, [side]: true }));
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('side', side);
      const res = await authFetch(`${API_BASE}/system-settings/logo/`, { method: 'POST', body: fd });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Upload failed'); }
      await onRefresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(u => ({ ...u, [side]: false }));
    }
  }

  async function handleRemove(side) {
    try {
      setUploading(u => ({ ...u, [side]: true }));
      const res = await authFetch(`${API_BASE}/system-settings/logo/delete/?side=${side}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove logo');
      await onRefresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(u => ({ ...u, [side]: false }));
      setConfirmDelete(null);
    }
  }

  return (
    <>
      <section className="pg-section">
        <h3>Logos</h3>
        <p className="pg-muted">Printed on exported DTRs and attendance sheets.</p>
        <Problem text={error} />
        <div className="pg-two">
          <LogoSlot label="Left logo (organization)" url={settings?.logo_left_url} busy={uploading.left} onUpload={f => upload('left', f)} onRemove={() => setConfirmDelete('left')} />
          <LogoSlot label="Right logo (school)" url={settings?.logo_right_url} busy={uploading.right} onUpload={f => upload('right', f)} onRemove={() => setConfirmDelete('right')} />
        </div>
      </section>

      <section className="pg-section">
        <h3>Verifying official</h3>
        <p className="pg-muted">Printed at the bottom of every DTR strip.</p>
        <Problem text={s.error} />
        <div className="form-grid">
          <label className="form-group"><span className="form-label">Name</span>
            <input className="form-input" value={verifierName} placeholder="JUAN DELA CRUZ" onChange={e => { setVerifierName(e.target.value); s.setDirty(true); }} /></label>
          <label className="form-group"><span className="form-label">Position</span>
            <input className="form-input" value={verifierPosition} placeholder="Acting College Administrator" onChange={e => { setVerifierPosition(e.target.value); s.setDirty(true); }} /></label>
        </div>
      </section>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => s.save({ verifier_name: verifierName, verifier_position: verifierPosition })} />

      {confirmDelete && (
        <Dialog title="Remove logo" icon={<AlertTriangle size={18} color="#b42318" />} busy={uploading[confirmDelete]} onClose={() => setConfirmDelete(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" onClick={() => handleRemove(confirmDelete)} disabled={uploading[confirmDelete]}>{uploading[confirmDelete] ? 'Removing…' : 'Remove logo'}</button>
            </>
          )}>
          <p>The {confirmDelete === 'left' ? 'organization' : 'school'} logo is deleted and no longer printed on new exports.</p>
        </Dialog>
      )}
    </>
  );
}

// ── Offices ───────────────────────────────────────────────────────────────────
function OrganizationTab({ settings, onSave, onDirty }) {
  const [offices, setOffices] = useState(settings?.offices ?? []);
  const [newOffice, setNewOffice] = useState('');
  const s = useSave(onSave, onDirty);
  const { setDirty, setError } = s;

  useEffect(() => { setOffices(settings?.offices ?? []); setDirty(false); }, [settings, setDirty]);

  function add() {
    const v = newOffice.trim();
    if (!v) return;
    if (offices.some(o => o.toLowerCase() === v.toLowerCase())) { setError(`"${v}" is already on the list.`); return; }
    setError(''); setOffices(o => [...o, v]); setNewOffice(''); setDirty(true);
  }

  return (
    <>
      <h3 className="pg-h3">Offices ({offices.length})</h3>
      <p className="pg-muted" style={{ marginBottom: 14 }}>The choices when you add or edit an employee. Removing one does not change employees who already have it.</p>
      <Problem text={s.error} />
      <div className="ss-add">
        <input className="form-input" aria-label="New office" value={newOffice} placeholder="New office name"
          onChange={e => setNewOffice(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} />
        <button type="button" className="btn btn-outline" onClick={add} disabled={!newOffice.trim()}><Plus size={15} /> Add</button>
      </div>
      {offices.length > 0 ? (
        <ul className="ss-items">
          {offices.map(o => (
            <li key={o}>
              <span>{o}</span>
              <button type="button" className="pg-icon-btn danger" aria-label={`Remove ${o}`} title="Remove"
                onClick={() => { setOffices(prev => prev.filter(x => x !== o)); setDirty(true); }}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      ) : <p className="pg-muted">No offices yet. Add the first one above.</p>}
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => s.save({ offices })} />
    </>
  );
}

// ── Roles & permissions ───────────────────────────────────────────────────────
function RolesTab({ settings, onSave, onDirty }) {
  const [caps, setCaps] = useState(settings?.role_capabilities ?? {});
  const [newRoleName, setNewRoleName] = useState('');
  const [removing, setRemoving] = useState(null);
  const s = useSave(onSave, onDirty);
  const { setDirty, setError } = s;

  useEffect(() => { setCaps(settings?.role_capabilities ?? {}); setDirty(false); }, [settings, setDirty]);

  function addRole() {
    const v = newRoleName.trim();
    if (!v) return;
    if (Object.keys(caps).some(r => r.toLowerCase() === v.toLowerCase())) { setError(`The role "${v}" already exists.`); return; }
    setError(''); setCaps(c => ({ ...c, [v]: { is_protected: false, capabilities: [] } }));
    setNewRoleName(''); setDirty(true);
  }

  function removeRole(role) {
    setRemoving(null);
    if (caps[role]?.is_protected) return;
    setCaps(c => { const n = { ...c }; delete n[role]; return n; });
    setDirty(true);
  }

  function toggleCap(role, cap) {
    setCaps(c => {
      const roleCaps = c[role]?.capabilities ?? [];
      const next = roleCaps.includes(cap) ? roleCaps.filter(x => x !== cap) : [...roleCaps, cap];
      return { ...c, [role]: { ...c[role], capabilities: next } };
    });
    setDirty(true);
  }

  return (
    <>
      <h3 className="pg-h3">What each role can do</h3>
      <p className="pg-muted" style={{ marginBottom: 14 }}>Everyone can see their own dashboard, the employee list, live attendance and the fund. Tick a box to allow more.</p>
      <Problem text={s.error} />
      <div className="pg-table-wrap">
        <table className="pg-table ss-matrix">
          <thead><tr><th>Role</th>{ALL_CAPABILITIES.map(c => <th key={c.key} title={c.hint}>{c.label}</th>)}<th><span className="pg-sub">Remove</span></th></tr></thead>
          <tbody>
            {Object.entries(caps).map(([role, data]) => (
              <tr key={role}>
                <td>{role}</td>
                {ALL_CAPABILITIES.map(c => (
                  <td key={c.key}>
                    <label title={`${role}: ${c.label}`}>
                      <input type="checkbox" aria-label={`${role}: ${c.label}`} disabled={role === 'SuperAdmin'}
                        checked={(data.capabilities ?? []).includes(c.key)} onChange={() => toggleCap(role, c.key)} />
                    </label>
                  </td>
                ))}
                <td>{data.is_protected ? <span className="pg-sub">Built in</span> : (
                  <button type="button" className="pg-icon-btn danger" aria-label={`Remove ${role}`} title="Remove role" onClick={() => setRemoving(role)}><Trash2 size={15} /></button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ss-add" style={{ marginTop: 18, marginBottom: 0 }}>
        <input className="form-input" aria-label="New role" value={newRoleName} placeholder="New role name, such as SA Adviser"
          onChange={e => setNewRoleName(e.target.value)} onKeyDown={e => e.key === 'Enter' && addRole()} />
        <button type="button" className="btn btn-outline" onClick={addRole} disabled={!newRoleName.trim()}><Plus size={15} /> Add role</button>
      </div>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => s.save({ role_capabilities: caps })} />

      {removing && (
        <Dialog title="Remove role" icon={<AlertTriangle size={18} color="#b42318" />} onClose={() => setRemoving(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setRemoving(null)}>Cancel</button>
              <button type="button" className="btn btn-danger" onClick={() => removeRole(removing)}>Remove role</button>
            </>
          )}>
          <p>Anyone who still has the <strong>{removing}</strong> role loses its permissions once you save. Give them another role first on the Employees & Accounts page.</p>
        </Dialog>
      )}
    </>
  );
}

// ── Attendance rules ──────────────────────────────────────────────────────────
function AttendanceTab({ settings, onSave, onDirty }) {
  const [am, setAm] = useState(settings?.late_threshold_am ?? '08:00');
  const [pm, setPm] = useState(settings?.late_threshold_pm ?? '13:00');
  const s = useSave(onSave, onDirty);
  const { setDirty } = s;

  useEffect(() => {
    setAm(settings?.late_threshold_am ?? '08:00');
    setPm(settings?.late_threshold_pm ?? '13:00');
    setDirty(false);
  }, [settings, setDirty]);

  return (
    <>
      <h3 className="pg-h3">When is someone late?</h3>
      <p className="pg-muted" style={{ marginBottom: 14 }}>A scan one minute after this time counts as late.</p>
      <Problem text={s.error} />
      <div className="form-grid">
        <label className="form-group"><span className="form-label">AM duty starts</span>
          <input type="time" className="form-input" value={am} onChange={e => { setAm(e.target.value); setDirty(true); }} /></label>
        <label className="form-group"><span className="form-label">PM duty starts</span>
          <input type="time" className="form-input" value={pm} onChange={e => { setPm(e.target.value); setDirty(true); }} /></label>
      </div>
      <div className="alert alert-warning" style={{ marginBottom: 0 }}>
        Dashboards judge every day by these times, past days included. Saved late counts for a cutoff update the next time one of that person’s scans in it is added or corrected.
      </div>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={() => {
        if (!am || !pm) { s.setError('Set a time for both duties.'); return; }
        s.save({ late_threshold_am: am, late_threshold_pm: pm });
      }} />
    </>
  );
}

// ── DTR defaults ──────────────────────────────────────────────────────────────
function HoursField({ label, hint, value, onChange, max, step = 0.5 }) {
  return (
    <label className="form-group">
      <span className="form-label">{label}</span>
      <input type="number" className="form-input" value={value} min={0} max={max} step={step} onChange={e => onChange(e.target.value)} />
      {hint && <span className="pg-hint">{hint}</span>}
    </label>
  );
}

function GeneratorTab({ settings, onSave, onDirty }) {
  const [target, setTarget] = useState(settings?.default_daily_target_hours ?? 8);
  const [fixMin, setFixMin] = useState(settings?.generator_fix_hours_min ?? 4);
  const [fixMax, setFixMax] = useState(settings?.generator_fix_hours_max ?? 4);
  const s = useSave(onSave, onDirty);
  const { setDirty, setError } = s;
  const change = setter => v => { setter(v); setDirty(true); };

  useEffect(() => {
    setTarget(settings?.default_daily_target_hours ?? 8);
    setFixMin(settings?.generator_fix_hours_min ?? 4);
    setFixMax(settings?.generator_fix_hours_max ?? 4);
    setDirty(false);
  }, [settings, setDirty]);

  function save() {
    if ([target, fixMin, fixMax].some(v => v === '' || Number.isNaN(Number(v)))) { setError('Fill in all three numbers.'); return; }
    if (Number(fixMin) > Number(fixMax)) { setError('The shortest duty cannot be longer than the longest.'); return; }
    s.save({ default_daily_target_hours: Number(target), generator_fix_hours_min: Number(fixMin), generator_fix_hours_max: Number(fixMax) });
  }

  return (
    <>
      <Problem text={s.error} />
      <section className="pg-section">
        <h3>Hours per day</h3>
        <p className="pg-muted">Filled in for each week when you generate DTRs. You can still change it there.</p>
        <div className="form-grid"><HoursField label="Target hours a day" value={target} onChange={change(setTarget)} max={24} step={1} /></div>
      </section>
      <section className="pg-section">
        <h3>Duty length for scanned attendance</h3>
        <p className="pg-muted">The hours a day offered when you generate from attendance logs stay between these. You can still change each week there, and Fix always follows the hours you set for the week.</p>
        <div className="form-grid">
          <HoursField label="Shortest duty (hours)" value={fixMin} onChange={change(setFixMin)} max={12} />
          <HoursField label="Longest duty (hours)" value={fixMax} onChange={change(setFixMax)} max={12} />
        </div>
      </section>
      <SaveBar dirty={s.dirty} saving={s.saving} onSave={save} />
    </>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
const TABS = [
  { id: 'branding', label: 'Branding', icon: <Palette size={17} /> },
  { id: 'organization', label: 'Offices', icon: <Building2 size={17} /> },
  { id: 'roles', label: 'Roles & permissions', icon: <Shield size={17} /> },
  { id: 'attendance', label: 'Attendance rules', icon: <Clock size={17} /> },
  { id: 'generator', label: 'DTR defaults', icon: <Sliders size={17} /> },
];

export default function SystemSettings() {
  const { isSuperAdmin, canManageStorage, authFetch, fetchSettings: refreshAuth } = useAuth();
  const [tab, setTab] = useState('branding');
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nextTab, setNextTab] = useState(null);
  const [toast, setToast] = useState(null);

  const loadSettings = useCallback(async () => {
    setError('');
    try {
      const res = await authFetch(`${API_BASE}/system-settings/`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSettings(await res.json());
    } catch (e) { setError(e.message); }
  }, [authFetch]);

  useEffect(() => { if (isSuperAdmin) loadSettings(); }, [isSuperAdmin, loadSettings]);

  async function handleSave(patch) {
    // The fields are locked meanwhile: an edit made mid-save would be lost
    setSaving(true);
    try {
      const res = await authFetch(`${API_BASE}/system-settings/`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `The settings could not be saved (HTTP ${res.status}).`);
      setSettings(data);
    } finally { setSaving(false); }
    setToast({ message: 'Settings saved.', key: Date.now() });
    // Other pages read these settings from the auth context; no need to wait for it
    refreshAuth();
  }

  function go(id) { setDirty(false); setNextTab(null); setTab(id); }

  if (!isSuperAdmin) return <div className="pg"><div className="card empty-state">Only system admins can open System Settings.</div></div>;

  const props = { settings, onSave: handleSave, onDirty: setDirty };
  return (
    <div className="pg">
      <PageHero title="System settings" sub="Applies to everyone who uses the system.">
        {canManageStorage && (
          <button type="button" className="btn" onClick={() => window.dispatchEvent(new CustomEvent('navigate-to', { detail: 'data-management' }))}>
            <HardDrive size={16} /> Data & storage <ChevronRight size={15} />
          </button>
        )}
      </PageHero>
      <div className="ss-layout">
        <div className="ss-nav" role="tablist" aria-label="Settings">
          {TABS.map(t => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id}
              onClick={() => { if (t.id !== tab) { dirty ? setNextTab(t.id) : go(t.id); } }}>{t.icon}{t.label}</button>
          ))}
        </div>
        <div className="card">
          {error && !settings ? (
            <div className="alert alert-danger">The settings could not be loaded ({error}). <button type="button" className="pg-link" onClick={loadSettings}>Try again</button></div>
          ) : !settings ? (
            <Loading label="Loading settings">
              <Skel w={180} h={18} /><Skel w="60%" h={12} style={{ margin: '10px 0 24px' }} />
              {[0, 1, 2].map(i => <div key={i} style={{ marginBottom: 20 }}><Skel w={120} h={12} /><Skel h={40} r={8} style={{ marginTop: 8, maxWidth: 420 }} /></div>)}
            </Loading>
          ) : (
            <fieldset disabled={saving} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
              {tab === 'branding' && <BrandingTab {...props} onRefresh={loadSettings} />}
              {tab === 'organization' && <OrganizationTab {...props} />}
              {tab === 'roles' && <RolesTab {...props} />}
              {tab === 'attendance' && <AttendanceTab {...props} />}
              {tab === 'generator' && <GeneratorTab {...props} />}
            </fieldset>
          )}
        </div>
      </div>
      <ConfirmModal isOpen={!!nextTab} title="Leave unsaved changes?" message="The changes on this tab have not been saved."
        confirmLabel="Discard changes" cancelLabel="Stay here" onConfirm={() => go(nextTab)} onCancel={() => setNextTab(null)} />
      {toast && <Toast key={toast.key} type="success" message={toast.message} onClose={() => setToast(null)} />}
    </div>
  );
}
