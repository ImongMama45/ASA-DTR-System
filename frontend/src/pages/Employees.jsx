import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Archive, ClipboardList, Download, FileDown, KeyRound, Pencil, QrCode, RotateCcw, Search,
  Trash2, Upload, UserCheck, UserCog, UserPlus, Users,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../contexts/AuthContext';
import { getAllEmployees, addEmployee, updateEmployee, archiveEmployee, restoreEmployee, seedEmployees, initDB } from '../db';
import {
  fetchEmployees, createServerEmployee, updateServerEmployee, restoreServerEmployee, deleteServerEmployee,
  hardDeleteServerEmployee, describeApiError, isNetworkError, fetchQRPayload, reissueQRPayload,
} from '../hooks/useSync';
import FileUpload from '../components/FileUpload';
import { accountRights, PasswordInput, useRoleOptions } from '../components/AccountDialogs';
import { Avatar, Dialog, RowMenu } from '../components/PageKit';
import { Loading, Skel, SkelListRows } from '../components/Skeleton';
import { formatUserId, MONTH_NAMES } from '../utils/dateUtils';
import { joinName, roleStyle, splitName, suggestUsername, todayLocal, USERNAME_RE } from '../utils/people';
import { exportAttendanceDocx } from '../utils/exportAttendanceDocx';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const EMPTY_FORM = { id: null, firstName: '', lastName: '', duty: 'AM', office: '', start: '' };
const EMPTY_USER = { username: '', password: '', role: 'Member' };
const NO_QR = { isOpen: false, employee: null, dataUrl: null, loading: false, error: null, showReissueConfirm: false };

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

/** The "Employees" tab of Employees & accounts. */
export default function Employees({ isOnline, employees, isLoading, accountsLoaded, accountByEmployee, focusId, onAccount, onShowAccount, notify, refresh }) {
  const { canManageEmployees, canViewUsers, isSuperAdmin, authFetch, settings, user: me } = useAuth();
  const queryClient = useQueryClient();
  const roleOptions = useRoleOptions();

  const [searchQuery, setSearchQuery] = useState('');
  const [dutyFilter, setDutyFilter] = useState('all');
  const [activeFilter, setActiveFilter] = useState('active');
  const [sortOrder, setSortOrder] = useState('a-z');
  const [quick, setQuick] = useState(null); // 'officers' | 'no-login' | 'no-office'
  const focusRef = useRef(null);

  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [replacedEmployeeId, setReplacedEmployeeId] = useState('');
  const [createUser, setCreateUser] = useState(false);
  const [userForm, setUserForm] = useState(EMPTY_USER);
  const [showPw, setShowPw] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const [qrModal, setQrModal] = useState(NO_QR);
  const [importStatus, setImportStatus] = useState(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef();
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const [showAttModal, setShowAttModal] = useState(false);
  const [missingOfficesList, setMissingOfficesList] = useState(null);
  const [attForm, setAttForm] = useState({
    meetingName: localStorage.getItem('dtr_att_meeting') || '',
    room: localStorage.getItem('dtr_att_room') || '',
    date: todayLocal(),
    time: '16:00',
  });

  // Arriving from an account's row: make sure that employee is visible.
  useEffect(() => {
    if (!focusId) return;
    setSearchQuery(''); setDutyFilter('all'); setActiveFilter('all'); setQuick(null);
    requestAnimationFrame(() => focusRef.current?.scrollIntoView({ block: 'center' }));
  }, [focusId]);

  function setField(k, v) { setForm(f => ({ ...f, [k]: v })); }
  function setUField(k, v) { setUserForm(f => ({ ...f, [k]: v })); }

  function openForm(emp = null) {
    if (emp) {
      const { firstName, lastName } = splitName(emp.name);
      setForm({ id: emp.id, firstName, lastName, duty: emp.duty, office: emp.office || '', start: emp.start || '' });
      setUserForm({ ...EMPTY_USER, username: suggestUsername(emp.name) });
    } else {
      setForm(EMPTY_FORM);
      setUserForm(EMPTY_USER);
    }
    setReplacedEmployeeId(''); setCreateUser(false); setShowPw(false); setMsg(null);
    setFormOpen(true);
  }
  function closeForm() { setFormOpen(false); setMsg(null); }

  function pickReplaced(id) {
    setReplacedEmployeeId(id);
    const old = employees.find(e => String(e.id) === id);
    if (old) setForm(f => ({ ...f, duty: old.duty, office: old.office || '', start: todayLocal() }));
  }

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
    } catch {
      setQrModal(prev => ({ ...prev, error: 'The QR code could not be loaded. Check your connection and try again.', loading: false }));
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
      notify(`New QR card issued for ${qrModal.employee.name}. The old one no longer works.`);
    } catch {
      setQrModal(prev => ({ ...prev, error: 'A new QR code could not be issued. The old one still works.', loading: false }));
    }
  };

  async function save() {
    const first = (form.firstName || '').trim();
    const last = (form.lastName || '').trim();
    if (!first || !last) { setMsg({ type: 'danger', text: 'Please enter both first and last name.' }); return; }
    const wantsAccount = createUser && canViewUsers;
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
      if (keepForm) setMsg({ type, text }); else notify(text);
    } catch (err) {
      if (err.offline || isNetworkError(err)) {
        if (form.id) await updateEmployee({ ...data, id: form.id });
        else await addEmployee(data);
        notify('Saved on this device. It will upload when you are back online.'
          + (wantsAccount ? ' The login was not created; add it from their row once online.' : ''));
      } else {
        keepForm = true;
        setMsg({ type: 'danger', text: describeApiError(err, 'Could not save the employee.') });
      }
    }

    setSaving(false);
    if (!keepForm) closeForm();
    refresh();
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
          notify(`${name} is active again.`);
        } catch (err) {
          if (!(err.offline || isNetworkError(err))) throw err;
          await restoreEmployee(id);
          notify(`${name} will be re-activated when you are back online.`);
        }
      } else if (_action === 'delete') {
        if (!isOnline) throw new Error('You need to be online to delete an employee permanently.');
        await hardDeleteServerEmployee(id);
        const db = await initDB();
        await db.delete('employees', id);
        notify(`${name} was deleted permanently.`);
      } else {
        const today = todayLocal();
        try {
          if (!isOnline) throw Object.assign(new Error('offline'), { offline: true });
          await deleteServerEmployee(id);
          await patchLocal(id, { is_active: false, end_date: today });
          notify(`${name} was archived.`);
        } catch (err) {
          if (!(err.offline || isNetworkError(err))) throw err;
          await archiveEmployee(id, today);
          notify(`${name} will be archived when you are back online.`);
        }
      }
    } catch (err) {
      notify(err.status ? describeApiError(err, 'That did not work.') : err.message, 'error');
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
      refresh();
    }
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
    refresh();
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

    const [hours, mins] = attForm.time.split(':');
    let h = parseInt(hours, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    const formattedTime = `${h}:${mins} ${ampm}`;

    try {
      await exportAttendanceDocx(employees, {
      meetingName: attForm.meetingName,
      room: attForm.room,
      date: formattedDate,
      time: formattedTime
    }, settings);
      setShowAttModal(false);
    } catch (e) {
      notify(`The attendance sheet could not be created: ${e.message}`, 'error');
    }
  }

  // ── render ────────────────────────────────────────────────────────────────

  // The live account list wins; the copy on the record covers offline use.
  const accountOf = emp => accountByEmployee.get(emp.id)
    || (!accountsLoaded && emp.username ? { username: emp.username, role: emp.role, partial: true } : null);

  const activeEmployees = employees.filter(e => e.is_active !== false);
  const quickFilters = {
    officers: e => { const r = accountOf(e)?.role; return !!r && r !== 'Member'; },
    'no-login': e => e.is_active !== false && !accountOf(e),
    'no-office': e => e.is_active !== false && !e.office,
  };
  const count = k => activeEmployees.filter(quickFilters[k]).length;
  const chips = [
    { id: 'officers', label: `${count('officers')} officers`, show: count('officers') > 0 },
    { id: 'no-login', label: `${count('no-login')} without a login`, warn: true, show: accountsLoaded && count('no-login') > 0 },
    { id: 'no-office', label: `${count('no-office')} without an office`, warn: true, show: canManageEmployees && count('no-office') > 0 },
  ].filter(c => c.show || quick === c.id);

  const q = searchQuery.trim().toLowerCase();
  const rows = employees.filter(emp =>
    (!q || [emp.name, emp.office, accountOf(emp)?.username].some(v => (v || '').toLowerCase().includes(q)))
    && (dutyFilter === 'all' || emp.duty === dutyFilter)
    && (activeFilter === 'all' || (activeFilter === 'active') === (emp.is_active !== false))
    && (!quick || quickFilters[quick](emp)))
    .sort((a, b) => {
      if (sortOrder === 'a-z') return a.name.localeCompare(b.name);
      if (sortOrder === 'z-a') return b.name.localeCompare(a.name);
      if (!a.start || !b.start) return a.start ? -1 : b.start ? 1 : 0;
      return sortOrder === 'newest' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start);
    });

  const editing = form.id ? employees.find(e => e.id === form.id) : null;
  const editingAccount = editing ? accountOf(editing) : null;
  const showActions = canManageEmployees || canViewUsers;

  return (
    <>
      {chips.length > 0 && (
        <div className="pg-chips">
          {chips.map(c => (
            <button key={c.id} type="button" className={`pg-chip ${c.warn ? 'warn' : ''}`} aria-pressed={quick === c.id}
              onClick={() => { setQuick(quick === c.id ? null : c.id); if (c.warn) setActiveFilter('active'); }}>{c.label}</button>
          ))}
        </div>
      )}

      <div className="pg-toolbar">
        <div className="pg-search">
          <Search size={16} />
          <input type="search" className="form-input" placeholder="Search name, office or username" aria-label="Search employees"
            value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
        </div>
        <select className="form-select" aria-label="Filter by duty" value={dutyFilter} onChange={e => setDutyFilter(e.target.value)}>
          <option value="all">All duties</option>
          <option value="AM">AM duty</option>
          <option value="PM">PM duty</option>
        </select>
        <select className="form-select" aria-label="Filter by status" value={activeFilter} onChange={e => setActiveFilter(e.target.value)}>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
          <option value="all">Any status</option>
        </select>
        <select className="form-select" aria-label="Sort" value={sortOrder} onChange={e => setSortOrder(e.target.value)}>
          <option value="a-z">Name A to Z</option>
          <option value="z-a">Name Z to A</option>
          <option value="newest">Newest first</option>
          <option value="oldest">Longest serving</option>
        </select>
        {canManageEmployees && (
          <div className="pg-toolbar-end">
            <input ref={fileInputRef} type="file" accept=".csv" style={{ display: 'none' }} onChange={handleFileUpload} />
            <RowMenu text={importing ? 'Importing…' : 'Files'} icon={<FileDown size={16} />} items={[
              { label: 'Create attendance sheet', icon: <ClipboardList size={15} />, onClick: openAttendanceModal },
              { label: 'Export list (CSV)', icon: <Download size={15} />, onClick: exportCSV },
              !importing && { label: 'Import list (CSV)', icon: <Upload size={15} />, onClick: () => fileInputRef.current?.click() },
            ]} />
            <button type="button" className="btn btn-primary" onClick={() => openForm()}><UserPlus size={16} /> Add employee</button>
          </div>
        )}
      </div>

      <div className={`pg-list pp-records ${showActions ? '' : 'readonly'}`}>
        <div className="pg-list-head"><span>Employee</span><span>Office</span><span>Login account</span>{showActions && <span />}</div>
        {rows.map(emp => {
          const off = emp.is_active === false;
          const account = accountOf(emp);
          const can = account && !account.partial && canViewUsers ? accountRights(me, isSuperAdmin, account) : {};
          return (
            <div key={emp.id} ref={focusId === emp.id ? focusRef : undefined}
              className={`pg-row ${off ? 'is-off' : ''} ${focusId === emp.id ? 'is-focus' : ''}`}>
              <div className="pg-person">
                <Avatar name={emp.name} src={emp.profile_pic} />
                <div className="pg-person-text">
                  <div className="pg-name">{emp.name}</div>
                  <div className="pg-sub">{formatUserId(emp.id, emp.duty, emp.start, emp.createdAt)}{emp.start ? `, since ${emp.start}` : ''}</div>
                </div>
              </div>
              <div className="pg-cell">
                <span><span className={`badge badge-${(emp.duty || 'AM').toLowerCase()}`}>{emp.duty} duty</span>{off && <span className="badge badge-gray" style={{ marginLeft: 6 }}>Archived</span>}</span>
                <span className="pg-sub">{emp.office || 'No office yet'}</span>
              </div>
              <div className="pg-cell">
                {account ? (
                  <>
                    <span className="badge" style={roleStyle(account.role)}>{account.role}</span>
                    <span className="pg-sub">
                      {canViewUsers && !account.partial
                        ? <button type="button" className="pg-link" onClick={() => onShowAccount(account.id)}>{account.username}</button>
                        : account.username}
                      {!account.partial && !off && (!account.is_active ? ', deactivated' : !account.has_usable_password ? ', no password yet' : '')}
                    </span>
                  </>
                ) : accountsLoaded ? (
                  off ? <span className="pg-sub">No login</span>
                    : <button type="button" className="pg-link" disabled={!isOnline} onClick={() => onAccount({ type: 'create', employee: emp })}>Create login</button>
                ) : null}
              </div>
              {showActions && (
                <div className="pg-row-actions">
                  {canManageEmployees && !off && (
                    <button type="button" className="pg-icon-btn" title={emp.has_qr_code ? 'View QR card' : 'Make QR card'}
                      aria-label={`QR card for ${emp.name}`} onClick={() => openQrModal(emp)}><QrCode size={17} /></button>
                  )}
                  {canManageEmployees && (
                    <button type="button" className="pg-icon-btn" title="Edit" aria-label={`Edit ${emp.name}`} onClick={() => openForm(emp)}><Pencil size={16} /></button>
                  )}
                  <RowMenu label={`More actions for ${emp.name}`} items={[
                    can.role && isOnline && { label: 'Change role', icon: <UserCog size={15} />, onClick: () => onAccount({ type: 'role', account }) },
                    can.password && isOnline && { label: account.has_usable_password ? 'Reset password' : 'Set password', icon: <KeyRound size={15} />, onClick: () => onAccount({ type: 'password', account }) },
                    canManageEmployees && !off && { label: 'Archive', icon: <Archive size={15} />, danger: true, onClick: () => setDeleteTarget({ ...emp, _action: 'archive' }) },
                    canManageEmployees && off && { label: 'Make active again', icon: <RotateCcw size={15} />, onClick: () => setDeleteTarget({ ...emp, _action: 'activate' }) },
                    isSuperAdmin && canManageEmployees && off && { label: 'Delete permanently', icon: <Trash2 size={15} />, danger: true, onClick: () => setDeleteTarget({ ...emp, _action: 'delete' }) },
                  ]} />
                </div>
              )}
            </div>
          );
        })}
        {isLoading && <><Loading label="Loading employees" /><SkelListRows cols={showActions ? 4 : 3} /></>}
        {!isLoading && rows.length === 0 && (
          <div className="empty-state">
            {employees.length === 0 ? 'No employees yet. Add the first one to get started.' : 'No employees match. Clear the search or choose another filter.'}
          </div>
        )}
      </div>

      {/* ── Add / edit panel ── */}
      {formOpen && (
        <Dialog side width={480} busy={saving} onClose={closeForm}
          title={form.id ? 'Edit employee' : 'Add employee'} icon={form.id ? <Pencil size={17} /> : <UserPlus size={18} />}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={closeForm} disabled={saving}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
                {saving ? 'Saving…' : `${form.id ? 'Save changes' : 'Add employee'}${createUser && isOnline ? ' and create login' : ''}`}
              </button>
            </>
          )}>
          {msg && <div className={`alert alert-${msg.type}`} role="alert">{msg.text}</div>}
          <div className="form-grid">
            <label className="form-group">
              <span className="form-label">First name</span>
              <input className="form-input" placeholder="JUAN" value={form.firstName} onChange={e => setField('firstName', e.target.value.toUpperCase())} />
            </label>
            <label className="form-group">
              <span className="form-label">Last name</span>
              <input className="form-input" placeholder="DELA CRUZ" value={form.lastName} onChange={e => setField('lastName', e.target.value.toUpperCase())} />
            </label>
          </div>
          {!form.id && (
            <label className="form-group">
              <span className="form-label">Replaces someone? (optional)</span>
              <select className="form-select" value={replacedEmployeeId} onChange={e => pickReplaced(e.target.value)}>
                <option value="">No, this is a new slot</option>
                {activeEmployees.slice().sort((a, b) => a.name.localeCompare(b.name)).map(e => (
                  <option key={e.id} value={e.id}>{e.name} ({e.duty})</option>
                ))}
              </select>
              <span className="pg-hint">The person they replace is archived, and this employee takes over their duty and office.</span>
            </label>
          )}
          <div className="form-grid">
            <label className="form-group">
              <span className="form-label">Duty</span>
              <select className="form-select" value={form.duty} onChange={e => setField('duty', e.target.value)} disabled={!!replacedEmployeeId}>
                <option value="AM">AM (morning)</option>
                <option value="PM">PM (afternoon)</option>
              </select>
            </label>
            <label className="form-group">
              <span className="form-label">Start date</span>
              <input type="date" className="form-input" value={form.start} onChange={e => setField('start', e.target.value)} />
            </label>
          </div>
          <label className="form-group">
            <span className="form-label">Office</span>
            <select className="form-select" value={form.office} onChange={e => setField('office', e.target.value)} disabled={!!replacedEmployeeId}>
              <option value="">Not assigned yet</option>
              {(settings?.offices || []).filter(Boolean).map(o => <option key={o} value={o}>{o}</option>)}
              {form.office && !(settings?.offices || []).includes(form.office) && <option value={form.office}>{form.office}</option>}
            </select>
          </label>

          {editingAccount ? (
            <div className="pg-box">
              <h3>Login account</h3>
              <p className="pg-muted">Signs in as <strong>{editingAccount.username}</strong> with the {editingAccount.role} role.</p>
              {canViewUsers && !editingAccount.partial && (
                <button type="button" className="btn btn-sm btn-outline" style={{ marginTop: 10 }}
                  onClick={() => { closeForm(); onShowAccount(editingAccount.id); }}>Open account</button>
              )}
            </div>
          ) : canViewUsers && editing?.is_active !== false && (
            <div className="pg-box">
              <label className="pg-check">
                <input type="checkbox" checked={createUser && isOnline} disabled={!isOnline} onChange={e => {
                  setCreateUser(e.target.checked);
                  if (e.target.checked && !userForm.username && form.lastName) setUField('username', suggestUsername(joinName(form.firstName, form.lastName)));
                }} />
                <span><strong>Also create a login</strong><span className="pg-hint" style={{ marginTop: 2 }}>{isOnline ? 'So they can sign in and see their own attendance.' : 'Logins can only be created while online.'}</span></span>
              </label>
              {createUser && isOnline && (
                <div style={{ marginTop: 14 }}>
                  <label className="form-group">
                    <span className="form-label">Username</span>
                    <input className="form-input" placeholder="sa_juan" autoComplete="off" value={userForm.username} onChange={e => setUField('username', e.target.value.replace(/\s/g, ''))} />
                  </label>
                  <label className="form-group">
                    <span className="form-label">Password (at least 8 characters)</span>
                    <PasswordInput value={userForm.password} onChange={v => setUField('password', v)} show={showPw} onToggle={() => setShowPw(s => !s)} />
                  </label>
                  <label className="form-group" style={{ marginBottom: 0 }}>
                    <span className="form-label">Role</span>
                    <select className="form-select" value={userForm.role} onChange={e => setUField('role', e.target.value)}>
                      {roleOptions.map(r => <option key={r.name} value={r.name}>{r.name}</option>)}
                    </select>
                  </label>
                </div>
              )}
            </div>
          )}

          {form.id && (
            <div className="pg-box">
              <h3>Attach a file</h3>
              <p className="pg-muted" style={{ marginBottom: 10 }}>ID photos or documents, kept in Google Drive.</p>
              <FileUpload employeeId={form.id} onUploaded={() => notify('File attached.')} />
            </div>
          )}
        </Dialog>
      )}

      {/* ── Archive / activate / delete ── */}
      {deleteTarget && (() => {
        const act = deleteTarget._action;
        const label = act === 'activate' ? 'Make active' : act === 'delete' ? 'Delete permanently' : 'Archive';
        return (
          <Dialog title={act === 'activate' ? 'Make active again' : act === 'delete' ? 'Delete permanently' : 'Archive employee'}
            icon={act === 'activate' ? <UserCheck size={18} /> : <AlertTriangle size={18} color="#b42318" />}
            busy={deleting} onClose={() => setDeleteTarget(null)}
            footer={(
              <>
                <button type="button" className="btn btn-secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
                <button type="button" className={`btn ${act === 'activate' ? 'btn-primary' : 'btn-danger'}`} onClick={executeDelete} disabled={deleting}>{deleting ? 'Working…' : label}</button>
              </>
            )}>
            {act === 'activate' && <p><strong>{deleteTarget.name}</strong> will appear as an active employee again.</p>}
            {act === 'delete' && (
              <>
                <p>Delete <strong>{deleteTarget.name}</strong> for good? This cannot be undone.</p>
                <p className="pg-muted">Their login, attached files and late counts are removed. Fund payments and attendance logs are kept, but no longer linked to a name.</p>
              </>
            )}
            {act === 'archive' && <p><strong>{deleteTarget.name}</strong> leaves the active list and their login is turned off. Their attendance and fund history stay.</p>}
          </Dialog>
        );
      })()}

      {/* ── QR card ── */}
      {qrModal.isOpen && (
        <Dialog title="Attendance QR card" icon={<QrCode size={18} />} width={400} onClose={() => setQrModal(NO_QR)}
          footer={qrModal.showReissueConfirm ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setQrModal(prev => ({ ...prev, showReissueConfirm: false }))}>Keep current</button>
              <button type="button" className="btn btn-danger" onClick={confirmReissueCard}>Replace QR code</button>
            </>
          ) : (
            <>
              {qrModal.employee?.has_qr_code && <button type="button" className="btn btn-outline" onClick={handleReissueCard} disabled={qrModal.loading}>Replace QR code</button>}
              <button type="button" className="btn btn-primary" disabled={!qrModal.dataUrl} onClick={() => {
                const a = document.createElement('a');
                a.href = qrModal.dataUrl;
                a.download = `QR_${qrModal.employee.name.replace(/\s+/g, '_')}.png`;
                a.click();
              }}><Download size={16} /> Download</button>
            </>
          )}>
          {qrModal.showReissueConfirm ? (
            <p>Replacing it makes the current QR code of <strong>{qrModal.employee?.name}</strong> stop working right away. They will need the new one to log attendance.</p>
          ) : (
            <div style={{ textAlign: 'center' }}>
              <strong>{qrModal.employee?.name}</strong>
              <div className="pg-muted">Scan this to log attendance.</div>
              <div style={{ minHeight: 280, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {qrModal.loading ? <Loading label="Loading the QR code" style={{ width: 240 }}><Skel w={240} h={240} r={12} /></Loading>
                  : qrModal.error ? <span className="alert alert-danger">{qrModal.error}</span>
                    : qrModal.dataUrl ? <img src={qrModal.dataUrl} alt={`QR code of ${qrModal.employee?.name}`} style={{ width: 280, maxWidth: '100%' }} /> : null}
              </div>
            </div>
          )}
        </Dialog>
      )}

      {/* ── Import result ── */}
      {importStatus && (
        <Dialog title="Import finished" icon={<Upload size={18} />} onClose={() => setImportStatus(null)}
          footer={<button type="button" className="btn btn-primary" onClick={() => setImportStatus(null)}>Done</button>}>
          {importStatus.ok > 0 && <div className="alert alert-success">{importStatus.ok} employee{importStatus.ok !== 1 ? 's' : ''} added.</div>}
          {importStatus.skipped > 0 && <div className="alert alert-warning">{importStatus.skipped} already on the list, skipped.</div>}
          {importStatus.errors.length > 0 && (
            <div className="alert alert-danger">
              <strong>{importStatus.errors.length} not added:</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{importStatus.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
            </div>
          )}
          <p className="pg-muted">The file needs a “name” column written as LASTNAME, FIRSTNAME. The columns duty, office and start (2025-06-30) are optional.</p>
        </Dialog>
      )}

      {/* ── Attendance sheet ── */}
      {showAttModal && (
        <Dialog title="Create attendance sheet" icon={<ClipboardList size={18} />} width={500} onClose={() => setShowAttModal(false)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setShowAttModal(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={handleGenerateAttendance} disabled={!attForm.meetingName || !attForm.date || !attForm.time}>Download Word file</button>
            </>
          )}>
          <label className="form-group">
            <span className="form-label">Meeting or event</span>
            <input className="form-input" placeholder="TEAM BUILDING MEETING" value={attForm.meetingName} onChange={e => setAttForm({ ...attForm, meetingName: e.target.value })} />
          </label>
          <div className="form-grid">
            <label className="form-group">
              <span className="form-label">Date</span>
              <input type="date" className="form-input" value={attForm.date} onChange={e => setAttForm({ ...attForm, date: e.target.value })} />
            </label>
            <label className="form-group">
              <span className="form-label">Time</span>
              <input type="time" className="form-input" value={attForm.time} onChange={e => setAttForm({ ...attForm, time: e.target.value })} />
            </label>
          </div>
          <label className="form-group">
            <span className="form-label">Room</span>
            <input className="form-input" placeholder="ROOM 203" value={attForm.room} onChange={e => setAttForm({ ...attForm, room: e.target.value })} />
          </label>
          <p className="pg-muted">Names are grouped by office. The logos come from System Settings.</p>
        </Dialog>
      )}

      {missingOfficesList && (
        <Dialog title="Some employees have no office" icon={<Users size={18} />} onClose={() => setMissingOfficesList(null)}
          footer={(
            <>
              <button type="button" className="btn btn-secondary" onClick={() => { setMissingOfficesList(null); setShowAttModal(true); }}>Create anyway</button>
              <button type="button" className="btn btn-primary" onClick={() => { setMissingOfficesList(null); setQuick('no-office'); setActiveFilter('active'); }}>Show them</button>
            </>
          )}>
          <p>The sheet is grouped by office. If you continue, these employees are listed under “Unassigned”:</p>
          <ul style={{ maxHeight: 220, overflowY: 'auto', paddingLeft: 20 }}>{missingOfficesList.map(e => <li key={e.id}>{e.name}</li>)}</ul>
        </Dialog>
      )}
    </>
  );
}
