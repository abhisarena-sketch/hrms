import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, Me } from '../api';
import { setEnabledModules } from '../modules';

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  isAdmin: boolean; // effective role is super_admin or hr_admin
  role: string; // effective role (what the server will let this session do)
  can: (permission: string) => boolean; // configuration permissions for the effective role
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setMode: (mode: 'admin' | 'employee') => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // The last known profile (this tab only) lets the app draw at once on a reload; the server's answer replaces it a moment later, and every request is still checked server-side
  const [me, setMe] = useState<Me | null>(() => { try { return JSON.parse(sessionStorage.getItem('me') || 'null'); } catch { return null; } });
  const [loading, setLoading] = useState(() => { try { return !sessionStorage.getItem('me'); } catch { return true; } });
  useEffect(() => { try { if (me) sessionStorage.setItem('me', JSON.stringify(me)); else sessionStorage.removeItem('me'); } catch { /* storage unavailable: no instant start next time */ } }, [me]);

  const refresh = useCallback(async () => {
    try { setMe(await api<Me>('/auth/me')); } catch { setMe(null); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    refresh();
    const expired = () => setMe(null);
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, [refresh]);

  // Module changes made in the Master Admin Console reach open tabs without a new sign-in: re-read on navigation, on focus, every 30 s
  // and whenever the server refuses a call. The server enforces regardless; this only keeps the screens honest.
  const signedIn = !!me;
  useEffect(() => {
    if (!signedIn) return;
    const sync = () => api<{ modules: string[] }>('/modules').then((r) => setMe((m) => (m && String([...(m.modules || [])].sort()) !== String([...r.modules].sort()) ? { ...m, modules: r.modules } : m)), () => {});
    const events = ['hashchange', 'focus', 'modules-changed'];
    events.forEach((e) => window.addEventListener(e, sync));
    const timer = setInterval(sync, 30000);
    return () => { events.forEach((e) => window.removeEventListener(e, sync)); clearInterval(timer); };
  }, [signedIn]);
  setEnabledModules(me?.modules || []);
  const role = me?.user.effectiveRole || 'employee';
  return (
    <Ctx.Provider value={{
      me, loading, role, can: (p) => !!me?.permissions?.includes(p), isAdmin: role === 'super_admin' || role === 'hr_admin', refresh,
      login: async (email, password) => setMe(await api<Me>('/auth/login', 'POST', { email, password })),
      logout: async () => { await api('/auth/logout', 'POST').catch(() => {}); setMe(null); location.hash = ''; },
      setMode: async (mode) => { setMe(await api<Me>('/auth/mode', 'PUT', { mode })); location.hash = '#/dashboard'; },
    }}>
      {children}
    </Ctx.Provider>
  );
};

export const useAuth = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used within AuthProvider');
  return c;
};
