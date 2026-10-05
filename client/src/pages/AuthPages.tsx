import React, { useState } from 'react';
import { Lock, Mail, Moon, Sun } from 'lucide-react';
import { api, ApiError } from '../api';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useTenant } from '../context/TenantContext';
import { btnPrimary, card, Field, inputCls } from '../components/ui';

const Shell: React.FC<{ title: string; subtitle: string; children: React.ReactNode }> = ({ title, subtitle, children }) => {
  const { theme, toggleTheme } = useTheme();
  const tenant = useTenant();
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4">
      <button onClick={toggleTheme} className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer" aria-label="Toggle theme">
        {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
      </button>
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <div className="inline-flex w-12 h-12 rounded-xl bg-indigo-600 text-white font-bold text-lg items-center justify-center mb-3">{tenant?.code?.[0] || 'R'}</div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">{tenant?.name || 'Roy Legal Consultants'}</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Human Resource Management System</p>
        </div>
        <div className={`${card} p-6 shadow-sm`}>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">{title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">{subtitle}</p>
          {children}
        </div>
      </div>
    </div>
  );
};

const Alert: React.FC<{ kind?: 'error' | 'ok'; children: React.ReactNode }> = ({ kind = 'error', children }) => (
  <div role="alert" className={`mb-3 p-3 rounded-lg text-xs border ${kind === 'error' ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300' : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'}`}>{children}</div>
);

export const LoginPage: React.FC = () => {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await login(email, password); location.hash = '#/dashboard'; } catch (err) { setError(err instanceof ApiError ? err.message : 'Sign in failed'); } finally { setBusy(false); }
  };
  return (
    <Shell title="Sign in" subtitle="Use your work email and password.">
      {error && <Alert>{error}</Alert>}
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Email"><div className="relative"><Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="email" autoComplete="username" className={`${inputCls} pl-9`} value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></div></Field>
        <Field label="Password"><div className="relative"><Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input type="password" autoComplete="current-password" className={`${inputCls} pl-9`} value={password} onChange={(e) => setPassword(e.target.value)} required /></div></Field>
        <button className={`${btnPrimary} w-full`} disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <a href="#/forgot" className="block text-center text-xs text-indigo-600 dark:text-indigo-400 hover:underline mt-4">Forgot password?</a>
    </Shell>
  );
};

export const ForgotPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<{ message: string; devResetToken?: string } | null>(null);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { setDone(await api('/auth/forgot', 'POST', { email })); } catch (err) { setError(err instanceof ApiError ? err.message : 'Request failed'); }
  };
  return (
    <Shell title="Forgot password" subtitle="Enter your email and we'll send a reset link.">
      {error && <Alert>{error}</Alert>}
      {done ? (
        <>
          <Alert kind="ok">{done.message}</Alert>
          {done.devResetToken && <a className="block text-xs text-amber-600 dark:text-amber-400 underline mb-3" href={`#/reset?token=${done.devResetToken}`}>Development only (no email service configured): open reset link</a>}
        </>
      ) : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="Email"><input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          <button className={`${btnPrimary} w-full`} disabled={!email}>Send reset link</button>
        </form>
      )}
      <a href="#/login" className="block text-center text-xs text-indigo-600 dark:text-indigo-400 hover:underline mt-4">Back to sign in</a>
    </Shell>
  );
};

export const ResetPage: React.FC<{ token: string }> = ({ token }) => {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (password !== confirm) return setError('Passwords do not match');
    try { await api('/auth/reset', 'POST', { token, password }); setOk(true); } catch (err) { setError(err instanceof ApiError ? (err.fields?.password || err.message) : 'Reset failed'); }
  };
  return (
    <Shell title="Reset password" subtitle="Choose a new password: 8+ characters with a letter and a number.">
      {error && <Alert>{error}</Alert>}
      {ok ? <Alert kind="ok">Password updated. You can now sign in.</Alert> : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="New password"><input type="password" autoComplete="new-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          <Field label="Confirm password"><input type="password" autoComplete="new-password" className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
          <button className={`${btnPrimary} w-full`} disabled={!password || !confirm}>Update password</button>
        </form>
      )}
      <a href="#/login" className="block text-center text-xs text-indigo-600 dark:text-indigo-400 hover:underline mt-4">Back to sign in</a>
    </Shell>
  );
};
