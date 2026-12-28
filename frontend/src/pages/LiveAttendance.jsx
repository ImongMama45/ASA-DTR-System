import { useState, useEffect, useRef } from 'react';
import { Skel, SkelTable } from '../components/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import {
  fetchLiveAttendance,
  fetchAttendanceAnomalies,
  dismissAnomaly,
  submitManualAttendance,
  fetchEmployees,
} from '../hooks/useSync';
import {
  Activity, AlertTriangle, CheckCircle, Clock, Upload, X,
  ChevronDown, ChevronUp, UserCheck, UserX, Eye, FileText, Camera, Filter,
  Lock, Loader2, EyeOff, Calendar, TrendingUp
} from 'lucide-react';
import Toast from '../components/Toast';
import ConfirmModal from '../components/ConfirmModal';
import LiveAttendanceHistory from '../components/LiveAttendanceHistory';
import LiveAttendanceAnalytics from '../components/LiveAttendanceAnalytics';
import TardinessStatusCard from '../components/TardinessStatusCard';
import BatchManualEntry from '../components/BatchManualEntry';
import LaCard from '../components/LaCard';
import './LiveAttendance.css';

const SCAN_TYPE_LABELS = {
  AM_ARRIVAL: 'AM In',
  AM_DEPARTURE: 'AM Out',
  PM_ARRIVAL: 'PM In',
  PM_DEPARTURE: 'PM Out',
};

const SCAN_TYPE_COLORS = {
  AM_ARRIVAL: { bg: '#dcfce7', color: '#166534' },
  AM_DEPARTURE: { bg: '#fef3c7', color: '#92400e' },
  PM_ARRIVAL: { bg: '#dbeafe', color: '#1e40af' },
  PM_DEPARTURE: { bg: '#fce7f3', color: '#9d174d' },
};

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

function PasswordGateModal({ title, subtitle, warningText, onVerified, onCancel }) {
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!pw) { setError('Please enter your password.'); return; }
    setLoading(true); setError('');
    try {
      const token = localStorage.getItem('access_token');
      const res = await fetch(`${API_BASE}/auth/verify-password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ password: pw }),
      });
      if (res.ok) onVerified();
      else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Incorrect password. Please try again.');
        setPw(''); inputRef.current?.focus();
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      onClick={onCancel}
      style={{
        position: 'fixed', inset: 0, zIndex: 3000,
        background: 'rgba(15,23,42,0.6)', backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff', borderRadius: 20, padding: 32, width: 420,
          boxShadow: '0 25px 60px rgba(0,0,0,0.3)', animation: 'pwGatePop 0.18s ease-out',
        }}
      >
        <style>{`@keyframes pwGatePop { from { opacity:0; transform:scale(0.95) } to { opacity:1; transform:scale(1) } }`}</style>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 20 }}>
          <div style={{ width: 48, height: 48, borderRadius: '50%', background: 'linear-gradient(135deg,#fef3c7,#fde68a)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#92400e', flexShrink: 0, boxShadow: '0 4px 12px rgba(251,191,36,0.3)' }}>
            <Lock size={22} />
          </div>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#1e293b', lineHeight: 1.2 }}>{title}</div>
            {subtitle && <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>{subtitle}</div>}
          </div>
        </div>
        {warningText && (
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px', background: '#fef9c3', borderRadius: 10, border: '1px solid #fde047', marginBottom: 20, fontSize: 13, color: '#854d0e', lineHeight: 1.5 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            {warningText}
          </div>
        )}
        <form onSubmit={handleSubmit}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>Your Password</label>
          <div style={{ position: 'relative' }}>
            <input
              ref={inputRef} type={showPw ? 'text' : 'password'} value={pw}
              onChange={(e) => { setPw(e.target.value); setError(''); }}
              placeholder="Enter your password…" className="form-input"
              style={{ width: '100%', padding: '11px 44px 11px 14px', fontSize: 14, boxSizing: 'border-box', borderRadius: 10 }}
            />
            <button type="button" onClick={() => setShowPw(v => !v)} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 4 }}>
              {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {error && <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, color: '#b91c1c', fontSize: 13, fontWeight: 600 }}><AlertTriangle size={14} /> {error}</div>}
          <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
            <button type="button" onClick={onCancel} className="btn btn-outline" style={{ flex: 1 }} disabled={loading}>Cancel</button>
            <button type="submit" disabled={loading || !pw} style={{ flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '11px 20px', borderRadius: 10, border: 'none', color: '#fff', fontWeight: 700, fontSize: 14, background: loading ? '#94a3b8' : 'linear-gradient(135deg,#3b82f6,#6366f1)', cursor: loading || !pw ? 'not-allowed' : 'pointer', opacity: !pw ? 0.7 : 1, transition: 'opacity 0.15s' }}>
              {loading && <Loader2 size={16} className="login-spinner" />}
              {loading ? 'Verifying…' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function LiveAttendance() {
  const { isSuperAdmin, canManageEmployees } = useAuth();
  // Only SuperAdmin can create/dismiss — matching backend permissions
  const canManageAttendance = isSuperAdmin;
  const [records, setRecords] = useState([]);
  const [anomalies, setAnomalies] = useState([]);
  const [unreviewedCount, setUnreviewedCount] = useState(0);
  const [serverTime, setServerTime] = useState('');
  const [loading, setLoading] = useState(true);
  const [localTime, setLocalTime] = useState(new Date());

  // Shared period selector — drives both History and Analytics
  const todayPHT = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); // YYYY-MM-DD
  const [period, setPeriod] = useState('day');
  const [selectedDate, setSelectedDate] = useState(todayPHT);

  useEffect(() => {
    const timer = setInterval(() => setLocalTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Anomaly panel
  const [showAnomalies, setShowAnomalies] = useState(false);
  const [anomalyFilter, setAnomalyFilter] = useState('false'); // 'false' = unreviewed
  const [anomalyDateFilter, setAnomalyDateFilter] = useState('all'); // 'today' | 'week' | 'month' | 'all'

  // Today's table
  const [todayExpanded, setTodayExpanded] = useState(true);
  const [recordsOpen, setRecordsOpen] = useState(true);
  const [recordsTab, setRecordsTab] = useState('log'); // 'log' | 'analytics'
  const [lastPollOk, setLastPollOk] = useState(null);

  // Manual override form
  const [showManualForm, setShowManualForm] = useState(false);
  // Hidden batch mode: toggled by clicking the modal's title text.
  const [batchMode, setBatchMode] = useState(false);
  useEffect(() => { if (!showManualForm) setBatchMode(false); }, [showManualForm]);
  const [isDateUnlocked, setIsDateUnlocked] = useState(false);
  const [showDateUnlockModal, setShowDateUnlockModal] = useState(false);
  const [manualData, setManualData] = useState({
    employee_id: '', scan_type: 'AM_ARRIVAL', time: '', date: todayPHT, location: '', admin_notes: '', anomaly_id: null,
  });
  const [proofFile, setProofFile] = useState(null);
  const [submittingManual, setSubmittingManual] = useState(false);
  const [employees, setEmployees] = useState([]);
  const [proofModal, setProofModal] = useState({ isOpen: false, imageUrl: null, adminNotes: null });
  const [overwriteConfirm, setOverwriteConfirm] = useState(null);
  const [dutyMismatchConfirm, setDutyMismatchConfirm] = useState({ isOpen: false, pendingScanType: null, message: '' });

  const [toast, setToast] = useState({ isOpen: false, type: 'success', message: '' });
  const showToast = (type, message) => setToast({ isOpen: true, type, message });

  const compressImage = (file) => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target.result;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let { width, height } = img;
          const MAX_SIZE = 1200;
          if (width > height && width > MAX_SIZE) {
            height *= MAX_SIZE / width;
            width = MAX_SIZE;
          } else if (height > MAX_SIZE) {
            width *= MAX_SIZE / height;
            height = MAX_SIZE;
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob((blob) => {
            if (!blob) return reject(new Error('Canvas empty'));
            resolve(new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", { type: 'image/jpeg' }));
          }, 'image/jpeg', 0.7);
        };
        img.onerror = reject;
      };
      reader.onerror = reject;
    });
  };

  const handleProofFile = async (file) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      return showToast('error', 'Only JPG and PNG images are allowed.');
    }
    if (file.size > 10 * 1024 * 1024) {
      return showToast('error', 'Image size must be under 10MB.');
    }
    try {
      const compressed = await compressImage(file);
      setProofFile(compressed);
    } catch (err) {
      console.error('Compression failed:', err);
      showToast('error', 'Failed to compress image.');
      setProofFile(file); // Fallback
    }
  };

  const [todayAnomalyMap, setTodayAnomalyMap] = useState({});

  const [showNotLoggedInModal, setShowNotLoggedInModal] = useState(false);

  // ── Today's table filters ───────────────────────────────────────────────────
  const [tableSort, setTableSort] = useState('alpha-asc'); // 'alpha-asc'|'alpha-desc'|'time-asc'|'time-desc'
  const [tableGroup, setTableGroup] = useState('none');    // 'none'|'duty'|'office'
  const [tableFilter, setTableFilter] = useState('all');   // 'all'|'present'|'not-logged'
  const [showTableFilter, setShowTableFilter] = useState(false);

  const pollRef = useRef(null);
  const anomaliesRef = useRef(null);

  // Load employees for the manual form dropdown
  useEffect(() => {
    fetchEmployees().then(emps => setEmployees(emps.filter(e => e.is_active))).catch(() => { });
  }, []);

  // Poll attendance data every 5s
  useEffect(() => {
    const poll = async () => {
      try {
        const [data, todayAnoms] = await Promise.all([
          fetchLiveAttendance(),
          fetchAttendanceAnomalies('false').catch(() => []),
        ]);
        setRecords(data.records || []);
        setUnreviewedCount(data.unreviewed_anomalies || 0);
        setServerTime(data.server_time || '');
        // Build per-employee anomaly lookup for inline badges
        const map = {};
        (todayAnoms || []).forEach(a => {
          if (!a.employee) return;
          if (!map[a.employee]) map[a.employee] = [];
          if (!map[a.employee].includes(a.reason)) map[a.employee].push(a.reason);
        });
        setTodayAnomalyMap(map);
        setLastPollOk(Date.now());
      } catch (e) {
        console.error('[LiveAttendance] poll failed:', e);
      }
      setLoading(false);
    };

    poll();
    pollRef.current = setInterval(() => {
      if (!document.hidden) {
        poll();
      }
    }, 5000);
    return () => clearInterval(pollRef.current);
  }, []);

  // Load anomalies when panel is opened or filter changes
  useEffect(() => {
    if (showAnomalies) {
      fetchAttendanceAnomalies(anomalyFilter).then(setAnomalies).catch(() => setAnomalies([]));
    }
  }, [showAnomalies, anomalyFilter]);

  // Refresh anomalies
  const refreshAnomalies = () => {
    fetchAttendanceAnomalies(anomalyFilter).then(setAnomalies).catch(() => setAnomalies([]));
  };

  // Dismiss anomaly
  const handleDismiss = async (anomalyId) => {
    try {
      await dismissAnomaly(anomalyId);
      showToast('success', 'Anomaly dismissed.');
      refreshAnomalies();
      setUnreviewedCount(c => Math.max(0, c - 1));
    } catch {
      showToast('error', 'Failed to dismiss anomaly.');
    }
  };

  // Group records by employee for the table view and collision detection
  const employeeMap = {};
  records.forEach(r => {
    const eid = r.employee || 'unknown';
    if (!employeeMap[eid]) {
      employeeMap[eid] = { name: r.employee_name, records: {} };
    }
    employeeMap[eid].records[r.scan_type] = r;
  });

  const loggedInIds = new Set(Object.keys(employeeMap).map(id => String(id)));
  const notLoggedInEmployees = employees.filter(e => !loggedInIds.has(String(e.id)));

  // ── Derived table rows with filter / sort / group applied ──────────────────
  const _firstScanTs = (recs) => {
    const ts = ['AM_ARRIVAL', 'PM_ARRIVAL']
      .map(t => recs[t]?.timestamp)
      .filter(Boolean)
      .map(t => new Date(t).getTime());
    return ts.length ? Math.min(...ts) : null;
  };

  let tableRows = Object.entries(employeeMap).map(([eid, data]) => ({
    eid,
    ...data,
    firstScan: _firstScanTs(data.records),
    duty: employees.find(e => String(e.id) === String(eid))?.duty || '',
    office: employees.find(e => String(e.id) === String(eid))?.office || '',
  }));

  // Apply filter
  if (tableFilter === 'present') {
    tableRows = tableRows.filter(r => r.firstScan !== null);
  } else if (tableFilter === 'not-logged') {
    // include employees with no scans — handled below via notLoggedIn merge
    tableRows = [];
  }

  // Apply sort
  tableRows.sort((a, b) => {
    if (tableSort === 'alpha-asc') return a.name.localeCompare(b.name);
    if (tableSort === 'alpha-desc') return b.name.localeCompare(a.name);
    if (tableSort === 'time-asc') {
      if (a.firstScan === null && b.firstScan === null) return a.name.localeCompare(b.name);
      if (a.firstScan === null) return 1;
      if (b.firstScan === null) return -1;
      return a.firstScan - b.firstScan;
    }
    if (tableSort === 'time-desc') {
      if (a.firstScan === null && b.firstScan === null) return a.name.localeCompare(b.name);
      if (a.firstScan === null) return 1;
      if (b.firstScan === null) return -1;
      return b.firstScan - a.firstScan;
    }
    return 0;
  });

  // Compute collision warning for manual modal
  let manualCollisionWarning = null;
  if (showManualForm && manualData.employee_id) {
    const empData = employeeMap[manualData.employee_id];
    if (empData) {
      const isArrival = manualData.scan_type.includes('ARRIVAL');
      const hasArrival = empData.records['AM_ARRIVAL'] || empData.records['PM_ARRIVAL'];
      const hasDeparture = empData.records['AM_DEPARTURE'] || empData.records['PM_DEPARTURE'];

      if (isArrival && hasArrival) {
        manualCollisionWarning = "This person has already logged in today.";
      } else if (!isArrival && hasDeparture) {
        manualCollisionWarning = "This person has already logged out today.";
      }
    }
  }

  const handleCreateManualFromAnomaly = (anomaly) => {
    setManualData({
      employee_id: anomaly.employee || '',
      scan_type: 'AM_ARRIVAL',
      time: new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' }),
      date: todayPHT,
      location: '',
      admin_notes: `Corrective entry for anomaly #${anomaly.id}: ${anomaly.reason}`,
      anomaly_id: anomaly.id,
    });
    setIsDateUnlocked(false);
    setShowManualForm(true);
  };

  // Submit manual entry
  const handleManualSubmit = async (e, skipConfirm = false) => {
    if (e) e.preventDefault();
    if (!manualData.employee_id || !manualData.scan_type) {
      showToast('error', 'Please select an employee and scan type.');
      return;
    }
    if (!manualData.admin_notes.trim()) {
      showToast('error', 'Admin notes are required for manual entry.');
      return;
    }
    if (!proofFile) {
      showToast('error', 'Photo proof is required for manual entry.');
      return;
    }

    if (skipConfirm) {
      // confirm_overwrite flag handled below
    }

    setSubmittingManual(true);
    try {
      const fd = new FormData();
      fd.append('employee_id', manualData.employee_id);
      fd.append('scan_type', manualData.scan_type);
      if (manualData.date) fd.append('date', manualData.date);
      if (manualData.time) fd.append('time', manualData.time);
      fd.append('location', manualData.location);
      fd.append('admin_notes', manualData.admin_notes);
      if (manualData.anomaly_id) fd.append('anomaly_id', manualData.anomaly_id);
      if (proofFile) fd.append('proof_image', proofFile);
      if (skipConfirm) fd.append('confirm_overwrite', 'true');

      await submitManualAttendance(fd);
      showToast('success', 'Manual attendance entry created.');
      setShowManualForm(false);
      setIsDateUnlocked(false);
      setManualData({ employee_id: '', scan_type: 'AM_ARRIVAL', time: new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' }), date: todayPHT, location: '', admin_notes: '', anomaly_id: null });
      setProofFile(null);
      refreshAnomalies();
    } catch (err) {
      if (err && err.error === 'OVERWRITE_CONFIRMATION_REQUIRED') {
        setOverwriteConfirm(err.message);
      } else {
        showToast('error', 'Failed to create manual entry.');
      }
    }
    setSubmittingManual(false);
  };



  const inputStyle = {
    width: '100%', padding: '10px 12px', borderRadius: 6, border: '1px solid #cbd5e1',
    fontSize: 13, outline: 'none', boxSizing: 'border-box', color: '#1e293b', backgroundColor: '#fff',
  };

  // Client-side date filter for anomalies
  const filteredAnomalies = anomalies.filter(a => {
    if (anomalyDateFilter === 'all') return true;
    const d = new Date(a.timestamp);
    const now = new Date();
    if (anomalyDateFilter === 'today') {
      return d.toDateString() === now.toDateString();
    }
    if (anomalyDateFilter === 'week') {
      const weekAgo = new Date(now); weekAgo.setDate(weekAgo.getDate() - 7);
      return d >= weekAgo;
    }
    if (anomalyDateFilter === 'month') {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    return true;
  });

  // ── Presentation helpers ─────────────────────────────────────────────────
  const fmtT = (iso) => new Date(iso).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
  const fmtDur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
  const dayRecs = (recs) => {
    const sortDesc = (a, b) => new Date(b.timestamp) - new Date(a.timestamp);
    const all = Object.values(recs);
    return {
      arr: all.filter(r => r.scan_type.includes('ARRIVAL')).sort(sortDesc)[0] || null,
      dep: all.filter(r => r.scan_type.includes('DEPARTURE')).sort(sortDesc)[0] || null,
    };
  };
  let inNow = 0, done = 0;
  tableRows.forEach(r => { const { arr, dep } = dayRecs(r.records); if (dep) done++; else if (arr) inNow++; });
  const notYet = notLoggedInEmployees.length;
  const presenceTotal = inNow + done + notYet;
  const isStale = !lastPollOk || localTime.getTime() - lastPollOk > 20000;
  const filtersActive = tableSort !== 'alpha-asc' || tableGroup !== 'none' || tableFilter !== 'all';

  const openManualEntry = () => {
    setManualData({ employee_id: '', scan_type: 'AM_ARRIVAL', time: new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' }), date: todayPHT, location: '', admin_notes: '', anomaly_id: null });
    setIsDateUnlocked(false);
    setShowManualForm(true);
  };

  const renderTimeCell = (rec) => {
    if (!rec) return <span className="dash">—</span>;
    const isManual = rec.source === 'MANUAL';
    return (
      <>
        <div className="la-time">{fmtT(rec.timestamp)}</div>
        <div className="la-time-meta">
          {isManual ? (
            <button type="button" className="la-proof"
              onClick={() => rec.proof_image ? setProofModal({ isOpen: true, imageUrl: rec.proof_image, adminNotes: rec.admin_notes }) : showToast('error', 'No proof image available.')}>
              <Eye size={12} aria-hidden="true" /> Manual
            </button>
          ) : <span>QR</span>}
          {rec.scanned_by_display && <span>· {rec.scanned_by_display}</span>}
        </div>
      </>
    );
  };

  const renderRow = ({ eid, name, records: recs, duty }) => {
    const { arr, dep } = dayRecs(recs);
    const reasons = todayAnomalyMap[eid] || [];
    const late = reasons.find(r => r.startsWith('LATE_ARRIVAL'));
    const lateMin = late?.match(/(\d+) min/)?.[1];
    const wrongShift = reasons.some(r => r.startsWith('WRONG_SHIFT'));
    const session = arr ? (arr.scan_type.startsWith('PM') ? 'PM' : 'AM') : null;
    return (
      <tr key={eid} className="la-row">
        <td>
          <div className="la-emp">{name}</div>
          <div className="la-emp-meta">
            {duty && <span>{duty} duty</span>}
            {session && duty && session !== duty && <span>· scanned as {session}</span>}
          </div>
        </td>
        <td>{renderTimeCell(arr)}</td>
        <td>{renderTimeCell(dep)}</td>
        <td className="num">{arr && dep ? fmtDur(new Date(dep.timestamp) - new Date(arr.timestamp)) : <span className="dash">—</span>}</td>
        <td>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {dep ? <span className="la-tag">Done</span> : arr ? <span className="la-tag la-tag--in">In now</span> : null}
            {late && <span className="la-tag la-tag--late no-dot">Late{lateMin ? ` ${lateMin} min` : ''}</span>}
            {wrongShift && <span className="la-tag la-tag--bad no-dot">Wrong shift</span>}
          </div>
        </td>
      </tr>
    );
  };

  const renderTableBody = () => {
    if (tableGroup === 'none') return tableRows.map(renderRow);
    const groupKey = tableGroup === 'duty' ? 'duty' : 'office';
    const groups = {};
    tableRows.forEach(r => { const k = r[groupKey] || 'Unknown'; (groups[k] = groups[k] || []).push(r); });
    const order = tableGroup === 'duty' ? ['AM', 'PM', 'Unknown'] : Object.keys(groups).sort();
    return order.flatMap(k => groups[k]?.length ? [
      <tr key={`g-${k}`} className="group-row"><td colSpan={5}>{tableGroup === 'duty' && k !== 'Unknown' ? `${k} duty` : k} · {groups[k].length}</td></tr>,
      ...groups[k].map(renderRow),
    ] : []);
  };

  return (
    <div className="la-page">
      {toast.isOpen && <Toast type={toast.type} message={toast.message} onClose={() => setToast({ ...toast, isOpen: false })} />}
      <ConfirmModal
        isOpen={!!overwriteConfirm}
        title="Overwrite Existing Record?"
        message={overwriteConfirm}
        onConfirm={() => {
          setOverwriteConfirm(null);
          handleManualSubmit(null, true);
        }}
        onCancel={() => setOverwriteConfirm(null)}
      />
      <ConfirmModal
        isOpen={dutyMismatchConfirm.isOpen}
        title="Duty Mismatch"
        message={dutyMismatchConfirm.message}
        onConfirm={() => {
          setManualData({ ...manualData, scan_type: dutyMismatchConfirm.pendingScanType });
          setDutyMismatchConfirm({ isOpen: false, pendingScanType: null, message: '' });
        }}
        onCancel={() => setDutyMismatchConfirm({ isOpen: false, pendingScanType: null, message: '' })}
      />

      {/* Page head */}
      <header className="la-head">
        <div>
          <h2 className="la-head-date">
            {localTime.toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric' })}
          </h2>
          <div className="la-live" aria-live="off">
            <span className={`la-live-dot${isStale ? ' is-stale' : ''}`} aria-hidden="true" />
            <span className="num">{localTime.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila' })}</span>
            <span>·</span>
            <span>{isStale ? (lastPollOk ? 'Reconnecting… showing the last update' : 'Connecting…') : 'Live, updates every 5 seconds'}</span>
          </div>
        </div>
        <div className="la-head-actions">
          <button type="button" className={`la-btn${showAnomalies ? ' is-on' : ''}`}
            onClick={() => {
              setShowAnomalies(true);
              setTimeout(() => anomaliesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
            }}>
            <AlertTriangle size={16} aria-hidden="true" /> Anomalies
            {unreviewedCount > 0 && <span className="la-count" aria-label={`${unreviewedCount} unreviewed`}>{unreviewedCount}</span>}
          </button>
          {canManageAttendance && (
            <button type="button" className="la-btn la-btn-primary" onClick={openManualEntry}>
              <FileText size={16} aria-hidden="true" /> Manual Entry
            </button>
          )}
        </div>
      </header>

      {/* Today */}
      <LaCard
        id="la-today" icon={Activity} title="Today's attendance"
        sub={loading ? 'Loading…' : `${Object.keys(employeeMap).length} logged in`}
        open={todayExpanded} onToggle={() => setTodayExpanded(!todayExpanded)}
        actions={
          <>
            <button type="button" className={`la-btn la-btn-sm${filtersActive ? ' is-on' : ''}`} aria-expanded={showTableFilter}
              onClick={() => setShowTableFilter(!showTableFilter)}>
              <Filter size={14} aria-hidden="true" /> <span className="hide-sm">Sort and filter</span>
            </button>
            {showTableFilter && (
              <div className="la-pop" role="dialog" aria-label="Sort and filter">
                <label>Sort
                  <select className="la-input" value={tableSort} onChange={e => setTableSort(e.target.value)}>
                    <option value="alpha-asc">Name, A to Z</option>
                    <option value="alpha-desc">Name, Z to A</option>
                    <option value="time-asc">First scan, earliest</option>
                    <option value="time-desc">First scan, latest</option>
                  </select>
                </label>
                <label>Group by
                  <select className="la-input" value={tableGroup} onChange={e => setTableGroup(e.target.value)}>
                    <option value="none">No grouping</option>
                    <option value="duty">Duty (AM / PM)</option>
                    <option value="office">Office</option>
                  </select>
                </label>
                <label>Show
                  <select className="la-input" value={tableFilter} onChange={e => setTableFilter(e.target.value)}>
                    <option value="all">Everyone who scanned</option>
                    <option value="present">Present only</option>
                    <option value="not-logged">Not logged in yet</option>
                  </select>
                </label>
                <div className="la-pop-foot">
                  {filtersActive
                    ? <button type="button" className="la-link" onClick={() => { setTableSort('alpha-asc'); setTableGroup('none'); setTableFilter('all'); }}>Reset</button>
                    : <span />}
                  <button type="button" className="la-btn la-btn-primary la-btn-sm" onClick={() => setShowTableFilter(false)}>Done</button>
                </div>
              </div>
            )}
          </>
        }
      >
        {/* Presence bar */}
        <div className="la-presence">
          <div className="la-presence-bar" role="img"
            aria-label={`${inNow} in now, ${done} done for the day, ${notYet} not in yet`}>
            {presenceTotal > 0 && <>
              <span className="seg-in" style={{ flexGrow: inNow }} />
              <span className="seg-done" style={{ flexGrow: done }} />
              <span className="seg-out" style={{ flexGrow: notYet }} />
            </>}
          </div>
          <div className="la-presence-key">
            <span><span className="k-swatch" style={{ background: '#2f9e62' }} /><span className="k-num">{loading ? <Skel w={22} h={16} /> : inNow}</span><span className="k-label">in now</span></span>
            <span><span className="k-swatch" style={{ background: 'var(--la-navy)' }} /><span className="k-num">{loading ? <Skel w={22} h={16} /> : done}</span><span className="k-label">done for the day</span></span>
            <button type="button" onClick={() => setShowNotLoggedInModal(true)}>
              <span className="k-swatch" style={{ background: '#d5dce4' }} /><span className="k-num">{loading ? <Skel w={22} h={16} /> : notYet}</span><span className="k-label">not in yet</span>
            </button>
          </div>
        </div>

        {loading ? (
          <SkelTable rows={7} cols={5} label="Loading today's scans" />
        ) : tableFilter === 'not-logged' ? (
          notLoggedInEmployees.length === 0 ? (
            <div className="la-empty">Everyone has logged in.</div>
          ) : (
            <div className="la-card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0 24px' }}>
              {notLoggedInEmployees.map(emp => (
                <div key={emp.id} className="la-person">
                  <div className="la-avatar" aria-hidden="true">{emp.name.charAt(0)}</div>
                  <div>
                    <div className="la-emp" style={{ fontSize: 14 }}>{emp.name}</div>
                    <div className="la-emp-meta">{emp.duty || 'AM'} duty{emp.office ? ` · ${emp.office}` : ''}</div>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : tableRows.length === 0 ? (
          <div className="la-empty">No one has scanned yet today.</div>
        ) : (
          <div className="la-table-wrap">
            <table className="la-table">
              <thead>
                <tr>
                  <th className="col-emp">Employee</th>
                  <th className="col-time">In</th>
                  <th className="col-time">Out</th>
                  <th>Hours</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>{renderTableBody()}</tbody>
            </table>
          </div>
        )}
      </LaCard>

      {/* Anomalies — kept near the top: it is the part that needs action */}
      <LaCard
        id="la-anom" icon={AlertTriangle} title="Anomalies" cardRef={anomaliesRef} style={{ scrollMarginTop: 24 }}
        sub={loading ? 'Loading…' : unreviewedCount > 0 ? `${unreviewedCount} to review` : 'Nothing to review'}
        open={showAnomalies} onToggle={() => setShowAnomalies(!showAnomalies)}
        actions={showAnomalies && (
          <>
            <div className="la-seg" role="group" aria-label="Anomaly date range">
              {[['all', 'All time'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month']].map(([v, l]) => (
                <button key={v} type="button" aria-pressed={anomalyDateFilter === v} onClick={() => setAnomalyDateFilter(v)}>{l}</button>
              ))}
            </div>
            <select className="la-input" aria-label="Review status" value={anomalyFilter} onChange={e => setAnomalyFilter(e.target.value)}>
              <option value="false">Unreviewed</option>
              <option value="true">Reviewed</option>
              <option value="">All</option>
            </select>
          </>
        )}
      >
        {filteredAnomalies.length === 0 ? (
          <div className="la-empty">No anomalies for this filter.</div>
        ) : (
          <div className="la-anom">
            {filteredAnomalies.map(a => (
              <div key={a.id} className={`la-anom-row${a.reviewed ? ' is-reviewed' : ''}`}>
                <span className="la-anom-mark" aria-hidden="true" />
                <div className="la-anom-main">
                  <div className="la-emp">{a.employee_name || 'Unknown employee'}</div>
                  <div className="la-anom-reason">{a.reason}</div>
                  <div className="la-anom-when">{new Date(a.timestamp).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{a.attempted_by_name ? ` · scanned by ${a.attempted_by_name}` : ''}</div>
                </div>
                {a.reviewed ? (
                  <span className="la-tag la-tag--in no-dot"><CheckCircle size={12} aria-hidden="true" /> Reviewed</span>
                ) : canManageAttendance ? (
                  <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                    <button type="button" className="la-btn la-btn-sm" onClick={() => handleDismiss(a.id)}>Dismiss</button>
                    <button type="button" className="la-btn la-btn-sm la-btn-primary" onClick={() => handleCreateManualFromAnomaly(a)}>Create manual entry</button>
                  </div>
                ) : (
                  <span className="la-tag la-tag--late no-dot">Pending review</span>
                )}
              </div>
            ))}
          </div>
        )}
      </LaCard>

      <TardinessStatusCard />

      {/* Records: history log and analytics share one period selector */}
      <LaCard
        id="la-records" icon={recordsTab === 'log' ? Calendar : TrendingUp} title="Attendance records"
        sub={period === 'day' ? new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' }) : { week: 'Last 7 days', month: 'Last 30 days', year: 'Last 12 months' }[period]}
        open={recordsOpen} onToggle={() => setRecordsOpen(!recordsOpen)}
        actions={recordsOpen && (
          <>
            <div className="la-seg" role="tablist" aria-label="Records view">
              {[['log', 'Log'], ['analytics', 'Analytics']].map(([v, l]) => (
                <button key={v} type="button" role="tab" aria-selected={recordsTab === v} onClick={() => setRecordsTab(v)}>{l}</button>
              ))}
            </div>
            <div className="la-seg" role="group" aria-label="Period">
              {['day', 'week', 'month', 'year'].map(p => (
                <button key={p} type="button" aria-pressed={period === p} onClick={() => setPeriod(p)}>{p.charAt(0).toUpperCase() + p.slice(1)}</button>
              ))}
            </div>
            {period === 'day' && (
              <input type="date" className="la-input" aria-label="Day" value={selectedDate} max={todayPHT} onChange={e => e.target.value && setSelectedDate(e.target.value)} />
            )}
          </>
        )}
      >
        {recordsTab === 'log'
          ? <LiveAttendanceHistory period={period} selectedDate={selectedDate} />
          : <LiveAttendanceAnalytics period={period} selectedDate={selectedDate} />}
      </LaCard>

      {/* Not Logged In Modal */}
      {showNotLoggedInModal && (
        <div className="la-modal-back" onClick={() => setShowNotLoggedInModal(false)}>
          <div className="la-modal" role="dialog" aria-modal="true" aria-labelledby="la-nl-title" onClick={e => e.stopPropagation()}>
            <div className="la-modal-head">
              <h3 id="la-nl-title">Not in yet · {notLoggedInEmployees.length}</h3>
              <button type="button" className="la-icon-btn" aria-label="Close" onClick={() => setShowNotLoggedInModal(false)}><X size={18} /></button>
            </div>
            <div className="la-modal-body">
              {notLoggedInEmployees.length === 0 ? (
                <div className="la-empty">Everyone has logged in.</div>
              ) : ['AM', 'PM', 'Other'].map(group => {
                const list = notLoggedInEmployees.filter(e => {
                  const d = (e.duty || 'AM').toUpperCase();
                  return group === 'Other' ? d !== 'AM' && d !== 'PM' : d === group;
                });
                if (!list.length) return null;
                return (
                  <div key={group}>
                    <div className="la-modal-group">{group === 'Other' ? 'Other' : `${group} duty`} · {list.length}</div>
                    {list.map(emp => (
                      <div key={emp.id} className="la-person">
                        <div className="la-avatar" aria-hidden="true">{emp.name.charAt(0)}</div>
                        <div>
                          <div className="la-emp" style={{ fontSize: 14 }}>{emp.name}</div>
                          <div className="la-emp-meta">{emp.office || 'No office set'}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Manual Override Modal */}
      {showManualForm && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.5)', zIndex: 1500,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <div style={{
            background: '#fff', borderRadius: 12, padding: 28, width: '100%', maxWidth: batchMode ? 900 : 480,
            boxShadow: '0 20px 40px rgba(0,0,0,0.15)', maxHeight: '90vh', overflowY: 'auto',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3
                onClick={() => { if (!manualData.anomaly_id) setBatchMode(b => !b); }}
                style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#0f172a', cursor: 'default', userSelect: 'none' }}
              >
                {batchMode ? 'Batch Attendance Entry' : 'Manual Attendance Entry'}
              </h3>
              <button onClick={() => setShowManualForm(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8' }}>
                <X size={20} />
              </button>
            </div>

            {batchMode ? (
              <BatchManualEntry
                employees={employees}
                employeeMap={employeeMap}
                todayPHT={todayPHT}
                isDateUnlocked={isDateUnlocked}
                onRequestDateUnlock={() => setShowDateUnlockModal(true)}
                compressImage={compressImage}
                showToast={showToast}
                onClose={() => setShowManualForm(false)}
                onDone={refreshAnomalies}
              />
            ) : (<>
            {manualData.anomaly_id && (
              <div style={{
                background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8,
                padding: '10px 14px', fontSize: 12, color: '#1e40af', marginBottom: 16,
              }}>
                Linked to Anomaly #{manualData.anomaly_id} — will be auto-resolved on submit.
              </div>
            )}

            <form onSubmit={handleManualSubmit}>
              {manualCollisionWarning && (
                <div style={{
                  background: '#fef2f2', border: '1px solid #f87171', borderRadius: 8,
                  padding: '10px 14px', fontSize: 13, color: '#b91c1c', marginBottom: 16,
                  display: 'flex', alignItems: 'center', gap: 8
                }}>
                  <AlertTriangle size={16} />
                  <div>
                    <strong>Warning:</strong> {manualCollisionWarning}<br />
                    <span style={{ fontSize: 11 }}>Proceeding will overwrite their existing record.</span>
                  </div>
                </div>
              )}

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>Employee</label>
                <select
                  value={manualData.employee_id}
                  onChange={e => {
                    const empId = e.target.value;
                    const selectedEmp = employees.find(emp => emp.id.toString() === empId);
                    let newScanType = manualData.scan_type;
                    if (selectedEmp) {
                      newScanType = selectedEmp.duty === 'PM' ? 'PM_ARRIVAL' : 'AM_ARRIVAL';
                    }
                    setManualData({ ...manualData, employee_id: empId, scan_type: newScanType });
                  }}
                  style={inputStyle}
                  required
                >
                  <option value="">Select employee…</option>
                  {employees.map(emp => (
                    <option key={emp.id} value={emp.id}>{emp.name}</option>
                  ))}
                </select>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>Scan Type</label>
                {(() => {
                  const selectedEmp = employees.find(emp => emp.id.toString() === manualData.employee_id?.toString());
                  const empData = employeeMap[manualData.employee_id];
                  const isToday = manualData.date === todayPHT;

                  const getOptionStyle = (optType) => {
                    let color = 'inherit';
                    let labelSuffix = '';
                    if (selectedEmp) {
                      if ((selectedEmp.duty === 'PM' && optType.startsWith('AM')) || 
                          (selectedEmp.duty === 'AM' && optType.startsWith('PM'))) {
                        color = '#94a3b8';
                      } else if (isToday && empData && empData.records[optType]) {
                        color = '#16a34a'; // green
                        labelSuffix = ' ✓';
                      }
                    }
                    return { color, labelSuffix };
                  };

                  const amArr = getOptionStyle('AM_ARRIVAL');
                  const amDep = getOptionStyle('AM_DEPARTURE');
                  const pmArr = getOptionStyle('PM_ARRIVAL');
                  const pmDep = getOptionStyle('PM_DEPARTURE');

                  return (
                    <select
                      value={manualData.scan_type}
                      onChange={e => {
                        const newType = e.target.value;
                        if (selectedEmp) {
                          const duty = selectedEmp.duty;
                          if (duty === 'AM' && newType.startsWith('PM')) {
                            setDutyMismatchConfirm({ isOpen: true, pendingScanType: newType, message: 'This person is AM duty. Are you sure you want to select PM?' });
                            return;
                          } else if (duty === 'PM' && newType.startsWith('AM')) {
                            setDutyMismatchConfirm({ isOpen: true, pendingScanType: newType, message: 'This person is PM duty. Are you sure you want to select AM?' });
                            return;
                          }
                        }
                        setManualData({ ...manualData, scan_type: newType });
                      }}
                      style={inputStyle}
                    >
                      <option value="AM_ARRIVAL" style={{ color: amArr.color, fontWeight: amArr.color === '#16a34a' ? '600' : 'normal' }}>AM Arrival{amArr.labelSuffix}</option>
                      <option value="AM_DEPARTURE" style={{ color: amDep.color, fontWeight: amDep.color === '#16a34a' ? '600' : 'normal' }}>AM Departure{amDep.labelSuffix}</option>
                      <option value="PM_ARRIVAL" style={{ color: pmArr.color, fontWeight: pmArr.color === '#16a34a' ? '600' : 'normal' }}>PM Arrival{pmArr.labelSuffix}</option>
                      <option value="PM_DEPARTURE" style={{ color: pmDep.color, fontWeight: pmDep.color === '#16a34a' ? '600' : 'normal' }}>PM Departure{pmDep.labelSuffix}</option>
                    </select>
                  );
                })()}
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>Date & Time</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="date"
                      value={manualData.date || todayPHT}
                      max={todayPHT}
                      onChange={e => {
                        const val = e.target.value;
                        if (val) {
                          const parts = val.split('-');
                          const d = new Date(parts[0], parts[1] - 1, parts[2]);
                          const day = d.getDay();
                          if (day === 0 || day === 6) {
                            showToast('error', 'Weekends cannot be selected for attendance.');
                            return;
                          }
                        }
                        setManualData({ ...manualData, date: val });
                      }}
                      style={{ ...inputStyle, width: 'auto', fontSize: 14, padding: '8px 12px', background: isDateUnlocked ? '#fff' : '#f8fafc', color: isDateUnlocked ? '#0f172a' : '#64748b' }}
                      required
                      readOnly={!isDateUnlocked}
                      onClick={(e) => {
                        if (!isDateUnlocked) {
                          e.preventDefault();
                          setShowDateUnlockModal(true);
                        }
                      }}
                    />
                    {!isDateUnlocked && (
                      <div
                        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, cursor: 'pointer', zIndex: 2 }}
                        onClick={() => setShowDateUnlockModal(true)}
                        title="Click to unlock date editing"
                      />
                    )}
                  </div>
                  <input
                    type="time"
                    value={manualData.time || ''}
                    onChange={e => setManualData({ ...manualData, time: e.target.value })}
                    style={{ ...inputStyle, width: 'auto', fontSize: 16, fontFamily: 'monospace', padding: '8px 12px' }}
                    required
                  />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      setManualData({ ...manualData, time: new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' }) });
                    }}
                    style={{
                      fontSize: 12, color: '#3b82f6', background: '#eff6ff',
                      border: '1px solid #bfdbfe', borderRadius: 6, padding: '4px 8px',
                      cursor: 'pointer', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 4
                    }}
                    title="Set to current time"
                  >
                    <Clock size={12} /> Exact time
                  </button>
                </div>
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>Location (optional)</label>
                <input type="text" value={manualData.location} onChange={e => setManualData({ ...manualData, location: e.target.value })} style={inputStyle} placeholder="e.g. Main Gate" />
              </div>

              <div style={{ marginBottom: 14 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>Admin Notes</label>
                <textarea
                  value={manualData.admin_notes}
                  onChange={e => setManualData({ ...manualData, admin_notes: e.target.value })}
                  style={{ ...inputStyle, minHeight: 60, resize: 'vertical' }}
                  placeholder="Reason for manual entry…"
                  required
                />
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#334155', marginBottom: 6 }}>
                  <Camera size={14} style={{ marginRight: 4, verticalAlign: 'middle' }} />
                  Photo Proof
                </label>
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                      handleProofFile(e.dataTransfer.files[0]);
                    }
                  }}
                  style={{
                    border: '2px dashed #cbd5e1',
                    borderRadius: 12,
                    padding: '24px 16px',
                    textAlign: 'center',
                    background: '#f8fafc',
                    cursor: 'pointer',
                    transition: 'border-color 0.2s',
                  }}
                  onClick={() => document.getElementById('photo-proof-input').click()}
                >
                  <Upload size={24} color={proofFile ? '#3b82f6' : '#94a3b8'} style={{ marginBottom: 8 }} />
                  <div style={{ fontSize: 13, color: proofFile ? '#1e293b' : '#64748b', fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
                    {proofFile ? (
                      <>
                        <span style={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{proofFile.name}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setProofFile(null);
                            document.getElementById('photo-proof-input').value = '';
                          }}
                          style={{
                            background: '#fee2e2', border: 'none', borderRadius: '50%',
                            width: 20, height: 20, display: 'flex', alignItems: 'center', justifyContent: 'center',
                            cursor: 'pointer', color: '#ef4444'
                          }}
                          title="Remove photo"
                        >
                          <X size={12} strokeWidth={3} />
                        </button>
                      </>
                    ) : (
                      'Click to select or drag & drop image'
                    )}
                  </div>
                  <input
                    id="photo-proof-input"
                    type="file"
                    accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                    onChange={e => {
                      if (e.target.files && e.target.files[0]) handleProofFile(e.target.files[0]);
                    }}
                    style={{ display: 'none' }}
                    required={!proofFile}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="submit"
                  disabled={submittingManual}
                  style={{
                    flex: 1, padding: '10px 16px', borderRadius: 8, border: 'none',
                    background: '#1e293b', color: '#fff', fontSize: 14, fontWeight: 600,
                    cursor: submittingManual ? 'not-allowed' : 'pointer',
                  }}
                >
                  {submittingManual ? 'Creating...' : 'Create Entry'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualForm(false)}
                  style={{
                    padding: '10px 16px', borderRadius: 8, border: '1px solid #e2e8f0',
                    background: '#fff', color: '#64748b', fontSize: 14, fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
            </>)}
          </div>
        </div>
      )}

      {/* Proof Image Modal */}
      {proofModal.isOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 3000,
          backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center'
        }} onClick={() => setProofModal({ isOpen: false, imageUrl: null, adminNotes: null })}>
          <div style={{ position: 'relative', maxWidth: '90%', maxHeight: '90%', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setProofModal({ isOpen: false, imageUrl: null, adminNotes: null })}
              style={{
                position: 'absolute', top: -40, right: -40, background: 'none', border: 'none',
                color: '#fff', cursor: 'pointer', padding: 8
              }}
            >
              <X size={32} />
            </button>
            <div style={{ background: '#fff', borderRadius: 8, padding: 16, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <img
                src={proofModal.imageUrl}
                alt="Manual Entry Proof"
                style={{ maxWidth: '100%', maxHeight: '65vh', borderRadius: 4, objectFit: 'contain' }}
              />
              {proofModal.adminNotes && (
                <div style={{ padding: 12, background: '#f8fafc', borderRadius: 6, border: '1px solid #e2e8f0', color: '#334155', fontSize: 14 }}>
                  <strong style={{ color: '#0f172a' }}>Admin Notes:</strong><br />
                  <span style={{ whiteSpace: 'pre-wrap' }}>{proofModal.adminNotes}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showDateUnlockModal && (
        <PasswordGateModal
          title="Unlock Date Editing"
          warningText="Are you sure you want to update the date to something else? This could affect past attendance logs."
          onVerified={() => {
            setIsDateUnlocked(true);
            setShowDateUnlockModal(false);
            showToast('success', 'Date editing unlocked.');
          }}
          onCancel={() => setShowDateUnlockModal(false)}
        />
      )}
    </div>
  );
}
