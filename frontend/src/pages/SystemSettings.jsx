import { useState, useEffect, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Shield, Building2, Palette, Clock, Sliders, HardDrive, Plus, Trash2, Lock, Unlock, Check, X, Upload, ChevronRight, ChevronDown, Save, AlertTriangle, Loader2, Link } from 'lucide-react';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const ALL_CAPABILITIES = [
  { key: 'can_manage_employees', label: 'Manage Employees (add, edit, archive, QR cards)' },
  { key: 'can_create_dtr', label: 'Create & Export DTRs' },
  { key: 'can_scan_attendance', label: 'Scan QR Attendance' },
  { key: 'can_view_users', label: 'View & Manage Users' },
  { key: 'can_manage_storage', label: 'Data & Storage Management' },
  { key: 'can_manage_funds', label: 'Manage Funds (edit payments, deposits, withdrawals)' },
  { key: 'can_access_system_settings', label: 'Access System Settings (System Admin)' },
];

function TabBtn({ id, active, icon, label, onClick }) {
  return (
    <button onClick={() => onClick(id)} className={`sysset-tab ${active ? 'active' : ''}`}>
      {icon}<span>{label}</span>
    </button>
  );
}

function SaveBar({ saving, onSave, dirty }) {
  if (!dirty && !saving) return null;
  return (
    <div style={{
      position: 'sticky', bottom: 0, background: 'var(--white)',
      borderTop: '1px solid var(--gray-border)',
      padding: '12px 24px', display: 'flex', justifyContent: 'flex-end', gap: 12,
      zIndex: 10,
    }}>
      <button className="btn btn-primary" onClick={onSave} disabled={saving}
        style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {saving ? <Loader2 size={15} className="spin" /> : <Save size={15} />}
        {saving ? 'Saving…' : 'Save Changes'}
      </button>
    </div>
  );
}

// ── Branding Tab ──────────────────────────────────────────────────────────────
function BrandingTab({ settings, onRefresh, onSave }) {
  const { authFetch } = useAuth();
  const leftRef = useRef();
  const rightRef = useRef();
  const [uploading, setUploading] = useState({ left: false, right: false });
  const [verifierName, setVerifierName] = useState(settings?.verifier_name || 'ALYSSA MARIE L. MIJARES');
  const [verifierPosition, setVerifierPosition] = useState(settings?.verifier_position || 'Acting College Administrator');
  const [savingVerifier, setSavingVerifier] = useState(false);
  const [verifierMsg, setVerifierMsg] = useState(null);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);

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

  function LogoSlot({ side, label, url }) {
    return (
      <div style={{ flex: 1, minWidth: 200, position: 'relative' }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--text)' }}>{label}</div>
        <div style={{
          width: '100%', height: 140, borderRadius: 12,
          background: 'var(--gray)', border: '2px dashed var(--gray-border)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative',
        }}>
          {url
            ? <img src={url} alt={label} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', padding: 12 }} />
            : <div style={{ color: '#475569', fontSize: 12, textAlign: 'center' }}><Palette size={24} style={{ marginBottom: 6 }} /><br />No logo uploaded</div>
          }
          {url && (
            <button 
              onClick={() => setConfirmDelete(side)}
              title="Remove Logo"
              style={{ position: 'absolute', top: 8, right: 8, background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%', width: 24, height: 24, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', zIndex: 2 }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          className="btn btn-secondary"
          style={{ marginTop: 10, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          onClick={() => (side === 'left' ? leftRef : rightRef).current?.click()}
          disabled={uploading[side]}
        >
          {uploading[side] ? <Loader2 size={14} className="spin" /> : <Upload size={14} />}
          {uploading[side] ? 'Uploading…' : url ? 'Replace Logo' : 'Upload Logo'}
        </button>
        <input ref={side === 'left' ? leftRef : rightRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => { const f = e.target.files[0]; if (f) upload(side, f); e.target.value = ''; }} />
      </div>
    );
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>Organization Logos</h3>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 20 }}>
        These logos appear in exported DTR documents. Old logos are automatically removed from Cloudinary when replaced.
      </p>
      {error && <div className="alert alert-danger" style={{ marginBottom: 16, display: 'flex', gap: 8, alignItems: 'center' }}><AlertTriangle size={14} />{error}</div>}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        <LogoSlot side="left" label="Left Logo (Organization)" url={settings?.logo_left_url} />
        <LogoSlot side="right" label="Right Logo (School)" url={settings?.logo_right_url} />
      </div>

      {confirmDelete && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ maxWidth: 400, margin: '20px auto', padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: 'var(--red)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={20} /> Remove Logo?
              </h3>
              <button 
                onClick={() => setConfirmDelete(null)} 
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4, display: 'flex', borderRadius: 4 }}
                onMouseOver={e => e.currentTarget.style.background = 'var(--gray)'}
                onMouseOut={e => e.currentTarget.style.background = 'transparent'}
              >
                <X size={20} />
              </button>
            </div>
            <p style={{ margin: '0 0 24px 0', fontSize: 14, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Are you sure you want to remove the <strong>{confirmDelete === 'left' ? 'Left (Organization)' : 'Right (School)'}</strong> logo? 
              This action is permanent and will instantly remove the image from the server and all future DTR exports.
            </p>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button className="btn btn-danger" onClick={() => handleRemove(confirmDelete)}>
                {uploading[confirmDelete] ? <Loader2 size={14} className="spin" /> : 'Yes, Remove Logo'}
              </button>
            </div>
          </div>
        </div>
      )}

      <div style={{ marginTop: 32, borderTop: '1px solid var(--gray-border)', paddingTop: 24 }}>
        <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>DTR Document</h3>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 16 }}>
          The name and position printed at the bottom of every DTR strip as the verifying official.
        </p>
        {verifierMsg && (
          <div className={`alert alert-${verifierMsg.type}`} style={{ marginBottom: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
            {verifierMsg.type === 'danger' ? <AlertTriangle size={14} /> : null}
            {verifierMsg.text}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 480 }}>
          <div>
            <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 4, color: 'var(--text)' }}>Verifier Name</label>
            <input
              className="form-input"
              value={verifierName}
              onChange={e => setVerifierName(e.target.value)}
              placeholder="e.g. JUAN DELA CRUZ"
            />
          </div>
          <div>
            <label style={{ fontSize: 13, fontWeight: 600, display: 'block', marginBottom: 4, color: 'var(--text)' }}>Verifier Position / Title</label>
            <input
              className="form-input"
              value={verifierPosition}
              onChange={e => setVerifierPosition(e.target.value)}
              placeholder="e.g. Acting College Administrator"
            />
          </div>
          <button
            className="btn btn-primary"
            style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 8 }}
            disabled={savingVerifier}
            onClick={async () => {
              setSavingVerifier(true);
              setVerifierMsg(null);
              try {
                await onSave({ verifier_name: verifierName, verifier_position: verifierPosition });
                setVerifierMsg({ type: 'success', text: 'Verifier details saved!' });
              } catch (e) {
                setVerifierMsg({ type: 'danger', text: e.message || 'Save failed.' });
              } finally {
                setSavingVerifier(false);
              }
            }}
          >
            {savingVerifier ? <Loader2 size={14} className="spin" /> : null}
            Save Verifier
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Organization Tab ──────────────────────────────────────────────────────────
function OrganizationTab({ settings, onSave }) {
  const [offices, setOffices] = useState(settings?.offices ?? []);
  const [newOffice, setNewOffice] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setOffices(settings?.offices ?? []); setDirty(false); }, [settings]);

  function add() {
    const v = newOffice.trim();
    if (!v || offices.includes(v)) return;
    setOffices(o => [...o, v]); setNewOffice(''); setDirty(true);
  }

  function remove(o) { setOffices(prev => prev.filter(x => x !== o)); setDirty(true); }

  async function save() {
    setSaving(true); setError('');
    try { await onSave({ offices }); setDirty(false); } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>Office List</h3>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 16 }}>
        Controls the office dropdown when adding or editing employees. Removing an office will display it as <em>(Legacy)</em> for existing employees that hold it.
      </p>
      {error && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        <input className="form-input" style={{ flex: 1 }} value={newOffice}
          onChange={e => setNewOffice(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          placeholder="New office name…" />
        <button className="btn btn-primary" onClick={add} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Plus size={14} />Add
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 380, overflowY: 'auto' }}>
        {offices.map(o => (
          <div key={o} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: 'var(--gray)', borderRadius: 8, border: '1px solid var(--gray-border)' }}>
            <Building2 size={14} style={{ color: 'var(--navy)', flexShrink: 0 }} />
            <span style={{ flex: 1, fontSize: 14 }}>{o}</span>
            <button onClick={() => remove(o)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 4, borderRadius: 4, display: 'flex' }}>
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <SaveBar dirty={dirty} saving={saving} onSave={save} />
    </div>
  );
}

// ── Roles & Permissions Tab ───────────────────────────────────────────────────
function RolesTab({ settings, onSave }) {
  const [caps, setCaps] = useState(settings?.role_capabilities ?? {});
  const [newRoleName, setNewRoleName] = useState('');
  const [expandedRole, setExpandedRole] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setCaps(settings?.role_capabilities ?? {}); setDirty(false); }, [settings]);

  function addRole() {
    const v = newRoleName.trim();
    if (!v || caps[v]) return;
    setCaps(c => ({ ...c, [v]: { is_protected: false, capabilities: [] } }));
    setNewRoleName(''); setDirty(true);
  }

  function removeRole(role) {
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

  async function save() {
    setSaving(true); setError('');
    try { await onSave({ role_capabilities: caps }); setDirty(false); } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>Roles & Capabilities</h3>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 16 }}>
        Define roles and the pages/actions each can access. <strong>Protected roles</strong> <Lock size={11} style={{ verticalAlign: 'middle' }} /> cannot be deleted or renamed.
      </p>
      {error && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
        <input className="form-input" style={{ flex: 1 }} value={newRoleName}
          onChange={e => setNewRoleName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && addRole()}
          placeholder="New role name (e.g. SA Adviser)…" />
        <button className="btn btn-primary" onClick={addRole} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Plus size={14} />Add Role
        </button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {Object.entries(caps).map(([role, data]) => {
          const isExpanded = expandedRole === role;
          return (
            <div key={role} style={{ background: 'var(--gray)', border: '1px solid var(--gray-border)', borderRadius: 10, overflow: 'hidden' }}>
              <div
                onClick={() => setExpandedRole(isExpanded ? null : role)}
                style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 16, cursor: 'pointer', background: isExpanded ? 'var(--gray)' : 'transparent' }}
              >
                <div style={{ flexShrink: 0, display: 'flex', alignItems: 'center', width: 20 }}>
                  {isExpanded ? <ChevronDown size={18} color="var(--text-muted)" /> : <ChevronRight size={18} color="var(--text-muted)" />}
                </div>
                {data.is_protected
                  ? <Lock size={14} style={{ color: '#f59e0b', flexShrink: 0 }} title="Protected — cannot be deleted" />
                  : <Unlock size={14} style={{ color: '#475569', flexShrink: 0 }} />}
                <span style={{ fontWeight: 600, fontSize: 15, flex: 1 }}>{role}</span>
                {!data.is_protected && (
                  <button onClick={(e) => { e.stopPropagation(); removeRole(role); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 4, borderRadius: 4, display: 'flex' }}>
                    <Trash2 size={13} />
                  </button>
                )}
              </div>

              {isExpanded && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 16px 16px 46px' }}>
                  {ALL_CAPABILITIES.map(({ key, label }) => {
                    const checked = (data.capabilities ?? []).includes(key);
                    const disabled = role === 'SuperAdmin';
                    return (
                      <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: disabled ? 'default' : 'pointer', fontSize: 13, opacity: disabled ? 0.7 : 1 }}>
                        <div onClick={() => !disabled && toggleCap(role, key)} style={{
                          width: 18, height: 18, borderRadius: 5, flexShrink: 0,
                          border: `2px solid ${checked ? 'var(--navy)' : '#334155'}`,
                          background: checked ? 'var(--navy)' : 'transparent',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          transition: 'all 0.15s', cursor: disabled ? 'default' : 'pointer',
                        }}>
                          {checked && <Check size={11} color="#fff" />}
                        </div>
                        <span style={{ color: checked ? 'var(--text)' : 'var(--text-muted)' }}>{label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <SaveBar dirty={dirty} saving={saving} onSave={save} />
    </div>
  );
}

// ── Attendance Rules Tab ───────────────────────────────────────────────────────
function AttendanceTab({ settings, onSave }) {
  const [amThreshold, setAmThreshold] = useState(settings?.late_threshold_am ?? '08:00');
  const [pmThreshold, setPmThreshold] = useState(settings?.late_threshold_pm ?? '13:00');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setAmThreshold(settings?.late_threshold_am ?? '08:00');
    setPmThreshold(settings?.late_threshold_pm ?? '13:00');
    setDirty(false);
  }, [settings]);

  async function save() {
    setSaving(true); setError('');
    try { await onSave({ late_threshold_am: amThreshold, late_threshold_pm: pmThreshold }); setDirty(false); }
    catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>Lateness Thresholds</h3>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 4 }}>
        Arrivals after these times are flagged as late. Changes apply to <strong>new scans only</strong> — existing attendance records are not retroactively updated.
      </p>
      <div className="alert alert-warning" style={{ marginBottom: 20, fontSize: 13, display: 'flex', gap: 8, alignItems: 'center' }}>
        <AlertTriangle size={14} />
        Changing these values will affect lateness anomaly detection starting from the next QR scan. Historical records are never rewritten.
      </div>
      {error && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        {[['AM Duty — Late after', amThreshold, setAmThreshold], ['PM Duty — Late after', pmThreshold, setPmThreshold]].map(([label, val, setter]) => (
          <div key={label} style={{ flex: 1, minWidth: 180 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}>{label}</label>
            <input type="time" className="form-input" value={val}
              onChange={e => { setter(e.target.value); setDirty(true); }} />
          </div>
        ))}
      </div>
      <SaveBar dirty={dirty} saving={saving} onSave={save} />
    </div>
  );
}

// ── Generator Defaults Tab ────────────────────────────────────────────────────
function GeneratorTab({ settings, onSave }) {
  const [targetHours, setTargetHours] = useState(settings?.default_daily_target_hours ?? 8);
  const [fixMin, setFixMin] = useState(settings?.generator_fix_hours_min ?? 4);
  const [fixMax, setFixMax] = useState(settings?.generator_fix_hours_max ?? 4);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setTargetHours(settings?.default_daily_target_hours ?? 8);
    setFixMin(settings?.generator_fix_hours_min ?? 4);
    setFixMax(settings?.generator_fix_hours_max ?? 4);
    setDirty(false);
  }, [settings]);

  async function save() {
    if (Number(fixMin) > Number(fixMax)) { setError('Minimum hours cannot exceed maximum.'); return; }
    setSaving(true); setError('');
    try {
      await onSave({ default_daily_target_hours: Number(targetHours), generator_fix_hours_min: Number(fixMin), generator_fix_hours_max: Number(fixMax) });
      setDirty(false);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  }

  function Field({ label, hint, value, setter, min, max, step }) {
    return (
      <div style={{ flex: 1, minWidth: 160 }}>
        <label style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{label}</label>
        {hint && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>{hint}</div>}
        <input type="number" className="form-input" value={value} min={min} max={max} step={step ?? 0.5}
          onChange={e => { setter(e.target.value); setDirty(true); }} />
      </div>
    );
  }

  return (
    <div>
      <h3 style={{ marginTop: 0, fontSize: 16, marginBottom: 4 }}>Generator Defaults</h3>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 20 }}>
        Controls default values in the DTR Generator wizard.
      </p>
      {error && <div className="alert alert-danger" style={{ marginBottom: 12 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginBottom: 24 }}>
        <Field label="Default Daily Target Hours" hint="Pre-fills Step 3 for each week." value={targetHours} setter={setTargetHours} min={0} max={24} step={1} />
      </div>
      <h4 style={{ fontSize: 14, marginBottom: 4, marginTop: 0 }}>Fix / Fix All Clamp Range</h4>
      <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 12 }}>
        When Fix/Fix All adjusts a duty block, the generated hours per block (AM or PM) are clamped within this range. <strong>Note: enforced by the UI only</strong> — see system audit log for tracked changes.
      </p>
      <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
        <Field label="Minimum hours per block" hint="AM block and PM block each independently." value={fixMin} setter={setFixMin} min={0} max={12} />
        <Field label="Maximum hours per block" value={fixMax} setter={setFixMax} min={0} max={12} />
      </div>
      <SaveBar dirty={dirty} saving={saving} onSave={save} />
    </div>
  );
}

// ── Main SystemSettings Page ──────────────────────────────────────────────────
export default function SystemSettings() {
  const { isSuperAdmin, authFetch, fetchSettings: refreshAuth } = useAuth();
  const [tab, setTab] = useState('branding');
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Guard: redirect non-System Admins who somehow land here
  if (!isSuperAdmin) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 40 }}>
        <Shield size={40} style={{ color: '#ef4444', marginBottom: 12 }} />
        <div style={{ fontWeight: 600, fontSize: 16 }}>Access Denied</div>
        <div style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>System Settings is restricted to System Admins only.</div>
      </div>
    );
  }

  async function loadSettings() {
    try {
      const res = await authFetch(`${API_BASE}/system-settings/`);
      if (!res.ok) throw new Error('Failed to load settings');
      setSettings(await res.json());
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }

  useEffect(() => { loadSettings(); }, []);

  async function handleSave(patch) {
    const res = await authFetch(`${API_BASE}/system-settings/`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const d = await res.json();
      throw new Error(d.error || 'Save failed');
    }
    const updated = await res.json();
    setSettings(updated);
    // Refresh AuthContext so other pages get the new settings immediately
    await refreshAuth();
  }

  const TABS = [
    { id: 'branding', label: 'Branding', icon: <Palette size={16} /> },
    { id: 'organization', label: 'Offices', icon: <Building2 size={16} /> },
    { id: 'roles', label: 'Roles & Permissions', icon: <Shield size={16} /> },
    { id: 'attendance', label: 'Attendance Rules', icon: <Clock size={16} /> },
    { id: 'generator', label: 'Generator Defaults', icon: <Sliders size={16} /> },
    { id: 'storage', label: 'Data & Storage', icon: <HardDrive size={16} /> },
  ];

  return (
    <div>
      <div className="sysset-header">
        <h2>System Settings</h2>
        <p>Configure branding, offices, roles, attendance rules, and generator defaults.</p>
      </div>
      <div className="sysset-layout">
        <div className="sysset-sidebar">
          {TABS.map(t => <TabBtn key={t.id} id={t.id} active={tab === t.id} icon={t.icon} label={t.label} onClick={setTab} />)}
        </div>
        <div className="sysset-content">
          {loading ? (
            <div className="card" style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Loader2 size={24} className="spin" /></div>
          ) : error ? (
            <div className="card"><div className="alert alert-danger">{error}</div></div>
          ) : (
            <div className="card" style={{ padding: 24 }}>
              {tab === 'branding' && <BrandingTab settings={settings} onRefresh={loadSettings} onSave={handleSave} />}
              {tab === 'organization' && <OrganizationTab settings={settings} onSave={handleSave} />}
              {tab === 'roles' && <RolesTab settings={settings} onSave={handleSave} />}
              {tab === 'attendance' && <AttendanceTab settings={settings} onSave={handleSave} />}
              {tab === 'generator' && <GeneratorTab settings={settings} onSave={handleSave} />}
              {tab === 'storage' && (
                <div className="sysset-empty">
                  <HardDrive size={40} />
                  <h3 style={{ color: 'var(--text)', marginBottom: 6 }}>Data & Storage Management</h3>
                  <p style={{ maxWidth: 360, margin: '0 auto 18px' }}>
                    Manage Cloudinary assets, profile pictures, attendance proofs, and orphaned uploads from the dedicated dashboard.
                  </p>
                  <button
                    className="btn btn-primary"
                    onClick={() => window.dispatchEvent(new CustomEvent('navigate-to', { detail: 'data-management' }))}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                  >
                    Open Data & Storage <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

