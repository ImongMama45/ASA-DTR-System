import { useEffect, useRef, useState } from 'react';
import { getSyncQueue, clearSyncItem, seedEmployees, seedBatches } from '../db';

// Use VITE_API_URL from .env for production builds (Netlify).
// Falls back to '/api' which Vite's dev-server proxy rewrites to localhost:8000.
const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

// ── Auth token helper ──────────────────────────────────────────────────────────
function getAuthHeaders() {
  const token = localStorage.getItem('access_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ── Low-level helper ──────────────────────────────────────────────────────────
async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: { ...getAuthHeaders(), ...(opts.headers || {}) },
  });
  if (!res.ok) {
    // Keep the "HTTP 400" message other callers rely on, but attach the
    // server's explanation so forms can show it to the user.
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    try { err.data = await res.json(); } catch { err.data = null; }
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

// Turn a failed request into one readable sentence for a form.
export function describeApiError(err, fallback = 'Something went wrong. Please try again.') {
  const d = err?.data;
  if (!d) return err?.status ? `${fallback} (HTTP ${err.status})` : fallback;
  if (typeof d === 'string') return d;
  if (d.error) return d.error;
  if (d.detail) return d.detail;
  const entries = Object.entries(d);
  const parts = entries.map(([field, v]) => {
    const text = Array.isArray(v) ? v.join(' ') : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    // One problem reads fine on its own; label fields only when there are several.
    return field === 'non_field_errors' || entries.length === 1 ? text : `${field.replace(/_/g, ' ')}: ${text}`;
  });
  return parts.join(' ') || fallback;
}

// True when the request never reached the server (offline, DNS, CORS, timeout),
// as opposed to the server answering with an error.
export function isNetworkError(err) {
  return !err?.status;
}

// ── Read helpers ──────────────────────────────────────────────────────────────
let employeesInFlight = null;

export async function fetchEmployees() {
  if (employeesInFlight) return employeesInFlight;
  
  // The API pages its results (100 per page); follow `next` so archived
  // employees past the first page are not silently dropped.
  employeesInFlight = (async () => {
    let data = await apiFetch('/employees/');
    if (Array.isArray(data)) return data;
    const all = [...(data.results ?? [])];
    let page = 2;
    while (data.next && page < 50) {
      data = await apiFetch(`/employees/?page=${page}`);
      all.push(...(data.results ?? []));
      page += 1;
    }
    return all;
  })().finally(() => {
    employeesInFlight = null;
  });
  
  return employeesInFlight;
}

export async function fetchBatches() {
  const data = await apiFetch('/batches/');
  return Array.isArray(data) ? data : (data.results ?? []);
}

export async function fetchDashboardStats() {
  return apiFetch('/dashboard/');
}

export async function fetchDashboardAnalytics() {
  return apiFetch('/dashboard/analytics/');
}

export async function fetchOnlineUsers() {
  return apiFetch('/auth/online-users/');
}

export async function sendHeartbeat() {
  return apiFetch('/auth/heartbeat/', { method: 'POST' });
}

// ── DTR Endpoint helpers ──────────────────────────────────────────────────────

/**
 * Fetches the stored endpoint for a given period.
 * Returns the endpoint object or null if none exists for that period yet,
 * or if the request fails for any reason (non-fatal: carryover is skipped).
 */
export async function fetchDTREndpoint({ month, year, cutoff }) {
  try {
    const res = await fetch(
      `${API_BASE}/dtr/endpoint/?month=${month}&year=${year}&cutoff=${cutoff}`,
      { headers: getAuthHeaders() }
    );
    // 404 = no endpoint set yet; any other non-ok also treated as "not available"
    if (!res.ok) return null;
    return res.json();
  } catch (err) {
    // Network error — treat as "not available"
    console.warn('fetchDTREndpoint failed (non-fatal):', err.message);
    return null;
  }
}

/**
 * Creates or updates the endpoint date (and holiday list) for a given period.
 * endpoint_date must be a YYYY-MM-DD string.
 * holidays is an optional array of integer day numbers that were holidays
 * in this cutoff (e.g. [4, 12]). Defaults to [] if not provided.
 */
export async function setDTREndpoint({ month, year, cutoff, endpoint_date, holidays = [] }) {
  return apiFetch('/dtr/endpoint/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ month, year, cutoff, endpoint_date, holidays }),
  });
}

/**
 * Fetches attendance records for one employee within an explicit date range.
 * date_from / date_to are YYYY-MM-DD strings, inclusive on both ends.
 * Separate from fetchEmployeeAttendance to keep param shapes distinct.
 */
export async function fetchEmployeeAttendanceRange(employeeId, { date_from, date_to }) {
  return apiFetch(`/attendance/employee/${employeeId}/?date_from=${date_from}&date_to=${date_to}`);
}

export async function fetchTreasurySummary() {
  return apiFetch('/treasury/summary/');
}

// ── Attendance helpers ─────────────────────────────────────────────────────────
export async function scanAttendance(qrPayload, intent, location = '', clientScanId = null) {
  const res = await fetch(`${API_BASE}/attendance/scan/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    // client_scan_id makes the request idempotent: if the response is lost and
    // the scan is re-sent from the offline queue, the server won't duplicate it.
    body: JSON.stringify({ qr_payload: qrPayload, intent, location, client_scan_id: clientScanId }),
  });
  if (!res.ok) {
    let errData;
    try { errData = await res.json(); } catch { }
    if (errData) throw errData; // Throw the actual JSON so the caller can read `blocked`, `error`, etc.
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function checkScanStatus(qrPayload) {
  const res = await fetch(`${API_BASE}/attendance/scan-status/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ qr_payload: qrPayload }),
  });
  if (!res.ok) {
    let errData;
    try { errData = await res.json(); } catch { }
    if (errData) throw errData;
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function fetchLiveAttendance() {
  return apiFetch('/attendance/live/');
}

export async function fetchAttendanceAnomalies(reviewed = null) {
  const qs = reviewed !== null ? `?reviewed=${reviewed}` : '';
  return apiFetch(`/attendance/anomalies/${qs}`);
}

export async function dismissAnomaly(anomalyId) {
  return apiFetch(`/attendance/anomalies/${anomalyId}/review/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'dismiss' }),
  });
}

export async function fetchAttendanceLeaderboard() {
  return apiFetch('/attendance/leaderboard/');
}

export async function submitManualAttendance(formData) {
  // Uses FormData for file upload (proof_image)
  const token = localStorage.getItem('access_token');
  const res = await fetch(`${API_BASE}/attendance/manual/`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!res.ok) {
    let errData;
    try {
      errData = await res.json();
    } catch (e) {
      throw new Error(`HTTP ${res.status}`);
    }
    throw errData;
  }
  return res.json();
}

/** Batch Manual Entry pre-flight: what would each entry do? (read-only) */
export async function checkManualBatch(date, entries) {
  return apiFetch('/attendance/manual/check/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date, entries }),
  });
}

export async function fetchEmployeeAttendance(employeeId, params = {}) {
  const qs = new URLSearchParams(params).toString();
  return apiFetch(`/attendance/employee/${employeeId}/${qs ? '?' + qs : ''}`);
}

export async function fetchQRPayload(employeeId) {
  return apiFetch(`/attendance/generate-qr/${employeeId}/`);
}

export async function reissueQRPayload(employeeId) {
  return apiFetch(`/attendance/generate-qr/${employeeId}/`, { method: 'POST' });
}

// ── Employee write helpers ────────────────────────────────────────────────────
export async function createServerEmployee(emp) {
  return apiFetch('/employees/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: emp.name,
      duty: emp.duty,
      office: emp.office || null,
      start_date: emp.start || null,
      replaced_employee_id: emp.replacedEmployeeId || null,
      replaced_local_id: emp.replacedLocalId || null
    }),
  });
}

export async function updateServerEmployee(id, emp) {
  return apiFetch(`/employees/${id}/`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: emp.name, duty: emp.duty, office: emp.office || null, start_date: emp.start || null }),
  });
}

export async function restoreServerEmployee(id) {
  return apiFetch(`/employees/${id}/restore/`, { method: 'PATCH' });
}

// Archive (soft delete): hides the employee and disables their login.
export async function deleteServerEmployee(id) {
  return apiFetch(`/employees/${id}/`, { method: 'DELETE' });
}

// Permanent delete (SuperAdmin only, archived employees only).
export async function hardDeleteServerEmployee(id) {
  return apiFetch(`/employees/${id}/hard-delete/`, { method: 'DELETE' });
}

// ── Batch write helpers ───────────────────────────────────────────────────────
export async function createServerBatch(batch) {
  return apiFetch('/batches/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(batch),
  });
}

export async function updateServerBatch(id, batch) {
  return apiFetch(`/batches/${id}/`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(batch),
  });
}

// ── Sync hook ─────────────────────────────────────────────────────────────────
// Ping the server to check true reachability (not just navigator.onLine)
async function checkServerReachable() {
  try {
    // Use an unprotected endpoint (the root home view) for the liveness ping
    // so it doesn't fail just because the user isn't logged in yet.
    const res = await fetch(`${API_BASE.replace('/api', '')}/`, { method: 'GET', cache: 'no-store' });
    return res.ok || res.status === 401; // 401 means the server is up but needs auth — that's fine
  } catch {
    return false;
  }
}

export function useSync() {
  const [isOnline, setIsOnline] = useState(false); // start false until first ping confirms server is up
  const [isSyncing, setIsSyncing] = useState(false);
  const syncTimerRef = useRef(null);
  const pingTimerRef = useRef(null);

  // Ping the server and update isOnline state
  const pingServer = useRef(async () => {
    const reachable = await checkServerReachable();
    setIsOnline(reachable);
    return reachable;
  });

  useEffect(() => {
    // Initial ping
    pingServer.current();

    // Poll every 30 seconds
    pingTimerRef.current = setInterval(() => pingServer.current(), 30_000);

    // Also re-ping whenever the browser goes online/offline
    const onOnline = async () => {
      const reachable = await pingServer.current();
      if (reachable) triggerSync();
    };
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      clearInterval(pingTimerRef.current);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  async function triggerSync() {
    if (!navigator.onLine) return;
    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(runSync, 2000);
  }

  async function runSync() {
    setIsSyncing(true);
    try {
      const queue = await getSyncQueue();
      for (const item of queue) {
        try {
          const res = await fetch(`${API_BASE}/sync/`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...getAuthHeaders(),
            },
            body: JSON.stringify(item),
          });
          // Server/auth trouble (5xx, 401): keep the item and try again later.
          // Other answers (done, or rejected for good) leave the queue.
          if (res.status >= 500 || res.status === 401) continue;
          await clearSyncItem(item.id);
        } catch (e) {
          // Backend unavailable – keep in queue
        }
      }
      // After draining the queue, re-seed local DB from server
      if (navigator.onLine) {
        // Independent: a role without DTR access gets 403 on batches, which
        // must not stop the employee list from refreshing.
        const [emps, bats] = await Promise.allSettled([fetchEmployees(), fetchBatches()]);
        if (emps.status === 'fulfilled') { try { await seedEmployees(emps.value); } catch { /* not critical */ } }
        if (bats.status === 'fulfilled') { try { await seedBatches(bats.value); } catch { /* not critical */ } }
      }
    } finally {
      setIsSyncing(false);
    }
  }

  return { isOnline, isSyncing, triggerSync };
}