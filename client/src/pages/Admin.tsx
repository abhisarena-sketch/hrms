import React, { useEffect, useState } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { api, ApiError, fmtDateTime, qs, ROLE_LABEL } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, PageHeader, Pagination, Spinner, useAsync, useConfirm, useToast } from '../components/ui';

const Th: React.FC<{ cols: string[] }> = ({ cols }) => (
  <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>{cols.map((c) => <th key={c} className="px-4 py-2.5 font-medium whitespace-nowrap">{c}</th>)}</tr></thead>
);
const Pill: React.FC<{ on: boolean; yes: string; no: string }> = ({ on, yes, no }) => (
  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'}`}>{on ? yes : no}</span>
);
const useDebounced = (v: string) => { const [d, setD] = useState(v); useEffect(() => { const t = setTimeout(() => setD(v), 300); return () => clearTimeout(t); }, [v]); return d; };

// ---------- masters ----------
export const MasterPage: React.FC<{ kind: string; title: string; singular: string }> = ({ kind, title, singular }) => {
  const { isAdmin } = useAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => api<any[]>(`/masters/${kind}`), [kind]);
  const [edit, setEdit] = useState<{ id?: string; name: string; active: boolean } | null>(null);
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit!.name.trim()) return setErr('Required');
    try {
      await api(`/masters/${kind}${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', { name: edit!.name, active: edit!.active });
      toast(`${singular} saved`); setEdit(null); reload();
    } catch (x) { setErr(x instanceof ApiError ? x.fields?.name || x.message : 'Save failed'); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title={title} subtitle={`Manage ${title.toLowerCase()} used on employee records`} actions={isAdmin && <button className={btnPrimary} onClick={() => { setErr(''); setEdit({ name: '', active: true }); }}><Plus className="w-4 h-4" />Add {singular}</button>} />
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title={`No ${title.toLowerCase()} yet`} /> : (
          <table className="w-full text-sm"><Th cols={['Name', 'Employees', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((m) => (
              <tr key={m.id}><td className="px-4 py-2.5 font-medium">{m.name}</td><td className="px-4 py-2.5">{m.employeeCount}</td><td className="px-4 py-2.5"><Pill on={m.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5 text-right">{isAdmin && <button className="p-1.5 text-slate-500 hover:text-indigo-600 cursor-pointer" aria-label={`Edit ${m.name}`} onClick={() => { setErr(''); setEdit({ id: m.id, name: m.name, active: m.active }); }}><Pencil className="w-4 h-4" /></button>}</td></tr>
            ))}</tbody></table>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} ${singular.toLowerCase()}`} onClose={() => setEdit(null)} size="sm">
          <form onSubmit={save} className="space-y-4" noValidate>
            <Field label="Name" error={err} required><input className={inputCls} autoFocus value={edit.name} onChange={(e) => { setEdit({ ...edit, name: e.target.value }); setErr(''); }} maxLength={80} /></Field>
            {edit.id && <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active (inactive items are hidden from new employee forms)</label>}
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ---------- organization settings ----------
export const OrgSettings: React.FC = () => {
  const { me, role, refresh } = useAuth();
  const toast = useToast();
  const canEdit = role === 'super_admin';
  const { data, error, loading, reload } = useAsync(() => api<any>('/org'), []);
  const [v, setV] = useState<any>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (data && !v) setV({ ...data, logo: data.logo || '' });
  if (loading && !v) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (!v) return <Spinner />;
  const logo = (f?: File) => {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => setV({ ...v, logo: r.result });
    r.readAsDataURL(f);
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('/org', 'PUT', { name: v.name, code: v.code, country: v.country, currency: v.currency, timezone: v.timezone, logo: v.logo }); toast('Organization settings saved'); setErrors({}); await refresh(); reload(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(x instanceof ApiError ? x.message : 'Save failed', 'error'); }
  };
  const t = (k: string, label: string, locked = false, hint?: string) => (
    <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} disabled={!canEdit || locked} /></Field>
  );
  return (
    <form onSubmit={save} className="space-y-4 max-w-2xl">
      <PageHeader title="Organization Settings" subtitle={canEdit ? undefined : 'Only the Super Admin can edit these settings'} />
      <div className={`${card} p-5 grid sm:grid-cols-2 gap-4`}>
        {t('name', 'Company Name')}{t('code', 'Company Code', false, 'Locked once employees exist, so Employee IDs stay valid')}{t('country', 'Country')}{t('currency', 'Currency')}{t('timezone', 'Timezone')}
        <Field label="Logo" error={errors.logo} className="sm:col-span-2">
          <div className="flex items-center gap-3">
            {v.logo ? <img src={v.logo} alt="Company logo" className="h-12 w-12 rounded-lg object-contain border border-slate-200 dark:border-slate-700" /> : <Avatar name={me?.org.name || 'R'} size={48} />}
            {canEdit && <><label className={`${btnGhost} cursor-pointer`}>Upload<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => logo(e.target.files?.[0])} /></label>{v.logo && <button type="button" className={btnGhost} onClick={() => setV({ ...v, logo: '' })}>Remove</button>}</>}
          </div>
        </Field>
      </div>
      {canEdit && <div className="flex justify-end"><button className={btnPrimary}>Save changes</button></div>}
    </form>
  );
};

// ---------- users ----------
export const UsersPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(() => api<any>('/users' + qs({ q: dq, page, limit: 10 })), [dq, page]);
  const [modal, setModal] = useState<{ type: 'add' | 'edit' | 'role'; user?: any } | null>(null);
  const fail = (x: unknown) => toast(x instanceof ApiError ? x.message : 'Failed', 'error');
  const toggle = async (u: any) => {
    const to = u.status === 'active' ? 'inactive' : 'active';
    if (to === 'inactive' && !(await confirm({ title: 'Deactivate user', message: `${u.name} will be signed out and unable to log in.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/users/${u.id}/status`, 'POST', { status: to }); toast(`User ${to === 'active' ? 'activated' : 'deactivated'}`); reload(); } catch (x) { fail(x); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Users" subtitle="Accounts that can sign in" actions={<button className={btnPrimary} onClick={() => setModal({ type: 'add' })}><Plus className="w-4 h-4" />Add User</button>} />
      <div className="relative max-w-sm"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input className={`${inputCls} pl-9`} placeholder="Search by name or email" aria-label="Search users" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="No users found" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Name', 'Email', 'Role', 'Status', 'Last Login', 'Actions']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data.items.map((u: any) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5 font-medium whitespace-nowrap">{u.name}{u.isPrimary && <span className="ml-2 text-[10px] uppercase text-indigo-600 dark:text-indigo-400">Primary</span>}</td>
                  <td className="px-4 py-2.5">{u.email}</td><td className="px-4 py-2.5 whitespace-nowrap">{ROLE_LABEL[u.role]}</td>
                  <td className="px-4 py-2.5"><Pill on={u.status === 'active'} yes="Active" no="Inactive" /></td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(u.lastLoginAt)}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap space-x-3 text-xs">
                    <button className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer" onClick={() => setModal({ type: 'edit', user: u })}>Edit</button>
                    {!u.isPrimary && <button className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer" onClick={() => setModal({ type: 'role', user: u })}>Change Role</button>}
                    {!u.isPrimary && <button className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer" onClick={() => toggle(u)}>{u.status === 'active' ? 'Deactivate' : 'Activate'}</button>}
                  </td>
                </tr>))}</tbody></table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      {modal && <UserModal {...modal} onClose={() => setModal(null)} onSaved={reload} />}
    </div>
  );
};

const UserModal: React.FC<{ type: 'add' | 'edit' | 'role'; user?: any; onClose: () => void; onSaved: () => void }> = ({ type, user, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState({ name: user?.name || '', email: user?.email || '', role: user?.role === 'super_admin' ? 'employee' : user?.role || 'employee', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (type === 'add') await api('/users', 'POST', v);
      else if (type === 'edit') await api(`/users/${user.id}`, 'PUT', { name: v.name, email: v.email });
      else await api(`/users/${user.id}/role`, 'POST', { role: v.role });
      toast('User saved'); onSaved(); onClose();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Save failed', 'error'); }
  };
  const roles = ['hr_admin', 'manager', 'employee'];
  return (
    <Modal title={type === 'add' ? 'Add user' : type === 'edit' ? 'Edit user' : `Change role: ${user.name}`} onClose={onClose} size="sm">
      <form onSubmit={submit} className="space-y-3" noValidate>
        {type !== 'role' && <><Field label="Name" error={errors.name} required><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Email" error={errors.email} required><input type="email" className={inputCls} value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field></>}
        {type !== 'edit' && <Field label="Role" error={errors.role}><select className={inputCls} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>{roles.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>}
        {type === 'add' && <Field label="Initial password" error={errors.password} hint="8+ characters with a letter and a number" required><input type="password" autoComplete="new-password" className={inputCls} value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} /></Field>}
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save</button></div>
      </form>
    </Modal>
  );
};

// ---------- audit logs ----------
export const AuditLogs: React.FC = () => {
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(() => api<any>('/audit' + qs({ q: dq, action, page, limit: 15 })), [dq, action, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Audit Logs" subtitle="Who did what, and when. Passwords, Aadhaar and PAN numbers are never recorded." />
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-56"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input className={`${inputCls} pl-9`} placeholder="Search by user or employee" aria-label="Search audit logs" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        <select aria-label="Filter by action" className={`${inputCls} w-auto`} value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}><option value="">All actions</option>{(data?.actions || []).map((a: string) => <option key={a}>{a}</option>)}</select>
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="No audit entries" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['User', 'Employee', 'Action', 'Date/Time']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data.items.map((a: any) => (
                <tr key={a.id}><td className="px-4 py-2.5 whitespace-nowrap">{a.user || '—'}</td><td className="px-4 py-2.5 whitespace-nowrap">{a.employee || '—'}</td>
                  <td className="px-4 py-2.5"><span className="font-medium">{a.action}</span>{a.detail && <span className="text-xs text-slate-500"> · {a.detail}</span>}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(a.at)}</td></tr>))}</tbody></table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
    </div>
  );
};

// ---------- notifications ----------
export const NotificationsPage: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<any[]>('/notifications'), []);
  const markAll = async () => { await api('/notifications/read-all', 'POST'); reload(); };
  return (
    <div className="space-y-4">
      <PageHeader title="Notifications" actions={data?.some((n) => !n.read) && <button className={btnGhost} onClick={markAll}>Mark all as read</button>} />
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title="No notifications" /> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">{data!.map((n) => (
            <li key={n._id} className="px-4 py-3 flex gap-3"><span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${n.read ? 'bg-slate-300 dark:bg-slate-700' : 'bg-indigo-500'}`} />
              <div><div className="text-sm font-medium text-slate-900 dark:text-white">{n.title}</div><div className="text-sm text-slate-600 dark:text-slate-300">{n.message}</div><div className="text-xs text-slate-400 mt-0.5">{fmtDateTime(n.at)}</div></div></li>))}</ul>
        )}
      </div>
    </div>
  );
};
