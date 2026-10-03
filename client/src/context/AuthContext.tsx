import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, Me } from '../api';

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
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try { setMe(await api<Me>('/auth/me')); } catch { setMe(null); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    refresh();
    const expired = () => setMe(null);
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, [refresh]);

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
