import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { Loading } from './components/ui.jsx';
import { useTheme } from './theme.jsx';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(null);
  const [ready, setReady] = useState(false);
  const { pref, setTheme } = useTheme();
  // The account's saved theme follows the user to this browser.
  const setUser = useCallback((u) => {
    setUserState(u);
    if (u && typeof u === 'object' && u.theme && ['light', 'dark', 'system'].includes(u.theme)) setTheme(u.theme, { save: false });
  }, [setTheme]);

  // Session persistence: restore the user from the stored token on load.
  useEffect(() => {
    if (!getToken()) return setReady(true);
    api('/auth/me')
      .then((d) => setUser(d.user))
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    const onExpired = () => { setToken(null); setUserState((u) => { if (u) sessionStorage.setItem('proctorexam_expired', '1'); return null; }); };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, []);

  // identifier: email address, username or student ID (the server normalises it).
  // portal: 'student' | 'faculty' | 'management' — the server checks it matches the account's role.
  const login = useCallback(async (identifier, password, portal) => {
    const d = await api('/auth/login', { method: 'POST', body: { identifier, password, ...(portal ? { portal } : {}) } });
    setToken(d.token);
    setUser(d.user);
    return d.user;
  }, []);

  // Public registration always creates a student account (enforced by the server).
  const register = useCallback(async (form) => {
    const d = await api('/auth/register', { method: 'POST', body: form });
    setToken(d.token);
    setUser(d.user);
    return d.user;
  }, []);

  // Replace the cached user after a profile change (e.g. academic details completed).
  const refresh = useCallback(async (next) => {
    if (next) return setUser(next);
    const d = await api('/auth/me');
    setUser(d.user);
    return d.user;
  }, []);

  const logout = useCallback(async () => {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* session may already be gone */ }
    setToken(null);
    setUserState(null);
  }, []);
  void pref;

  if (!ready) return <Loading text="Restoring session…" />;
  return <AuthCtx.Provider value={{ user, login, register, logout, refresh }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
export const homeFor = (user) => (user?.role === 'management' ? '/management/dashboard' : user?.role === 'admin' ? '/admin/dashboard' : user?.profileComplete === false ? '/student/profile' : '/student/dashboard');
export const ROLE_LABEL = { student: 'Student', admin: 'Faculty', management: 'Management' };

export function RequireRole({ role, children }) {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    const expired = sessionStorage.getItem('proctorexam_expired') === '1';
    sessionStorage.removeItem('proctorexam_expired');
    return <Navigate to="/login" replace state={{ from: location.pathname, expired }} />;
  }
  const roles = Array.isArray(role) ? role : [role];
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user)} replace />;
  // Existing student accounts without academic details complete them once before anything else.
  if (user.role === 'student' && user.profileComplete === false && location.pathname !== '/student/profile') return <Navigate to="/student/profile" replace />;
  return children;
}
