// Super Admin → Payroll → Full & Final Settlement: settlements, exits, configuration, and the review screen of one settlement.
// The server decides everything (rights, status flow, calculation); these screens only show it and send the Super Admin's requests.
// An employee sees their own finalized settlement (when the organization enables it) on My FnF.
import React, { useState } from 'react';
import { CheckCircle2, Download, Play, Plus, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { api, ApiError, download, fmtDate, fmtDateTime, qs } from '../api';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';
import { Tabs, failMsg } from './Rules';
import { Row } from './Shifts';
import { Badge, KV, money, ReasonModal, Section, Stat, td } from './Payroll';

const label = (s?: string) => (s || '').replace(/_/g, ' ');
const tbody = 'divide-y divide-slate-100 dark:divide-slate-800';
const STATUS: Record<string, string> = { draft: 'Draft', under_calculation: 'Under Calculation', under_review: 'Under Review', approved: 'Approved', settled: 'Settled', cancelled: 'Cancelled' };
const PAY: Record<string, string> = { pending: 'Pending', ready_for_payment: 'Ready for Payment', payment_initiated: 'Payment Initiated', paid: 'Paid', failed: 'Failed', cancelled: 'Cancelled' };
const TONES: Record<string, string> = { settled: 'finalized', paid: 'finalized', failed: 'failed', under_calculation: 'processing' };
const Tone: React.FC<{ s: string; map: Record<string, string> }> = ({ s, map }) => <Badge s={TONES[s] || s} label={map[s] || label(s)} />;
const go = (p: string) => { location.hash = `#/${p}`; };
const submit = async (toast: (m: string, t?: 'error') => void, fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); return true; } catch (x) { toast(failMsg(x), 'error'); return false; } };

// ---------------------------------------------------------------- list, exits, configuration
const Settlements: React.FC = () => {
  const toast = useToast();
  const [status, setStatus] = useState(''), [q, setQ] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/fnf/cases${qs({ status, q: dq, page, limit: 20 })}`), [status, dq, page]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employee" />
        <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={Object.entries(STATUS).map(([value, l]) => ({ value, label: l }))} />
        <button className={`${btnGhost} ml-auto`} onClick={() => submit(toast, () => download(`/payroll/fnf/history${qs({ status, q: dq, format: 'csv' })}`, 'fnf-history.csv'))}><Download className="w-4 h-4" />Export</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No settlements" hint="Start one from the Exits tab." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Employee', 'Last working date', 'Settlement date', 'Status', 'Gross settlement', 'Net settlement', 'Approval', 'Payment', '']} />
            <tbody className={tbody}>{data.items.map((r: Row) => (
              <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={td}><span className="font-medium">{r.employeeName}</span> <span className="text-xs text-slate-500 font-mono">{r.employeeCode}</span></td>
                <td className={td}>{fmtDate(r.lastWorkingDate)}</td><td className={td}>{fmtDate(r.settlementDate)}</td>
                <td className={td}><Tone s={r.status} map={STATUS} />{r.blockingExceptions > 0 && <span className="ml-2 text-xs text-rose-600">{r.blockingExceptions} blocking</span>}</td>
                <td className={`${td} tabular-nums`}>{money(r.gross)}</td><td className={`${td} tabular-nums font-medium`}>{money(r.netPayable)}</td>
                <td className={`${td} capitalize`}>{r.approvalStatus}</td><td className={td}><Tone s={r.paymentStatus} map={PAY} /></td>
                <td className={td}><a className="text-brand-600 hover:underline" href={`#/fnf/${r.id}`}>Open</a></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
    </div>
  );
};

const Exits: React.FC = () => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api('/payroll/fnf/exits'), []);
  const [busy, setBusy] = useState('');
  const start = async (e: Row) => {
    setBusy(e.employeeId);
    try { const r = await api('/payroll/fnf/cases', 'POST', { employeeId: e.employeeId }); go(`fnf/${r.case.id}`); } catch (x) { toast(failMsg(x), 'error'); reload(); } finally { setBusy(''); }
  };
  return (
    <div className={`${card} overflow-hidden`}>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No employees waiting for settlement" hint="Employees appear here once a separation has been recorded." /> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <Th cols={['Employee', 'Department', 'Designation', 'Joined', 'Resignation', 'Last working date', 'Reason', 'Notice (days)', 'Served', 'Short', 'Exit status', '']} />
          <tbody className={tbody}>{data.items.map((e: Row) => (
            <tr key={e.employeeId}><td className={td}><span className="font-medium">{e.name}</span> <span className="text-xs text-slate-500 font-mono">{e.employeeCode}</span></td><td className={td}>{e.department}</td><td className={td}>{e.designation}</td>
              <td className={td}>{fmtDate(e.dateOfJoining)}</td><td className={td}>{fmtDate(e.resignationDate)}</td><td className={td}>{e.lastWorkingDate ? fmtDate(e.lastWorkingDate) : <span className="text-rose-600">Missing</span>}</td>
              <td className={`${td} max-w-[12rem] truncate`} title={e.exitReason}>{e.exitReason || '—'}</td><td className={td}>{e.noticePeriodDays}</td><td className={td}>{e.noticeServedDays}</td><td className={td}>{e.noticeShortfallDays}</td><td className={`${td} capitalize`}>{label(e.exitStatus)}</td>
              <td className={td}><button className={btnPrimary} disabled={busy === e.employeeId} onClick={() => start(e)}><Plus className="w-4 h-4" />Create FnF</button></td></tr>))}</tbody>
        </table></div>)}
    </div>
  );
};

const Config: React.FC = () => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api('/payroll/fnf/config'), []);
  const [f, setF] = useState<Row | null>(null), [busy, setBusy] = useState(false);
  const cfg = f || data?.config;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!cfg) return null;
  const cat = data!.catalogs;
  const set = (k: string, v: unknown) => setF({ ...cfg, [k]: v });
  const setRule = (i: number, k: string, v: unknown) => set('leaveEncashment', cfg.leaveEncashment.map((r: Row, j: number) => (j === i ? { ...r, [k]: v } : r)));
  const codes = (cur: string[] = [], onChange: (v: string[]) => void) => (
    <select multiple className={`${inputCls} h-24`} value={cur} onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value))}>{cat.components.map((c: Row) => <option key={c.code} value={c.code}>{c.name} ({c.code})</option>)}</select>
  );
  const save = async () => { setBusy(true); const ok = await submit(toast, () => api('/payroll/fnf/config', 'PUT', cfg), 'Configuration saved'); setBusy(false); if (ok) { setF(null); reload(); } };
  return (
    <div className="space-y-4">
      <div className={`${card} p-4 space-y-4`}>
        <p className="text-sm font-semibold">Notice period</p>
        <div className="grid sm:grid-cols-4 gap-3">
          <Field label="Default notice period (days)"><input className={inputCls} type="number" min={0} max={365} value={cfg.noticePeriodDays} onChange={(e) => set('noticePeriodDays', +e.target.value)} /></Field>
          {cat.exitTypes.map((t: string) => <Field key={t} label={`${label(t)}: shortfall is a`}><select className={inputCls} value={cfg.noticeRules[t]} onChange={(e) => set('noticeRules', { ...cfg.noticeRules, [t]: e.target.value })}>{cat.noticeModes.map((m: string) => <option key={m} value={m}>{m === 'recovery' ? 'Recovery' : m === 'payout' ? 'Payout' : 'No settlement'}</option>)}</select></Field>)}
          <Field label="Notice rate is built from" hint="None chosen = every monthly earning" className="sm:col-span-2">{codes(cfg.noticeBasisCodes, (v) => set('noticeBasisCodes', v))}</Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!cfg.employeeAccess} onChange={(e) => set('employeeAccess', e.target.checked)} />Employees may see their own finalized FnF</label>
      </div>
      <div className={`${card} p-4 space-y-3`}>
        <div className="flex items-center"><p className="text-sm font-semibold">Leave encashment rules</p><button className={`${btnGhost} ml-auto`} onClick={() => set('leaveEncashment', [...cfg.leaveEncashment, { leaveTypeId: cat.leaveTypes[0]?.id || '', enabled: true, basisCodes: [], rounding: { mode: 'nearest', to: 1 }, minBalance: 0, minServiceMonths: 0, exitTypes: [] }])}><Plus className="w-4 h-4" />Add rule</button></div>
        {!cfg.leaveEncashment.length && <p className="text-sm text-slate-500">No leave type is encashed in a settlement.</p>}
        {cfg.leaveEncashment.map((r: Row, i: number) => (
          <div key={i} className="border border-slate-200 dark:border-slate-700 rounded-lg p-3 grid sm:grid-cols-4 gap-3">
            <Field label="Leave type"><select className={inputCls} value={r.leaveTypeId} onChange={(e) => setRule(i, 'leaveTypeId', e.target.value)}>{cat.leaveTypes.map((t: Row) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
            <Field label="Maximum days" hint="Blank = whole balance"><input className={inputCls} type="number" min={0} value={r.maxDays ?? ''} onChange={(e) => setRule(i, 'maxDays', e.target.value === '' ? undefined : +e.target.value)} /></Field>
            <Field label="Balance kept (days)"><input className={inputCls} type="number" min={0} value={r.minBalance ?? 0} onChange={(e) => setRule(i, 'minBalance', +e.target.value)} /></Field>
            <Field label="Minimum service (months)"><input className={inputCls} type="number" min={0} value={r.minServiceMonths ?? 0} onChange={(e) => setRule(i, 'minServiceMonths', +e.target.value)} /></Field>
            <Field label="Days in a month" hint="Blank = the payroll divisor"><input className={inputCls} type="number" min={1} value={r.divisor ?? ''} onChange={(e) => setRule(i, 'divisor', e.target.value === '' ? undefined : +e.target.value)} /></Field>
            <Field label="Rounding"><div className="flex gap-2"><select className={inputCls} value={r.rounding?.mode} onChange={(e) => setRule(i, 'rounding', { ...r.rounding, mode: e.target.value })}>{cat.rounding.map((m: string) => <option key={m} value={m}>{m}</option>)}</select><input className={`${inputCls} w-20`} type="number" min={0.01} step="any" value={r.rounding?.to ?? 1} onChange={(e) => setRule(i, 'rounding', { ...r.rounding, to: +e.target.value })} /></div></Field>
            <Field label="Effective from"><input className={inputCls} type="date" value={r.effectiveFrom || ''} onChange={(e) => setRule(i, 'effectiveFrom', e.target.value)} /></Field>
            <Field label="Effective to"><input className={inputCls} type="date" value={r.effectiveTo || ''} onChange={(e) => setRule(i, 'effectiveTo', e.target.value)} /></Field>
            <Field label="Applicable components" hint="None = every monthly earning" className="sm:col-span-2">{codes(r.basisCodes, (v) => setRule(i, 'basisCodes', v))}</Field>
            <Field label="Exit types" hint="None = all">{<select multiple className={`${inputCls} h-24`} value={r.exitTypes || []} onChange={(e) => setRule(i, 'exitTypes', [...e.target.selectedOptions].map((o) => o.value))}>{cat.exitTypes.map((t: string) => <option key={t} value={t}>{label(t)}</option>)}</select>}</Field>
            <div className="flex items-end justify-between"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={r.enabled !== false} onChange={(e) => setRule(i, 'enabled', e.target.checked)} />Enabled</label><button className={btnGhost} onClick={() => set('leaveEncashment', cfg.leaveEncashment.filter((_: Row, j: number) => j !== i))}><Trash2 className="w-4 h-4" />Remove</button></div>
          </div>))}
      </div>
      <div className="flex justify-end gap-2">{f && <button className={btnGhost} onClick={() => setF(null)}>Discard changes</button>}<button className={btnPrimary} disabled={busy || !f} onClick={save}>Save configuration</button></div>
    </div>
  );
};

export const FnfPage: React.FC = () => {
  const [tab, setTab] = useState('Settlements');
  return (
    <div className="space-y-4">
      <PageHeader title="Full & Final Settlement" subtitle="Settle an exiting employee's salary, leave, notice, pending pay and recoveries." />
      <Tabs tabs={['Settlements', 'Exits', 'Configuration']} value={tab} onChange={setTab} />
      {tab === 'Settlements' ? <Settlements /> : tab === 'Exits' ? <Exits /> : <Config />}
    </div>
  );
};

// ---------------------------------------------------------------- adjustments
const AdjustModal: React.FC<{ id: string; kind: string; preset?: Row; catalogs?: Row; onClose: () => void; onDone: () => void }> = ({ id, kind, preset = {}, onClose, onDone }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>({ mode: '', amount: '', days: '', key: '', label: '', reason: '', ...preset }), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body: Row = { kind, mode: f.mode, key: f.key, label: f.label, reason: f.reason };
    if (f.amount !== '') body.amount = +f.amount;
    if (f.days !== '') body.days = +f.days;
    try { await api(`/payroll/fnf/cases/${id}/adjustments`, 'POST', body); toast('Saved and recalculated'); onDone(); onClose(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const title = { leave_encashment: 'Adjust leave encashment', notice: 'Adjust notice settlement', recovery: 'Recovery', pending_item: 'Review pending item', earning: 'Add an earning', deduction: 'Add a deduction' }[kind] || 'Adjustment';
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        {kind === 'leave_encashment' && <Field label="Days to encash" error={errors.days}><input className={inputCls} type="number" min={0} step="0.5" value={f.days} onChange={(e) => set('days', e.target.value)} autoFocus /></Field>}
        {kind === 'notice' && <><Field label="Action" error={errors.mode}><select className={inputCls} value={f.mode} onChange={(e) => set('mode', e.target.value)}><option value="">Choose…</option><option value="waive">Waive the whole amount</option><option value="override">Set the amount</option></select></Field>
          {f.mode === 'override' && <Field label="Amount" error={errors.amount}><input className={inputCls} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>}</>}
        {kind === 'recovery' && <>{f.mode === 'add' && <><Field label="Type" error={errors.key}><select className={inputCls} value={f.key} onChange={(e) => set('key', e.target.value)}><option value="">Choose…</option><option value="advance">Salary advance</option><option value="excess_payment">Excess salary payment</option><option value="other_recovery">Other recovery</option></select></Field><Field label="Description"><input className={inputCls} value={f.label} maxLength={80} onChange={(e) => set('label', e.target.value)} /></Field></>}
          <Field label="Amount recovered now" error={errors.amount}><input className={inputCls} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field></>}
        {kind === 'pending_item' && <><p className="text-sm">{f.itemLabel} <b>{money(f.itemAmount)}</b></p><Field label="Decision" error={errors.mode}><select className={inputCls} value={f.mode} onChange={(e) => set('mode', e.target.value)}><option value="">Choose…</option><option value="include">Include in the settlement</option><option value="exclude">Leave out of the settlement</option></select></Field>
          {f.mode === 'include' && <Field label="Amount to pay" hint="Blank = the pending amount" error={errors.amount}><input className={inputCls} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>}</>}
        {kind === 'earning' && <><Field label="Type" error={errors.key}><select className={inputCls} value={f.key} onChange={(e) => set('key', e.target.value)}><option value="">Choose…</option>{['bonus', 'incentive', 'variable_pay', 'reimbursement', 'other_earning', 'arrears'].map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field><Field label="Description"><input className={inputCls} value={f.label} maxLength={80} onChange={(e) => set('label', e.target.value)} /></Field><Field label="Amount" error={errors.amount}><input className={inputCls} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field></>}
        {kind === 'deduction' && <><Field label="Description"><input className={inputCls} value={f.label} maxLength={80} onChange={(e) => set('label', e.target.value)} /></Field><Field label="Amount" error={errors.amount}><input className={inputCls} type="number" min={0} step="0.01" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field></>}
        <Field label="Reason" error={errors.reason} required><textarea className={inputCls} rows={2} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------- one settlement
const Lines: React.FC<{ title: string; lines: Row[]; total?: [string, number] }> = ({ title, lines, total }) => (
  <div className={`${card} p-4`}>
    <p className="text-sm font-semibold mb-2">{title}</p>
    {!lines.length ? <p className="text-sm text-slate-500">None</p> : <table className="w-full text-sm"><tbody className={tbody}>{lines.map((l, i) => <tr key={i} className="align-top"><td className="py-1.5 pr-3"><div>{l.label}</div><div className="text-xs text-slate-500">{l.source}</div></td><td className="py-1.5 text-right tabular-nums whitespace-nowrap">{money(l.amount)}</td></tr>)}</tbody></table>}
    {total && <div className="flex justify-between font-semibold text-sm border-t border-slate-200 dark:border-slate-700 mt-2 pt-2"><span>{total[0]}</span><span className="tabular-nums">{money(total[1])}</span></div>}
  </div>
);

export const FnfCasePage: React.FC<{ id: string }> = ({ id }) => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/fnf/cases/${id}`), [id]);
  const [tab, setTab] = useState('Summary'), [modal, setModal] = useState<Row | null>(null), [busy, setBusy] = useState(false);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const c = data.case, calc = data.calculation, b = calc?.breakdown, t = calc?.totals;
  const act = async (path: string, body: Row = {}, ok?: string) => { setBusy(true); await submit(toast, () => api(`/payroll/fnf/cases/${id}/${path}`, 'POST', body), ok); setBusy(false); reload(); };
  const editable = ['draft', 'under_review'].includes(c.status), live = ['approved', 'settled'].includes(c.status);
  const blocking = (data.exceptions as Row[]).filter((x) => x.severity === 'error').length;
  const reasonAction = (title: string, path: string, confirm: string, danger = false, ok = '') => setModal({ reason: { title, path, confirm, danger, ok } });
  return (
    <div className="space-y-4">
      <PageHeader title={`${c.employeeName} · ${c.employeeCode}`} subtitle={`${c.department || ''} ${c.designation ? '· ' + c.designation : ''}`} actions={
        <div className="flex flex-wrap gap-2">
          <a className={btnGhost} href="#/fnf">Back</a>
          {editable && <button className={btnGhost} disabled={busy} onClick={() => act('calculate', {}, 'Calculated')}><Play className="w-4 h-4" />{c.calcVersion ? 'Recalculate' : 'Calculate'}</button>}
          {c.status === 'under_review' && <><button className={btnPrimary} disabled={busy || blocking > 0} title={blocking ? 'Resolve the blocking exceptions first' : ''} onClick={() => act('approve', {}, 'Approved')}><CheckCircle2 className="w-4 h-4" />Approve</button><button className={btnGhost} onClick={() => reasonAction('Reject settlement', 'reject', 'Reject', false, 'Rejected')}><XCircle className="w-4 h-4" />Reject</button></>}
          {c.status === 'approved' && <button className={btnPrimary} disabled={busy} onClick={() => act('finalize', {}, 'Finalized')}><CheckCircle2 className="w-4 h-4" />Finalize</button>}
          {live && <><button className={btnGhost} onClick={() => submit(toast, () => download(`/payroll/fnf/cases/${id}/statement`, `fnf-${c.employeeCode}.pdf`))}><Download className="w-4 h-4" />Download FnF Statement</button><button className={btnGhost} onClick={() => reasonAction('Reopen settlement', 'reopen', 'Reopen and recalculate', false, 'Reopened: review and approve again')}><RotateCcw className="w-4 h-4" />Reopen</button></>}
          {!['settled', 'cancelled'].includes(c.status) && <button className={btnDanger} onClick={() => reasonAction('Cancel settlement', 'cancel', 'Cancel settlement', true, 'Cancelled')}>Cancel</button>}
        </div>} />
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className={`${card} p-4`}><p className="text-xs text-slate-500">Status</p><div className="mt-1"><Tone s={c.status} map={STATUS} /></div></div>
        <div className={`${card} p-4`}><p className="text-xs text-slate-500">Payment</p><div className="mt-1"><Tone s={c.paymentStatus} map={PAY} /></div></div>
        <Stat label="Gross settlement" value={money(t?.gross)} /><Stat label="Total deductions" value={money(t?.totalDeductions)} /><Stat label="Net FnF payable" value={money(t?.net)} /><Stat label="Total employer cost" value={money(t?.employerCost)} hint={`Employer contributions ${money(t?.employerContributions)}`} />
      </div>
      {!editable && c.status !== 'cancelled' && <p className="text-xs text-slate-600 bg-slate-50 dark:bg-slate-800/50 rounded px-3 py-2">This settlement is {STATUS[c.status].toLowerCase()} and read-only. Reopen it, with a reason, to change it; it will be recalculated and must be approved again.</p>}
      {c.rejectedReason && c.status === 'draft' && <p className="text-xs text-amber-700 bg-amber-50 rounded px-3 py-2">Rejected: {c.rejectedReason}</p>}
      <Tabs tabs={['Summary', 'Breakdown', 'Reconciliation', 'Pending & Recoveries', `Exceptions (${data.exceptions.length})`, 'History', 'Payment']} value={tab} onChange={setTab} />

      {tab === 'Summary' && <div className="space-y-4">
        <Section title="Exit details"><KV rows={[['Resignation date', fmtDate(c.resignationDate)], ['Last working date', c.lastWorkingDate ? fmtDate(c.lastWorkingDate) : '—'], ['Exit type', <span className="capitalize">{c.exit?.exitType || '—'}</span>], ['Exit status', <span className="capitalize">{label(c.exit?.exitStatus)}</span>],
          ['Joined', fmtDate(c.exit?.dateOfJoining)], ['Reason', c.exit?.exitReason || '—'], ['Notice period (days)', c.exit?.noticePeriodDays], ['Notice served / short', `${c.exit?.noticeServedDays} / ${c.exit?.noticeShortfallDays}`]]} /></Section>
        {b?.salary && <Section title="Salary and attendance"><KV rows={[['Final salary period', b.salary.paidInPayroll ? `Paid in the ${b.salary.month} payroll` : `${fmtDate(b.salary.period.from)} – ${fmtDate(b.salary.period.to)}`], ['Monthly gross', money(b.salary.monthlyGross)], ['Employed days', b.salary.lop?.employedDays ?? '—'], ['Payable days', b.salary.lop?.payableDays ?? '—'],
          ['Loss of pay (days)', b.salary.lop?.days ?? 0], ['Present / absent', b.salary.attendance ? `${b.salary.attendance.present} / ${b.salary.attendance.absent}` : '—'], ['Paid / unpaid leave', b.salary.leave ? `${b.salary.leave.paidLeave} / ${b.salary.leave.unpaidLeave}` : '—'], ['Proration', b.salary.proration ? `${label(b.salary.proration.method)}, divisor ${b.salary.proration.divisor}` : '—']]} /></Section>}
        <Section title="Settlement"><KV rows={[['Calculation date', fmtDate(c.calculationDate)], ['Settlement date', fmtDate(c.settlementDate)], ['Calculation version', c.calcVersion || '—'], ['Approved by', c.approvedByName ? `${c.approvedByName} · ${fmtDateTime(c.approvedAt)}` : '—']]} /></Section>
        {editable && <div className="flex gap-2"><button className={btnGhost} onClick={() => setModal({ adjust: { kind: 'earning' } })}><Plus className="w-4 h-4" />Add earning</button><button className={btnGhost} onClick={() => setModal({ adjust: { kind: 'deduction' } })}><Plus className="w-4 h-4" />Add deduction</button></div>}
      </div>}

      {tab === 'Breakdown' && (!b ? <EmptyState title="Not calculated yet" hint="Calculate the settlement to see its breakdown." /> : <div className="space-y-4">
        <div className="grid lg:grid-cols-2 gap-4">
          <Lines title="Earnings" lines={b.earnings.filter((l: Row) => l.amount || l.group === 'finalSalary')} total={['Gross settlement', t.gross]} />
          <div className="space-y-4"><Lines title="Deductions" lines={b.deductions} total={['Total deductions', t.totalDeductions]} />
            <div className={`${card} p-4 space-y-1 text-sm`}><div className="flex justify-between"><span>Statutory deductions (PF, ESI, PT, LWF)</span><span className="tabular-nums">{money(t.statutoryDeductions)}</span></div><div className="flex justify-between"><span>Tax (TDS)</span><span className="tabular-nums">{money(t.tax)}</span></div>
              <div className="flex justify-between font-semibold border-t border-slate-200 dark:border-slate-700 pt-1"><span>Net FnF payable</span><span className="tabular-nums">{money(t.net)}</span></div></div></div>
        </div>
        <Lines title="Employer contributions" lines={b.employerContributions.map((e: Row) => ({ ...e, source: 'Statutory payroll engine' }))} total={['Total employer contributions', t.employerContributions]} />
      </div>)}

      {tab === 'Reconciliation' && (!calc ? <EmptyState title="Not calculated yet" /> : <div className="space-y-3">
        <KV rows={[['Last working date', fmtDate(calc.reconciliation.lastWorkingDate)], ['Payable days', calc.reconciliation.payableDays ?? '—'], ['LOP days', calc.reconciliation.lopDays], ['Salary structure monthly gross', money(calc.reconciliation.salaryStructure?.monthlyGross)],
          ['Pending earnings', money(calc.reconciliation.pendingEarnings)], ['Pending deductions', money(calc.reconciliation.pendingDeductions)], ['Existing recoveries', money(calc.reconciliation.existingRecoveries)], ['Final salary paid in payroll', calc.reconciliation.payroll?.finalSalaryPaid ? 'Yes' : 'No']]} />
        <Section title="Leave balances (from the leave ledger)">{calc.reconciliation.leaveBalances.length ? <ul className="text-sm">{calc.reconciliation.leaveBalances.map((l: Row) => <li key={l.leaveType}>{l.leaveType}: {l.available} day(s)</li>)}</ul> : <p className="text-sm text-slate-500">No paid leave balance.</p>}</Section>
        <Section title="Flags">{calc.reconciliation.flags.length ? <ul className="text-sm space-y-1">{calc.reconciliation.flags.map((x: Row, i: number) => <li key={i} className={x.severity === 'error' ? 'text-rose-700' : 'text-amber-700'}>{x.message}</li>)}</ul> : <p className="text-sm text-slate-500">Nothing missing or conflicting.</p>}</Section>
      </div>)}

      {tab === 'Pending & Recoveries' && (!b ? <EmptyState title="Not calculated yet" /> : <div className="space-y-4">
        <Section title="Leave encashment">{b.leaveEncashment.length ? <table className="w-full text-sm"><Th cols={['Leave type', 'Available', 'Encashable', 'Days paid', 'Rate / day', 'Amount', '']} /><tbody className={tbody}>{b.leaveEncashment.map((l: Row) => <tr key={l.leaveTypeId}><td className={td}>{l.leaveType}<div className="text-xs text-slate-500">{l.note || l.source}</div></td><td className={td}>{l.available}</td><td className={td}>{l.encashableDays}</td><td className={td}>{l.days}</td><td className={`${td} tabular-nums`}>{money(l.perDay)}</td><td className={`${td} tabular-nums`}>{money(l.amount)}</td><td className={td}>{editable && <button className="text-brand-600 hover:underline" onClick={() => setModal({ adjust: { kind: 'leave_encashment', preset: { key: l.leaveTypeId, mode: 'override', days: l.days } } })}>Adjust</button>}</td></tr>)}</tbody></table> : <p className="text-sm text-slate-500">No leave type is configured for encashment for this exit.</p>}</Section>
        <Section title="Notice period">{b.notice && <div className={`${card} p-4 text-sm space-y-1`}><p>Notice {b.notice.periodDays} day(s) · served {b.notice.servedDays} · remaining {b.notice.remainingDays} · <b className="capitalize">{b.notice.direction === 'none' ? 'no settlement' : b.notice.direction}</b>: {money(b.notice.amount)} <span className="text-slate-500">(calculated {money(b.notice.calculated)})</span></p><p className="text-xs text-slate-500">{b.notice.source}</p>{editable && b.notice.direction !== 'none' && <button className="text-brand-600 hover:underline" onClick={() => setModal({ adjust: { kind: 'notice' } })}>Waive or adjust</button>}</div>}</Section>
        <Section title="Pending payroll components">{b.pending.length ? <table className="w-full text-sm"><Th cols={['Item', 'Source', 'Amount', 'Decision', '']} /><tbody className={tbody}>{b.pending.map((p: Row) => <tr key={p.key}><td className={td}>{p.label}</td><td className={`${td} text-xs text-slate-500`}>{p.source}</td><td className={`${td} tabular-nums`}>{money(p.amount)}</td><td className={td}>{p.state === 'unreviewed' ? <span className="text-amber-700">Not reviewed</span> : p.state === 'included' ? `Included (${money(p.paidAmount)})` : 'Left out'}{p.decision && <div className="text-xs text-slate-500">{p.decision.by}: {p.decision.reason}</div>}</td><td className={td}>{editable && <button className="text-brand-600 hover:underline" onClick={() => setModal({ adjust: { kind: 'pending_item', preset: { key: p.key, itemLabel: p.label, itemAmount: p.amount } } })}>Review</button>}</td></tr>)}</tbody></table> : <p className="text-sm text-slate-500">Nothing is pending.</p>}</Section>
        <Section title="Recoveries"><div className="flex justify-end mb-2">{editable && <button className={btnGhost} onClick={() => setModal({ adjust: { kind: 'recovery', preset: { mode: 'add' } } })}><Plus className="w-4 h-4" />Add recovery</button>}</div>{b.recoveries.length ? <table className="w-full text-sm"><Th cols={['Recovery', 'Original', 'Already recovered', 'Outstanding', 'Recovered through FnF', 'Remaining', '']} /><tbody className={tbody}>{b.recoveries.map((r: Row, i: number) => <tr key={i}><td className={td}>{label(r.recoveryType)}<div className="text-xs text-slate-500">{r.source}</div></td><td className={`${td} tabular-nums`}>{money(r.originalAmount)}</td><td className={`${td} tabular-nums`}>{money(r.alreadyRecovered)}</td><td className={`${td} tabular-nums`}>{money(r.outstanding)}</td><td className={`${td} tabular-nums font-medium`}>{money(r.recoveredInFnf)}</td><td className={`${td} tabular-nums`}>{money(r.remaining)}</td><td className={td}>{editable && r.recoveryId && <button className="text-brand-600 hover:underline" onClick={() => setModal({ adjust: { kind: 'recovery', preset: { key: r.recoveryId, mode: 'override', amount: r.recoveredInFnf } } })}>Adjust</button>}</td></tr>)}</tbody></table> : <p className="text-sm text-slate-500">No recoveries.</p>}</Section>
      </div>)}

      {tab.startsWith('Exceptions') && (data.exceptions.length ? <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>{data.exceptions.map((x: Row) => <div key={x.id} className="p-3 text-sm flex gap-3"><Badge s={x.severity === 'error' ? 'failed' : 'under_review'} label={x.severity === 'error' ? 'Blocking' : 'Warning'} /><div><p>{x.message}</p><p className="text-xs text-slate-500">{label(x.code)}</p></div></div>)}</div> : <EmptyState title="No exceptions" hint="Nothing blocks approval." />)}

      {tab === 'History' && <div className="space-y-4">
        <Section title="Adjustments"><div className={`${card} overflow-hidden`}>{data.adjustments.length ? <table className="w-full text-sm"><Th cols={['When', 'By', 'Kind', 'Detail', 'Reason', '']} /><tbody className={tbody}>{data.adjustments.map((a: Row) => <tr key={a.id} className={a.status === 'voided' ? 'opacity-50' : ''}><td className={`${td} whitespace-nowrap`}>{fmtDateTime(a.createdAt)}</td><td className={td}>{a.createdByName}</td><td className={`${td} capitalize`}>{label(a.kind)}</td><td className={td}>{a.mode}{a.amount != null ? ` · ${money(a.amount)}` : ''}{a.days != null ? ` · ${a.days} day(s)` : ''}{a.label ? ` · ${a.label}` : ''}</td><td className={td}>{a.reason}{a.status === 'voided' && <div className="text-xs">Voided by {a.voidedByName}: {a.voidReason}</div>}</td>
          <td className={td}>{editable && a.status === 'active' && <button className="text-rose-600 hover:underline" onClick={() => setModal({ reason: { title: 'Void adjustment', path: `adjustments/${a.id}/void`, confirm: 'Void', danger: true, ok: 'Voided' } })}>Void</button>}</td></tr>)}</tbody></table> : <p className="p-4 text-sm text-slate-500">No adjustments.</p>}</div></Section>
        <Section title="Calculation history"><div className={`${card} overflow-hidden`}><table className="w-full text-sm"><Th cols={['Version', 'When', 'By', 'Status', 'Gross', 'Net', 'Note']} /><tbody className={tbody}>{data.calculations.map((k: Row) => <tr key={k.version}><td className={td}>{k.version}</td><td className={td}>{fmtDateTime(k.at)}</td><td className={td}>{k.byName}</td><td className={td}><Badge s={k.status === 'current' ? 'approved' : 'draft'} label={k.status === 'current' ? 'Current' : 'Outdated'} /></td><td className={`${td} tabular-nums`}>{money(k.gross)}</td><td className={`${td} tabular-nums`}>{money(k.net)}</td><td className={`${td} text-xs text-slate-500`}>{k.reason}{k.outdatedReason && ` · ${k.outdatedReason}`}</td></tr>)}</tbody></table></div></Section>
        <Section title="Audit trail"><div className={`${card} overflow-hidden max-h-80 overflow-y-auto`}><table className="w-full text-sm"><Th cols={['When', 'By', 'Action', 'Status', 'Net', 'Reason']} /><tbody className={tbody}>{data.history.map((h: Row, i: number) => <tr key={i}><td className={`${td} whitespace-nowrap`}>{fmtDateTime(h.at)}</td><td className={td}>{h.byName}</td><td className={td}>{label(h.action)}</td><td className={td}>{label(h.status)}</td><td className={`${td} tabular-nums`}>{money(h.netPayable)}</td><td className={td}>{h.reason}</td></tr>)}</tbody></table></div></Section>
      </div>}

      {tab === 'Payment' && <div className="space-y-3">
        {!live ? <EmptyState title="Payment is tracked after approval" /> : <PaymentPanel id={id} c={c} payments={data.payments} onDone={reload} />}
      </div>}

      {modal?.reason && <ReasonModal title={modal.reason.title} label="Reason" confirm={modal.reason.confirm} danger={modal.reason.danger} onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/payroll/fnf/cases/${id}/${modal.reason.path}`, 'POST', { reason }); toast(modal.reason.ok || 'Done'); reload(); }} />}
      {modal?.adjust && <AdjustModal id={id} kind={modal.adjust.kind} preset={modal.adjust.preset} onClose={() => setModal(null)} onDone={reload} />}
    </div>
  );
};

const PaymentPanel: React.FC<{ id: string; c: Row; payments: Row[]; onDone: () => void }> = ({ id, c, payments, onDone }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>({ status: '', paymentDate: '', paymentReference: '', paymentMethod: 'bank_transfer', remarks: '' }), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api(`/payroll/fnf/cases/${id}/payment`, 'POST', f); toast('Payment status recorded'); setF({ ...f, status: '', remarks: '' }); onDone(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <>
      <p className="text-sm text-slate-600">Payment is recorded here by the Super Admin. A statement or a payment file never marks the settlement as paid. Current status: <Tone s={c.paymentStatus} map={PAY} /></p>
      <form onSubmit={save} className={`${card} p-4 grid sm:grid-cols-5 gap-3`} noValidate>
        <Field label="Move to" error={errors.status}><select className={inputCls} value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">Choose…</option>{['ready_for_payment', 'payment_initiated', 'paid', 'failed', 'cancelled'].map((s) => <option key={s} value={s}>{PAY[s]}</option>)}</select></Field>
        <Field label="Method" error={errors.paymentMethod}><select className={inputCls} value={f.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)}>{['bank_transfer', 'cheque', 'cash', 'upi', 'other'].map((m) => <option key={m} value={m}>{label(m)}</option>)}</select></Field>
        <Field label="Payment date" error={errors.paymentDate}><input className={inputCls} type="date" value={f.paymentDate} onChange={(e) => set('paymentDate', e.target.value)} /></Field>
        <Field label="Reference" error={errors.paymentReference}><input className={inputCls} maxLength={60} value={f.paymentReference} onChange={(e) => set('paymentReference', e.target.value)} /></Field>
        <Field label="Remarks" error={errors.remarks}><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
        <div className="sm:col-span-5 flex justify-end"><button className={btnPrimary} disabled={busy || !f.status}>Record</button></div>
      </form>
      <div className={`${card} overflow-hidden`}><table className="w-full text-sm"><Th cols={['When', 'By', 'From', 'To', 'Amount', 'Date', 'Reference', 'Method', 'Remarks']} /><tbody className={tbody}>{payments.map((p) => <tr key={p.id}><td className={`${td} whitespace-nowrap`}>{fmtDateTime(p.at)}</td><td className={td}>{p.byName}</td><td className={td}>{PAY[p.previousStatus] || '—'}</td><td className={td}>{PAY[p.status]}</td><td className={`${td} tabular-nums`}>{money(p.amount)}</td><td className={td}>{fmtDate(p.paymentDate)}</td><td className={td}>{p.paymentReference || '—'}</td><td className={td}>{label(p.paymentMethod) || '—'}</td><td className={td}>{p.remarks}</td></tr>)}{!payments.length && <tr><td className={`${td} text-slate-500`} colSpan={9}>No payment activity yet.</td></tr>}</tbody></table></div>
    </>
  );
};

// ---------------------------------------------------------------- employee: my own finalized FnF
export const MyFnfPage: React.FC = () => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api('/payroll/fnf/me'), []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  const s = data?.settlement;
  return (
    <div className="space-y-4">
      <PageHeader title="My Full & Final Settlement" actions={s && <button className={btnPrimary} onClick={() => submit(toast, () => download(`/payroll/fnf/cases/${s.id}/statement`, 'fnf-statement.pdf'))}><Download className="w-4 h-4" />Download FnF Statement</button>} />
      {!data?.enabled ? <EmptyState title="Not available" hint="Your organization has not enabled this view." /> : !s ? <EmptyState title="No finalized settlement" hint="It appears here once your full and final settlement has been finalized." /> : (
        <div className="space-y-3">
          <KV rows={[['Last working date', fmtDate(s.lastWorkingDate)], ['Settlement date', fmtDate(s.settlementDate)], ['Payment', PAY[s.paymentStatus]], ['Net settlement', money(s.totals?.net)]]} />
          <div className="grid lg:grid-cols-2 gap-4"><Lines title="Earnings" lines={s.earnings} total={['Gross settlement', s.totals?.gross]} /><Lines title="Deductions" lines={s.deductions} total={['Total deductions', s.totals?.totalDeductions]} /></div>
        </div>)}
    </div>
  );
};
