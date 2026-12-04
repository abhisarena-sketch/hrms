import React, { useEffect, useState } from 'react';
import { ConsoleDashboard, ModuleManagement } from './PlatformModules';
import { Blocks, Building2, LayoutDashboard, Copy, KeyRound, LogOut, Moon, Plus, ScrollText, Sun, UserPlus } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { useTheme } from '../context/ThemeContext';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, errMsg, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, Pill, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';

// The Platform Admin portal (admin.<base domain>). Separate session and accounts from every client HRMS.
interface Admin { id: string; name: string; email: string; lastLoginAt?: string }
interface Org { id: string; name: string; code: string; subdomain?: string; clientUrl?: string; legalName?: string; country: string; currency: string; timezone: string; primaryContact?: string; primaryEmail?: string; phone?: string; status: 'active' | 'inactive'; createdAt: string; counts?: { users: number; employees: number } }
interface Admins { id: string; name: string; email: string; status: string; lastLoginAt?: string }
interface Link { setupUrl: string; expiresAt: string }

const Frame: React.FC<{ title: string; subtitle: string; children: React.ReactNode }> = ({ title, subtitle, children }) => {
  const { theme, toggleTheme } = useTheme();
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col items-center justify-center p-4">
      <button onClick={toggleTheme} className="absolute top-4 right-4 p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer" aria-label="Toggle theme">{theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}</button>
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <div className="inline-flex w-12 h-12 rounded-xl bg-brand-600 text-white font-bold text-lg items-center justify-center mb-3">W</div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">Master Admin Console</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">HRMS client organizations</p>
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
const Alert: React.FC<{ ok?: boolean; children: React.ReactNode }> = ({ ok, children }) => (
  <div role="alert" className={`mb-3 p-3 rounded-lg text-xs border ${ok ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'}`}>{children}</div>
);

type Mfa = { mfa: 'enroll' | 'verify'; ticket: string; qr?: string; secret?: string };

// Second factor. On the first sign-in the QR code to set up the authenticator app is shown here.
const MfaStep: React.FC<{ mfa: Mfa; onDone: (a: Admin) => void; onBack: () => void }> = ({ mfa, onDone, onBack }) => {
  const [code, setCode] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { onDone((await api<{ admin: Admin }>('/platform/auth/mfa', 'POST', { ticket: mfa.ticket, code })).admin); location.hash = '#/dashboard'; } catch (err) { setError(errMsg(err)); setCode(''); } finally { setBusy(false); }
  };
  const enroll = mfa.mfa === 'enroll';
  return (
    <Frame title={enroll ? 'Set up two-step verification' : 'Two-step verification'} subtitle={enroll ? 'Scan this code with Google Authenticator, Microsoft Authenticator or Authy.' : 'Enter the 6-digit code from your authenticator app.'}>
      {error && <Alert>{error}</Alert>}
      {enroll && (
        <div className="mb-4 text-center">
          <img src={mfa.qr} alt="QR code for your authenticator app" width={220} height={220} className="mx-auto rounded-lg border border-slate-200 bg-white" />
          <p className="mt-2 text-xs text-slate-500">Can't scan? Enter this key in the app:</p>
          <code className="block mt-1 text-xs break-all select-all">{mfa.secret}</code>
        </div>
      )}
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="6-digit code"><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={`${inputCls} tracking-[0.4em] text-center`} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></Field>
        <button className={`${btnPrimary} w-full`} disabled={busy || code.length !== 6}>{busy ? 'Checking…' : enroll ? 'Confirm and sign in' : 'Verify'}</button>
        <button type="button" className={`${btnGhost} w-full justify-center`} onClick={onBack}>Back</button>
      </form>
    </Frame>
  );
};

const PlatformLogin: React.FC<{ onDone: (a: Admin) => void }> = ({ onDone }) => {
  const [mfa, setMfa] = useState<Mfa | null>(null);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { setMfa(await api<Mfa>('/platform/auth/login', 'POST', { email, password })); setPassword(''); } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  if (mfa) return <MfaStep mfa={mfa} onDone={onDone} onBack={() => setMfa(null)} />;
  return (
    <Frame title="Master Admin sign in" subtitle="Platform administrators only.">
      {error && <Alert>{error}</Alert>}
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Email"><input type="email" autoComplete="username" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        <Field label="Password"><input type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <button className={`${btnPrimary} w-full`} disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </Frame>
  );
};

const PlatformReset: React.FC<{ token: string }> = ({ token }) => {
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [error, setError] = useState(''); const [ok, setOk] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (password !== confirm) return setError('Passwords do not match');
    try { await api('/platform/auth/reset', 'POST', { token, password }); setOk(true); } catch (err) { setError(err instanceof ApiError ? (err.fields?.password || err.message) : 'Reset failed'); }
  };
  return (
    <Frame title="Set your password" subtitle="9+ characters with upper case, lower case and a symbol.">
      {error && <Alert>{error}</Alert>}
      {ok ? <Alert ok>Password set. <a className="underline" href="#/login">Sign in</a></Alert> : (
        <form onSubmit={submit} className="space-y-3">
          <Field label="New password"><input type="password" autoComplete="new-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Confirm password"><input type="password" autoComplete="new-password" className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <button className={`${btnPrimary} w-full`} disabled={!password || !confirm}>Set password</button>
        </form>
      )}
    </Frame>
  );
};

// ---------- organizations ----------
let BASE = 'hrms.workfonic.com'; // replaced by the server's BASE_DOMAIN after sign-in
const BLANK = { name: '', code: '', subdomain: '', legalName: '', country: 'India', currency: 'INR', timezone: 'Asia/Kolkata', primaryContact: '', primaryEmail: '', phone: '' };

const OrgForm: React.FC<{ org?: Org; onClose: () => void; onSaved: (o: Org) => void }> = ({ org, onClose, onSaved }) => {
  const [f, setF] = useState({ ...BLANK, ...(org ? { ...org, legalName: org.legalName || '', primaryContact: org.primaryContact || '', primaryEmail: org.primaryEmail || '', phone: org.phone || '', subdomain: org.subdomain || '' } : {}) });
  const [errs, setErrs] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof BLANK) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: k === 'subdomain' ? e.target.value.toLowerCase().replace(/\s/g, '') : k === 'code' ? e.target.value.toUpperCase() : e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrs({});
    try {
      const { code, ...rest } = f;
      onSaved(org ? await api<Org>(`/platform/organizations/${org.id}`, 'PUT', rest) : await api<Org>('/platform/organizations', 'POST', f));
    } catch (err) { if (err instanceof ApiError && err.fields) setErrs(err.fields); else setErrs({ _: errMsg(err) }); } finally { setBusy(false); }
  };
  const input = (k: keyof typeof BLANK, label: string, o: { required?: boolean; hint?: string; disabled?: boolean } = {}) => (
    <Field label={label} required={o.required} error={errs[k]} hint={o.hint}><input className={inputCls} value={f[k]} onChange={set(k)} disabled={o.disabled} /></Field>
  );
  return (
    <Modal title={org ? 'Edit organization' : 'New organization'} onClose={onClose} size="lg">
      <form onSubmit={submit} className="space-y-3">
        {errs._ && <Alert>{errs._}</Alert>}
        <div className="grid sm:grid-cols-2 gap-3">
          {input('name', 'Organization name', { required: true })}
          {input('code', 'Organization code', { required: true, disabled: !!org, hint: org ? 'Cannot be changed' : 'e.g. RLC' })}
          {input('subdomain', 'Subdomain', { required: true, hint: f.subdomain ? `https://${f.subdomain}.${BASE}` : 'Lowercase letters, numbers, hyphens' })}
          {input('legalName', 'Legal name')}
          {input('country', 'Country', { required: true })}
          {input('currency', 'Currency', { required: true, hint: '3-letter code' })}
          {input('timezone', 'Timezone', { required: true, hint: 'e.g. Asia/Kolkata' })}
          {input('primaryContact', 'Primary contact')}
          {input('primaryEmail', 'Primary email')}
          {input('phone', 'Phone')}
        </div>
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : org ? 'Save changes' : 'Create organization'}</button></div>
      </form>
    </Modal>
  );
};

// Shows a one-time set-password link; nothing about passwords is ever displayed.
const LinkBox: React.FC<{ link: Link }> = ({ link }) => {
  const toast = useToast();
  return (
    <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-xs space-y-2">
      <p className="text-amber-800 dark:text-amber-200">One-time set-password link (valid until {fmtDateTime(link.expiresAt)}). Send it to the admin securely; it is not shown again.</p>
      <div className="flex items-center gap-2"><input readOnly className={inputCls} value={link.setupUrl} onFocus={(e) => e.target.select()} aria-label="Set-password link" />
        <button type="button" className={btnGhost} onClick={() => navigator.clipboard?.writeText(link.setupUrl).then(() => toast('Link copied'))}><Copy className="w-4 h-4" />Copy</button></div>
    </div>
  );
};

const OrgDetail: React.FC<{ id: string; onChanged: () => void; onClose: () => void }> = ({ id, onChanged, onClose }) => {
  const toast = useToast();
  const org = useAsync(() => api<Org>(`/platform/organizations/${id}`), [id]);
  const admins = useAsync(() => api<Admins[]>(`/platform/organizations/${id}/admins`), [id]);
  const [edit, setEdit] = useState(false); const [link, setLink] = useState<Link | null>(null); const [mk, setMk] = useState({ name: '', email: '' }); const [err, setErr] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  const refresh = () => { org.reload(); admins.reload(); onChanged(); };
  const toggle = async (o: Org) => {
    if (o.status === 'active' && !window.confirm(`Deactivate ${o.name}? Everyone in the organization is signed out and cannot sign in until it is reactivated.`)) return;
    try { await api(`/platform/organizations/${id}/status`, 'POST', { status: o.status === 'active' ? 'inactive' : 'active' }); toast(o.status === 'active' ? 'Organization deactivated' : 'Organization activated'); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr({});
    try { setLink(await api<Link>(`/platform/organizations/${id}/super-admin`, 'POST', mk)); setMk({ name: '', email: '' }); refresh(); } catch (x) { if (x instanceof ApiError && x.fields) setErr(x.fields); else setErr({ _: errMsg(x) }); } finally { setBusy(false); }
  };
  const reset = async (a: Admins) => {
    if (!window.confirm(`Reset access for ${a.email}? Their password stops working and they are signed out.`)) return;
    try { setLink(await api<Link>(`/platform/organizations/${id}/admins/${a.id}/reset-access`, 'POST')); refresh(); } catch (e) { toast(errMsg(e), 'error'); }
  };
  const o = org.data;
  return (
    <Modal title={o ? o.name : 'Organization'} onClose={onClose} size="lg">
      {org.loading && !o ? <Spinner /> : org.error ? <ErrorState error={org.error} onRetry={org.reload} /> : o && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2"><Pill on={o.status === 'active'} yes="Active" no="Inactive" /><span className="text-xs text-slate-500">{o.code} · created {fmtDate(o.createdAt)}</span></div>
            <div className="flex gap-2"><button className={btnGhost} onClick={() => setEdit(true)}>Edit</button><button className={o.status === 'active' ? btnDanger : btnPrimary} onClick={() => toggle(o)}>{o.status === 'active' ? 'Deactivate' : 'Activate'}</button></div>
          </div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
            {([['Client URL', o.clientUrl || 'No subdomain set'], ['Legal name', o.legalName], ['Country', o.country], ['Currency', o.currency], ['Timezone', o.timezone], ['Primary contact', o.primaryContact], ['Primary email', o.primaryEmail], ['Phone', o.phone], ['Users', o.counts?.users], ['Employees', o.counts?.employees]] as [string, string | number | undefined][]).map(([k, v]) => (
              <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="text-slate-900 dark:text-white break-all">{v ?? '—'}</dd></div>))}
          </dl>
          <section>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">Super Admin</h3>
            {link && <div className="mb-3"><LinkBox link={link} /></div>}
            {admins.data?.length ? (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">{admins.data.map((a) => (
                <li key={a.id} className="px-3 py-2 flex items-center justify-between gap-3 text-sm"><div><div className="text-slate-900 dark:text-white">{a.name}</div><div className="text-xs text-slate-500">{a.email} · last sign-in {fmtDateTime(a.lastLoginAt)}</div></div>
                  <button className={btnGhost} onClick={() => reset(a)}><KeyRound className="w-4 h-4" />Reset access</button></li>))}</ul>
            ) : (
              <form onSubmit={create} className="space-y-3">
                <p className="text-xs text-slate-500">No Super Admin yet. They receive a one-time link to set their own password.</p>
                {err._ && <Alert>{err._}</Alert>}
                <div className="grid sm:grid-cols-2 gap-3">
                  <Field label="Name" required error={err.name}><input className={inputCls} value={mk.name} onChange={(e) => setMk({ ...mk, name: e.target.value })} /></Field>
                  <Field label="Email" required error={err.email}><input type="email" className={inputCls} value={mk.email} onChange={(e) => setMk({ ...mk, email: e.target.value })} /></Field>
                </div>
                <button className={btnPrimary} disabled={busy || !mk.name || !mk.email}><UserPlus className="w-4 h-4" />Create Super Admin</button>
              </form>
            )}
          </section>
        </div>
      )}
      {edit && o && <OrgForm org={o} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); refresh(); }} />}
    </Modal>
  );
};

const Organizations: React.FC = () => {
  const [q, setQ] = useState(''); const dq = useDebounced(q); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [form, setForm] = useState(false); const [open, setOpen] = useState<string | null>(null);
  const { data, loading, error, reload } = useAsync(() => api<{ items: Org[]; total: number; page: number; pages: number }>('/platform/organizations' + qs({ q: dq, status, page, limit: 15 })), [dq, status, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Organizations" subtitle="Client organizations and their HRMS addresses." actions={<button className={btnPrimary} onClick={() => setForm(true)}><Plus className="w-4 h-4" />New organization</button>} />
      <div className="flex flex-wrap gap-2"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search name, code or subdomain" /><FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} /></div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.items.length ? <EmptyState title="No organizations" hint="Create the first client organization." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Organization', 'Code', 'Client URL', 'Status', 'Created']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.items.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer" onClick={() => setOpen(o.id)}>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{o.name}</td><td className="px-4 py-2.5">{o.code}</td>
                  <td className="px-4 py-2.5">{o.clientUrl || '—'}</td><td className="px-4 py-2.5"><Pill on={o.status === 'active'} yes="Active" no="Inactive" /></td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(o.createdAt)}</td></tr>))}</tbody></table></div>
            <Pagination page={data!.page} pages={data!.pages} total={data!.total} onPage={setPage} />
          </>
        )}
      </div>
      {form && <OrgForm onClose={() => setForm(false)} onSaved={(o) => { setForm(false); reload(); setOpen(o.id); }} />}
      {open && <OrgDetail id={open} onChanged={reload} onClose={() => setOpen(null)} />}
    </div>
  );
};

const PlatformAudit: React.FC = () => {
  const [page, setPage] = useState(1); const [action, setAction] = useState('');
  const { data, loading, error, reload } = useAsync(() => api<any>('/platform/audit-logs' + qs({ action, page, limit: 20 })), [action, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Platform audit log" subtitle="Organization changes, platform admin actions, and refused cross-organization or platform access. Passwords and tokens are never recorded." />
      <div className="flex gap-2"><FilterSelect label="All actions" value={action} onChange={(v) => { setAction(v); setPage(1); }} options={['Organization Created', 'Organization Updated', 'Organization Activated', 'Organization Deactivated', 'Subdomain Changed', 'Client Super Admin Created', 'Client Admin Access Reset', 'Client Admin Login', 'Cross-Tenant Access Attempt', 'Unauthorized Platform Access Attempt', 'Platform Admin Login', 'Failed Platform Login', 'Platform Admin MFA Enrolled', 'Module Enabled', 'Module Disabled', 'Disabled Module Access Refused'].map((a) => ({ value: a, label: a }))} /></div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="No entries" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Date/Time', 'By', 'Action', 'Organization']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data.items.map((a: any) => (
                <tr key={a.id}><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(a.at)}</td><td className="px-4 py-2.5 whitespace-nowrap">{a.actor || '—'}</td>
                  <td className="px-4 py-2.5"><span className="font-medium">{a.action}</span>{a.detail && <span className="text-xs text-slate-500"> · {a.detail}</span>}{a.newStatus && <span className="text-xs text-slate-500"> · {a.previousStatus} → {a.newStatus}{a.reason ? ` · ${a.reason}` : ''}</span>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{a.organization || '—'}{a.source ? ` ← ${a.source}` : ''}</td></tr>))}</tbody></table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
};

const hashRoute = () => location.hash.replace(/^#\/?/, '');

export const PlatformApp: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const [admin, setAdmin] = useState<Admin | null>(null); const [loading, setLoading] = useState(true); const [h, setH] = useState(hashRoute);
  useEffect(() => {
    document.title = 'Master Admin Console - HRMS';
    api<{ admin: Admin; baseDomain: string }>('/platform/auth/me').then((r) => { BASE = r.baseDomain; setAdmin(r.admin); }, () => setAdmin(null)).finally(() => setLoading(false));
    const f = () => setH(hashRoute()); const gone = () => setAdmin(null);
    window.addEventListener('hashchange', f); window.addEventListener('session-expired', gone);
    return () => { window.removeEventListener('hashchange', f); window.removeEventListener('session-expired', gone); };
  }, []);
  if (loading) return <div className="min-h-screen bg-slate-50 dark:bg-slate-950"><Spinner /></div>;
  const [path, query = ''] = h.split('?');
  if (!admin) return path === 'reset' ? <PlatformReset token={new URLSearchParams(query).get('token') || ''} /> : <PlatformLogin onDone={setAdmin} />;
  const nav = (to: string, label: string, icon: React.ReactNode) => (
    <a href={`#/${to}`} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium ${path === to || (to === 'dashboard' && !path) ? 'bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{icon}{label}</a>
  );
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center gap-4">
          <div className="flex items-center gap-2 font-semibold"><div className="w-8 h-8 rounded-lg bg-brand-600 text-white flex items-center justify-center text-sm font-bold">W</div><span className="hidden sm:inline">Master Admin</span></div>
          <nav className="flex gap-1 overflow-x-auto">{nav('dashboard', 'Dashboard', <LayoutDashboard className="w-4 h-4" />)}{nav('modules', 'Modules', <Blocks className="w-4 h-4" />)}{nav('organizations', 'Organizations', <Building2 className="w-4 h-4" />)}{nav('audit', 'Audit log', <ScrollText className="w-4 h-4" />)}</nav>
          <div className="ml-auto flex items-center gap-2"><span className="hidden sm:inline text-xs text-slate-500">{admin.email}</span>
            <button onClick={toggleTheme} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label="Toggle theme">{theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}</button>
            <button onClick={async () => { await api('/platform/auth/logout', 'POST').catch(() => {}); setAdmin(null); location.hash = ''; }} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label="Sign out"><LogOut className="w-4 h-4" /></button></div>
        </div>
      </header>
      <main className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8">{path === 'audit' ? <PlatformAudit /> : path === 'organizations' ? <Organizations /> : path === 'modules' ? <ModuleManagement /> : <ConsoleDashboard />}</main>
    </div>
  );
};
