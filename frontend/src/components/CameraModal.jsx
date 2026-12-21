import { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, X, LogIn, LogOut, AlertTriangle, CheckCircle, Loader, Clock, CloudOff } from 'lucide-react';
import jsQR from 'jsqr';
import { scanAttendance, checkScanStatus } from '../hooks/useSync';
import { useAuth } from '../contexts/AuthContext';
import {
  SCAN_LABELS, OFFLINE_SCANS_CHANGED, correctedNowMs, getScannerCache, getOfflineQueue,
  lookupOfflineEmployee, offlineScanStatus, evaluateOfflineScan, queueOfflineScan,
  rememberServerRecord, dismissRejectedScan, newClientScanId,
} from '../utils/offlineScan';

// True when a request failed because the server couldn't be reached (offline,
// DNS, Render down / restarting) rather than because the server said "no".
function isUnreachable(err) {
  if (err instanceof TypeError) return true; // fetch() network failure
  return /^HTTP 5\d\d$/.test(err?.message || '');
}

function fmtCacheAge(ms) {
  if (!ms) return 'never';
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * CameraModal — scan-then-choose flow.
 *
 * 1. Modal opens straight to the camera (no intent picker up front).
 * 2. On QR detect: pause camera, call /attendance/scan-status/ (read-only).
 * 3. Show employee name + Logged In / Logged Out buttons, dynamically
 *    enabled/disabled based on can_login / can_logout / seconds_remaining
 *    returned by the backend — never inferred client-side.
 * 4. Submit on button press via the existing /attendance/scan/ endpoint,
 *    which independently re-checks and enforces the same rule server-side.
 *
 * Offline: if the server can't be reached, steps 2–4 run locally against the
 * data cached on this device (utils/offlineScan.js) and the scan is queued.
 * The server re-validates every queued scan when it syncs.
 */
export default function CameraModal({ isOpen, onClose, currentEmployeeId, isOnline = true }) {
  const { user } = useAuth();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const animFrameRef = useRef(null);
  const countdownRef = useRef(null);

  const [scanning, setScanning] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [status, setStatus] = useState(null); // scan-status response
  const [decodedPayload, setDecodedPayload] = useState(null);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null); // { type, message, details, anomaly }
  const [queueVersion, setQueueVersion] = useState(0); // re-render when offline queue changes

  useEffect(() => {
    const onChange = () => setQueueVersion(v => v + 1);
    window.addEventListener(OFFLINE_SCANS_CHANGED, onChange);
    return () => window.removeEventListener(OFFLINE_SCANS_CHANGED, onChange);
  }, []);

  const startCamera = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play();
      }
      setScanning(true);
      setResult(null);
      setStatus(null);
      setDecodedPayload(null);
    } catch (err) {
      setResult({ type: 'error', message: 'Camera access denied. Please allow camera permissions.' });
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    setScanning(false);
  }, []);

  // QR scanning loop
  useEffect(() => {
    if (!scanning || !videoRef.current || !canvasRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const scan = () => {
      if (video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'dontInvert' });

        if (code && code.data) {
          handleQRDetected(code.data);
          return;
        }
      }
      animFrameRef.current = requestAnimationFrame(scan);
    };

    animFrameRef.current = requestAnimationFrame(scan);
    return () => { if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current); };
  }, [scanning]);

  // Local countdown ticker (cosmetic only — backend re-verifies on submit)
  useEffect(() => {
    clearInterval(countdownRef.current);
    if (secondsRemaining > 0) {
      countdownRef.current = setInterval(() => {
        setSecondsRemaining(s => (s > 1 ? s - 1 : 0));
      }, 1000);
    }
    return () => clearInterval(countdownRef.current);
  }, [secondsRemaining > 0]);

  const handleQRDetected = async (data) => {
    stopCamera();

    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      setResult({ type: 'error', message: 'Invalid QR code — not a valid attendance ID.' });
      return;
    }

    if (!parsed.eid || !parsed.sig) {
      setResult({ type: 'error', message: 'Invalid QR code — missing required fields.' });
      return;
    }

    if (currentEmployeeId && parsed.eid === currentEmployeeId) {
      setResult({ type: 'blocked', message: 'You cannot scan your own ID.' });
      return;
    }

    setDecodedPayload(data);

    if (!isOnline) {
      enterOfflineMode(parsed, data);
      return;
    }

    setCheckingStatus(true);
    try {
      const s = await checkScanStatus(data);
      setStatus(s);
      setSecondsRemaining(s.seconds_remaining || 0);
    } catch (err) {
      if (isUnreachable(err)) {
        // Server unreachable — continue with the data saved on this device.
        enterOfflineMode(parsed, data);
      } else {
        const message = (err && (err.error || err.message || err.detail)) || 'Could not verify this employee. Please try again.';
        setResult({ type: 'error', message });
        setDecodedPayload(null);
      }
    }
    setCheckingStatus(false);
  };

  /** Build the same status the server would return, from local data. */
  function enterOfflineMode(parsed) {
    const lookup = lookupOfflineEmployee(parsed);
    if (lookup.error) {
      setResult({ type: 'blocked', message: lookup.error });
      setDecodedPayload(null);
      return;
    }
    const s = offlineScanStatus(lookup.employee.id, correctedNowMs());
    setStatus({
      ...s,
      employee_id: lookup.employee.id,
      employee_name: lookup.employee.name,
      offline: true,
      warning: lookup.warning,
    });
    setSecondsRemaining(s.seconds_remaining || 0);
  }

  /** Judge the scan locally and queue it for sync. */
  function submitOffline(intent, clientScanId = null) {
    if (!user) {
      setResult({ type: 'error', message: 'No saved login on this device — cannot scan offline.' });
      return;
    }
    const at = correctedNowMs();
    const employee = { id: status.employee_id, name: status.employee_name };
    const verdict = evaluateOfflineScan(employee.id, intent, at);
    if (!verdict.ok) {
      setResult({ type: 'blocked', message: verdict.reason });
      return;
    }
    queueOfflineScan({
      qrPayload: decodedPayload, intent, employee, scanType: verdict.scan_type,
      scannedAtMs: at, user, clientScanId,
    });
    setResult({
      type: 'success',
      offline: true,
      message: employee.name,
      details: `${SCAN_LABELS[verdict.scan_type]} · saved offline, will sync automatically`,
      anomaly: verdict.reason,
    });
  }

  const handleChoice = async (intent) => {
    if (!decodedPayload || submitting) return;
    setSubmitting(true);
    setResult(null);

    if (status?.offline) {
      submitOffline(intent);
    } else {
      const clientScanId = newClientScanId();
      try {
        const response = await scanAttendance(decodedPayload, intent, '', clientScanId);
        if (response.blocked) {
          setResult({ type: 'blocked', message: response.error });
        } else {
          const record = response.record;
          rememberServerRecord(record); // keep the offline cache current
          setResult({
            type: 'success',
            message: record.employee_name,
            details: SCAN_LABELS[record.scan_type] || record.scan_type,
            anomaly: response.anomaly ? response.anomaly.reason : null,
          });
        }
      } catch (err) {
        if (isUnreachable(err)) {
          // Connection dropped mid-scan: queue it with the SAME id, so if the
          // request did reach the server the sync is treated as a duplicate.
          submitOffline(intent, clientScanId);
        } else if (err && err.blocked) {
          setResult({ type: 'blocked', message: err.error });
        } else if (err && err.error) {
          setResult({ type: 'error', message: err.error });
        } else {
          setResult({ type: 'error', message: 'Scan failed. Please try again.' });
        }
      }
    }
    setSubmitting(false);
    setStatus(null);
    setDecodedPayload(null);
  };

  // Offline queue summary for this officer (re-read whenever it changes)
  void queueVersion;
  const queue = getOfflineQueue();
  const myPending = queue.filter(q => q.status === 'pending' && q.officer_user_id === user?.id);
  const myRejected = queue.filter(q => q.status === 'rejected' && q.officer_user_id === user?.id);
  const scannerCache = getScannerCache();

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setStatus(null);
      setResult(null);
      setDecodedPayload(null);
      setSecondsRemaining(0);
    }
  }, [isOpen, stopCamera]);

  if (!isOpen) return null;

  const fmtRemaining = (secs) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${h}h ${m}m`;
  };

  const showActionPhase = status && !submitting && !result;

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.95)', zIndex: 2000,
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    }}>
      <button onClick={onClose} style={{
        position: 'absolute', top: 20, right: 20, background: 'none', border: 'none',
        color: '#fff', cursor: 'pointer', padding: 8, zIndex: 2001,
      }}>
        <X size={28} />
      </button>

      <div style={{ color: '#fff', fontSize: 20, fontWeight: 700, marginBottom: 8 }}>
        Attendance Scanner
      </div>
      <div style={{ marginBottom: 12, fontSize: 12, color: '#94a3b8', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
        {!isOnline && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#fbbf24', fontWeight: 600 }}>
            <CloudOff size={14} /> Offline mode — scans are saved on this device
          </span>
        )}
        {(!isOnline || myPending.length > 0) && (
          <span>
            Offline data updated: {fmtCacheAge(scannerCache?.fetchedAt)}
            {myPending.length > 0 && <> · <strong style={{ color: '#fbbf24' }}>{myPending.length} scan{myPending.length === 1 ? '' : 's'} waiting to sync</strong></>}
          </span>
        )}
      </div>

      {/* Camera viewport */}
      <div style={{
        width: '100%', maxWidth: 400, aspectRatio: '4/3', borderRadius: 12,
        overflow: 'hidden', position: 'relative', background: '#000',
        border: scanning ? '3px solid #22c55e' : '3px solid #334155',
      }}>
        <video ref={videoRef} style={{ width: '100%', height: '100%', objectFit: 'cover' }} playsInline muted />
        <canvas ref={canvasRef} style={{ display: 'none' }} />

        {scanning && (
          <div style={{
            position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
            width: 200, height: 200, border: '2px solid rgba(34, 197, 94, 0.6)',
            borderRadius: 12,
          }} />
        )}

        {!scanning && !status && !result && !checkingStatus && (
          <div style={{
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12,
          }}>
            <Camera size={48} color="#64748b" />
            <span style={{ color: '#94a3b8', fontSize: 14 }}>Tap below to start scanning</span>
          </div>
        )}

        {checkingStatus && (
          <div style={{
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12,
            background: 'rgba(0,0,0,0.6)',
          }}>
            <Loader size={32} color="#94a3b8" className="spin" />
            <span style={{ color: '#94a3b8', fontSize: 13 }}>Verifying employee…</span>
          </div>
        )}
      </div>

      {/* Start / Scan Again */}
      {!scanning && !checkingStatus && !showActionPhase && (
        <button
          onClick={() => { setResult(null); startCamera(); }}
          style={{
            marginTop: 16, padding: '12px 32px', borderRadius: 8, border: 'none',
            background: '#3b82f6', color: '#fff',
            fontSize: 15, fontWeight: 600, cursor: 'pointer',
          }}
        >
          {result ? 'Scan Another' : 'Start Scanning'}
        </button>
      )}

      {/* Action Phase — employee identified, choose intent */}
      {showActionPhase && (
        <div style={{ marginTop: 20, width: '100%', maxWidth: 400, textAlign: 'center' }}>
          <div style={{
            width: 72, height: 72, borderRadius: '50%', background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 28, fontWeight: 700, margin: '0 auto 12px',
            boxShadow: '0 4px 12px rgba(0,0,0,0.4)', border: '2px solid #334155'
          }}>
            {status.employee_name ? status.employee_name.split(' ').map(w => w[0]).join('').slice(0, 2) : '?'}
          </div>
          <div style={{ color: '#fff', fontSize: 18, fontWeight: 700, marginBottom: 4 }}>
            {status.employee_name}
          </div>
          {status.offline && (
            <div style={{
              margin: '0 auto 10px', padding: '8px 12px', borderRadius: 8, maxWidth: 360,
              background: 'rgba(251,191,36,0.12)', border: '1px solid rgba(251,191,36,0.4)',
              color: '#fbbf24', fontSize: 12, lineHeight: 1.5,
            }}>
              <CloudOff size={12} style={{ display: 'inline', marginRight: 4 }} />
              Offline check using this device's saved data
              {scannerCache ? ` (updated ${fmtCacheAge(scannerCache.fetchedAt)})` : ' — no saved data yet, only scans made on this device are known'}.
              The server re-checks this scan when it syncs.
              {status.warning && <div style={{ marginTop: 4 }}>⚠ {status.warning}</div>}
            </div>
          )}
          <div style={{ color: '#64748b', fontSize: 12, marginBottom: 16 }}>
            {status.scans_today} scan{status.scans_today === 1 ? '' : 's'} today
            {status.last_scan_time && ` · last: ${new Date(status.last_scan_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
          </div>

          {status.completed ? (
            <div style={{ color: '#f59e0b', fontSize: 14, marginBottom: 12 }}>
              This employee already has 4 scans today. Use Manual Entry if a correction is needed.
            </div>
          ) : (
            <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginBottom: 12 }}>
              <button
                onClick={() => handleChoice('IN')}
                disabled={!status.can_login}
                style={{
                  padding: '12px 28px', borderRadius: 8, border: 'none',
                  fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8,
                  background: status.can_login ? '#22c55e' : '#1e293b',
                  color: status.can_login ? '#fff' : '#475569',
                  cursor: status.can_login ? 'pointer' : 'not-allowed',
                }}
              >
                <LogIn size={18} /> Logged In
              </button>
              <button
                onClick={() => handleChoice('OUT')}
                disabled={!status.can_logout}
                style={{
                  padding: '12px 28px', borderRadius: 8, border: 'none',
                  fontSize: 15, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8,
                  background: status.can_logout ? '#ef4444' : '#1e293b',
                  color: status.can_logout ? '#fff' : '#475569',
                  cursor: status.can_logout ? 'pointer' : 'not-allowed',
                }}
              >
                <LogOut size={18} /> Logged Out
              </button>
            </div>
          )}

          {!status.can_login && !status.can_logout && !status.completed &&
            status.last_scan_type && status.last_scan_type.endsWith('DEPARTURE') && (
            <div style={{ color: '#f59e0b', fontSize: 13, marginBottom: 8 }}>
              Shift already completed today (logged out at{' '}
              {new Date(status.last_scan_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}).
              Only one shift per day is allowed.
            </div>
          )}

          {!status.can_logout && !status.can_login && !status.completed && secondsRemaining > 0 && (
            <div style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
              color: '#f59e0b', fontSize: 13,
            }}>
              <Clock size={14} />
              Last scanned: {status.last_scan_time ? new Date(status.last_scan_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
              {' · '}4h duration not met. Remaining: {fmtRemaining(secondsRemaining)}
            </div>
          )}

          <button
            onClick={() => { setStatus(null); setDecodedPayload(null); setResult(null); startCamera(); }}
            style={{
              marginTop: 12, padding: '8px 20px', borderRadius: 8, border: '1px solid #334155',
              background: 'none', color: '#94a3b8', fontSize: 13, cursor: 'pointer',
            }}
          >
            Scan Different Employee
          </button>
        </div>
      )}

      {/* Submitting */}
      {submitting && (
        <div style={{ marginTop: 20, color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 8 }}>
          <Loader size={18} className="spin" /> Processing scan...
        </div>
      )}

      {/* Result display */}
      {result && !submitting && (
        <div style={{
          marginTop: 20, padding: '16px 24px', borderRadius: 12, maxWidth: 400, width: '100%',
          textAlign: 'center',
          background: result.type === 'success' ? 'rgba(34, 197, 94, 0.15)'
            : result.type === 'blocked' ? 'rgba(239, 68, 68, 0.15)'
              : 'rgba(239, 68, 68, 0.15)',
          border: `1px solid ${result.type === 'success' ? '#22c55e40' : '#ef444440'}`,
        }}>
          {status?.employee_name && (
            <div style={{
              width: 64, height: 64, borderRadius: '50%', background: 'linear-gradient(135deg, #3b82f6, #8b5cf6)',
              color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 24, fontWeight: 700, margin: '0 auto 12px',
              boxShadow: '0 4px 12px rgba(0,0,0,0.2)', border: '2px solid #334155'
            }}>
              {status.employee_name.split(' ').map(w => w[0]).join('').slice(0, 2)}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, marginBottom: 4 }}>
            {result.type === 'success' ? <CheckCircle size={20} color="#22c55e" /> : <AlertTriangle size={20} color="#ef4444" />}
            <span style={{
              color: result.type === 'success' ? '#22c55e' : '#ef4444',
              fontSize: 16, fontWeight: 700,
            }}>
              {result.message}
            </span>
          </div>
          {result.details && (
            <div style={{ color: '#94a3b8', fontSize: 14, marginTop: 4 }}>{result.details}</div>
          )}
          {result.anomaly && (
            <div style={{ color: '#f59e0b', fontSize: 12, marginTop: 8 }}>⚠ Note: {result.anomaly}</div>
          )}
        </div>
      )}

      {/* Offline scans the server refused on sync — need a human decision */}
      {myRejected.length > 0 && !showActionPhase && !submitting && (
        <div style={{
          marginTop: 16, maxWidth: 400, width: '100%', maxHeight: 180, overflowY: 'auto',
          background: 'rgba(239,68,68,0.1)', border: '1px solid #ef444460', borderRadius: 12, padding: '10px 14px',
        }}>
          <div style={{ color: '#fca5a5', fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
            {myRejected.length} offline scan{myRejected.length === 1 ? ' was' : 's were'} rejected on sync
          </div>
          <div style={{ color: '#94a3b8', fontSize: 11, marginBottom: 8 }}>
            Not recorded. Fix with Manual Entry if needed, then dismiss.
          </div>
          {myRejected.map(q => (
            <div key={q.client_scan_id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderTop: '1px solid #ffffff14' }}>
              <div style={{ flex: 1, fontSize: 12, color: '#e2e8f0' }}>
                <strong>{q.employee_name}</strong> · {q.intent === 'IN' ? 'Logged In' : 'Logged Out'} ·{' '}
                {new Date(q.scanned_at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                <div style={{ color: '#fca5a5', fontSize: 11 }}>{q.error}</div>
              </div>
              <button
                onClick={() => dismissRejectedScan(q.client_scan_id)}
                style={{ background: 'none', border: '1px solid #475569', color: '#94a3b8', borderRadius: 6, fontSize: 11, padding: '2px 8px', cursor: 'pointer' }}
              >
                Dismiss
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
