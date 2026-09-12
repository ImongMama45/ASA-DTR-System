import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback((reason) => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    setUser(null);
    setSettings(null);
    if (reason) sessionStorage.setItem('logout_reason', reason);
  }, []);

  const refreshAccessToken = useCallback(async () => {
    const refresh = localStorage.getItem('refresh_token');
    if (!refresh) return null;
    try {
      const res = await fetch(`${API_BASE}/auth/token/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh }),
      });
      if (!res.ok) { logout('Your session has expired. Please log in again.'); return null; }
      const data = await res.json();
      localStorage.setItem('access_token', data.access);
      localStorage.setItem('refresh_token', data.refresh);
      return data.access;
    } catch {
      logout('Connection error. Please log in again.');
      return null;
    }
  }, [logout]);

  const fetchSettings = useCallback(async (tok) => {
    const token = tok || localStorage.getItem('access_token');
    if (!token) return;
    try {
      const res = await fetch(`${API_BASE}/system-settings/`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setSettings(await res.json());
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
        setUser(await res.json());
        fetchSettings(token);
      } else if (res.status === 429) {
        console.warn('Rate limited on /auth/me/. Preserving session state.');
      } else {
        logout();
      }
    } catch {
      logout('Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }, [refreshAccessToken, logout, fetchSettings]);

  useEffect(() => {
    fetchMe();
    const interval = setInterval(fetchMe, 60000);
    return () => clearInterval(interval);
  }, [fetchMe]);

  const login = useCallback(async (username, password) => {
    const res = await fetch(`${API_BASE}/auth/login/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Login failed.');
    localStorage.setItem('access_token', data.access);
    localStorage.setItem('refresh_token', data.refresh);
    sessionStorage.removeItem('logout_reason');
    setUser(data.user);
    fetchSettings(data.access);
    return data.user;
  }, [fetchSettings]);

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
