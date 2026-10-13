// Super Admin → Payroll → Payroll Configuration. One place to see and manage the payroll configuration; areas that already have a screen
// (statutory and tax rules, minimum wage, FnF, payroll periods, payroll settings) are linked, not duplicated. Everything is validated, versioned and effective-dated on the server.
import React, { useState } from 'react';
import { History, Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, IconBtn, inputCls, Modal, PageHeader, RowActions, Spinner, Th, useAsync, useToast } from '../components/ui';
import { Check, failMsg, Tabs } from './Rules';
import { Row } from './Shifts';
import { Badge, ReasonModal, Section, td } from './Payroll';

const today = () => new Date().toISOString().slice(0, 10);
const BASIS: Record<string, string> = { calendar_days: 'Calendar days', fixed_days: 'Fixed days', working_days: 'Working days' };
const ROUND: Record<string, string> = { nearest: 'Nearest', up: 'Up', down: 'Down', none: 'No rounding' };
const PAY_MODE: Record<string, string> = { days_after_period_end: 'Days after the period end', day_of_next_month: 'Day of the next month' };
const ACTION: Record<string, string> = { allow: 'Allow changes', warn: 'Allow with a warning', block: 'Block changes' };
const sel = (v: any, on: (v: string) => void, o: Record<string, string>, blank?: string) => <select className={inputCls} value={v ?? ''} onChange={(e) => on(e.target.value)}>{blank !== undefined && <option value="">{blank}</option>}{Object.entries(o).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
const STATUS_TONE: Record<string, string> = { active: 'finalized', default: 'draft', 'not configured': 'draft', draft: 'draft', superseded: 'locked', inactive: 'cancelled' };
const nice = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const show = (v: any): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'object' ? Object.entries(v).map(([k, x]) => `${nice(k)}: ${show(x)}`).join('; ') : String(v));

// ---------------------------------------------------------------- the form for each versioned type
const TypeForm: React.FC<{ type: string; data: Row; set: (d: Row) => void; meta: Row; errors: Record<string, string> }> = ({ type, data, set, meta, errors }) => {
  const e = (k: string) => errors[k];
  if (type === 'frequency') return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Payroll frequency" error={e('frequency')}>{sel(data.frequency, (v) => set({ ...data, frequency: v }), Object.fromEntries(meta.frequencies.map((f: string) => [f, nice(f)])))}</Field>
      <div />
      <Field label="Payment date rule" error={e('paymentDateRule.mode')} hint="Used when a payroll period is created without a payment date">{sel(data.paymentDateRule?.mode, (v) => set({ ...data, paymentDateRule: { ...data.paymentDateRule, mode: v } }), PAY_MODE)}</Field>
      <Field label={data.paymentDateRule?.mode === 'day_of_next_month' ? 'Day of the month' : 'Days after period end'} error={e('paymentDateRule.value')}><input className={inputCls} type="number" value={data.paymentDateRule?.value ?? ''} onChange={(x) => set({ ...data, paymentDateRule: { ...data.paymentDateRule, value: x.target.value } })} /></Field>
    </div>);
  if (type === 'cutoffs') return (
    <div className="space-y-1.5">
      <p className="text-xs text-slate-500">Cut-off date = period end plus the days given (blank: the date set on the payroll period). After the cut-off a change is allowed, allowed with a warning, or refused.</p>
      {Object.entries(meta.cutCategories).map(([k, l]) => (
        <div key={k} className="grid grid-cols-[1fr_8rem_12rem] gap-2 items-center">
          <span className="text-sm">{l as string}</span>
          <input className={inputCls} type="number" placeholder="Days" aria-label={`${l} cut-off days after period end`} value={data[k]?.offsetDays ?? ''} onChange={(x) => set({ ...data, [k]: { ...data[k], offsetDays: x.target.value } })} />
          <select className={inputCls} aria-label={`${l} action`} value={data[k]?.action ?? 'allow'} onChange={(x) => set({ ...data, [k]: { ...data[k], action: x.target.value } })}>{Object.entries(ACTION).map(([a, t]) => <option key={a} value={a}>{t}</option>)}</select>
          {(e(`${k}.offsetDays`) || e(`${k}.action`)) && <p className="col-span-3 text-xs text-rose-600">{e(`${k}.offsetDays`) || e(`${k}.action`)}</p>}
        </div>))}
    </div>);
  if (type === 'proration') return (
    <div className="grid grid-cols-2 gap-3">
      {Object.entries(meta.prorationCases).map(([k, l]) => <Field key={k} label={l as string} error={e(k)}>{sel(data[k], (v) => set({ ...data, [k]: v || null }), BASIS, 'Payroll settings method')}</Field>)}
      <Field label="Days in a month (fixed days)" error={e('fixedDays')} hint="Needed when a case uses fixed days"><input className={inputCls} type="number" min={1} max={31} value={data.fixedDays ?? ''} onChange={(x) => set({ ...data, fixedDays: x.target.value })} /></Field>
    </div>);
  if (type === 'rounding') return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Decimal places" error={e('precision')}><input className={inputCls} type="number" min={0} max={4} value={data.precision ?? ''} onChange={(x) => set({ ...data, precision: x.target.value })} /></Field>
        <Field label="Rounding method" error={e('method')}>{sel(data.method, (v) => set({ ...data, method: v }), ROUND)}</Field>
      </div>
      <Check label="Round the net pay of each employee (payroll level)" checked={!!data.payrollLevel} onChange={(b) => set({ ...data, payrollLevel: b })} />
      <p className="text-xs text-slate-500">Component-level rounding is set on each component in the CTC components screen.</p>
    </div>);
  return (
    <div className="space-y-2">{Object.entries(meta.lockFlags).map(([k, l]) => <div key={k}><Check label={l as string} checked={!!data[k]} onChange={(b) => set({ ...data, [k]: b })} />{e(k) && <p className="text-xs text-rose-600">{e(k)}</p>}</div>)}</div>);
};

// Create or edit a draft, preview what it would change, then activate it.
const VersionEditor: React.FC<{ type: string; label: string; meta: Row; start: Row; draft?: Row; onClose: () => void; onDone: () => void }> = ({ type, label, meta, start, draft, onClose, onDone }) => {
  const toast = useToast();
  const [data, setData] = useState<Row>(draft?.data ?? start), [from, setFrom] = useState(draft?.effectiveFrom ?? today()), [reason, setReason] = useState(draft?.reason ?? '');
  const [id, setId] = useState<string | undefined>(draft?.id), [errors, setErrors] = useState<Record<string, string>>({}), [pv, setPv] = useState<Row | null>(null), [busy, setBusy] = useState(false);
  const fail = (x: unknown) => { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); };
  const save = async () => {
    const body = { data, effectiveFrom: from, reason };
    const d = id ? await api(`/payroll-config/types/${type}/${id}`, 'PUT', body) : await api(`/payroll-config/types/${type}`, 'POST', body);
    setId(d.id); return d.id as string;
  };
  const preview = async () => {
    setBusy(true); setErrors({}); setPv(null);
    try { const i = await save(); setPv(await api(`/payroll-config/types/${type}/${i}/preview`, 'POST', {})); } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const activate = async () => {
    setBusy(true);
    try { await api(`/payroll-config/types/${type}/${id}/activate`, 'POST', { reason }); toast('Configuration activated'); onDone(); } catch (x) { fail(x); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${draft ? 'Edit draft' : 'New version'}: ${label}`} size="lg" onClose={onClose}>
      <div className="space-y-4">
        <TypeForm type={type} data={data} set={(d) => { setData(d); setPv(null); }} meta={meta} errors={errors} />
        <div className="grid grid-cols-2 gap-3">
          <Field label="Effective from" error={errors.effectiveFrom} required><input className={inputCls} type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPv(null); }} /></Field>
          <Field label="Reason for the change" error={errors.reason} required><input className={inputCls} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
        {pv && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-2 text-sm">
            {pv.errors.length ? pv.errors.map((x: Row, i: number) => <p key={i} className="text-rose-600">{x.message}</p>) : <p className="text-emerald-700 dark:text-emerald-400">Valid. Nothing has been changed yet.</p>}
            {pv.warnings.map((w: string, i: number) => <p key={i} className="text-amber-700 dark:text-amber-400">{w}</p>)}
            <p className="text-xs text-slate-500">Effective {fmtDate(pv.preview.effectiveFrom)}. Current: version {pv.preview.current.version || 'default'}.</p>
            {pv.preview.changes.length ? <table className="w-full text-xs"><Th cols={['Setting', 'Current', 'New']} /><tbody>{pv.preview.changes.map((c: Row) => <tr key={c.field}><td className="px-2 py-1">{nice(c.field)}</td><td className="px-2 py-1">{show(c.from)}</td><td className="px-2 py-1 font-medium">{show(c.to)}</td></tr>)}</tbody></table> : <p className="text-xs text-slate-500">No difference from the current configuration.</p>}
            <p className="text-xs text-slate-500">May affect {pv.preview.affectedEmployees} employee(s) and {pv.preview.affectedPeriods.length} open payroll period(s){pv.preview.affectedPeriods.length ? ` (${pv.preview.affectedPeriods.map((p: Row) => p.payrollMonth).join(', ')})` : ''}.{pv.preview.protectedPeriods.length ? ` Finalized: ${pv.preview.protectedPeriods.join(', ')} keep what they used.` : ''}</p>
          </div>)}
        <div className="flex justify-end gap-2"><button className={btnGhost} onClick={onClose}>Close</button><button className={btnGhost} disabled={busy} onClick={preview}>Validate and preview</button><button className={btnPrimary} disabled={busy || !pv || !pv.valid} onClick={activate}>Activate</button></div>
      </div>
    </Modal>
  );
};

const TypePanel: React.FC<{ type: string; meta: Row; onChanged: () => void }> = ({ type, meta, onChanged }) => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll-config/types/${type}`), [type]);
  const [edit, setEdit] = useState<Row | 'new' | null>(null), [ask, setAsk] = useState<{ kind: 'deactivate' | 'restore'; v: Row } | null>(null), [from, setFrom] = useState(today());
  const defaults = meta.types.find((t: Row) => t.type === type).defaults;
  const done = () => { setEdit(null); reload(); onChanged(); };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  const latestActive = data!.items.find((v: Row) => ['active', 'superseded'].includes(v.status));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between"><p className="text-sm text-slate-600 dark:text-slate-300">Current: <b>{data!.current.configured ? `version ${data!.current.version}` : 'built-in default'}</b>{data!.current.effectiveFrom ? ` (from ${fmtDate(data!.current.effectiveFrom)})` : ''}</p><button className={btnPrimary} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />New version</button></div>
      <div className="text-sm rounded-lg bg-slate-50 dark:bg-slate-800/50 p-3">{show(data!.current.data)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <Th cols={['Version', 'Effective from', 'Effective to', 'Status', 'Created by', 'Reason', '']} />
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data!.items.map((v: Row) => (
          <tr key={v.id}><td className={`${td} font-medium`}>{v.version}{v.restoredFrom ? ` (from ${v.restoredFrom})` : ''}</td><td className={td}>{fmtDate(v.effectiveFrom)}</td><td className={td}>{fmtDate(v.effectiveTo)}</td><td className={td}><Badge s={STATUS_TONE[v.status] || 'draft'} label={v.status} /></td><td className={`${td} text-slate-500`}>{v.activatedByName || v.createdByName}</td><td className={`${td} text-slate-500 max-w-60 truncate`}>{v.reason}</td>
            <td className={td}><RowActions>
              {v.status === 'draft' && <IconBtn label="Edit draft" onClick={() => setEdit(v)}><Pencil className="w-4 h-4" /></IconBtn>}
              {latestActive && v.id === latestActive.id && <IconBtn label="Deactivate" danger onClick={() => setAsk({ kind: 'deactivate', v })}><Power className="w-4 h-4" /></IconBtn>}
              {v.status !== 'draft' && <IconBtn label="Restore as a new draft" onClick={() => setAsk({ kind: 'restore', v })}><RotateCcw className="w-4 h-4" /></IconBtn>}
            </RowActions></td></tr>))}</tbody>
      </table></div>
      {!data!.items.length && <p className="text-sm text-slate-500">No version yet. Payroll uses the built-in default.</p>}
      {edit && <VersionEditor type={type} label={data!.label} meta={meta} start={defaults} draft={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onDone={done} />}
      {ask?.kind === 'deactivate' && <ReasonModal title={`Deactivate version ${ask.v.version}`} label="Reason" confirm="Deactivate" danger onClose={() => setAsk(null)} onSubmit={async (reason) => { await api(`/payroll-config/types/${type}/${ask.v.id}/deactivate`, 'POST', { reason }); toast('Deactivated'); reload(); onChanged(); }} />}
      {ask?.kind === 'restore' && (
        <Modal title={`Restore version ${ask.v.version}`} size="sm" onClose={() => setAsk(null)}>
          <Field label="Effective from" required><input className={inputCls} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <p className="text-xs text-slate-500 my-2">Creates a new draft with this version's settings. It takes effect only when activated.</p>
          <ReasonInline onSubmit={async (reason) => { await api(`/payroll-config/types/${type}/${ask.v.id}/restore`, 'POST', { effectiveFrom: from, reason }); toast('Draft created'); setAsk(null); reload(); }} onCancel={() => setAsk(null)} />
        </Modal>)}
    </div>
  );
};
const ReasonInline: React.FC<{ onSubmit: (r: string) => Promise<void>; onCancel: () => void }> = ({ onSubmit, onCancel }) => {
  const toast = useToast(); const [r, setR] = useState('');
  return <div className="space-y-3"><Field label="Reason" required><input className={inputCls} value={r} onChange={(e) => setR(e.target.value)} maxLength={300} /></Field><div className="flex justify-end gap-2"><button className={btnGhost} onClick={onCancel}>Cancel</button><button className={btnPrimary} onClick={async () => { try { await onSubmit(r.trim()); } catch (x) { toast(failMsg(x), 'error'); } }}>Create draft</button></div></div>;
};

// ---------------------------------------------------------------- payroll behaviour of the existing CTC components
const ComponentsPanel: React.FC<{ meta: Row; onChanged: () => void }> = ({ meta, onChanged }) => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api('/payroll-config/components'), []);
  const [c, setC] = useState<Row | null>(null), [b, setB] = useState<Row>({}), [ask, setAsk] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  const flags: Record<string, string> = meta.behaviorFlags;
  const stat = (x: Row) => Object.entries(x.appliesTo).filter(([, v]) => v).map(([k]) => k.toUpperCase()).join(', ') || '—';
  return (
    <div className="space-y-2">
      <p className="text-xs text-slate-500">Components come from the CTC components screen; this sets only how payroll treats them. PF, ESI, Professional Tax, TDS and LWF applicability is read from the statutory configuration and is changed there.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <Th cols={['Code', 'Name', 'Type', 'Frequency', 'In payroll', 'Prorated', 'LOP', 'FnF', 'Arrears', 'Statutory wage for', '']} />
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data!.items.map((x: Row) => (
          <tr key={x.code}><td className={`${td} font-medium`}>{x.code}</td><td className={td}>{x.name}</td><td className={td}>{x.type.replace('_', ' ')}{x.employerContribution ? ' (employer)' : ''}</td><td className={td}>{x.frequency}</td>
            {['payrollApplicable', 'prorate', 'lopApplicable', 'fnfApplicable', 'arrearApplicable'].map((k) => <td key={k} className={td}>{x.behavior[k] ? 'Yes' : <b>No</b>}</td>)}
            <td className={td}>{stat(x)}</td><td className={td}><IconBtn label={`Edit ${x.code}`} onClick={() => { setC(x); setB(x.behavior); }}><Pencil className="w-4 h-4" /></IconBtn></td></tr>))}</tbody>
      </table></div>
      {c && !ask && (
        <Modal title={`Payroll behaviour: ${c.code}`} size="sm" onClose={() => setC(null)}>
          <div className="space-y-2">
            {Object.entries(flags).map(([k, l]) => <Check key={k} label={l} checked={!!b[k]} onChange={(v) => setB({ ...b, [k]: v })} />)}
            <Field label="Treatment">{sel(b.treatment, (v) => setB({ ...b, treatment: v }), { regular: 'Regular', reimbursement: 'Reimbursement' })}</Field>
            <div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => setC(null)}>Cancel</button><button className={btnPrimary} onClick={() => setAsk(true)}>Save</button></div>
          </div>
        </Modal>)}
      {c && ask && <ReasonModal title={`Save ${c.code}`} label="Reason for the change" confirm="Save" onClose={() => { setAsk(false); setC(null); }} onSubmit={async (reason) => { await api(`/payroll-config/components/${c.code}`, 'PUT', { behavior: b, reason }); toast('Component saved'); reload(); onChanged(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- minimum-wage result of a payroll
const WagePanel: React.FC = () => {
  const periods = useAsync<Row>(() => api('/payroll/periods?limit=100'), []);
  const [pid, setPid] = useState('');
  const { data, error } = useAsync<Row>(() => api(`/payroll-config/minimum-wage${qs({ periodId: pid })}`), [pid]);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-500">Rules come from the existing minimum-wage dataset (Minimum Wage screen); payroll only reads them and stores the rule used. Rules without a source are organization-level overrides.</p>
      <select aria-label="Payroll period" className={`${inputCls} !w-auto min-w-56`} value={pid} onChange={(e) => setPid(e.target.value)}><option value="">Choose a payroll period…</option>{periods.data?.items.map((p: Row) => <option key={p.id} value={p.id}>{p.payrollMonth}</option>)}</select>
      {error ? <ErrorState error={error} /> : !data ? <Spinner /> : (
        <>
          {data.period && <div className="space-y-2"><p className="text-sm">{Object.entries(data.period.counts).map(([k, n]) => `${k}: ${n}`).join(' · ') || 'No payroll results'}</p>
            {data.period.rows.length > 0 && <table className="w-full text-sm"><Th cols={['Employee', 'Status', 'Minimum wage', 'Wage period', 'Calculated wage', 'Difference', 'Action']} /><tbody>{data.period.rows.map((r: Row) => <tr key={r.employeeCode}><td className={td}>{r.employeeCode}</td><td className={td}>{r.status}</td><td className={td}>{r.applicableMinimumWage ?? '—'}</td><td className={td}>{r.wagePeriod || '—'}</td><td className={td}>{r.calculatedWage ?? '—'}</td><td className={td}>{r.difference ?? '—'}</td><td className={td}>{r.action}</td></tr>)}</tbody></table>}</div>}
          <p className="text-xs text-slate-500">{data.rules.length} rule(s): {data.rules.filter((r: Row) => r.origin !== 'Organization override').length} from the dataset, {data.rules.filter((r: Row) => r.origin === 'Organization override').length} organization override(s). <a className="text-brand-600 hover:underline" href="#/minimum-wage">Manage rules</a></p>
        </>)}
    </div>
  );
};

const HistoryPanel: React.FC = () => {
  const { data, error, loading } = useAsync<Row>(() => api('/payroll-config/history?limit=200'), []);
  const [open, setOpen] = useState<string | null>(null);
  if (error) return <ErrorState error={error} />;
  if (loading && !data) return <Spinner />;
  if (!data!.items.length) return <EmptyState title="No configuration changes yet" />;
  return (
    <div className={`${card} overflow-x-auto`}><table className="w-full text-sm">
      <Th cols={['When', 'Configuration', 'Action', 'Version', 'Effective from', 'By', 'Reason', '']} />
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data!.items.flatMap((h: Row) => [
        <tr key={h.id}><td className={`${td} whitespace-nowrap text-slate-500`}>{fmtDateTime(h.changedAt)}</td><td className={td}>{h.type}{['component', 'calendar'].includes(h.type) ? ` (${h.configurationId.length > 12 ? 'period' : h.configurationId})` : ''}</td><td className={td}>{h.action}</td><td className={td}>{h.version ?? '—'}</td><td className={td}>{fmtDate(h.effectiveFrom)}</td><td className={td}>{h.changedByName}</td><td className={`${td} text-slate-500 max-w-60 truncate`}>{h.reason}</td>
          <td className={td}><button className="text-brand-600 hover:underline" onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? 'Hide' : 'Details'}</button></td></tr>,
        open === h.id && <tr key={`${h.id}d`}><td colSpan={8} className="px-4 py-2 bg-slate-50 dark:bg-slate-800/40 text-xs space-y-1"><p><b>Previous:</b> {show(h.previousValue)}</p><p><b>New:</b> {show(h.newValue)}</p></td></tr>])}</tbody>
    </table></div>
  );
};

// ---------------------------------------------------------------- page
const VERSIONED = ['frequency', 'cutoffs', 'proration', 'rounding', 'lock'];
const LINKS: Record<string, [string, string]> = { calendar: ['payroll-periods', 'Open payroll periods'], statutory: ['statutory-config', 'Open statutory configuration'], tax: ['statutory-config', 'Open statutory configuration (TDS)'], fnf: ['fnf', 'Open FnF'], processing: ['payroll-process', 'Open Process Payroll (Payroll settings)'] };

export const PayrollConfigPage: React.FC = () => {
  const [tab, setTab] = useState('Configuration'), [key, setKey] = useState<string | null>(null);
  const dash = useAsync<Row>(() => api('/payroll-config/dashboard'), []);
  const meta = useAsync<Row>(() => api('/payroll-config/meta'), []);
  const error = dash.error || meta.error;
  const open = dash.data?.items.find((i: Row) => i.key === key);
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll Configuration" subtitle="Payroll rules in one place. Changes are validated, versioned and effective-dated; finalized payroll keeps the configuration it was calculated with." />
      <Tabs tabs={['Configuration', 'Change history']} value={tab} onChange={setTab} />
      {tab === 'Change history' ? <HistoryPanel /> : error ? <ErrorState error={error} onRetry={() => { dash.reload(); meta.reload(); }} /> : !dash.data || !meta.data ? <Spinner /> : (
        <>
          <div className={`${card} overflow-x-auto`}><table className="w-full text-sm">
            <Th cols={['Configuration', 'Status', 'Effective from', 'Version', 'Last updated', 'Updated by', 'Summary', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{dash.data.items.map((i: Row) => (
              <tr key={i.key} className={key === i.key ? 'bg-brand-50/50 dark:bg-slate-800/50' : ''}>
                <td className={`${td} font-medium`}>{i.label}</td><td className={td}><Badge s={STATUS_TONE[i.status] || 'draft'} label={i.status} /></td><td className={td}>{fmtDate(i.effectiveFrom)}</td><td className={td}>{i.version ?? '—'}</td><td className={`${td} whitespace-nowrap`}>{fmtDate(i.updatedAt)}</td><td className={td}>{i.updatedByName || '—'}</td><td className={`${td} text-slate-500`}>{i.summary || ''}</td>
                <td className={td}>{VERSIONED.includes(i.key) || ['components', 'minimumWage'].includes(i.key) ? <button className="text-brand-600 hover:underline" onClick={() => setKey(key === i.key ? null : i.key)}>{key === i.key ? 'Close' : 'Manage'}</button> : LINKS[i.key] && <a className="text-brand-600 hover:underline whitespace-nowrap" href={`#/${LINKS[i.key][0]}`}>Open</a>}</td></tr>))}</tbody>
          </table></div>
          <div className={`${card} p-4`}>
            <Section title="Configuration check">{dash.data.check.ok ? <p className="text-sm text-emerald-700 dark:text-emerald-400">No problems found in the statutory, tax, PF, minimum-wage and FnF configuration.</p> : <ul className="text-sm space-y-1 list-disc pl-5">{dash.data.check.issues.map((x: Row, n: number) => <li key={n}><b>{x.area}:</b> {x.message}</li>)}</ul>}</Section>
          </div>
          {open && (
            <div className={`${card} p-4 space-y-3`}>
              <h3 className="text-sm font-semibold flex items-center gap-2"><History className="w-4 h-4" />{open.label}</h3>
              {VERSIONED.includes(open.key) ? <TypePanel key={open.key} type={open.key} meta={meta.data} onChanged={dash.reload} /> : open.key === 'components' ? <ComponentsPanel meta={meta.data} onChanged={dash.reload} /> : <WagePanel />}
            </div>)}
        </>)}
    </div>
  );
};
