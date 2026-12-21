/**
 * Offline attendance scanning.
 *
 * Lets an officer keep scanning QR cards when the server can't be reached:
 *
 *  1. While online, the scanner caches a snapshot from /attendance/scanner-cache/
 *     (employee roster + today's records) in localStorage, plus the offset
 *     between this device's clock and the server clock.
 *  2. While offline, a scan is judged locally with the SAME rules the server
 *     applies in attendance_scan (no double IN, 4-hour minimum before OUT,
 *     AM/PM by hour, max 4 scans/day), using the cached records PLUS scans
 *     already queued on this device.
 *  3. The scan is queued with a unique client_scan_id and the (clock-corrected)
 *     scan time. When back online the queue is sent, oldest first, to
 *     /attendance/scan/ with `scanned_at`; the server re-validates everything
 *     at that time. client_scan_id makes resends idempotent (no duplicates).
 *  4. A queued scan is only sent while the SAME officer who made it is logged
 *     in, so the record is always attributed to the right person.
 *
 * Scans the server rejects (e.g. another device already logged that employee)
 * are kept as "rejected" with the reason, for the officer to review.
 */

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');

const CACHE_KEY = 'scanner_cache_v1';
const QUEUE_KEY = 'offline_scan_queue_v1';
export const OFFLINE_SCANS_CHANGED = 'offline-scans-changed';

const PHT_OFFSET_MS = 8 * 60 * 60 * 1000; // Asia/Manila is UTC+8, no DST
const MIN_DURATION_MS = 4 * 60 * 60 * 1000;

export const SCAN_LABELS = {
  AM_ARRIVAL: 'AM — Logged In',
  AM_DEPARTURE: 'AM — Logged Out',
  PM_ARRIVAL: 'PM — Logged In',
  PM_DEPARTURE: 'PM — Logged Out',
};

// ── storage helpers ──────────────────────────────────────────────────────────
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeJSON(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function notifyChanged() {
  window.dispatchEvent(new Event(OFFLINE_SCANS_CHANGED));
}

export function newClientScanId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

// ── time helpers (always Asia/Manila, regardless of device timezone) ─────────
function phtParts(ms) {
  const d = new Date(ms + PHT_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}
function phtNoonMs(ms) {
  const { date } = phtParts(ms);
  return Date.parse(`${date}T12:00:00+08:00`);
}
function fmtPhtTime(ms) {
  const { hour, minute } = phtParts(ms);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// ── cache ────────────────────────────────────────────────────────────────────
export function getScannerCache() {
  return readJSON(CACHE_KEY, null);
}

/** Device time corrected by the last known server-clock offset. */
export function correctedNowMs() {
  const cache = getScannerCache();
  return Date.now() + (cache?.clockOffsetMs || 0);
}

/** Fetch a fresh snapshot from the server. Throws on failure (caller decides). */
export async function refreshScannerCache(authFetch) {
  const sentAt = Date.now();
  const res = await authFetch(`${API_BASE}/attendance/scanner-cache/`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const receivedAt = Date.now();
  const serverMs = Date.parse(data.server_time);
  // Assume the server stamped the time half-way through the round trip.
  const clockOffsetMs = Number.isFinite(serverMs) ? serverMs - (sentAt + receivedAt) / 2 : 0;
  const cache = {
    fetchedAt: receivedAt,
    date: data.date,
    clockOffsetMs,
    employees: data.employees || [],
    records: (data.records || []).map(r => ({
      id: r.id, employee: r.employee_id, scan_type: r.scan_type, ts: Date.parse(r.timestamp),
    })),
  };
  writeJSON(CACHE_KEY, cache);
  notifyChanged();
  return cache;
}

/** Record a scan the server just accepted, so local state stays current. */
export function rememberServerRecord(record) {
  if (!record || !record.employee) return;
  const cache = getScannerCache();
  if (!cache) return;
  const ts = Date.parse(record.timestamp);
  if (phtParts(ts).date !== cache.date) return;
  if (cache.records.some(r => r.id === record.id)) return;
  cache.records.push({ id: record.id, employee: record.employee, scan_type: record.scan_type, ts });
  writeJSON(CACHE_KEY, cache);
}

export function clearScannerCache() {
  localStorage.removeItem(CACHE_KEY);
}

// ── queue ────────────────────────────────────────────────────────────────────
export function getOfflineQueue() {
  return readJSON(QUEUE_KEY, []);
}
function saveQueue(queue) {
  writeJSON(QUEUE_KEY, queue);
  notifyChanged();
}
export function dismissRejectedScan(clientScanId) {
  saveQueue(getOfflineQueue().filter(q => !(q.client_scan_id === clientScanId && q.status === 'rejected')));
}
export function getQueueCounts(userId) {
  const q = getOfflineQueue();
  return {
    pendingMine: q.filter(i => i.status === 'pending' && i.officer_user_id === userId).length,
    pendingOthers: q.filter(i => i.status === 'pending' && i.officer_user_id !== userId).length,
    rejectedMine: q.filter(i => i.status === 'rejected' && i.officer_user_id === userId).length,
  };
}

// ── local state machine (mirrors views.attendance_scan) ──────────────────────
function recordsForDay(employeeId, atMs) {
  const day = phtParts(atMs).date;
  const cache = getScannerCache();
  const out = [];
  if (cache && cache.date === day) {
    cache.records
      .filter(r => String(r.employee) === String(employeeId) && r.ts <= atMs)
      .forEach(r => out.push({ scan_type: r.scan_type, ts: r.ts }));
  }
  getOfflineQueue()
    .filter(q => q.status === 'pending' && String(q.employee_id) === String(employeeId))
    .map(q => ({ scan_type: q.predicted_scan_type, ts: Date.parse(q.scanned_at) }))
    .filter(r => phtParts(r.ts).date === day && r.ts <= atMs)
    .forEach(r => out.push(r));
  return out.sort((a, b) => a.ts - b.ts);
}

/**
 * Judge an IN/OUT locally. Returns { ok, scan_type, reason }.
 * reason on ok=true is a non-blocking note (e.g. outside standard hours).
 */
export function evaluateOfflineScan(employeeId, intent, atMs) {
  const recs = recordsForDay(employeeId, atMs);
  const last = recs[recs.length - 1];
  const openArrival = last && last.scan_type.endsWith('ARRIVAL') ? last : null;
  const { hour } = phtParts(atMs);

  if (intent === 'IN') {
    if (recs.length >= 4) return { ok: false, reason: 'Fifth+ scan attempt today' };
    if (openArrival) return { ok: false, reason: 'Logged IN again without logging OUT' };
    if (recs.some(r => r.scan_type.endsWith('ARRIVAL'))) return { ok: false, reason: 'Already logged IN today' };
    if (hour >= 12) {
      return { ok: true, scan_type: 'PM_ARRIVAL', reason: hour >= 20 ? `Outside standard hours for PM — ${fmtPhtTime(atMs)}` : null };
    }
    return { ok: true, scan_type: 'AM_ARRIVAL', reason: hour < 7 ? `Outside standard hours — ${fmtPhtTime(atMs)}` : null };
  }

  if (!openArrival) return { ok: false, reason: 'Logged OUT without logging IN' };
  const elapsed = atMs - openArrival.ts;
  if (elapsed < MIN_DURATION_MS) {
    const mins = Math.floor((MIN_DURATION_MS - elapsed) / 60000);
    return { ok: false, reason: `4-hour minimum not met — ${Math.floor(mins / 60)}h ${mins % 60}m remaining` };
  }
  // Time-majority AM/PM classification (same as the server's reclassification)
  const noon = phtNoonMs(atMs);
  const amMin = Math.max(0, (Math.min(atMs, noon) - openArrival.ts) / 60000);
  const pmMin = Math.max(0, (atMs - Math.max(openArrival.ts, noon)) / 60000);
  const isAm = amMin !== pmMin ? amMin > pmMin : openArrival.scan_type === 'AM_ARRIVAL';
  return { ok: true, scan_type: isAm ? 'AM_DEPARTURE' : 'PM_DEPARTURE', reason: null };
}

/** Same shape as the server's /attendance/scan-status/ response, computed locally. */
export function offlineScanStatus(employeeId, atMs) {
  const recs = recordsForDay(employeeId, atMs);
  const last = recs[recs.length - 1] || null;
  const inCheck = evaluateOfflineScan(employeeId, 'IN', atMs);
  const outCheck = evaluateOfflineScan(employeeId, 'OUT', atMs);
  let secondsRemaining = 0;
  if (last && last.scan_type.endsWith('ARRIVAL') && !outCheck.ok) {
    secondsRemaining = Math.max(0, Math.ceil((MIN_DURATION_MS - (atMs - last.ts)) / 1000));
  }
  return {
    scans_today: recs.length,
    last_scan_type: last?.scan_type || null,
    last_scan_time: last ? new Date(last.ts).toISOString() : null,
    can_login: inCheck.ok,
    can_logout: outCheck.ok,
    seconds_remaining: secondsRemaining,
    completed: recs.length >= 4,
  };
}

/**
 * Check a decoded QR against the cached roster. The HMAC signature can only be
 * verified by the server (it needs the secret), which happens on sync.
 * Returns { employee, warning } or { error }.
 */
export function lookupOfflineEmployee(parsed) {
  const cache = getScannerCache();
  const emp = cache?.employees?.find(e => String(e.id) === String(parsed.eid));
  if (!emp) {
    return {
      employee: { id: parsed.eid, name: `Employee #${parsed.eid}`, duty: null },
      warning: 'Not in this device\'s offline list — the card will be verified when the scan syncs.',
    };
  }
  if (parsed.cv != null && emp.card_version != null && Number(parsed.cv) !== Number(emp.card_version)) {
    return { error: 'This ID card has been revoked. A newer version exists.' };
  }
  return { employee: emp, warning: null };
}

export function queueOfflineScan({ qrPayload, intent, employee, scanType, scannedAtMs, user, clientScanId = null }) {
  const item = {
    // Reuse the id of a failed online attempt, so if that request actually
    // reached the server the sync is recognised as a duplicate, not a 2nd scan.
    client_scan_id: clientScanId || newClientScanId(),
    qr_payload: qrPayload,
    intent,
    scanned_at: new Date(scannedAtMs).toISOString(),
    employee_id: employee.id,
    employee_name: employee.name,
    predicted_scan_type: scanType,
    officer_user_id: user.id,
    officer_username: user.username,
    status: 'pending',
    error: null,
    createdAt: Date.now(),
  };
  saveQueue([...getOfflineQueue(), item]);
  return item;
}

// ── sync ─────────────────────────────────────────────────────────────────────
let flushInFlight = null;

/**
 * Send this officer's pending offline scans to the server, oldest first.
 * Stops at the first network / server / auth failure and retries next time.
 * Returns { synced, rejected, remaining }.
 */
export function flushOfflineScans(authFetch, userId) {
  if (flushInFlight) return flushInFlight;
  flushInFlight = (async () => {
    let synced = 0;
    let rejected = 0;
    const mine = getOfflineQueue()
      .filter(q => q.status === 'pending' && q.officer_user_id === userId)
      .sort((a, b) => Date.parse(a.scanned_at) - Date.parse(b.scanned_at));

    for (const item of mine) {
      let res;
      try {
        res = await authFetch(`${API_BASE}/attendance/scan/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            qr_payload: item.qr_payload,
            intent: item.intent,
            scanned_at: item.scanned_at,
            client_scan_id: item.client_scan_id,
          }),
        });
      } catch {
        break; // offline again or session expired — keep the rest queued
      }
      if (res.status === 401 || res.status === 429 || res.status >= 500) break;

      const data = await res.json().catch(() => ({}));
      const queue = getOfflineQueue();
      const idx = queue.findIndex(q => q.client_scan_id === item.client_scan_id);
      if (idx === -1) continue;

      if (res.ok) {
        rememberServerRecord(data.record);
        queue.splice(idx, 1);
        synced++;
      } else {
        // 400 / 403 / 404 / 409: the server decided this scan is not valid.
        queue[idx] = { ...queue[idx], status: 'rejected', error: data.error || data.detail || `HTTP ${res.status}` };
        rejected++;
      }
      saveQueue(queue);
    }
    const remaining = getOfflineQueue().filter(q => q.status === 'pending' && q.officer_user_id === userId).length;
    return { synced, rejected, remaining };
  })().finally(() => { flushInFlight = null; });
  return flushInFlight;
}
