import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const AuthContext = createContext(null);

// Last successful login, kept so the app (and the attendance scanner) keeps
// working when the server can't be reached. The server still checks the real
// JWT on every request once it's reachable again.
const CACHED_USER_KEY = 'cached_user_v1';
const CACHED_SETTINGS_KEY = 'cached_settings_v1';

class ServerUnreachableError extends Error {}

function readCache(key) {
  try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

/** user_id claim from a SimpleJWT token (no signature check — local use only). */
function tokenUserId(token) {
  try {
    const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(b64)).user_id ?? null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  // True while running on the cached login because the server is unreachable.
  const [offlineSession, setOfflineSession] = useState(false);

  const logout = useCallback((reason) => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    localStorage.removeItem(CACHED_USER_KEY);
    localStorage.removeItem(CACHED_SETTINGS_KEY);
    setUser(null);
    setSettings(null);
    setOfflineSession(false);
    if (reason) sessionStorage.setItem('logout_reason', reason);
  }, []);

  const rememberUser = useCallback((u) => {
    if (u && u.id != null) localStorage.setItem(CACHED_USER_KEY, JSON.stringify(u));
  }, []);

  /**
   * Fall back to the cached login when the server can't be reached.
   * Only allowed if the stored tokens belong to the same user as the cache,
   * so a different person's cached profile can never be reused.
   */
  const restoreCachedSession = useCallback(() => {
    const cachedUser = readCache(CACHED_USER_KEY);
    const token = localStorage.getItem('access_token') || localStorage.getItem('refresh_token');
    // SimpleJWT 5.5 stores user_id as a string ('6'); /auth/me/ returns a number.
    const tokenUid = token ? tokenUserId(token) : null;
    if (!cachedUser || tokenUid == null || String(tokenUid) !== String(cachedUser.id)) return false;
    setUser(prev => (prev && prev.id === cachedUser.id ? prev : cachedUser));
    const cachedSettings = readCache(CACHED_SETTINGS_KEY);
    if (cachedSettings) setSettings(prev => prev ?? cachedSettings);
    setOfflineSession(true);
    return true;
  }, []);

  const refreshAccessToken = useCallback(async () => {
    const refresh = localStorage.getItem('refresh_token');
    if (!refresh) return null;
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/token/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh }),
      });
    } catch {
      // Network failure is NOT an expired session — keep the tokens so we can
      // retry once the connection is back (previously this logged the user out).
      throw new ServerUnreachableError('Could not reach the server.');
    }
    if (res.status >= 500) throw new ServerUnreachableError(`Server error ${res.status}.`);
    if (!res.ok) { logout('Your session has expired. Please log in again.'); return null; }
    const data = await res.json();
    localStorage.setItem('access_token', data.access);
    localStorage.setItem('refresh_token', data.refresh);
    return data.access;
  }, [logout]);

  const fetchSettings = useCallback(async (tok) => {
    const token = tok || localStorage.getItem('access_token');
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/system-settings/`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setSettings(data);
        localStorage.setItem(CACHED_SETTINGS_KEY, JSON.stringify(data));
      }
    } catch { /* non-fatal */ }
  }, []);

  const fetchMe = useCallback(async () => {
    let token = localStorage.getItem('access_token');
    if (!token) { setLoading(false); return; }

    const tryFetch = async (tok) => fetch(`${API_BASE}/auth/me/`, {
      headers: { Authorization: `Bearer ${tok}` },
    });

    try {
      let res = await tryFetch(token);
      if (res.status === 401) {
        token = await refreshAccessToken();
        if (!token) { setLoading(false); return; }
        res = await tryFetch(token);
      }
      if (res.ok) {
        const data = await res.json();
        if (!data || data.id == null) throw new ServerUnreachableError('Unexpected /auth/me/ response.');
        setUser(data);
        rememberUser(data);
        setOfflineSession(false);
        fetchSettings(token);
      } else if (res.status === 429) {
        console.warn('Rate limited on /auth/me/. Preserving session state.');
      } else if (res.status >= 500) {
        // Server down / restarting (e.g. Render cold start) — keep the session.
        if (!restoreCachedSession()) console.warn(`/auth/me/ returned ${res.status}; no cached login.`);
      } else {
        logout();
      }
    } catch {
      // Server unreachable: keep working on the last login instead of
      // signing the user out (needed for offline scanning).
      if (!restoreCachedSession()) logout('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [refreshAccessToken, logout, fetchSettings, rememberUser, restoreCachedSession]);

  useEffect(() => {
    fetchMe();
    const interval = setInterval(fetchMe, 60000);
    return () => clearInterval(interval);
  }, [fetchMe]);

  const login = useCallback(async (username, password) => {
    let res;
    try {
      res = await fetch(`${API_BASE}/auth/login/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
    } catch {
      // Previously the raw browser text ("Failed to fetch") was shown.
      throw new Error("Can't reach the server. Check your internet connection, then try again.");
    }
    const data = await res.json().catch(() => null);
    if (res.status === 429) throw new Error('Too many sign-in attempts. Wait a minute, then try again.');
    if (res.status >= 500 || !data) throw new Error("The server isn't responding right now. Try again in a minute.");
    if (!res.ok) throw new Error(data.error || 'Sign-in failed. Check your username and password.');
    localStorage.setItem('access_token', data.access);
    localStorage.setItem('refresh_token', data.refresh);
    sessionStorage.removeItem('logout_reason');
    setUser(data.user);
    rememberUser(data.user);
    setOfflineSession(false);
    fetchSettings(data.access);
    return data.user;
  }, [fetchSettings, rememberUser]);

  const authFetch = useCallback(async (url, options = {}) => {
    let token = localStorage.getItem('access_token');
    const doFetch = (tok) => fetch(url, {
      ...options,
      headers: { ...(options.headers || {}), Authorization: `Bearer ${tok}` },
    });
    let res = await doFetch(token);
    if (res.status === 401) {
      token = await refreshAccessToken();
      if (!token) throw new Error('Session expired.');
      res = await doFetch(token);
    }
    return res;
  }, [refreshAccessToken]);

  // Dynamic capability flags — derived from settings.my_capabilities
  // Falls back to [] safely while settings are loading
  const caps = settings?.my_capabilities ?? [];

  const value = {
    user,
    loading,
    offlineSession,
    login,
    logout,
    fetchMe,
    fetchSettings,
    authFetch,
    settings,
    isSuperAdmin:       caps.includes('can_access_system_settings'),
    canManageEmployees: caps.includes('can_manage_employees'),
    canDeleteEmployees: caps.includes('can_access_system_settings'),
    canCreateDTR:       caps.includes('can_create_dtr'),
    canEditFunds:       caps.includes('can_manage_employees'),
    canManageUsers:     caps.includes('can_access_system_settings'),
    canViewUsers:       caps.includes('can_view_users'),
    canScanAttendance:  caps.includes('can_scan_attendance'),
    canManageStorage:   caps.includes('can_manage_storage'),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
