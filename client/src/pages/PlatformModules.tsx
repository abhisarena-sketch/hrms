import React, { useState } from 'react';
import { api, fmtDateTime } from '../api';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, errMsg, Field, FilterSelect, inputCls, Modal, PageHeader, Pill, Spinner, useAsync, useToast } from '../components/ui';

// Master Admin Console: the organization overview and the module switches. Every change goes through /api/platform.
interface Mod { key: string; name: string; description: string; impact: string[]; isEnabled: boolean; updatedAt?: string; updatedBy?: string }
interface State { organization: { id: string; name: string; code: string; clientUrl?: string }; modules: Mod[]; enabled: number; disabled: number; lastUpdate?: string;
  activity: { id: string; at: string; actor?: string; action: string; detail?: string; reason?: string }[] }

const useConsole = () => {
  const orgs = useAsync(() => api<{ items: { id: string; name: string; code: string }[] }>('/platform/organizations?limit=100'), []);
  const [picked, setPicked] = useState(() => sessionStorage.getItem('console-org') || '');
  const items = orgs.data?.items || [];
  const id = items.some((o) => o.id === picked) ? picked : items[0]?.id || '';
  const state = useAsync(async () => (id ? api<State>(`/platform/organizations/${id}/modules`) : null), [id]);
  const picker = items.length > 1 && <FilterSelect label="Organization" value={id} onChange={(v) => { sessionStorage.setItem('console-org', v); setPicked(v); }} options={items.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` }))} />;
  return { orgs, state, picker, id };
};

const Gate: React.FC<{ c: ReturnType<typeof useConsole>; children: (s: State) => React.ReactNode }> = ({ c, children }) => {
  const error = c.orgs.error || c.state.error;
  if (error) return <ErrorState error={error} onRetry={() => { c.orgs.reload(); c.state.reload(); }} />;
  if (c.orgs.data && !c.orgs.data.items.length) return <EmptyState title="No organizations" hint="Create one under Organizations." />;
  return c.state.data && c.state.data.organization.id === c.id ? <>{children(c.state.data)}</> : <Spinner />;
};

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className={`${card} p-4`}><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white break-all">{value}</div></div>
);

export const ConsoleDashboard: React.FC = () => {
  const c = useConsole();
  return (
    <div className="space-y-4">
      <PageHeader title="Dashboard" subtitle="Organization, module status and recent administrative activity." actions={c.picker || undefined} />
      <Gate c={c}>{(s) => (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Stat label="Organization" value={s.organization.name} />
            <Stat label="Organization code" value={s.organization.code} />
            <Stat label="HRMS application" value={s.organization.clientUrl ? <a className="text-brand-600 underline text-sm" href={s.organization.clientUrl} target="_blank" rel="noreferrer">{s.organization.clientUrl}</a> : '—'} />
            <Stat label="Enabled modules" value={s.enabled} />
            <Stat label="Disabled modules" value={s.disabled} />
            <Stat label="Last configuration update" value={fmtDateTime(s.lastUpdate)} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <section className={`${card} p-4`}><h2 className="text-sm font-semibold mb-3">Module status</h2>
              <ul className="space-y-2">{s.modules.map((m) => <li key={m.key} className="flex justify-between text-sm"><span>{m.name}</span><Pill on={m.isEnabled} yes="Enabled" no="Disabled" /></li>)}</ul>
              <a href="#/modules" className="inline-block mt-3 text-sm text-brand-600 underline">Manage modules</a>
            </section>
            <section className={`${card} p-4`}><h2 className="text-sm font-semibold mb-3">Recent activity</h2>
              {!s.activity.length ? <p className="text-sm text-slate-500">Nothing yet.</p> : (
                <ul className="space-y-2">{s.activity.map((a) => (
                  <li key={a.id} className="text-sm"><span className="font-medium">{a.action}</span>{a.detail && <span className="text-slate-500"> · {a.detail}</span>}
                    <div className="text-xs text-slate-500">{a.actor || '—'} · {fmtDateTime(a.at)}{a.reason ? ` · ${a.reason}` : ''}</div></li>))}</ul>)}
            </section>
          </div>
        </>
      )}</Gate>
    </div>
  );
};

export const ModuleManagement: React.FC = () => {
  const c = useConsole(), toast = useToast();
  const [confirm, setConfirm] = useState<Mod | null>(null); const [reason, setReason] = useState(''); const [busy, setBusy] = useState('');
  const change = async (m: Mod, isEnabled: boolean) => {
    setBusy(m.key);
    try {
      await api(`/platform/organizations/${c.id}/modules/${m.key}`, 'PUT', { isEnabled, reason });
      toast(`${m.name} ${isEnabled ? 'enabled' : 'disabled'}`); setConfirm(null); setReason(''); c.state.reload();
    } catch (e) { toast(errMsg(e), 'error'); c.state.reload(); } finally { setBusy(''); }
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Module management" subtitle="Switching a module off suspends access. Its data and configuration are kept." actions={c.picker || undefined} />
      <Gate c={c}>{(s) => (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{s.modules.map((m) => (
          <article key={m.key} className={`${card} p-4 flex flex-col gap-3`}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-base font-semibold">{m.name}</h2>
              <button type="button" role="switch" aria-checked={m.isEnabled} aria-label={`${m.name} module`} disabled={!!busy} onClick={() => (m.isEnabled ? setConfirm(m) : change(m, true))}
                className={`shrink-0 w-11 h-6 rounded-full p-0.5 cursor-pointer disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-brand-500 ${m.isEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'}`}>
                <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${m.isEnabled ? 'translate-x-5' : ''}`} />
              </button>
            </div>
            <p className="text-sm text-slate-500 flex-1">{m.description}</p>
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
              <Pill on={m.isEnabled} yes="Enabled" no="Disabled" />
              <span className="text-right">{m.updatedAt ? `${fmtDateTime(m.updatedAt)} · ${m.updatedBy || 'System'}` : 'Never changed'}</span>
            </div>
          </article>))}</div>
      )}</Gate>
      {confirm && (
        <Modal title={`Disable ${confirm.name}?`} onClose={() => { setConfirm(null); setReason(''); }}>
          <div className="space-y-3 text-sm">
            <p>Its pages, APIs, reports, settings and related bot capabilities become inaccessible to everyone in the organization at once. Data is not deleted.</p>
            <div><div className="font-medium mb-1">This also affects:</div><ul className="list-disc pl-5 text-slate-600 dark:text-slate-300">{confirm.impact.map((t) => <li key={t}>{t}</li>)}</ul></div>
            <Field label="Reason" required><input className={inputCls} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
            <div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => { setConfirm(null); setReason(''); }}>Cancel</button>
              <button className={confirm.isEnabled ? btnDanger : btnPrimary} disabled={!reason.trim() || !!busy} onClick={() => change(confirm, false)}>{busy ? 'Disabling…' : 'Disable module'}</button></div>
          </div>
        </Modal>
      )}
    </div>
  );
};
