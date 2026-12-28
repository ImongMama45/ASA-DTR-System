import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAllEmployees, seedEmployees, addToSyncQueue } from '../db';
import CountUp from '../components/CountUp';
import { Skel } from '../components/Skeleton';
import { useAuth } from '../contexts/AuthContext';
import ConfirmModal from '../components/ConfirmModal';
import Toast from '../components/Toast';
import { useSync } from '../hooks/useSync';
import { fetchEmployees } from '../hooks/useSync';
import { Wallet, Search, Cloud, CloudOff, RefreshCw, AlertTriangle, Info, Edit3, Eye, EyeOff, ChevronLeft, ChevronRight, Check, Lock, Loader2 } from 'lucide-react';
import { TreasuryActions, FundLogsButton } from '../components/TreasuryPanel';
import './FundTracker.css';

// Mirrors the pattern in useSync.js — VITE_API_URL already contains /api
const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

// ─── Password Gate Modal ───────────────────────────────────────────────────────
function PasswordGateModal({ title, subtitle, warningText, onVerified, onCancel }) {
  const [pw, setPw] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // Close on Escape
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!pw) { setError('Please enter your password.'); return; }
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('access_token');
      const res = await fetch(`${API_BASE}/auth/verify-password/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ password: pw }),
      });
      if (res.ok) {
        onVerified();
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Incorrect password. Please try again.');
        setPw('');
        inputRef.current?.focus();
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
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(15,23,42,0.6)',
        backdropFilter: 'blur(3px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: '#fff', borderRadius: 20, padding: 32, width: 420,
          boxShadow: '0 25px 60px rgba(0,0,0,0.3)',
          animation: 'pwGatePop 0.18s ease-out',
        }}
      >
        <style>{`@keyframes pwGatePop { from { opacity:0; transform:scale(0.95) } to { opacity:1; transform:scale(1) } }`}</style>

        {/* Icon + title */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 20 }}>
          <div style={{
            width: 48, height: 48, borderRadius: '50%',
            background: 'linear-gradient(135deg,#fef3c7,#fde68a)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: '#92400e', flexShrink: 0,
            boxShadow: '0 4px 12px rgba(251,191,36,0.3)',
          }}>
            <Lock size={22} />
          </div>
          <div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#1e293b', lineHeight: 1.2 }}>{title}</div>
            {subtitle && <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>{subtitle}</div>}
          </div>
        </div>

        {warningText && (
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px',
            background: '#fef9c3', borderRadius: 10, border: '1px solid #fde047',
            marginBottom: 20, fontSize: 13, color: '#854d0e', lineHeight: 1.5,
          }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            {warningText}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: '#475569', marginBottom: 8, textTransform: 'uppercase', letterSpacing: 0.5 }}>
            Your Password
          </label>
          <div style={{ position: 'relative' }}>
            <input
              ref={inputRef}
              type={showPw ? 'text' : 'password'}
              value={pw}
              onChange={(e) => { setPw(e.target.value); setError(''); }}
              placeholder="Enter your password…"
              className="form-input"
              style={{ width: '100%', padding: '11px 44px 11px 14px', fontSize: 14, boxSizing: 'border-box', borderRadius: 10 }}
            />
            <button
              type="button"
              onClick={() => setShowPw(v => !v)}
              style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: '#94a3b8', padding: 4 }}
            >
              {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {error && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10, color: '#b91c1c', fontSize: 13, fontWeight: 600 }}>
              <AlertTriangle size={14} /> {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, marginTop: 24 }}>
            <button type="button" onClick={onCancel} className="btn btn-outline" style={{ flex: 1 }} disabled={loading}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !pw}
              style={{
                flex: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                padding: '11px 20px', borderRadius: 10, border: 'none', color: '#fff', fontWeight: 700, fontSize: 14,
                background: loading ? '#94a3b8' : '#1a3a5c',
                cursor: loading || !pw ? 'not-allowed' : 'pointer',
                opacity: !pw ? 0.7 : 1,
                transition: 'opacity 0.15s',
              }}
            >
              {loading && <Loader2 size={16} className="login-spinner" />}
              {loading ? 'Verifying…' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

function getCutoffDate(yr, monthIndex, cutoffType) {
  const day = cutoffType === 1 ? 15 : new Date(yr, monthIndex + 1, 0).getDate();
  return new Date(yr, monthIndex, day);
}

function isBeforeStart(empStartStr, yr, monthIndex, cutoffType) {
  if (!empStartStr) return false;
  const startD = new Date(empStartStr);
  const cutoffD = getCutoffDate(yr, monthIndex, cutoffType);
  return startD > cutoffD;
}

function isAfterEnd(empEndStr, yr, monthIndex, cutoffType) {
  if (!empEndStr) return false;
  const endD = new Date(empEndStr);
  const cutoffStart = cutoffType === 1 ? new Date(yr, monthIndex, 1) : new Date(yr, monthIndex, 16);
  return endD < cutoffStart;
}

// '15' for the first cutoff, otherwise the real last day of the month (28–31).
function cutoffLabel(yr, monthIndex, cutoffType) {
  return cutoffType === 1 ? '15' : String(new Date(yr, monthIndex + 1, 0).getDate());
}

function getFormattedDate() {
  const d = new Date();
  return `${d.getMonth() + 1}-${String(d.getDate()).padStart(2, '0')}-${d.getFullYear()}`;
}

function PartialInput({ initialValue, dateStr, onSave }) {
  const [val, setVal] = useState(String(initialValue));
  const [hovered, setHovered] = useState(false);
  const onSaveRef = useRef(onSave);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  useEffect(() => {
    if (String(initialValue) !== '0') {
      setVal(String(initialValue));
    }
  }, [initialValue]);

  useEffect(() => {
    if ((val === '' || Number(val) === 0) && !hovered) {
      const timer = setTimeout(() => {
        onSaveRef.current(0);
      }, 5000);
      return () => clearTimeout(timer);
    }
  }, [val, hovered]);

  const handleChange = (e) => {
    const v = e.target.value;
    setVal(v);
    if (v !== '' && Number(v) !== 0) {
      onSaveRef.current(Number(v));
    }
  };

  return (
    <div
      className="ft-partial"
      onClick={e => e.stopPropagation()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <span>₱</span>
      <input type="number" min="0" max="20" value={val} onChange={handleChange} aria-label="Partial amount" />
      {dateStr && <div className="ft-partial-date">{dateStr}</div>}
    </div>
  );
}

export default function FundTracker({ isOnline }) {
  const { canEditFunds, authFetch } = useAuth();
  const { isSyncing } = useSync();
  const queryClient = useQueryClient();

  // Reuse the shared employees cache — instant if Employees tab was visited first
  const { data: employees = [], isLoading: loadingEmployees } = useQuery({
    queryKey: ['employees', { isOnline }],
    networkMode: 'always', // the saved copy must load offline too
    queryFn: async () => {
      const localData = await getAllEmployees();
      if (!isOnline) return localData;
      const fresh = fetchEmployees()
        .then(list => seedEmployees(list))
        .then(() => getAllEmployees());
      // Nothing cached yet (first visit on this device): wait for the server,
      // otherwise the sheet stayed on "Loading" until the page was reopened.
      if (!localData.length) return fresh.catch(() => localData);
      fresh
        .then(list => queryClient.setQueryData(['employees', { isOnline }], list))
        .catch(() => { });
      return localData;
    },
    staleTime: 1000 * 60 * 5,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());

  // Fetch payments — reads localStorage immediately, syncs from API in background
  const { data: payments = {}, isLoading: loadingPayments, refetch: refetchPayments } = useQuery({
    queryKey: ['fund-payments', year, { isOnline }],
    networkMode: 'always', // the saved copy must load offline too
    queryFn: async () => {
      // 1. Show local data immediately
      const saved = localStorage.getItem(`fundPayments-${year}`);
      const localData = saved ? JSON.parse(saved) : {};

      // 2. Sync from server in background
      if (isOnline) {
        const fresh = authFetch(`${API_BASE}/fund-payments/?year=${year}`)
          .then(res => res.ok ? res.json() : Promise.reject())
          .then(data => {
            const map = {};
            data.forEach(p => {
              const key = `${p.employee}-${p.year}-${p.month}-${p.cutoff}`;
              map[key] = { amount: parseFloat(p.amount), date: p.modified_at ? p.modified_at.slice(0, 10) : '' };
            });
            localStorage.setItem(`fundPayments-${year}`, JSON.stringify(map));
            return map;
          });
        // Nothing saved for this year yet: wait, so the sheet does not flash everyone as unpaid.
        if (!saved) return fresh.catch(() => localData);
        // Set the result directly: invalidating here would re-run this query forever
        fresh.then(map => queryClient.setQueryData(['fund-payments', year, { isOnline }], map)).catch(() => { });
      }

      return localData;
    },
    staleTime: 1000 * 60 * 2, // payments are more time-sensitive — 2 min
  });

  const [pendingPayment, setPendingPayment] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editUnlocked, setEditUnlocked] = useState(false); // true after password verified
  const [initialEditState, setInitialEditState] = useState(null);
  const [baselineFetching, setBaselineFetching] = useState(false); // true while syncing before edit mode
  // pwGate: null | 'enter' | 'exit'
  const [pwGate, setPwGate] = useState(null);
  const [isNameCollapsed, setIsNameCollapsed] = useState(false);
  const [viewFilter, setViewFilter] = useState('active'); // 'active' | 'archived' | 'all'
  const [saving, setSaving] = useState(false);
  const [syncStatus, setSyncStatus] = useState({ last_synced_at: null, spreadsheet_id: null });
  const [syncReady, setSyncReady] = useState(!isOnline);
  const [syncing, setSyncing] = useState(false);
  const [totalBudget, setTotalBudget] = useState('0.00');
  const [budgetReady, setBudgetReady] = useState(!isOnline);
  const loadingSheet = loadingEmployees || loadingPayments;
  const [toastMessage, setToastMessage] = useState(null);

  const fetchTotalBudget = useCallback(async () => {
    if (!isOnline) return;
    try {
      const res = await authFetch(`${API_BASE}/treasury/summary/`);
      if (res.ok) {
        const data = await res.json();
        setTotalBudget(data.total_budget);
      }
    } catch (_) { }
    setBudgetReady(true);
  }, [isOnline, authFetch]);

  const fetchSyncStatus = useCallback(async () => {
    if (!isOnline) return;
    try {
      const res = await authFetch(`${API_BASE}/sheets-sync-status/`);
      if (res.ok) setSyncStatus(await res.json());
    } catch (_) { }
    setSyncReady(true);
  }, [isOnline, authFetch]);

  async function triggerSyncNow() {
    if (!isOnline || syncing) return;
    setSyncing(true);
    try {
      const res = await authFetch(`${API_BASE}/sheets-sync-now/`, { method: 'POST' });
      if (res.ok) {
        const data = await res.json();
        setSyncStatus(prev => ({ ...prev, last_synced_at: data.last_synced_at, spreadsheet_id: data.spreadsheet_id }));
      }
    } catch (e) {
      console.warn('Sync Now failed:', e);
    } finally {
      setSyncing(false);
    }
  }

  function formatLastSynced(isoStr) {
    if (!isoStr) return 'Never synced';
    const diff = Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000);
    if (diff < 60) return 'Just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return new Date(isoStr).toLocaleDateString();
  }

  const prevSyncing = useRef(isSyncing);
  useEffect(() => {
    if (prevSyncing.current && !isSyncing) {
      queryClient.invalidateQueries({ queryKey: ['fund-payments', year] });
    }
    prevSyncing.current = isSyncing;
  }, [isSyncing]);

  useEffect(() => { fetchSyncStatus(); }, [fetchSyncStatus]);
  useEffect(() => { fetchTotalBudget(); }, [fetchTotalBudget]);

  // Per-cell promise chain so rapid edits to the same cell (e.g. typing "15" in a
  // partial input fires saves for "1" then "15") reach the server in order.
  // Without this, the requests could land out of order and the server would
  // keep the stale value.
  const saveChainRef = useRef({});

  function queueOfflineSave(emp, year_, month, cutoff, amount) {
    return addToSyncQueue({
      action: 'UPSERT_FUND_PAYMENT',
      payload: { employee_id: emp.id, year: year_, month, cutoff, amount },
    }).catch(err => console.warn('Could not queue offline fund edit', err));
  }

  function savePayment(emp, monthIndex, cutoff, amount, isUndo = false) {
    const key = `${emp.id}-${year}-${monthIndex + 1}-${cutoff}`;
    const dateStr = getFormattedDate();
    const newVal = { amount, date: dateStr };
    const queryKey = ['fund-payments', year, { isOnline }];
    const saveYear = year;
    const month = monthIndex + 1;

    const prevValObj = payments[key];
    const prevAmount = prevValObj?.amount ?? 0;

    const undoToast = (msg) => ({
      type: 'success',
      message: msg,
      onUndo: () => {
        savePayment(emp, monthIndex, cutoff, prevAmount, true);
        setToastMessage({ type: 'success', message: 'Action undone.', onUndo: null });
      }
    });

    // Optimistic update: instantly update the React Query cache so the UI reflects
    // the change immediately without waiting for a network round-trip.
    queryClient.setQueryData(queryKey, prev => {
      const next = { ...(prev || {}), [key]: newVal };
      localStorage.setItem(`fundPayments-${saveYear}`, JSON.stringify(next));
      return next;
    });

    if (!isOnline || !emp.id) {
      // Previously offline edits only lived in localStorage and were silently
      // overwritten by the next server fetch. Queue them so useSync pushes
      // them to /api/sync/ when the connection returns.
      if (emp.id) queueOfflineSave(emp, saveYear, month, cutoff, amount);
      if (!isUndo) setToastMessage(undoToast(`Updated payment for ${emp.name} (saved offline, will sync)`));
      return Promise.resolve();
    }

    const doSave = async () => {
      setSaving(true);
      try {
        const res = await authFetch(`${API_BASE}/fund-payments/upsert/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ employee_id: emp.id, year: saveYear, month, cutoff, amount }),
        });
        if (!res.ok) {
          // Server rejected the change (403 / 400 / 404 / 500). Previously this
          // still showed "Updated payment" while the server kept the old value.
          const errData = await res.json().catch(() => ({}));
          queryClient.setQueryData(queryKey, prev => {
            const next = { ...(prev || {}) };
            if (prevValObj) next[key] = prevValObj; else delete next[key];
            localStorage.setItem(`fundPayments-${saveYear}`, JSON.stringify(next));
            return next;
          });
          setToastMessage({
            type: 'error',
            message: errData.error || errData.detail || `Failed to save payment for ${emp.name} (HTTP ${res.status}).`,
            onUndo: null,
          });
          return;
        }
        if (!isUndo) setToastMessage(undoToast(`Updated payment for ${emp.name}`));
      } catch (e) {
        // Network failure — keep the optimistic value and queue it for sync.
        console.warn('Fund save failed, queued for sync.', e);
        await queueOfflineSave(emp, saveYear, month, cutoff, amount);
        if (!isUndo) {
          setToastMessage({ type: 'warning', message: 'Network error — saved locally, will sync when online.', onUndo: null });
        }
      } finally {
        setSaving(false);
      }
    };

    const chain = (saveChainRef.current[key] || Promise.resolve()).then(doSave, doSave);
    saveChainRef.current[key] = chain;
    chain.finally(() => {
      if (saveChainRef.current[key] === chain) delete saveChainRef.current[key];
    });
    return chain;
  }

  function togglePayment(emp, monthIndex, cutoff) {
    if (!isEditing || !canEditFunds) return;
    const key = `${emp.id}-${year}-${monthIndex + 1}-${cutoff}`;
    const current = payments[key]?.amount ?? 0;
    let next;
    if (current === 0) next = 20;
    else if (current >= 20) next = 10;
    else next = 0;

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthName = monthNames[monthIndex];
    const cutoffName = cutoffLabel(year, monthIndex, cutoff);

    let statusName = 'Unpaid';
    if (next === 20) statusName = 'Paid (₱20)';
    if (next === 10) statusName = 'Partial (₱10)';

    setPendingPayment({
      emp, monthIndex, cutoff, amount: next,
      message: `Change ${emp.name}'s payment for ${monthName} ${cutoffName} to ${statusName}?`
    });
  }

  function updatePartial(emp, monthIndex, cutoff, amount) {
    savePayment(emp, monthIndex, cutoff, Number(amount));
  }

  function toggleEditMode() {
    if (!canEditFunds) return;
    if (!isEditing) {
      // Must verify password to ENTER edit mode
      setPwGate('enter');
    } else {
      // Must verify password to EXIT edit mode
      setPwGate('exit');
    }
  }

  async function onPasswordVerifiedEnter() {
    setPwGate(null);
    // ── Baseline sync ────────────────────────────────────────────────────────
    // We MUST fetch a fresh snapshot from the server BEFORE capturing the
    // initial state.  Without this, the background API sync that runs on page
    // load can update `payments` AFTER the baseline is captured, causing
    // finalizeEditMode() to mistake those server-side changes for user edits
    // and create spurious FUND_EDIT_ADD transactions (the "adding too much" bug).
    let baseline = { ...payments };
    if (isOnline) {
      setBaselineFetching(true);
      try {
        const res = await authFetch(`${API_BASE}/fund-payments/?year=${year}`);
        if (res.ok) {
          const data = await res.json();
          const map = {};
          data.forEach(p => {
            const key = `${p.employee}-${p.year}-${p.month}-${p.cutoff}`;
            map[key] = { amount: parseFloat(p.amount), date: p.modified_at ? p.modified_at.slice(0, 10) : '' };
          });
          localStorage.setItem(`fundPayments-${year}`, JSON.stringify(map));
          queryClient.setQueryData(['fund-payments', year, { isOnline }], map);
          baseline = map;
        }
      } catch (e) {
        // Network error — fall back to whatever is currently in the local cache.
        // No phantom edits can occur because we simply use the existing `payments`
        // object (which is what finalizeEditMode() will also read from).
        console.warn('Could not sync before entering edit mode, using local cache.', e);
      } finally {
        setBaselineFetching(false);
      }
    }
    setIsEditing(true);
    setEditUnlocked(true);
    setInitialEditState(baseline);
  }

  function onPasswordVerifiedExit() {
    setPwGate(null);
    finalizeEditMode();
  }

  async function finalizeEditMode() {
    setIsEditing(false);
    setEditUnlocked(false);
    setPwGate(null);

    if (!initialEditState) return;

    // Make sure every cell save from this session has reached the server before
    // we log the edit, so the ledger's balance snapshot includes them.
    await Promise.allSettled(Object.values(saveChainRef.current));

    let netChange = 0;
    let totalAbsolute = 0;
    const additions = [];
    const subtractions = [];
    const employeeChanges = [];

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    for (const [key, currentValObj] of Object.entries(payments)) {
      const initialValObj = initialEditState[key];
      const initialAmount = initialValObj ? Number(initialValObj.amount) : 0;
      const currentAmount = currentValObj ? Number(currentValObj.amount) : 0;

      const diff = currentAmount - initialAmount;
      if (Math.abs(diff) < 0.01) continue;

      netChange += diff;
      totalAbsolute += Math.abs(diff);

      const parts = key.split('-');
      if (parts.length >= 4) {
        const empId = parts[0];
        const emp = employees.find(e => String(e.id) === String(empId));
        const empName = emp ? emp.name : 'Unknown Employee';
        const month = Number(parts[2]);
        const cutoff = cutoffLabel(Number(parts[1]), month - 1, Number(parts[3]));
        const monthName = monthNames[month - 1] || month;
        const sign = diff > 0 ? '+' : '-';
        const line = `    \u2022 ${empName} (${monthName} ${cutoff}): ${sign}PHP ${Math.abs(diff).toFixed(2)}`;
        if (diff > 0) additions.push(line);
        else subtractions.push(line);

        employeeChanges.push({
          emp_id: empId,
          diff: diff,
          month_name: monthName,
          cutoff: cutoff
        });
      }
    }

    if (totalAbsolute < 0.01) {
      setInitialEditState(null);
      return;
    }

    const transactionType = netChange >= 0 ? 'FUND_EDIT_ADD' : 'FUND_EDIT_SUB';
    const netSign = netChange >= 0 ? '+' : '-';

    let descLines = [];
    descLines.push(`Total Collected: ${netSign}PHP ${Math.abs(netChange).toFixed(2)} (net)  |  PHP ${totalAbsolute.toFixed(2)} total moved`);
    descLines.push('');
    if (additions.length > 0) {
      descLines.push('Added:');
      descLines.push(...additions);
    }
    if (subtractions.length > 0) {
      if (additions.length > 0) descLines.push('');
      descLines.push('Retracted:');
      descLines.push(...subtractions);
    }

    try {
      const res = await authFetch(`${API_BASE}/treasury/transactions/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_type: transactionType,
          amount: Math.abs(netChange).toFixed(2),
          description: descLines.join('\n'),
          employee_changes: employeeChanges
        })
      });
      if (res.ok) {
        fetchTotalBudget();
        setToastMessage({
          type: 'success',
          message: `Fund edit logged: ${netSign}PHP ${Math.abs(netChange).toFixed(2)} net (PHP ${totalAbsolute.toFixed(2)} total)`,
          onUndo: null
        });
      } else {
        const errData = await res.json().catch(() => ({}));
        setToastMessage({ type: 'error', message: errData?.detail || 'Failed to log fund edits.', onUndo: null });
      }
    } catch (e) {
      console.warn('Failed to log fund edits', e);
      setToastMessage({ type: 'error', message: 'Network error \u2014 fund edit not logged.', onUndo: null });
    }

    setInitialEditState(null);
  }

  function getCellStatus(emp, monthIndex, cutoffType) {
    if (isAfterEnd(emp.end_date, year, monthIndex, cutoffType)) return 'resigned';
    if (isBeforeStart(emp.start, year, monthIndex, cutoffType)) return 'grey';
    const key = `${emp.id}-${year}-${monthIndex + 1}-${cutoffType}`;
    const obj = payments[key];
    const val = obj ? obj.amount : 0;
    if (val >= 20) return 'paid';
    if (val > 0) return 'incomplete';
    const cutoffDate = getCutoffDate(year, monthIndex, cutoffType);

    // Add 15 days of grace period so a cutoff isn't instantly red the day after it ends
    const graceDate = new Date(cutoffDate);
    graceDate.setDate(graceDate.getDate() + 15);

    const now = new Date(); now.setHours(0, 0, 0, 0);
    if (graceDate > now) return 'future';
    return 'unpaid';
  }

  function getEmployeeTotals(emp) {
    let totalPaid = 0, totalUnpaid = 0;
    const now = new Date(); now.setHours(0, 0, 0, 0);
    for (let m = 0; m < 12; m++) {
      for (const c of [1, 16]) {
        const s = getCellStatus(emp, m, c);
        if (s === 'grey' || s === 'resigned' || s === 'future') continue;
        const key = `${emp.id}-${year}-${m + 1}-${c}`;
        const val = payments[key]?.amount ?? 0;
        totalPaid += val;
        totalUnpaid += Math.max(0, 20 - val);
      }
    }
    return { totalPaid, totalUnpaid };
  }

  const visibleEmployees = employees.filter(emp => {
    const matchFilter =
      viewFilter === 'all' ||
      (viewFilter === 'active' && emp.is_active !== false) ||
      (viewFilter === 'archived' && emp.is_active === false);
    const matchSearch = emp.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchFilter && matchSearch;
  });

  const grandTotalPaid = visibleEmployees.reduce((sum, emp) => sum + getEmployeeTotals(emp).totalPaid, 0);

  // ── Spreadsheet view ───────────────────────────────────────────────────────
  // Columns: 0 = name (A), 1 = Paid (B), 2 = Unpaid (C), 3..26 = cutoffs (D..AA).
  const CUTOFF_COLS = [];
  for (let m = 0; m < 12; m++) for (const c of [1, 16]) CUTOFF_COLS.push({ m, c });
  const COL_COUNT = 3 + CUTOFF_COLS.length;
  const colLetter = (i) => { let s = '', n = i + 1; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  const SHORT = MONTH_NAMES.map(m => m.slice(0, 3));
  const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const isLocked = (s) => s === 'grey' || s === 'resigned' || s === 'future';

  const [sel, setSel] = useState({ r: 0, c: 3 });
  const gridRef = useRef(null);
  const rowCount = visibleEmployees.length;
  const totalsRow = rowCount; // the SUM row sits after the last SA

  const empTotals = visibleEmployees.map(getEmployeeTotals);
  const colSums = CUTOFF_COLS.map(({ m, c }) =>
    visibleEmployees.reduce((s, emp) => s + (payments[`${emp.id}-${year}-${m + 1}-${c}`]?.amount ?? 0), 0));
  const sumPaid = empTotals.reduce((s, t) => s + t.totalPaid, 0);
  const sumUnpaid = empTotals.reduce((s, t) => s + t.totalUnpaid, 0);

  // Keep the selection inside the sheet when the row count changes (search / tab).
  useEffect(() => {
    setSel(s => ({ r: Math.min(s.r, Math.max(rowCount, 0)), c: s.c }));
  }, [rowCount]);

  useEffect(() => {
    const el = gridRef.current?.querySelector(`[data-cell="${sel.r}-${sel.c}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [sel]);

  function activateCell(r, c) {
    if (r >= rowCount || c < 3) return;
    const { m, c: cut } = CUTOFF_COLS[c - 3];
    const emp = visibleEmployees[r];
    const st = getCellStatus(emp, m, cut);
    if (!isLocked(st)) togglePayment(emp, m, cut);
  }

  function onGridKey(e) {
    if (e.target.tagName === 'INPUT') return;
    const moves = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, e.shiftKey ? -1 : 1] };
    if (moves[e.key]) {
      e.preventDefault();
      const [dr, dc] = moves[e.key];
      setSel(s => ({ r: Math.min(Math.max(s.r + dr, 0), rowCount), c: Math.min(Math.max(s.c + dc, 0), COL_COUNT - 1) }));
    } else if (e.key === 'Home') { e.preventDefault(); setSel(s => ({ ...s, c: 0 })); }
    else if (e.key === 'End') { e.preventDefault(); setSel(s => ({ ...s, c: COL_COUNT - 1 })); }
    else if ((e.key === 'Enter' || e.key === ' ') && isEditing) { e.preventDefault(); activateCell(sel.r, sel.c); }
  }

  // What the formula bar shows for the selected cell
  function describeCell(r, c) {
    const ref = `${colLetter(c)}${r + 1}`;
    if (r >= rowCount) {
      if (c === 0) return { ref, label: 'Totals', value: `${rowCount} SA${rowCount === 1 ? '' : 's'} on this sheet` };
      const letter = colLetter(c);
      const val = c === 1 ? sumPaid : c === 2 ? sumUnpaid : colSums[c - 3];
      return { ref, label: `=SUM(${letter}1:${letter}${Math.max(rowCount, 1)})`, value: peso(val) };
    }
    const emp = visibleEmployees[r];
    if (!emp) return { ref, label: '', value: '' };
    if (c === 0) return { ref, label: emp.name, value: emp.is_active === false ? `Archived${emp.end_date ? ` · left ${emp.end_date}` : ''}` : (emp.office || '') };
    if (c === 1) return { ref, label: `${emp.name} · total paid ${year}`, value: peso(empTotals[r].totalPaid) };
    if (c === 2) return { ref, label: `${emp.name} · still due ${year}`, value: peso(empTotals[r].totalUnpaid) };
    const { m, c: cut } = CUTOFF_COLS[c - 3];
    const st = getCellStatus(emp, m, cut);
    const obj = payments[`${emp.id}-${year}-${m + 1}-${cut}`];
    const period = `${SHORT[m]} ${cut === 1 ? '1–15' : `16–${cutoffLabel(year, m, 16)}`}`;
    const words = {
      paid: `Paid${obj?.date ? ` · recorded ${obj.date}` : ''}`,
      incomplete: `Partial${obj?.date ? ` · recorded ${obj.date}` : ''}`,
      unpaid: 'Unpaid',
      future: 'Not due yet',
      grey: 'Before start date',
      resigned: 'After end date',
    };
    return { ref, label: `${emp.name} · ${period}`, value: obj?.amount ? `${peso(obj.amount)} · ${words[st]}` : words[st] };
  }
  const cellInfo = describeCell(sel.r, sel.c);

  function renderCell(emp, status, m, cut) {
    const obj = payments[`${emp.id}-${year}-${m + 1}-${cut}`];
    const val = obj?.amount ?? 0;
    if (status === 'incomplete' && isEditing) {
      return <PartialInput initialValue={val} onSave={(n) => updatePartial(emp, m, cut, n)} />;
    }
    if (status === 'paid' || status === 'incomplete') return val.toLocaleString();
    if (status === 'unpaid') return '0';
    if (status === 'grey') return <span className="ft-na">n/a</span>;
    return '';
  }

  const statusText = baselineFetching ? 'Syncing before edit…'
    : saving ? 'Saving…'
      : isEditing ? 'Editing: click a cell or press Enter to cycle Unpaid → ₱20 → ₱10'
        : loadingSheet ? 'Loading the sheet…' : 'Ready';

  return (
    <div className="ft">
      {/* ── Title bar ── */}
      <header className="ft-titlebar">
        <div className="ft-title">
          <span className="ft-title-icon"><Wallet size={18} /></span>
          <div>
            <h1>Fund Tracker</h1>
            <p>₱20 per SA each cutoff</p>
          </div>
          <div className="ft-year" role="group" aria-label="Year">
            <button onClick={() => setYear(y => y - 1)} aria-label="Previous year"><ChevronLeft size={15} /></button>
            <span>{year}</span>
            <button onClick={() => setYear(y => y + 1)} aria-label="Next year"><ChevronRight size={15} /></button>
          </div>
        </div>
        <dl className="ft-figures">
          <div><dt>Collected in {year}</dt><dd>{loadingSheet ? <Skel w={110} h={20} /> : <CountUp value={grandTotalPaid} format={peso} />}</dd></div>
          <div>
            <dt>Treasury balance <Info size={12} aria-label="All funds in the treasury, including deposits and disbursements" /></dt>
            <dd>{budgetReady || !isOnline ? <CountUp value={totalBudget} format={peso} /> : <Skel w={110} h={20} />}</dd>
          </div>
          <div className="ft-sync">
            <dt>{isOnline ? <><Cloud size={12} /> Google Sheets</> : <><CloudOff size={12} /> Offline</>}</dt>
            <dd>
              {syncReady || !isOnline ? formatLastSynced(syncStatus.last_synced_at) : <Skel w={84} h={16} />}
              {syncStatus.spreadsheet_id && isOnline && (
                <a href={`https://docs.google.com/spreadsheets/d/${syncStatus.spreadsheet_id}`} target="_blank" rel="noreferrer">Open sheet</a>
              )}
            </dd>
          </div>
        </dl>
      </header>

      {/* ── Ribbon ── */}
      <div className="ft-ribbon">
        <div className="ft-ribbon-group">
          {canEditFunds && (
            <>
              <button
                className={`ft-rbtn${isEditing ? ' is-on' : ''}`}
                onClick={toggleEditMode}
                disabled={baselineFetching}
                aria-pressed={isEditing}
              >
                {baselineFetching ? <Loader2 size={15} className="login-spinner" />
                  : isEditing ? <Check size={15} /> : <Edit3 size={15} />}
                {baselineFetching ? 'Syncing…' : isEditing ? 'Done editing' : 'Edit mode'}
                <Lock size={12} className="ft-lock" />
              </button>
              <TreasuryActions canEditFunds={canEditFunds} editUnlocked={editUnlocked} onComplete={fetchTotalBudget} />
            </>
          )}
          <FundLogsButton />
          {canEditFunds && (
            <button className="ft-rbtn" onClick={triggerSyncNow} disabled={!isOnline || syncing}>
              <RefreshCw size={15} className={syncing ? 'login-spinner' : ''} />
              {syncing ? 'Syncing…' : 'Sync now'}
            </button>
          )}
        </div>
        <div className="ft-ribbon-group ft-ribbon-right">
          <div className="ft-search">
            <Search size={14} />
            <input type="text" placeholder="Find an SA" value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)} aria-label="Find an SA" />
          </div>
          <div className="ft-legend" aria-label="Legend">
            <span><i className="ft-sw ft-paid" />Paid</span>
            <span><i className="ft-sw ft-incomplete" />Partial</span>
            <span><i className="ft-sw ft-unpaid" />Unpaid</span>
            <span><i className="ft-sw ft-grey" />Not started</span>
            <span><i className="ft-sw ft-resigned" />Left</span>
          </div>
        </div>
      </div>

      {!isOnline && (
        <div className="ft-offline"><AlertTriangle size={14} /> You're offline. Edits are saved on this device and sync when you reconnect.</div>
      )}

      {/* Password gates */}
      {pwGate === 'enter' && (
        <PasswordGateModal
          title="Enable Edit Mode"
          subtitle="You are about to make changes to fund records."
          warningText="This will allow you to modify payment data. A full log of all edits will be recorded. Proceed with caution."
          onVerified={onPasswordVerifiedEnter}
          onCancel={() => setPwGate(null)}
        />
      )}
      {pwGate === 'exit' && (
        <PasswordGateModal
          title="Confirm & Save Edits"
          subtitle="Re-enter your password to finalize and log all edits."
          warningText="All changes made during this session will be permanently logged. Please ensure all payments are correctly recorded before confirming."
          onVerified={onPasswordVerifiedExit}
          onCancel={() => setPwGate(null)}
        />
      )}

      {/* ── Formula bar ── */}
      <div className="ft-formula" aria-live="polite">
        <span className="ft-namebox">{cellInfo.ref}</span>
        <span className="ft-fx">fx</span>
        <span className="ft-fval"><span className="ft-flabel">{cellInfo.label}</span>{cellInfo.value && <strong>{cellInfo.value}</strong>}</span>
      </div>

      {/* ── Sheet ── */}
      <div
        ref={gridRef}
        className={`ft-sheet${isEditing ? ' is-editing' : ''}${isNameCollapsed ? ' is-collapsed' : ''}`}
        tabIndex={0}
        onKeyDown={onGridKey}
        role="grid"
        aria-label={`Fund payments ${year}`}
        aria-rowcount={rowCount + 4}
      >
        <table>
          <thead>
            <tr className="ft-letters">
              <th className="ft-corner" />
              {Array.from({ length: COL_COUNT }, (_, i) => (
                <th key={i} className={`${i === 0 ? 'ft-col-name' : ''}${sel.c === i ? ' is-sel' : ''}`}>{colLetter(i)}</th>
              ))}
            </tr>
            <tr className="ft-months">
              <th className="ft-corner" />
              <th className="ft-col-name" rowSpan={2}>
                <div className="ft-namehead">
                  {!isNameCollapsed && <span>SA name</span>}
                  <button onClick={() => setIsNameCollapsed(v => !v)} aria-label={isNameCollapsed ? 'Widen name column' : 'Narrow name column'}>
                    {isNameCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
                  </button>
                </div>
              </th>
              <th rowSpan={2} className="ft-sumhead">Paid</th>
              <th rowSpan={2} className="ft-sumhead">Unpaid</th>
              {MONTH_NAMES.map((m, i) => <th key={m} colSpan={2} className="ft-month">{m}</th>)}
            </tr>
            <tr className="ft-cutoffs">
              <th className="ft-corner" />
              {CUTOFF_COLS.map(({ m, c }) => (
                <th key={`${m}-${c}`} className={c === 1 ? 'ft-c1' : ''}>{c === 1 ? '1–15' : `16–${cutoffLabel(year, m, 16)}`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loadingSheet ? (
              Array.from({ length: 16 }, (_, i) => (
                <tr key={`skel-${i}`} aria-hidden="true">
                  <td className="ft-rownum">{i + 1}</td>
                  <td className="ft-col-name"><Skel w={`${55 + (i * 17) % 40}%`} h={12} /></td>
                  {Array.from({ length: COL_COUNT - 1 }, (_c, c) => <td key={c}><Skel h={12} r={4} /></td>)}
                </tr>
              ))
            ) : rowCount === 0 ? (
              <tr><td className="ft-rownum" /><td colSpan={COL_COUNT} className="ft-empty">
                <Search size={22} /> {searchQuery ? `No SA matches “${searchQuery}”.` : 'No SAs on this sheet.'}
              </td></tr>
            ) : visibleEmployees.map((emp, r) => {
              const isArchived = emp.is_active === false;
              const { totalPaid, totalUnpaid } = empTotals[r];
              const selCls = (c) => (sel.r === r && sel.c === c ? ' is-sel' : '');
              return (
                <tr key={emp.id} className={`${isArchived ? 'is-archived' : ''}${sel.r === r ? ' is-selrow' : ''}`}>
                  <td className="ft-rownum">{r + 1}</td>
                  <td className={`ft-col-name${selCls(0)}`} data-cell={`${r}-0`} onClick={() => setSel({ r, c: 0 })} title={emp.name}>
                    <span className="ft-name">{emp.name}</span>
                    {!isNameCollapsed && isArchived && <span className="ft-tag">Archived</span>}
                  </td>
                  <td className={`ft-num ft-total-paid${selCls(1)}`} data-cell={`${r}-1`} onClick={() => setSel({ r, c: 1 })}>{totalPaid.toLocaleString()}</td>
                  <td className={`ft-num ${totalUnpaid > 0 ? 'ft-total-due' : 'ft-total-clear'}${selCls(2)}`} data-cell={`${r}-2`} onClick={() => setSel({ r, c: 2 })}>{totalUnpaid.toLocaleString()}</td>
                  {CUTOFF_COLS.map(({ m, c: cut }, i) => {
                    const col = i + 3;
                    const st = getCellStatus(emp, m, cut);
                    return (
                      <td key={col}
                        data-cell={`${r}-${col}`}
                        className={`ft-num ft-cell ft-${st}${cut === 1 ? ' ft-c1' : ''}${!isLocked(st) && isEditing ? ' is-clickable' : ''}${selCls(col)}`}
                        onClick={() => { setSel({ r, c: col }); if (isEditing && !isLocked(st)) togglePayment(emp, m, cut); }}
                      >
                        {renderCell(emp, st, m, cut)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          {rowCount > 0 && (
            <tfoot>
              <tr>
                <td className="ft-rownum">Σ</td>
                <td className={`ft-col-name${sel.r === totalsRow && sel.c === 0 ? ' is-sel' : ''}`} data-cell={`${totalsRow}-0`} onClick={() => setSel({ r: totalsRow, c: 0 })}>Total</td>
                <td className={`ft-num${sel.r === totalsRow && sel.c === 1 ? ' is-sel' : ''}`} data-cell={`${totalsRow}-1`} onClick={() => setSel({ r: totalsRow, c: 1 })}>{sumPaid.toLocaleString()}</td>
                <td className={`ft-num${sel.r === totalsRow && sel.c === 2 ? ' is-sel' : ''}`} data-cell={`${totalsRow}-2`} onClick={() => setSel({ r: totalsRow, c: 2 })}>{sumUnpaid.toLocaleString()}</td>
                {colSums.map((v, i) => (
                  <td key={i} data-cell={`${totalsRow}-${i + 3}`}
                    className={`ft-num${CUTOFF_COLS[i].c === 1 ? ' ft-c1' : ''}${sel.r === totalsRow && sel.c === i + 3 ? ' is-sel' : ''}`}
                    onClick={() => setSel({ r: totalsRow, c: i + 3 })}>{v ? v.toLocaleString() : ''}</td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {/* ── Sheet tabs + status bar ── */}
      <div className="ft-footer">
        <div className="ft-tabs" role="tablist" aria-label="Which SAs to show">
          {[['active', 'Active SAs'], ['archived', 'Archived'], ['all', 'All SAs']].map(([v, l]) => (
            <button key={v} role="tab" aria-selected={viewFilter === v} className={viewFilter === v ? 'is-on' : ''} onClick={() => setViewFilter(v)}>{l}</button>
          ))}
        </div>
        <div className={`ft-status${isEditing ? ' is-editing' : ''}`}>
          <span className="ft-status-mode">{(saving || baselineFetching) && <RefreshCw size={12} className="login-spinner" />}{statusText}</span>
          <span className="ft-status-stats">{!loadingSheet && <>{rowCount} SA{rowCount === 1 ? '' : 's'} · Paid {peso(sumPaid)} · Due {peso(sumUnpaid)}</>}</span>
        </div>
      </div>

      <ConfirmModal
        isOpen={!!pendingPayment}
        title="Confirm Payment Change"
        message={pendingPayment?.message}
        onConfirm={() => {
          savePayment(pendingPayment.emp, pendingPayment.monthIndex, pendingPayment.cutoff, pendingPayment.amount);
          setPendingPayment(null);
        }}
        onCancel={() => setPendingPayment(null)}
      />

      {toastMessage && (
        <Toast
          type={toastMessage.type}
          message={toastMessage.message}
          onUndo={toastMessage.onUndo}
          onClose={() => setToastMessage(null)}
        />
      )}
    </div>
  );
}
