import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  OFFLINE_SCANS_CHANGED, refreshScannerCache, flushOfflineScans, getQueueCounts,
} from '../utils/offlineScan';

const REFRESH_INTERVAL_MS = 60_000;

/**
 * While online: keep the scanner's offline snapshot fresh and push any
 * offline scans this officer made. Returns queue counts for the UI.
 */
export function useOfflineScanSync(isOnline) {
  const { user, authFetch, canScanAttendance, offlineSession, fetchMe } = useAuth();
  const [counts, setCounts] = useState(() => getQueueCounts(user?.id));
  const [lastSync, setLastSync] = useState(null); // { synced, rejected }
  const runningRef = useRef(false);

  useEffect(() => {
    const update = () => setCounts(getQueueCounts(user?.id));
    update();
    window.addEventListener(OFFLINE_SCANS_CHANGED, update);
    window.addEventListener('storage', update); // other tabs
    return () => {
      window.removeEventListener(OFFLINE_SCANS_CHANGED, update);
      window.removeEventListener('storage', update);
    };
  }, [user?.id]);

  // Connection is back while running on the cached login: re-confirm the
  // session with the server right away instead of waiting for the 60s check.
  useEffect(() => {
    if (isOnline && offlineSession) fetchMe();
  }, [isOnline, offlineSession, fetchMe]);

  useEffect(() => {
    // Only sync with a real (server-confirmed) session, never the cached one,
    // so queued scans are always sent with a valid login for the same officer.
    if (!isOnline || !user || !canScanAttendance || offlineSession) return;

    const run = async () => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        // Send queued scans first: they were judged against the old snapshot.
        const result = await flushOfflineScans(authFetch, user.id);
        if (result.synced || result.rejected) setLastSync(result);
        await refreshScannerCache(authFetch);
      } catch (e) {
        console.warn('[offline-scan] sync/refresh failed (will retry):', e?.message || e);
      } finally {
        runningRef.current = false;
      }
    };

    run();
    const timer = setInterval(() => { if (!document.hidden) run(); }, REFRESH_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isOnline, user?.id, canScanAttendance, offlineSession, authFetch]);

  return { ...counts, lastSync, clearLastSync: () => setLastSync(null) };
}
