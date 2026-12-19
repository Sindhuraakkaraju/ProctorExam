// Theme: Light, Dark or System default. The choice is kept in this browser (localStorage,
// applied before the first paint by index.html) and, when signed in, saved to the account
// so it follows the user to other devices.
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken } from './api.js';

const KEY = 'proctorexam_theme';
const ThemeCtx = createContext({ pref: 'system', resolved: 'light', setTheme: () => {} });
const media = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);
const read = () => { try { const v = localStorage.getItem(KEY); return ['light', 'dark', 'system'].includes(v) ? v : 'system'; } catch { return 'system'; } };
const resolve = (pref) => (pref === 'system' ? (media()?.matches ? 'dark' : 'light') : pref);

export function applyTheme(pref) {
  const r = resolve(pref);
  document.documentElement.dataset.theme = r;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', r === 'dark' ? '#0a0f1e' : '#0d1b3e');
  return r;
}

export function ThemeProvider({ children }) {
  const [pref, setPref] = useState(read);
  const [resolved, setResolved] = useState(() => resolve(read()));

  useEffect(() => { setResolved(applyTheme(pref)); }, [pref]);
  useEffect(() => {
    const m = media();
    if (!m || pref !== 'system') return undefined;
    const on = () => setResolved(applyTheme('system'));
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [pref]);

  // save: false when adopting the account's saved choice after sign-in.
  const setTheme = useCallback((next, { save = true } = {}) => {
    if (!['light', 'dark', 'system'].includes(next)) return;
    try { localStorage.setItem(KEY, next); } catch { /* private mode: still applied for this page */ }
    setPref(next);
    if (save && getToken()) api('/profile/preferences', { method: 'PUT', body: { theme: next } }).catch(() => {});
  }, []);

  return <ThemeCtx.Provider value={{ pref, resolved, setTheme }}>{children}</ThemeCtx.Provider>;
}

export const useTheme = () => useContext(ThemeCtx);
