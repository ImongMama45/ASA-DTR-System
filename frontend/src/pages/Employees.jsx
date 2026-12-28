import { useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { Edit2, Plus, Upload, Users, FileDown, User, FileJson, AlertTriangle, KeyRound, UserCog, Search, Filter, QrCode, X, Download, ChevronUp, ChevronDown, Activity, MoreVertical, ClipboardList } from 'lucide-react';
import { getAllEmployees, addEmployee, updateEmployee, archiveEmployee, restoreEmployee, seedEmployees, initDB } from '../db';
import {
  fetchEmployees,
  createServerEmployee,
  updateServerEmployee,
  restoreServerEmployee,
  deleteServerEmployee,
  hardDeleteServerEmployee,
  describeApiError,
  isNetworkError,
  fetchQRPayload,
  reissueQRPayload,
  fetchAttendanceLeaderboard
} from '../hooks/useSync';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell, Legend } from 'recharts';
import QRCode from 'qrcode';
import FileUpload from '../components/FileUpload';
import { formatUserId, MONTH_NAMES } from '../utils/dateUtils';
import { exportAttendanceDocx } from '../utils/exportAttendanceDocx';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const ROLE_COLORS = {
  SuperAdmin: { bg: '#fef3c7', color: '#92400e' },
  President: { bg: '#ede9fe', color: '#5b21b6' },
  'Vice President': { bg: '#e0f2fe', color: '#0c4a6e' },
  Secretary: { bg: '#dcfce7', color: '#166534' },
  Treasurer: { bg: '#fce7f3', color: '#9d174d' },
  Auditor: { bg: '#fff7ed', color: '#c2410c' },
  PIO: { bg: '#f0fdf4', color: '#15803d' },
  Member: { bg: '#f1f5f9', color: '#475569' },
};
const ALL_ROLES = ['Member', 'Secretary', 'Treasurer', 'Auditor', 'PIO', 'Vice President', 'President', 'SuperAdmin'];
const USERNAME_RE = /^[A-Za-z0-9@.+_-]+$/;

// Employee names are stored as "LASTNAME, FIRSTNAME" (that is how every
// existing record, the DTR sheets and the Fund Tracker expect them).
function joinName(first, last) {
  const clean = v => (v || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
  return `${clean(last)}, ${clean(first)}`;
}
function splitName(name) {
  const n = (name || '').trim();
  if (n.includes(',')) {
    const [last, ...rest] = n.split(',');
    return { firstName: rest.join(',').trim(), lastName: last.trim() };
  }
  // Older records saved as "FIRST LAST": treat the final word as the last name.
  const parts = n.split(/\s+/);
  const lastName = parts.length > 1 ? parts.pop() : '';
  return { firstName: parts.join(' '), lastName };
}
function suggestUsername(name) {
  const last = splitName(name).lastName || name || '';
  return `sa_${last.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}
// Today's date in the device's own time zone (toISOString() is UTC, which is
// "yesterday" in Manila before 8 AM).
function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function getAuthHeaders() {
  const token = localStorage.getItem('access_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function SearchableDropdown({ employees, onSelect }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const ref = useRef();

  useEffect(() => {
    const handler = e => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const filtered = employees.filter(e => e.name.toLowerCase().includes(query.toLowerCase()));

  function pick(emp) { setSelected(emp); setQuery(emp.name); setOpen(false); onSelect(emp); }

  return (
    <div className="search-dropdown" ref={ref}>
      <input className="form-input" placeholder="Type to search employees…" value={query}
        onChange={e => { setQuery(e.target.value); setOpen(true); setSelected(null); onSelect(null); }}
        onFocus={() => setOpen(true)} />
      {open && filtered.length > 0 && (
        <div className="dropdown-list">
          {filtered.map(emp => (
            <div key={emp.id} className={`dropdown-item ${selected?.id === emp.id ? 'selected' : ''}`}
              onMouseDown={() => pick(emp)}>
              <strong>{emp.name}</strong>
              <span className={`badge badge-${emp.duty.toLowerCase()}`} style={{ marginLeft: 8 }}>{emp.duty}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function splitCSVLine(line) {
  const out = [];
  let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function csvCell(v) {
  const t = String(v ?? '');
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function parseCSV(text) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) throw new Error('CSV has no data rows.');
  const headers = splitCSVLine(lines[0]).map(h => h.toLowerCase());
  const nameIdx = headers.indexOf('name'), dutyIdx = headers.indexOf('duty'),
    officeIdx = headers.indexOf('office'), startIdx = headers.indexOf('start');
  if (nameIdx === -1) throw new Error('CSV is missing a "name" column.');
  return lines.slice(1).map((line, i) => {
    const cols = splitCSVLine(line);
    const name = (cols[nameIdx] || '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!name) throw new Error(`Row ${i + 2}: name is empty.`);
    const duty = dutyIdx !== -1 && cols[dutyIdx] ? cols[dutyIdx].toUpperCase() : 'AM';
    if (!['AM', 'PM'].includes(duty)) throw new Error(`Row ${i + 2}: duty must be AM or PM.`);
    const start = startIdx !== -1 ? (cols[startIdx] || '') : '';
    if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error(`Row ${i + 2}: start must look like 2025-06-30.`);
    return { name, duty, office: officeIdx !== -1 ? (cols[officeIdx] || '') : '', start };
  });
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

// ── main component ────────────────────────────────────────────────────────────

export default function Employees({ isOnline }) {
  const { canManageEmployees, isSuperAdmin, authFetch, settings } = useAuth();
  const queryClient = useQueryClient();

  const { data: employees = [], isLoading } = useQuery({
    // Include isOnline in the key so a change from false→true triggers a fresh fetch
    queryKey: ['employees', { isOnline }],
    queryFn: async () => {
      // 1. Read local IndexedDB immediately — this is instant and populates the UI right away
      const localData = await getAllEmployees();

      // 2. If online, sync from the server in the background — don't block the return
      if (isOnline) {
        fetchEmployees()
          .then(list => seedEmployees(list))
          .then(() => queryClient.invalidateQueries({ queryKey: ['employees'] }))
          .catch(() => { /* offline / server error — local data is fine */ });
      }

      return localData;
    },
    staleTime: 1000 * 60 * 5,
  });

  const { data: leaderboardData, isLoading: loadingLeaderboard } = useQuery({
    queryKey: ['attendanceLeaderboard'],
    queryFn: fetchAttendanceLeaderboard,
    staleTime: 1000 * 60 * 10,
    enabled: isOnline,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [dutyFilter, setDutyFilter] = useState('all');
  const [activeFilter, setActiveFilter] = useState('active');
  const [officersOnly, setOfficersOnly] = useState(false);
  const [sortOrder, setSortOrder] = useState('a-z');

  const [form, setForm] = useState({ id: null, firstName: '', lastName: '', duty: 'AM', office: '', start: '' });
  const [replacedEmployeeId, setReplacedEmployeeId] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [showImportForm, setShowImportForm] = useState(false);

  // QR generation state
  const [qrModal, setQrModal] = useState({ isOpen: false, employee: null, dataUrl: null, loading: false, error: null, showReissueConfirm: false });

  const openQrModal = async (emp) => {
    setQrModal({ isOpen: true, employee: emp, dataUrl: null, loading: true, error: null, showReissueConfirm: false });
    try {
      const res = await fetchQRPayload(emp.id);
      const dataUrl = await QRCode.toDataURL(res.qr_payload, {
        width: 300,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' }
      });
      setQrModal(prev => ({ ...prev, dataUrl, loading: false }));
      if (!emp.has_qr_code) {
        queryClient.setQueryData(['employees', { isOnline }], old =>
          old ? old.map(e => e.id === emp.id ? { ...e, has_qr_code: true } : e) : old
        );
        initDB().then(db => db.get('employees', emp.id)).then(record => {
          if (record) {
            record.has_qr_code = true;
            initDB().then(db => db.put('employees', record));
          }
        });
      }
    } catch (err) {
      setQrModal(prev => ({ ...prev, error: 'Failed to generate QR code.', loading: false }));
    }
  };

  const handleReissueCard = () => {
    if (!qrModal.employee) return;
    setQrModal(prev => ({ ...prev, showReissueConfirm: true }));
  };

  const confirmReissueCard = async () => {
    setQrModal(prev => ({ ...prev, loading: true, error: null, dataUrl: null, showReissueConfirm: false }));
    try {
      const res = await reissueQRPayload(qrModal.employee.id);
      const dataUrl = await QRCode.toDataURL(res.qr_payload, {
        width: 300,
        margin: 2,
        color: { dark: '#000000', light: '#ffffff' }
      });
      setQrModal(prev => ({ ...prev, dataUrl, loading: false }));
      alert(`Card for ${qrModal.employee.name} successfully reissued!`);
    } catch (err) {
      setQrModal(prev => ({ ...prev, error: 'Failed to reissue QR code.', loading: false }));
    }
  };

  // User creation fields (only shown when adding a new employee as SuperAdmin)
  const [createUser, setCreateUser] = useState(false);
  const [userForm, setUserForm] = useState({ username: '', password: '', role: 'Member' });

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [importStatus, setImportStatus] = useState(null);
  const [importing, setImporting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [listMsg, setListMsg] = useState(null);
  const msgTimer = useRef(null);
  const [editTarget, setEditTarget] = useState(null);
  const fileInputRef = useRef();
  const [openMenuId, setOpenMenuId] = useState(null);

  const [showAttModal, setShowAttModal] = useState(false);
  const [missingOfficesList, setMissingOfficesList] = useState(null);
  const [attForm, setAttForm] = useState({
    meetingName: localStorage.getItem('dtr_att_meeting') || '',
    room: localStorage.getItem('dtr_att_room') || '',
    date: todayLocal(),
    time: '16:00'
  });

  function setField(k, v) { setForm(f => ({ ...f, [k]: v })); }
  function setUField(k, v) { setUserForm(f => ({ ...f, [k]: v })); }

  function flash(setter, value, ms = 5000) {
    setter(value);
    clearTimeout(msgTimer.current);
    if (value?.type === 'success') msgTimer.current = setTimeout(() => setter(null), ms);
  }

  async function save() {
    const first = (form.firstName || '').trim();
    const last = (form.lastName || '').trim();
    if (!first || !last) { setMsg({ type: 'danger', text: 'Please enter both first and last name.' }); return; }
    const wantsAccount = createUser && isSuperAdmin;
    if (wantsAccount) {
      const u = userForm.username.trim();
      if (!u) { setMsg({ type: 'danger', text: 'Username is required for the login account.' }); return; }
      if (!USERNAME_RE.test(u)) { setMsg({ type: 'danger', text: 'Username can only use letters, numbers and @ . + - _ (no spaces).' }); return; }
      if (userForm.password.length < 8) { setMsg({ type: 'danger', text: 'Password must be at least 8 characters.' }); return; }
    }
    setSaving(true);
    setMsg(null);
    const replacedEmp = replacedEmployeeId ? employees.find(e => String(e.id) === String(replacedEmployeeId)) : null;
    const data = {
      name: joinName(first, last),
      duty: form.duty,
      office: form.office,
      start: form.start,
      replacedEmployeeId: replacedEmployeeId ? Number(replacedEmployeeId) : null,
      replacedLocalId: replacedEmployeeId ? String(replacedEmployeeId) : null
    };

    let keepForm = false;
    try {
      if (!isOnline) throw Object.assign(new Error('offline'), { offline: true });
      let serverId = form.id;
      let text;
      if (form.id) {
        await updateServerEmployee(form.id, data);
        text = `${data.name} updated.`;
      } else {
        const res = await createServerEmployee(data);
        // A swap returns { new_employee, replaced_employee }
        serverId = (res?.new_employee || res)?.id;
        text = replacedEmp ? `${data.name} added; ${replacedEmp.name} was archived.` : `${data.name} added.`;
      }

      let type = 'success';
      if (wantsAccount && serverId) {
        try {
          const res = await authFetch(`${API_BASE}/auth/users/create/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...userForm, username: userForm.username.trim(), employee_id: serverId }),
          });
          const resData = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(resData.error || `HTTP ${res.status}`);
          text += ` Login account "${userForm.username.trim()}" created.`;
        } catch (e) {
          // The employee exists now: keep the form open on them so only the
          // account needs fixing, instead of creating the employee twice.
          type = 'danger';
          text += ` The login account was not created: ${e.message}`;
          keepForm = true;
          setForm(f => ({ ...f, id: serverId }));
          setReplacedEmployeeId('');
        }
      }
      flash(setMsg, { type, text });
    } catch (err) {
      if (err.offline || isNetworkError(err)) {
        if (form.id) await updateEmployee({ ...data, id: form.id });
        else await addEmployee(data);
        flash(setMsg, {
          type: 'success',
          text: 'Saved on this device. It will upload when you are back online.'
            + (wantsAccount ? ' The login account was not created; add it from User Management once online.' : ''),
        });
      } else {
        keepForm = true;
        setMsg({ type: 'danger', text: describeApiError(err, 'Could not save the employee.') });
      }
    }

    setSaving(false);
    if (!keepForm) clearForm();
    queryClient.invalidateQueries({ queryKey: ['employees'] });
  }

  async function patchLocal(id, changes) {
    const db = await initDB();
    const record = await db.get('employees', id);
    if (record) await db.put('employees', { ...record, ...changes });
  }

  async function executeDelete() {
    if (!deleteTarget || deleting) return;
    const { id, name, _action } = deleteTarget;
    setDeleting(true);
    try {
      if (_action === 'activate') {
        try {
          if (!isOnline) throw Object.assign(new Error('offline'), { offline: true });
          await restoreServerEmployee(id);
          await patchLocal(id, { is_active: true, end_date: '' });
          flash(setListMsg, { type: 'success', text: `${name} is active again.` });
        } catch (err) {
          if (!(err.offline || isNetworkError(err))) throw err;
          await restoreEmployee(id);
          flash(setListMsg, { type: 'success', text: `${name} will be re-activated when you are back online.` });
        }
      } else if (_action === 'delete') {
        if (!isOnline) throw new Error('You need to be online to delete an employee permanently.');
        await hardDeleteServerEmployee(id);
        const db = await initDB();
        await db.delete('employees', id);
        flash(setListMsg, { type: 'success', text: `${name} was deleted permanently.` });
      } else {
        const today = todayLocal();
        try {
          if (!isOnline) throw Object.assign(new Error('offline'), { offline: true });
          await deleteServerEmployee(id);
          await patchLocal(id, { is_active: false, end_date: today });
          flash(setListMsg, { type: 'success', text: `${name} was archived.` });
        } catch (err) {
          if (!(err.offline || isNetworkError(err))) throw err;
          await archiveEmployee(id, today);
          flash(setListMsg, { type: 'success', text: `${name} will be archived when you are back online.` });
        }
      }
    } catch (err) {
      setListMsg({ type: 'danger', text: err.status ? describeApiError(err, 'That did not work.') : err.message });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
      queryClient.invalidateQueries({ queryKey: ['employees'] });
    }
  }

  function edit(emp) {
    const { firstName, lastName } = splitName(emp.name);
    setForm({ id: emp.id, firstName, lastName, duty: emp.duty, office: emp.office || '', start: emp.start || '' });
    setReplacedEmployeeId('');
    setCreateUser(false);
    setUserForm({ username: suggestUsername(emp.name), password: '', role: 'Member' });
    setMsg(null);
    setShowAddForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function clearForm() {
    setForm({ id: null, firstName: '', lastName: '', duty: 'AM', office: '', start: '' });
    setReplacedEmployeeId('');
    setUserForm({ username: '', password: '', role: 'Member' });
    setCreateUser(false);
  }

  function initials(name) {
    const { firstName, lastName } = splitName(name);
    return `${firstName[0] || ''}${lastName[0] || ''}`.toUpperCase() || '?';
  }

  async function handleFileUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true); setImportStatus(null);
    let rows;
    try {
      const text = await file.text();
      rows = parseCSV(text);
    } catch (err) { setImportStatus({ ok: 0, skipped: 0, errors: [err.message] }); setImporting(false); return; }

    let ok = 0, skipped = 0;
    const errors = [];
    const existing = await getAllEmployees();
    const existingNames = new Set(existing.filter(e => e.is_active !== false).map(e => (e.name || '').toUpperCase()));

    for (const row of rows) {
      if (existingNames.has(row.name)) { skipped++; continue; }
      try {
        if (isOnline) {
          try { await createServerEmployee(row); }
          catch (err) {
            if (!isNetworkError(err)) throw new Error(describeApiError(err, 'rejected by the server'));
            await addEmployee(row);
          }
        } else { await addEmployee(row); }
        existingNames.add(row.name); ok++;
      } catch (err) { errors.push(`${row.name}: ${err.message}`); }
    }
    if (isOnline) { try { const list = await fetchEmployees(); await seedEmployees(list); } catch { } }
    setImportStatus({ ok, skipped, errors });
    setImporting(false);
    queryClient.invalidateQueries({ queryKey: ['employees'] });
  }

  function exportCSV() {
    const rows = employees.map(e => [e.name, e.duty, e.office || '', e.start || ''].map(csvCell).join(','));
    downloadFile(['name,duty,office,start', ...rows].join('\n'), 'employees.csv', 'text/csv');
  }

  function openAttendanceModal() {
    const missingOffices = employees.filter(e => e.is_active !== false && !e.office);
    if (missingOffices.length > 0) {
      setMissingOfficesList(missingOffices);
      return;
    }
    setShowAttModal(true);
  }

  async function handleGenerateAttendance() {
    localStorage.setItem('dtr_att_meeting', attForm.meetingName);
    localStorage.setItem('dtr_att_room', attForm.room);

    const [yy, mm, dd] = attForm.date.split('-').map(Number);
    const d = new Date(yy, mm - 1, dd);
    const formattedDate = `${MONTH_NAMES[d.getMonth()].toUpperCase()} ${d.getDate()}, ${d.getFullYear()}`;

    let [hours, mins] = attForm.time.split(':');
    let h = parseInt(hours, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    const formattedTime = `${h}:${mins} ${ampm}`;

    await exportAttendanceDocx(employees, {
      meetingName: attForm.meetingName,
      room: attForm.room,
      date: formattedDate,
      time: formattedTime
    }, settings);

    setShowAttModal(false);
  }

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <div>
      {/* ── Leaderboard Visualization ── */}
      {isOnline && leaderboardData && (
        <div className="card" style={{ marginBottom: 24, padding: 24 }}>
          <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 20 }}>
            Student Assistant Leaderboard
          </div>

          <div className="leaderboard-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 24 }}>
            <div>
              <h4 style={{ fontSize: 14, color: '#475569', marginBottom: 12, textAlign: 'center' }}>Most Present</h4>
              <div style={{ height: 220, width: '100%' }}>
                {leaderboardData.most_present.length > 0 ? (
                  <ResponsiveContainer>
                    <BarChart data={leaderboardData.most_present} margin={{ top: 10, right: 10, left: -20, bottom: 0 }} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" horizontal={true} vertical={false} stroke="#e2e8f0" />
                      <XAxis type="number" hide />
                      <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} width={100} />
                      <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 15px rgba(0,0,0,0.1)' }} />
                      <Bar dataKey="count" name="Days Present" fill="#3b82f6" radius={[0, 4, 4, 0]} barSize={20}>
                        {leaderboardData.most_present.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={['#3b82f6', '#60a5fa', '#93c5fd', '#bfdbfe', '#dbeafe'][index % 5]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#94a3b8', fontSize: 13, background: '#f8fafc', borderRadius: 8, border: '1px dashed #cbd5e1' }}>
                    No data available
                  </div>
                )}
              </div>
            </div>

            <div>
              <h4 style={{ fontSize: 14, color: '#475569', marginBottom: 12, textAlign: 'center' }}>Most Early</h4>
              <div style={{ height: 220, width: '100%' }}>
                {leaderboardData.most_early.length > 0 ? (
                  <ResponsiveContainer>
                    <BarChart data={leaderboardData.most_early} margin={{ top: 10, right: 10, left: -20, bottom: 0 }} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" horizontal={true} vertical={false} stroke="#e2e8f0" />
                      <XAxis type="number" hide />
                      <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} tick={{ fontSize: 11, fill: '#64748b' }} width={100} />
                      <Tooltip cursor={{ fill: '#f8fafc' }} contentStyle={{ borderRadius: 8, border: 'none', boxShadow: '0 4px 15px rgba(0,0,0,0.1)' }} />
                      <Bar dataKey="count" name="Early Arrivals" fill="#10b981" radius={[0, 4, 4, 0]} barSize={20}>
                        {leaderboardData.most_early.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={['#10b981', '#34d399', '#6ee7b7', '#a7f3d0', '#d1fae5'][index % 5]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#94a3b8', fontSize: 13, background: '#f8fafc', borderRadius: 8, border: '1px dashed #cbd5e1' }}>
                    No data available
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Add / Edit form ── */}
      {canManageEmployees && (
        <div className="card">
          <div
            className="card-title"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', marginBottom: showAddForm ? 16 : 0 }}
            onClick={() => setShowAddForm(!showAddForm)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {form.id ? <><Edit2 size={18} /> Edit Employee</> : <><Plus size={18} /> Add Employee</>}
            </div>
            {showAddForm ? <ChevronUp size={20} color="#64748b" /> : <ChevronDown size={20} color="#64748b" />}
          </div>
          {msg && <div className={`alert alert-${msg.type}`}>{msg.text}</div>}

          {showAddForm && (
            <>
              <div className="form-grid">
                <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                  <div style={{ display: 'flex', gap: 16 }}>
                    <div style={{ flex: 1 }}>
                      <label className="form-label">First Name</label>
                      <input className="form-input" placeholder="e.g. JUAN"
                        value={form.firstName} onChange={e => setField('firstName', e.target.value.toUpperCase())} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label className="form-label">Last Name</label>
                      <input className="form-input" placeholder="e.g. DELA CRUZ"
                        value={form.lastName} onChange={e => setField('lastName', e.target.value.toUpperCase())} />
                    </div>
                  </div>
                </div>
                <div className="form-group">
                  <label className="form-label">Duty Type</label>
                  <select className="form-select" value={form.duty} onChange={e => setField('duty', e.target.value)}
                    disabled={!!replacedEmployeeId} title={replacedEmployeeId ? 'Taken from the employee being replaced' : undefined}>
                    <option value="AM">AM (Morning Duty)</option>
                    <option value="PM">PM (Afternoon Duty)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Office (Optional)</label>
                  <select className="form-select" value={form.office} onChange={e => setField('office', e.target.value)}
                    disabled={!!replacedEmployeeId} title={replacedEmployeeId ? 'Taken from the employee being replaced' : undefined}>
                    <option value="">-- None --</option>
                    {(settings?.offices || []).filter(Boolean).map(o => <option key={o} value={o}>{o}</option>)}
                    {form.office && !(settings?.offices || []).includes(form.office) && (
                      <option value={form.office}>{form.office}</option>
                    )}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Start Date</label>
                  <input type="date" className="form-input" value={form.start} onChange={e => setField('start', e.target.value)} />
                </div>
              </div>

              {!form.id && (
                <div style={{ marginBottom: 12 }}>
                  <label className="form-label">Replaces (Optional Swap)</label>
                  <select
                    className="form-select"
                    value={replacedEmployeeId}
                    onChange={e => {
                      const id = e.target.value;
                      setReplacedEmployeeId(id);
                      if (id) {
                        const oldEmp = employees.find(emp => String(emp.id) === id);
                        if (oldEmp) {
                          setForm(f => ({
                            ...f,
                            duty: oldEmp.duty,
                            office: oldEmp.office || '',
                            start: todayLocal()
                          }));
                        }
                      }
                    }}
                  >
                    <option value="">-- No replacement --</option>
                    {employees.filter(e => e.is_active !== false).slice().sort((a, b) => a.name.localeCompare(b.name)).map(e => (
                      <option key={e.id} value={e.id}>{e.name} ({e.duty})</option>
                    ))}
                  </select>
                  <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>
                    Selecting an active employee will automatically archive them and inherit their duty and office.
                  </div>
                </div>
              )}

              {/* Create user account toggle — only when SuperAdmin, and employee doesn't have an account */}
              {isSuperAdmin && (!form.id || !employees.find(e => e.id === form.id)?.username) && (
                <div style={{ marginTop: 12, padding: '12px 16px', background: '#f8fafc', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13, color: '#334155' }}>
                    <input type="checkbox" checked={createUser && isOnline} disabled={!isOnline}
                      onChange={e => {
                        setCreateUser(e.target.checked);
                        if (e.target.checked && !userForm.username && form.lastName) {
                          setUField('username', suggestUsername(joinName(form.firstName, form.lastName)));
                        }
                      }} />
                    <KeyRound size={15} /> Also create a login account for this employee
                  </label>
                  {!isOnline && <div style={{ fontSize: 11, color: '#64748b', marginTop: 4 }}>Login accounts can only be created while online.</div>}

                  {createUser && (
                    <div className="form-grid" style={{ marginTop: 12 }}>
                      <div className="form-group">
                        <label className="form-label">Username</label>
                        <input className="form-input" placeholder="e.g. sa_juan" value={userForm.username}
                          onChange={e => setUField('username', e.target.value)} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Password (min 8 chars)</label>
                        <input type="password" className="form-input" placeholder="••••••••" value={userForm.password}
                          autoComplete="new-password" onChange={e => setUField('password', e.target.value)} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">Role</label>
                        <select className="form-select" value={userForm.role} onChange={e => setUField('role', e.target.value)}>
                          {(settings?.available_roles?.length ? settings.available_roles.map(r => r.name) : ALL_ROLES).map(r => <option key={r} value={r}>{r}</option>)}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="btn-row" style={{ marginTop: 16 }}>
                <button className="btn btn-primary" onClick={save} disabled={saving} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {saving ? 'Saving…' : form.id ? <><Edit2 size={16} /> {createUser && isOnline ? 'Update + Create Account' : 'Update Employee'}</> : <><Plus size={16} /> {createUser && isOnline ? 'Add Employee + Create Account' : 'Add Employee'}</>}
                </button>
                {(form.id || form.firstName || form.lastName || replacedEmployeeId) && (
                  <button className="btn btn-secondary" onClick={() => { clearForm(); setMsg(null); }} disabled={saving}>
                    {form.id ? 'Cancel Edit' : 'Clear'}
                  </button>
                )}
              </div>

              {/* File Upload testing block for Employees */}
              {form.id && showAddForm && (
                <div style={{ marginTop: 24, padding: '16px', background: '#f0fdf4', borderRadius: 8, border: '1px solid #bbf7d0' }}>
                  <h4 style={{ margin: '0 0 8px 0', color: '#166534', fontSize: '14px' }}>
                    📎 Attach File to this Employee
                  </h4>
                  <p style={{ margin: '0 0 12px 0', fontSize: '12px', color: '#166534' }}>
                    Upload ID photos or documents directly to Google Drive.
                  </p>
                  <FileUpload
                    employeeId={form.id}
                    onUploaded={(data) => alert(`Upload successful! Drive ID: ${data.drive_file_id}`)}
                  />
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Import card ── */}
      {canManageEmployees && (
        <div className="card">
          <div
            className="card-title"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', marginBottom: showImportForm ? 16 : 0 }}
            onClick={() => setShowImportForm(!showImportForm)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Upload size={18} /> Export / Import Employees
            </div>
            {showImportForm ? <ChevronUp size={20} color="#64748b" /> : <ChevronDown size={20} color="#64748b" />}
          </div>

          {showImportForm && (
            <>
              <p style={{ fontSize: '0.875rem', color: 'var(--text-muted, #666)', marginBottom: 12 }}>
                Upload a <strong>.csv</strong> file to bulk-add employees, or export the current list.
              </p>
              <input ref={fileInputRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={handleFileUpload} />
              <div className="btn-row" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button className="btn btn-primary" onClick={() => fileInputRef.current?.click()} disabled={importing}
                  style={{ background: '#1e293b', display: 'flex', alignItems: 'center', gap: 6 }}>
                  {importing ? 'Importing…' : <><Upload size={16} /> Import CSV</>}
                </button>
                <div style={{ width: 1, height: 24, background: '#cbd5e1', margin: '0 4px' }}></div>
                <button className="btn btn-outline" onClick={exportCSV} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <FileDown size={16} /> Export CSV
                </button>
                <div style={{ width: 1, height: 24, background: '#cbd5e1', margin: '0 4px' }}></div>
                <button className="btn btn-outline" onClick={openAttendanceModal} style={{ display: 'flex', alignItems: 'center', gap: 4, color: '#0f766e', borderColor: '#ccfbf1', background: '#f0fdfa' }}>
                  <ClipboardList size={16} /> Create Attendance Sheet (DOCX)
                </button>
              </div>
              {importStatus && (
                <div style={{ marginTop: 14 }}>
                  {importStatus.ok > 0 && <div className="alert alert-success">✅ {importStatus.ok} employee{importStatus.ok !== 1 ? 's' : ''} imported.</div>}
                  {importStatus.skipped > 0 && <div className="alert alert-warning">⏭ {importStatus.skipped} duplicate{importStatus.skipped !== 1 ? 's' : ''} skipped.</div>}
                  {importStatus.errors.length > 0 && (
                    <div className="alert alert-danger">
                      <strong>⚠ {importStatus.errors.length} error{importStatus.errors.length !== 1 ? 's' : ''}:</strong>
                      <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{importStatus.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Employee list ── */}
      {(() => {
        const filteredEmployees = employees.filter(emp => {
          const lowerQuery = searchQuery.toLowerCase();
          const matchSearch = emp.name.toLowerCase().includes(lowerQuery) ||
            (emp.office || '').toLowerCase().includes(lowerQuery);
          const matchDuty = dutyFilter === 'all' || emp.duty === dutyFilter;
          const matchActive = activeFilter === 'all' ||
            (activeFilter === 'active' && emp.is_active !== false) ||
            (activeFilter === 'archived' && emp.is_active === false);

          const isOfficer = emp.role && emp.role !== 'Member';
          const matchOfficers = !officersOnly || isOfficer;

          return matchSearch && matchDuty && matchActive && matchOfficers;
        });

        filteredEmployees.sort((a, b) => {
          if (sortOrder === 'a-z') return a.name.localeCompare(b.name);
          if (sortOrder === 'z-a') return b.name.localeCompare(a.name);

          if (!a.start && b.start) return 1;
          if (a.start && !b.start) return -1;
          if (!a.start && !b.start) return 0;
          return sortOrder === 'newest' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start);
        });

        return (
          <div className="card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>
              <div className="card-title" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                <Users size={18} /> Employee List ({filteredEmployees.length})
              </div>

              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
                <div style={{ position: 'relative' }}>
                  <Search size={14} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: '#64748b' }} />
                  <input type="text" className="form-input" placeholder="Search SAs…"
                    value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                    style={{ width: 160, padding: '6px 12px 6px 28px' }} />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Filter size={14} color="#64748b" />
                  <select className="form-select" value={dutyFilter} onChange={e => setDutyFilter(e.target.value)} style={{ padding: '6px 12px' }}>
                    <option value="all">All Duties</option>
                    <option value="AM">AM Duty</option>
                    <option value="PM">PM Duty</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Filter size={14} color="#64748b" />
                  <select className="form-select" value={activeFilter} onChange={e => setActiveFilter(e.target.value)} style={{ padding: '6px 12px' }}>
                    <option value="active">Active Only</option>
                    <option value="archived">Archived</option>
                    <option value="all">All Status</option>
                  </select>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select className="form-select" value={sortOrder} onChange={e => setSortOrder(e.target.value)} style={{ padding: '6px 12px' }}>
                    <option value="a-z">Alphabetical (A-Z)</option>
                    <option value="z-a">Alphabetical (Z-A)</option>
                    <option value="newest">Newest Joined</option>
                    <option value="oldest">Oldest Joined</option>
                  </select>
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#475569', cursor: 'pointer', userSelect: 'none' }}>
                  <input type="checkbox" checked={officersOnly} onChange={e => setOfficersOnly(e.target.checked)} />
                  Officers Only
                </label>

                {/* Export buttons moved to Export / Import card */}
              </div>
            </div>

            {listMsg && (
              <div className={`alert alert-${listMsg.type}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span>{listMsg.text}</span>
                <button onClick={() => setListMsg(null)} aria-label="Dismiss" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><X size={14} /></button>
              </div>
            )}
            {filteredEmployees.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon"><User size={32} color="#94a3b8" /></div>
                <div className="empty-msg">No employees found matching your filters.</div>
              </div>
            ) : (
              <div className="emp-list">
                {filteredEmployees.map(emp => {
                  const roleStyle = emp.role ? (ROLE_COLORS[emp.role] || ROLE_COLORS.Member) : null;
                  return (
                    <div className="emp-item" key={emp.id}>
                      <div className="emp-avatar" style={{ overflow: 'hidden' }}>
                        {emp.profile_pic ? (
                          <img src={emp.profile_pic} alt="Profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          initials(emp.name)
                        )}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div className="emp-name" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {emp.name}
                          <span style={{ fontSize: 11, color: '#94a3b8', fontWeight: 600 }}>{formatUserId(emp.id, emp.duty, emp.start, emp.createdAt)}</span>
                        </div>
                        <div className="emp-meta">
                          <span className={`badge badge-${emp.duty.toLowerCase()}`}>{emp.duty} Duty</span>
                          {emp.office && <span className="badge badge-gray" style={{ marginLeft: 6 }}>{emp.office}</span>}
                          {emp.start && <span style={{ marginLeft: 8, fontSize: '0.8rem', color: '#666' }}>Since {emp.start}</span>}
                          {emp.username ? (
                            <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: roleStyle.bg, color: roleStyle.color }}>
                              <UserCog size={10} style={{ display: 'inline', marginRight: 3 }} />{emp.username} · {emp.role}
                            </span>
                          ) : isSuperAdmin ? (
                            <span style={{ marginLeft: 8, fontSize: 11, color: '#94a3b8', fontStyle: 'italic' }}>No account</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="emp-actions-container" style={{ position: 'relative' }}>
                        <button
                          className="btn btn-sm btn-outline mobile-menu-toggle"
                          onClick={() => setOpenMenuId(openMenuId === emp.id ? null : emp.id)}
                        >
                          <MoreVertical size={16} />
                        </button>
                        <div className={`emp-actions ${openMenuId === emp.id ? 'mobile-open' : ''}`}>
                          {canManageEmployees && emp.is_active !== false && (
                            <button className="btn btn-sm btn-outline" style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={() => { openQrModal(emp); setOpenMenuId(null); }}>
                              <QrCode size={14} /> {emp.has_qr_code ? 'View QR' : 'Generate QR'}
                            </button>
                          )}
                          {canManageEmployees && <button className="btn btn-sm btn-outline" onClick={() => { setEditTarget(emp); setOpenMenuId(null); }}>Edit</button>}
                          {canManageEmployees && emp.is_active !== false && (
                            <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget({ ...emp, _action: 'archive' }); setOpenMenuId(null); }}>Archive</button>
                          )}
                          {canManageEmployees && emp.is_active === false && (
                            <button className="btn btn-sm btn-success" style={{ background: '#22c55e', color: '#fff', border: 'none' }} onClick={() => { setDeleteTarget({ ...emp, _action: 'activate' }); setOpenMenuId(null); }}>Activate</button>
                          )}
                          {isSuperAdmin && emp.is_active === false && (
                            <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget({ ...emp, _action: 'delete' }); setOpenMenuId(null); }}>Delete Permanently</button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Delete Modal ── */}
      {deleteTarget && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ margin: 0 }}>
            <h3 style={{ marginTop: 0, color: deleteTarget?._action === 'activate' ? '#22c55e' : 'var(--red)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={20} />
              {deleteTarget?._action === 'activate' ? 'Confirm Activate' : deleteTarget?._action === 'delete' ? 'Confirm Permanent Delete' : 'Confirm Archive'}
            </h3>
            {deleteTarget?._action === 'activate' && (
              <p style={{ margin: '16px 0' }}>Re-activate <strong>{deleteTarget.name}</strong>? They will appear as an active employee again.</p>
            )}
            {deleteTarget?._action === 'delete' && (
              <>
                <p style={{ margin: '16px 0' }}>Permanently delete <strong>{deleteTarget.name}</strong>? This cannot be undone.</p>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>Their login account, attached files and late counts are removed. Fund payments and attendance logs are kept, but no longer linked to a name.</p>
              </>
            )}
            {(!deleteTarget?._action || deleteTarget?._action === 'archive') && (
              <>
                <p style={{ margin: '16px 0' }}>Archive <strong>{deleteTarget?.name}</strong>? Their fund history will be preserved.</p>
                <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>Their login account (if any) will also be disabled.</p>
              </>
            )}
            <div className="btn-row" style={{ marginTop: 24, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
              <button
                className={`btn ${deleteTarget?._action === 'activate' ? 'btn-success' : 'btn-danger'}`}
                style={deleteTarget?._action === 'activate' ? { background: '#22c55e', color: '#fff', border: 'none' } : {}}
                onClick={executeDelete}
                disabled={deleting}
              >
                {deleting ? 'Working…' : deleteTarget?._action === 'activate' ? 'Yes, Activate' : deleteTarget?._action === 'delete' ? 'Yes, Delete Permanently' : 'Yes, Archive'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Edit Confirm Modal ── */}
      {editTarget && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ maxWidth: 400, margin: '20px auto', padding: 24 }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: 18, fontWeight: 700, color: '#d97706', display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={20} />
              Confirm Edit
            </h3>
            <p style={{ margin: '16px 0' }}>
              Are you sure you want to edit the profile of <strong>{editTarget.name}</strong>?
            </p>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)' }}>
              Please be careful not to accidentally overwrite data that shouldn't be changed.
            </p>
            <div className="btn-row" style={{ marginTop: 24, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setEditTarget(null)}>Cancel</button>
              <button
                className="btn btn-primary"
                style={{ background: '#d97706', color: '#fff', border: 'none' }}
                onClick={() => { edit(editTarget); setEditTarget(null); }}
              >
                Yes, Edit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── QR Modal ── */}
      {qrModal.isOpen && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ maxWidth: 400, margin: '20px auto', padding: 24, textAlign: 'center' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Attendance ID</h3>
              <button onClick={() => setQrModal({ isOpen: false, employee: null, dataUrl: null, loading: false, error: null })} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                <X size={20} />
              </button>
            </div>

            <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 4 }}>{qrModal.employee?.name}</div>
            <div style={{ color: '#64748b', fontSize: 13, marginBottom: 20 }}>Scan this code to log attendance</div>

            <div style={{ minHeight: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', borderRadius: 12, border: '1px solid #e2e8f0', marginBottom: 20 }}>
              {qrModal.loading ? (
                <div style={{ color: '#94a3b8' }}>Generating QR code...</div>
              ) : qrModal.error ? (
                <div style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <AlertTriangle size={16} /> {qrModal.error}
                </div>
              ) : qrModal.dataUrl ? (
                <img src={qrModal.dataUrl} alt="QR Code" style={{ width: 280, height: 280 }} />
              ) : null}
            </div>

            <button
              onClick={() => {
                if (qrModal.dataUrl) {
                  const a = document.createElement('a');
                  a.href = qrModal.dataUrl;
                  a.download = `QR_${qrModal.employee.name.replace(/\s+/g, '_')}.png`;
                  a.click();
                }
              }}
              disabled={!qrModal.dataUrl}
              className="btn btn-primary"
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 8 }}
            >
              <Download size={18} /> Download ID Card
            </button>

            {qrModal.employee?.has_qr_code && (
              <button
                onClick={handleReissueCard}
                disabled={qrModal.loading}
                className="btn btn-outline"
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: '#ef4444', borderColor: '#fca5a5' }}
              >
                <AlertTriangle size={18} /> Re-generate QR / Revoke
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Re-generate QR Confirm Modal ── */}
      {qrModal.showReissueConfirm && (
        <div className="modal-overlay" style={{ zIndex: 1050 }}>
          <div className="modal-content card" style={{ margin: 0, maxWidth: 400 }}>
            <h3 style={{ marginTop: 0, color: 'var(--red)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={20} />
              Confirm Re-generation
            </h3>
            <p style={{ margin: '16px 0', lineHeight: 1.5 }}>
              This person already has a generated QR code. Are you sure you want to regenerate a new one?
            </p>
            <p style={{ fontSize: '0.875rem', color: 'var(--text-muted)', marginBottom: 24, lineHeight: 1.5 }}>
              This will <strong>permanently invalidate</strong> their current QR code, and they will need the new one to log attendance.
            </p>
            <div className="btn-row">
              <button className="btn btn-outline" onClick={() => setQrModal(prev => ({ ...prev, showReissueConfirm: false }))}>Cancel</button>
              <button className="btn btn-danger" onClick={confirmReissueCard}>Yes, Re-generate</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Attendance Sheet Modal ── */}
      {showAttModal && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ maxWidth: 500, margin: '20px auto', padding: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                <ClipboardList size={20} /> Generate Attendance Sheet
              </h3>
              <button onClick={() => setShowAttModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                <X size={20} />
              </button>
            </div>

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Meeting / Event Name</label>
              <input type="text" className="form-input" placeholder="e.g. TEAM BUILDING MEETING"
                value={attForm.meetingName} onChange={e => setAttForm({ ...attForm, meetingName: e.target.value })} />
            </div>

            <div style={{ display: 'flex', gap: 16, marginBottom: 16 }}>
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Date</label>
                <input type="date" className="form-input" value={attForm.date} onChange={e => setAttForm({ ...attForm, date: e.target.value })} />
              </div>
              <div className="form-group" style={{ flex: 1 }}>
                <label className="form-label">Time</label>
                <input type="time" className="form-input" value={attForm.time} onChange={e => setAttForm({ ...attForm, time: e.target.value })} />
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 24 }}>
              <label className="form-label">Room / Location</label>
              <input type="text" className="form-input" placeholder="e.g. ROOM 203"
                value={attForm.room} onChange={e => setAttForm({ ...attForm, room: e.target.value })} />
            </div>

            <p style={{ fontSize: '0.85rem', color: '#64748b', marginBottom: 24 }}>
              Note: The Dalubhasaan and ASA logos will be automatically inserted into the DOCX header if they exist in the system. The list will be grouped sequentially by office.
            </p>

            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setShowAttModal(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleGenerateAttendance} disabled={!attForm.meetingName}>
                Generate DOCX
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Missing Offices Modal ── */}
      {missingOfficesList && (
        <div className="modal-overlay">
          <div className="modal-content card" style={{ maxWidth: 500, margin: '20px auto', padding: 24 }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: 18, fontWeight: 700, color: 'var(--red)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle size={20} />
              Missing Assigned Offices
            </h3>
            <p style={{ margin: '16px 0', lineHeight: 1.5 }}>
              Cannot generate attendance sheet. The following active employees are missing an assigned office:
            </p>
            <div style={{ maxHeight: 200, overflowY: 'auto', background: '#f8fafc', padding: 12, borderRadius: 8, border: '1px solid #e2e8f0', marginBottom: 20 }}>
              <ul style={{ margin: 0, paddingLeft: 20, color: '#334155' }}>
                {missingOfficesList.map(e => <li key={e.id} style={{ marginBottom: 4 }}><strong>{e.name}</strong></li>)}
              </ul>
            </div>
            <p style={{ fontSize: '0.875rem', color: '#64748b', marginBottom: 24 }}>
              Please edit their profiles to add an office, or you may choose to generate it anyway (unassigned employees will be grouped as 'Unassigned').
            </p>
            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => {
                setMissingOfficesList(null);
                setShowAttModal(true);
              }}>Create anyway</button>
              <button className="btn btn-primary" onClick={() => setMissingOfficesList(null)}>OK, I will fix them</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}