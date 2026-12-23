import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle, Clock, Loader2, Search, Upload, X, XCircle, Camera } from 'lucide-react';
import { checkManualBatch, submitManualAttendance } from '../hooks/useSync';

/**
 * Batch Manual Entry — record In / Out / In-and-Out for many employees at once.
 * Opened from the hidden toggle on the "Manual Attendance Entry" title.
 *
 * Every entry is still created through the normal single Manual Entry endpoint
 * (/attendance/manual/), one record at a time, so all of its rules apply:
 * photo required, notes required, lateness tracking, overwrite confirmation.
 * Each record gets its own uploaded copy of the photo, so deleting one record's
 * proof never removes another's. Conflicts are checked first with the
 * read-only /attendance/manual/check/ endpoint.
 */

const nowHHMM = () => new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' });

const fmt12 = (hhmm) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

const label = { display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 };
const input = {
  width: '100%', padding: '9px 12px', borderRadius: 6, border: '1px solid #cbd5e1',
  fontSize: 13, outline: 'none', boxSizing: 'border-box', color: '#1e293b', backgroundColor: '#fff',
};
const seg = (active) => ({
  padding: '7px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer',
  border: '1px solid ' + (active ? '#1e293b' : '#cbd5e1'),
  background: active ? '#1e293b' : '#fff', color: active ? '#fff' : '#334155',
});

function Segmented({ value, onChange, options, ariaLabel }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} style={{ display: 'inline-flex' }}>
      {options.map((o, i) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          style={{
            ...seg(value === o.value),
            borderRadius: i === 0 ? '6px 0 0 6px' : i === options.length - 1 ? '0 6px 6px 0' : 0,
            marginLeft: i === 0 ? 0 : -1,
          }}
        >{o.label}</button>
      ))}
    </div>
  );
}

function PhotoPicker({ file, onPick, onClear, compact, id }) {
  return (
    <div
      onDragOver={e => e.preventDefault()}
      onDrop={e => { e.preventDefault(); if (e.dataTransfer.files?.[0]) onPick(e.dataTransfer.files[0]); }}
      style={{
        border: '1.5px dashed ' + (file ? '#94a3b8' : '#cbd5e1'), borderRadius: 8, background: '#f8fafc',
        padding: compact ? '4px 8px' : '14px 12px', display: 'flex', alignItems: 'center',
        justifyContent: compact ? 'flex-start' : 'center', gap: 8, minHeight: compact ? 32 : 'auto',
      }}
    >
      {file ? (
        <>
          <Camera size={14} color="#334155" aria-hidden="true" />
          <span style={{ fontSize: 12, color: '#1e293b', maxWidth: compact ? 110 : 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={file.name}>{file.name}</span>
          <button type="button" onClick={onClear} aria-label="Remove photo"
            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 2, display: 'flex' }}>
            <X size={13} />
          </button>
        </>
      ) : (
        <label htmlFor={id} style={{ cursor: 'pointer', fontSize: 12, fontWeight: 600, color: '#475569', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Upload size={compact ? 13 : 18} aria-hidden="true" />
          {compact ? 'Add photo' : 'Choose or drop one photo for everyone'}
        </label>
      )}
      <input id={id} type="file" accept=".jpg,.jpeg,.png,image/jpeg,image/png" style={{ display: 'none' }}
        onChange={e => { if (e.target.files?.[0]) onPick(e.target.files[0]); e.target.value = ''; }} />
    </div>
  );
}

const STATUS_STYLE = {
  ready: { color: '#166534', bg: '#f0fdf4', icon: CheckCircle, text: 'Ready' },
  overwrite: { color: '#92400e', bg: '#fffbeb', icon: AlertTriangle, text: 'Already recorded' },
  blocked: { color: '#b91c1c', bg: '#fef2f2', icon: XCircle, text: 'Cannot save' },
  done: { color: '#166534', bg: '#f0fdf4', icon: CheckCircle, text: 'Saved' },
  failed: { color: '#b91c1c', bg: '#fef2f2', icon: XCircle, text: 'Failed' },
  skipped: { color: '#64748b', bg: '#f8fafc', icon: null, text: 'Skipped' },
};

export default function BatchManualEntry({
  employees, employeeMap, todayPHT, isDateUnlocked, onRequestDateUnlock,
  compressImage, showToast, onClose, onDone,
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]); // employee ids, in pick order
  const [record, setRecord] = useState('BOTH'); // IN | OUT | BOTH
  const [date, setDate] = useState(todayPHT);
  const [timeMode, setTimeMode] = useState('same');
  const [shared, setShared] = useState({ in: '', out: '' });
  const [perTime, setPerTime] = useState({}); // id -> { in, out }
  const [photoMode, setPhotoMode] = useState('same');
  const [sharedPhoto, setSharedPhoto] = useState(null);
  const [perPhoto, setPerPhoto] = useState({}); // id -> File
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');

  const [check, setCheck] = useState(null); // { signature, byKey: { 'id-in': result } }
  const [checking, setChecking] = useState(false);
  const [overwrite, setOverwrite] = useState({}); // rowKey -> true
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(null); // { done, total }
  const [outcome, setOutcome] = useState({}); // rowKey -> { state: 'done'|'failed'|'skipped', message }

  const empById = useMemo(() => Object.fromEntries(employees.map(e => [String(e.id), e])), [employees]);
  const isToday = date === todayPHT;
  const cats = record === 'BOTH' ? ['in', 'out'] : record === 'IN' ? ['in'] : ['out'];

  const visible = employees.filter(e => e.name.toLowerCase().includes(search.trim().toLowerCase()));
  const allVisibleSelected = visible.length > 0 && visible.every(e => selected.includes(String(e.id)));

  function toggle(id) {
    id = String(id);
    setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  }
  function toggleAllVisible() {
    const ids = visible.map(e => String(e.id));
    setSelected(s => (allVisibleSelected ? s.filter(x => !ids.includes(x)) : [...s, ...ids.filter(x => !s.includes(x))]));
  }

  // AM or PM comes from each employee's usual duty.
  const sessionFor = (id) => (empById[id]?.duty === 'PM' ? 'PM' : 'AM');
  const selectedDuties = new Set(selected.map(sessionFor));
  const mixedDuties = selectedDuties.size > 1;

  const timeFor = (id, cat) => (timeMode === 'same' ? shared[cat] : perTime[id]?.[cat] || '');
  const photoFor = (id) => (photoMode === 'same' ? sharedPhoto : perPhoto[id] || null);

  // The entries this batch would create, ordered In before Out per employee.
  const entries = selected.flatMap(id => cats.map(cat => ({
    key: `${id}-${cat}`, id, cat,
    scan_type: `${sessionFor(id)}_${cat === 'in' ? 'ARRIVAL' : 'DEPARTURE'}`,
    time: timeFor(id, cat),
  })));
  const signature = JSON.stringify([date, entries.map(e => [e.key, e.scan_type, e.time])]);
  const checkIsCurrent = check && check.signature === signature;

  async function pickPhoto(file, id) {
    if (!['image/jpeg', 'image/png'].includes(file.type)) return showToast('error', 'Only JPG and PNG images are allowed.');
    if (file.size > 10 * 1024 * 1024) return showToast('error', 'Image size must be under 10MB.');
    let f = file;
    try { f = await compressImage(file); } catch { /* use original */ }
    if (id == null) setSharedPhoto(f);
    else setPerPhoto(p => ({ ...p, [id]: f }));
  }

  function missingInputs() {
    if (!selected.length) return 'Select at least one employee.';
    if (entries.some(e => !e.time)) return 'Enter every time.';
    if (!notes.trim()) return 'Admin notes are required.';
    if (selected.some(id => !photoFor(id))) return photoMode === 'same' ? 'Add the photo.' : 'Add a photo for every employee.';
    return null;
  }

  async function runCheck() {
    const missing = missingInputs();
    if (missing) return showToast('error', missing);
    setChecking(true);
    try {
      const data = await checkManualBatch(date, entries.map(e => ({ employee_id: e.id, scan_type: e.scan_type, time: e.time })));
      const byKey = {};
      data.results.forEach(r => { byKey[entries[r.index].key] = r; });
      setCheck({ signature, byKey });
      setOutcome({});
    } catch (err) {
      showToast('error', err?.error || err?.message || 'Could not check the entries.');
    }
    setChecking(false);
  }

  // Which rows will actually be sent. An employee with any blocked row is
  // skipped entirely, so a batch never saves half of an In/Out pair.
  const blockedEmployees = new Set(
    checkIsCurrent ? entries.filter(e => check.byKey[e.key]?.status === 'blocked').map(e => e.id) : []
  );
  const toSend = checkIsCurrent ? entries.filter(e => {
    if (outcome[e.key]?.state === 'done') return false;
    if (blockedEmployees.has(e.id)) return false;
    const st = check.byKey[e.key]?.status;
    return st === 'ready' || (st === 'overwrite' && overwrite[e.key]);
  }) : [];

  async function submit() {
    if (!checkIsCurrent || !toSend.length) return;
    setRunning(true);
    setProgress({ done: 0, total: toSend.length });
    let ok = 0, failed = 0;
    const next = { ...outcome };
    const sentKeys = new Set(toSend.map(e => e.key));
    for (const e of toSend) {
      const fd = new FormData();
      fd.append('employee_id', e.id);
      fd.append('scan_type', e.scan_type);
      fd.append('date', date);
      fd.append('time', e.time);
      fd.append('location', location);
      fd.append('admin_notes', notes.trim());
      fd.append('proof_image', photoFor(e.id));
      if (check.byKey[e.key]?.status === 'overwrite') fd.append('confirm_overwrite', 'true');
      try {
        await submitManualAttendance(fd);
        next[e.key] = { state: 'done' };
        ok++;
      } catch (err) {
        next[e.key] = {
          state: 'failed',
          message: err?.error === 'OVERWRITE_CONFIRMATION_REQUIRED' ? err.message : (err?.error || err?.message || 'Failed'),
        };
        failed++;
      }
      setOutcome({ ...next });
      setProgress(p => ({ ...p, done: p.done + 1 }));
    }
    setRunning(false);
    const skipped = entries.filter(e => !sentKeys.has(e.key) && next[e.key]?.state !== 'done').length;
    showToast(failed ? 'error' : 'success',
      `Saved ${ok} ${ok === 1 ? 'entry' : 'entries'}` + (skipped ? `, skipped ${skipped}` : '') + (failed ? `, ${failed} failed` : '') + '.');
    if (ok) onDone?.();
  }

  const todayRec = (id) => (isToday ? employeeMap[id]?.records : null);
  const shortTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  return (
    <div>
      {/* 1. Employees */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <span style={label}>Employees</span>
          <span style={{ fontSize: 12, color: '#64748b' }}>{selected.length} selected</span>
        </div>
        <div style={{ position: 'relative', marginBottom: 6 }}>
          <Search size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} aria-hidden="true" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search employees" aria-label="Search employees"
            style={{ ...input, paddingLeft: 30 }} />
        </div>
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, maxHeight: 200, overflowY: 'auto' }}>
          <label style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid #f1f5f9', fontSize: 13, fontWeight: 600, color: '#334155', cursor: 'pointer', position: 'sticky', top: 0, background: '#f8fafc' }}>
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} />
            Select all{search ? ' shown' : ''} ({visible.length})
          </label>
          {visible.map(emp => {
            const id = String(emp.id);
            const r = todayRec(id) || {};
            const inRec = r.AM_ARRIVAL || r.PM_ARRIVAL;
            const outRec = r.AM_DEPARTURE || r.PM_DEPARTURE;
            return (
              <label key={id} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '7px 12px', borderBottom: '1px solid #f1f5f9', fontSize: 13, cursor: 'pointer', background: selected.includes(id) ? '#f1f5f9' : '#fff' }}>
                <input type="checkbox" checked={selected.includes(id)} onChange={() => toggle(id)} />
                <span style={{ flex: 1, color: '#1e293b' }}>{emp.name}</span>
                <span style={{ fontSize: 11, color: '#64748b' }}>{emp.duty} duty</span>
                {isToday && (inRec || outRec) && (
                  <span style={{ fontSize: 11, color: '#166534', minWidth: 120, textAlign: 'right' }}>
                    {inRec ? `In ${shortTime(inRec.timestamp)}` : ''}{inRec && outRec ? ', ' : ''}{outRec ? `Out ${shortTime(outRec.timestamp)}` : ''}
                  </span>
                )}
              </label>
            );
          })}
          {visible.length === 0 && <div style={{ padding: 16, fontSize: 13, color: '#64748b' }}>No employees match “{search}”.</div>}
        </div>
      </div>

      {/* 2. What and when */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 14, marginBottom: 16 }}>
        <div>
          <span style={label}>Record</span>
          <Segmented ariaLabel="Record" value={record} onChange={setRecord}
            options={[{ value: 'IN', label: 'In' }, { value: 'OUT', label: 'Out' }, { value: 'BOTH', label: 'In and Out' }]} />
        </div>
        <div>
          <label style={label} htmlFor="batch-date">Date</label>
          <div style={{ position: 'relative', display: 'inline-block' }}>
            <input id="batch-date" type="date" value={date} max={todayPHT}
              readOnly={!isDateUnlocked}
              onChange={e => {
                const val = e.target.value;
                if (!val) return;
                const [y, m, d] = val.split('-').map(Number);
                const wd = new Date(y, m - 1, d).getDay();
                if (wd === 0 || wd === 6) return showToast('error', 'Weekends cannot be selected for attendance.');
                setDate(val);
              }}
              style={{ ...input, width: 'auto', background: isDateUnlocked ? '#fff' : '#f8fafc', color: isDateUnlocked ? '#0f172a' : '#64748b' }} />
            {!isDateUnlocked && (
              <div onClick={onRequestDateUnlock} title="Click to unlock date editing"
                style={{ position: 'absolute', inset: 0, cursor: 'pointer' }} />
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 14, marginBottom: 16 }}>
        <div>
          <span style={label}>Time</span>
          <Segmented ariaLabel="Time" value={timeMode} onChange={setTimeMode}
            options={[{ value: 'same', label: 'Same for everyone' }, { value: 'each', label: 'Each person' }]} />
          {timeMode === 'same' && (
            <div style={{ display: 'flex', gap: 10, marginTop: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              {cats.map(cat => (
                <div key={cat}>
                  <label htmlFor={`batch-${cat}`} style={{ fontSize: 12, color: '#475569', display: 'block', marginBottom: 4 }}>{cat === 'in' ? 'In' : 'Out'}</label>
                  <input id={`batch-${cat}`} type="time" value={shared[cat]} onChange={e => setShared(s => ({ ...s, [cat]: e.target.value }))}
                    style={{ ...input, width: 'auto' }} />
                </div>
              ))}
              {isToday && (
                <button type="button" onClick={() => setShared(s => ({ ...s, [cats[cats.length - 1]]: nowHHMM() }))}
                  style={{ fontSize: 12, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, padding: '8px 10px', cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Clock size={12} aria-hidden="true" /> Now
                </button>
              )}
            </div>
          )}
          {timeMode === 'each' && <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>Set each person's time in the table below.</div>}
          {timeMode === 'same' && mixedDuties && (
            <div style={{ fontSize: 12, color: '#92400e', marginTop: 8 }}>
              You picked both AM and PM duty people. Choose "Each person" if their times differ.
            </div>
          )}
        </div>
        <div>
          <span style={label}>Photo proof</span>
          <Segmented ariaLabel="Photo proof" value={photoMode} onChange={setPhotoMode}
            options={[{ value: 'same', label: 'Same photo for everyone' }, { value: 'each', label: 'Each person' }]} />
          <div style={{ marginTop: 10 }}>
            {photoMode === 'same'
              ? <PhotoPicker id="batch-shared-photo" file={sharedPhoto} onPick={f => pickPhoto(f, null)} onClear={() => setSharedPhoto(null)} />
              : <div style={{ fontSize: 12, color: '#64748b' }}>Add each person's photo in the table below.</div>}
          </div>
        </div>
      </div>

      {/* 3. Review table */}
      {selected.length > 0 && (
        <div style={{ border: '1px solid #e2e8f0', borderRadius: 8, overflowX: 'auto', marginBottom: 16 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#f8fafc', color: '#475569', textAlign: 'left' }}>
                <th style={{ padding: '8px 12px', fontWeight: 700 }}>Employee</th>
                {cats.map(cat => <th key={cat} style={{ padding: '8px 12px', fontWeight: 700 }}>{cat === 'in' ? 'In' : 'Out'}</th>)}
                {photoMode === 'each' && <th style={{ padding: '8px 12px', fontWeight: 700 }}>Photo</th>}
                <th style={{ padding: '8px 12px', fontWeight: 700, minWidth: 220 }}>Check</th>
              </tr>
            </thead>
            <tbody>
              {selected.map(id => {
                const emp = empById[id];
                if (!emp) return null;
                const rows = cats.map(cat => {
                  const key = `${id}-${cat}`;
                  const res = checkIsCurrent ? check.byKey[key] : null;
                  const out = outcome[key];
                  return { key, cat, res, out };
                });
                return (
                  <tr key={id} style={{ borderTop: '1px solid #f1f5f9', verticalAlign: 'top' }}>
                    <td style={{ padding: '8px 12px' }}>
                      <div style={{ fontWeight: 600, color: '#1e293b' }}>{emp.name}</div>
                      <div style={{ fontSize: 11, color: '#64748b' }}>Recorded as {sessionFor(id)} duty</div>
                      <button type="button" onClick={() => toggle(id)} style={{ background: 'none', border: 'none', padding: 0, fontSize: 11, color: '#64748b', cursor: 'pointer', textDecoration: 'underline' }}>Remove</button>
                    </td>
                    {cats.map(cat => (
                      <td key={cat} style={{ padding: '8px 12px' }}>
                        {timeMode === 'each' ? (
                          <input type="time" aria-label={`${emp.name} ${cat === 'in' ? 'In' : 'Out'} time`} value={perTime[id]?.[cat] || ''}
                            onChange={e => setPerTime(p => ({ ...p, [id]: { ...p[id], [cat]: e.target.value } }))}
                            style={{ ...input, width: 'auto', padding: '6px 8px' }} />
                        ) : (
                          <span style={{ color: shared[cat] ? '#1e293b' : '#94a3b8' }}>{shared[cat] ? fmt12(shared[cat]) : 'not set'}</span>
                        )}
                      </td>
                    ))}
                    {photoMode === 'each' && (
                      <td style={{ padding: '8px 12px' }}>
                        <PhotoPicker compact id={`batch-photo-${id}`} file={perPhoto[id]} onPick={f => pickPhoto(f, id)}
                          onClear={() => setPerPhoto(p => { const n = { ...p }; delete n[id]; return n; })} />
                      </td>
                    )}
                    <td style={{ padding: '8px 12px' }}>
                      {rows.map(({ key, cat, res, out }) => {
                        if (!res && !out) return null;
                        let st = out?.state || res.status;
                        if (!out && blockedEmployees.has(id) && st !== 'blocked') st = 'skipped';
                        const s = STATUS_STYLE[st];
                        const Icon = s.icon;
                        const msg = out?.message || (st === 'skipped' && !out ? 'Skipped because the other entry cannot be saved.' : res?.message);
                        return (
                          <div key={key} style={{ background: s.bg, color: s.color, borderRadius: 6, padding: '6px 8px', marginBottom: 4, fontSize: 12 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                              {Icon && <Icon size={13} aria-hidden="true" />}
                              {cats.length > 1 ? `${cat === 'in' ? 'In' : 'Out'}: ` : ''}{s.text}
                            </div>
                            {msg && <div style={{ color: '#334155', marginTop: 2 }}>{msg}</div>}
                            {!out && res?.notes?.map(n => <div key={n} style={{ color: '#92400e', marginTop: 2 }}>Note: {n}</div>)}
                            {!out && st === 'overwrite' && (
                              <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 4, color: '#334155', cursor: 'pointer' }}>
                                <input type="checkbox" checked={!!overwrite[key]} onChange={e => setOverwrite(o => ({ ...o, [key]: e.target.checked }))} />
                                Overwrite it
                              </label>
                            )}
                          </div>
                        );
                      })}
                      {!checkIsCurrent && !Object.keys(outcome).length && <span style={{ fontSize: 12, color: '#94a3b8' }}>Not checked yet</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. Notes */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 20 }}>
        <div>
          <label style={label} htmlFor="batch-notes">Admin notes</label>
          <textarea id="batch-notes" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Reason for these manual entries (saved on every entry)"
            style={{ ...input, minHeight: 60, resize: 'vertical' }} />
        </div>
        <div>
          <label style={label} htmlFor="batch-location">Location (optional)</label>
          <input id="batch-location" value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. Main Gate" style={input} />
        </div>
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {!checkIsCurrent ? (
          <button type="button" onClick={runCheck} disabled={checking || running}
            style={{ flex: 1, padding: '10px 16px', borderRadius: 8, border: 'none', background: '#1e293b', color: '#fff', fontSize: 14, fontWeight: 600, cursor: checking ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {checking && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {checking ? 'Checking…' : `Check ${entries.length || ''} ${entries.length === 1 ? 'entry' : 'entries'}`}
          </button>
        ) : (
          <button type="button" onClick={submit} disabled={running || !toSend.length}
            style={{ flex: 1, padding: '10px 16px', borderRadius: 8, border: 'none', background: toSend.length ? '#1e293b' : '#94a3b8', color: '#fff', fontSize: 14, fontWeight: 600, cursor: running ? 'wait' : toSend.length ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {running && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {running ? `Saving ${progress.done + 1} of ${progress.total}…` : toSend.length ? `Create ${toSend.length} ${toSend.length === 1 ? 'entry' : 'entries'}` : 'Nothing to create'}
          </button>
        )}
        <button type="button" onClick={onClose} disabled={running}
          style={{ padding: '10px 16px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#fff', color: '#64748b', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
          {Object.values(outcome).some(o => o.state === 'done') ? 'Close' : 'Cancel'}
        </button>
      </div>
      {checkIsCurrent && !running && (
        <div style={{ fontSize: 12, color: '#64748b', marginTop: 8 }}>
          Changing any time, date or selection will ask you to check again.
        </div>
      )}
    </div>
  );
}
