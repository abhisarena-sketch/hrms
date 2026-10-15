// Super Admin → Payroll: Dashboard, Payroll Periods, Process Payroll, Payroll History, Payroll Reports.
// The server decides everything (rights, status flow, calculation); these screens only show it and send the Super Admin's requests.
import React, { useState } from 'react';
import { Ban, CheckCircle2, Download, FileText, Plus, Play, RefreshCw, RotateCcw, Send, ShieldCheck, Lock, Settings2, ArrowDown, ArrowUp, Undo2, ListChecks, Pencil } from 'lucide-react';
import { api, ApiError, download, fmtDate, fmtDateTime, qs } from '../api';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useConfirm, useDebounced, useToast } from '../components/ui';
import { Tabs, failMsg } from './Rules';
import { Row } from './Shifts';
import { Arrears, DrilldownExtras, EditInputModal, ExceptionsPanel, InputSummary, LopReview, PayrollComparison, Recoveries, ReopenLog, SystemInputs, useEarningComponents } from './PayrollOps';

export const money = (n?: number) => (n == null ? '—' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const STATUS: Record<string, string> = { draft: 'Draft', processing: 'Processing', calculated: 'Calculated', under_review: 'Under Review', approved: 'Approved', finalized: 'Finalized', locked: 'Locked', failed: 'Failed', cancelled: 'Cancelled' };
const TONE: Record<string, string> = { draft: 'bg-slate-100 text-slate-600', processing: 'bg-sky-50 text-sky-700', calculated: 'bg-brand-50 text-brand-700', under_review: 'bg-amber-50 text-amber-700', approved: 'bg-emerald-50 text-emerald-700', finalized: 'bg-emerald-100 text-emerald-800', locked: 'bg-slate-200 text-slate-800', cancelled: 'bg-rose-50 text-rose-700',
  with_exceptions: 'bg-amber-50 text-amber-700', failed: 'bg-rose-50 text-rose-700', skipped: 'bg-slate-100 text-slate-600' };
const REC_STATUS: Record<string, string> = { calculated: 'Calculated', with_exceptions: 'With exceptions', failed: 'Failed', skipped: 'Skipped (waived)' };
export const Badge: React.FC<{ s: string; label?: string }> = ({ s, label }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${TONE[s] || TONE.draft}`}>{label || STATUS[s] || REC_STATUS[s] || s}</span>;
const INPUT_TYPES: Record<string, string> = { bonus: 'Bonus', incentive: 'Incentive', variable_pay: 'Variable pay', reimbursement: 'Reimbursement', other_earning: 'Other earning', other_deduction: 'Other deduction', arrears: 'Arrears', recovery: 'Recovery', manual_adjustment: 'Manual adjustment (+/−)', lop_adjustment: 'LOP adjustment, days (+/−)', lop_override: 'LOP override, days', statutory_adjustment: 'Statutory adjustment (+/−)' };
const TARGETS: Record<string, string> = { pf: 'PF', esi: 'ESI', pt: 'Professional Tax', tds: 'TDS', lwf: 'Labour Welfare Fund' };
const NEEDS_REASON = ['manual_adjustment', 'lop_adjustment', 'lop_override', 'statutory_adjustment', 'recovery', 'arrears'];
const LINKABLE = ['bonus', 'incentive', 'variable_pay', 'other_earning', 'arrears'];
const METHODS: Record<string, string> = { calendar_days: 'Calendar days in the period', fixed_days: 'A fixed number of days', working_days: 'Working days of the period' };
export const td = 'px-4 py-2.5';

export const Stat: React.FC<{ label: string; value: React.ReactNode; hint?: string }> = ({ label, value, hint }) => (
  <div className={`${card} p-4`}><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-semibold mt-1 text-slate-900 dark:text-white">{value}</p>{hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}</div>
);

// Asks for a reason before a consequential action; the server insists on one too.
export const ReasonModal: React.FC<{ title: string; label: string; confirm: string; required?: boolean; danger?: boolean; onClose: () => void; onSubmit: (reason: string) => Promise<void> }> = ({ title, label, confirm, required = true, danger, onClose, onSubmit }) => {
  const [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (required && reason.trim().length < 3) return setErr('A reason is required');
    setBusy(true); setErr('');
    try { await onSubmit(reason.trim()); onClose(); } catch (x) { setErr(x instanceof ApiError ? x.fields?.reason || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <form onSubmit={go} className="space-y-4" noValidate>
        <Field label={label} error={err} required={required}><textarea className={inputCls} rows={3} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} autoFocus /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={danger ? btnDanger : btnPrimary} disabled={busy}>{confirm}</button></div>
      </form>
    </Modal>
  );
};

const usePeriods = () => useAsync<Row>(() => api('/payroll/periods?limit=100'), []);

// ---------------------------------------------------------------- Dashboard
export const PayrollDashboardPage: React.FC = () => {
  const { data: d, error, loading, reload } = useAsync<Row>(() => api('/payroll/dashboard'), []);
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll Dashboard" subtitle="The current payroll period at a glance." actions={<a className={btnPrimary} href="#/payroll-process">Process Payroll</a>} />
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !d ? <Spinner /> : !d?.period ? <EmptyState title="No payroll period yet" hint="Create a payroll period to begin." action={<a className={btnPrimary} href="#/payroll-periods">Payroll Periods</a>} /> : (
        <>
          <div className={`${card} p-4 flex flex-wrap items-center gap-x-6 gap-y-2`}>
            <div><p className="text-xs text-slate-500">Current payroll period</p><p className="text-lg font-semibold">{d.period.payrollMonth} <span className="text-sm font-normal text-slate-500">({fmtDate(d.period.startDate)} – {fmtDate(d.period.endDate)})</span></p></div>
            <div><p className="text-xs text-slate-500">Status</p><Badge s={d.period.status} /></div>
            <div><p className="text-xs text-slate-500">Payment date</p><p className="text-sm">{fmtDate(d.period.paymentDate)}</p></div>
            {d.period.needsRecalc && <p className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1">Inputs or settings changed: recalculate</p>}
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Stat label="Employees eligible" value={d.eligible} /><Stat label="Employees processed" value={d.processed} /><Stat label="Employees with errors" value={d.employeesWithErrors} />
            <Stat label="Total gross" value={money(d.grossEarnings)} /><Stat label="Total deductions" value={money(d.deductions)} />
            <Stat label="Employer contributions" value={money(d.employerContributions)} /><Stat label="Total net pay" value={money(d.netPay)} /><Stat label="Total employer cost" value={money(d.employerCost)} />
            <Stat label="Loss of pay" value={money(d.lopAmount)} /><Stat label="Open warnings" value={d.openWarnings} />
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- Periods
const PeriodForm: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>({ payrollMonth: '', financialYear: '', startDate: '', endDate: '', cutoffDate: '', paymentDate: '', attendanceCutoff: '', leaveCutoff: '', inputCutoff: '', processingDate: '', approvalDate: '' });
  const [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api('/payroll/periods', 'POST', f); toast('Payroll period created'); onSaved(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const inp = (k: string, label: string, type = 'date', hint?: string) => <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} type={type} value={f[k]} onChange={(e) => set(k, e.target.value)} placeholder={type === 'text' ? (k === 'payrollMonth' ? 'YYYY-MM' : '2026-27') : undefined} /></Field>;
  return (
    <Modal title="New payroll period" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid grid-cols-2 gap-3">{inp('payrollMonth', 'Payroll month', 'text', 'Default: the start date’s month')}{inp('financialYear', 'Financial year', 'text', 'Default: from the start date')}{inp('startDate', 'Start date')}{inp('endDate', 'End date')}{inp('cutoffDate', 'Payroll cutoff date')}{inp('paymentDate', 'Payment date', 'date', 'Blank: set by the payment date rule')}{inp('attendanceCutoff', 'Attendance cut-off', 'date', 'Optional')}{inp('leaveCutoff', 'Leave cut-off', 'date', 'Optional')}{inp('inputCutoff', 'Payroll input cut-off', 'date', 'Optional')}{inp('processingDate', 'Processing date', 'date', 'Optional')}{inp('approvalDate', 'Approval date', 'date', 'Optional')}</div>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Create period</button></div>
      </form>
    </Modal>
  );
};

export const PayrollPeriodsPage: React.FC = () => {
  const { data, error, loading, reload } = usePeriods();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll Periods" subtitle="One payroll period per month; periods cannot overlap." actions={<button className={btnPrimary} onClick={() => setAdding(true)}><Plus className="w-4 h-4" />New period</button>} />
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll periods" hint="Create the first payroll period." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Month', 'Financial year', 'Start', 'End', 'Cutoff', 'Payment', 'Status', 'Created by', 'Created', 'Updated', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((p: Row) => (
              <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={`${td} font-medium`}>{p.payrollMonth}</td><td className={td}>{p.financialYear}</td><td className={td}>{fmtDate(p.startDate)}</td><td className={td}>{fmtDate(p.endDate)}</td><td className={td}>{fmtDate(p.cutoffDate)}</td><td className={td}>{fmtDate(p.paymentDate)}</td>
                <td className={td}><Badge s={p.status} /></td><td className={`${td} text-slate-500`}>{p.createdByName}</td><td className={`${td} text-slate-500 whitespace-nowrap`}>{fmtDate(p.createdAt)}</td><td className={`${td} text-slate-500 whitespace-nowrap`}>{fmtDate(p.updatedAt)}</td>
                <td className={td}><a className="text-brand-600 hover:underline whitespace-nowrap" href={`#/payroll-process?period=${p.id}`}>Open</a></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      {adding && <PeriodForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- Process Payroll
const ConfigModal: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const toast = useToast();
  const { data, error } = useAsync<Row>(() => api('/payroll/config'), []);
  const [f, setF] = useState<Row | null>(null), [busy, setBusy] = useState(false), [errors, setErrors] = useState<Record<string, string>>({});
  const v = f || data;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api('/payroll/config', 'PUT', v); toast('Payroll settings saved'); onSaved(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Payroll settings" onClose={onClose}>
      {error ? <ErrorState error={error} /> : !v ? <Spinner /> : (
        <form onSubmit={save} className="space-y-4" noValidate>
          <Field label="How a partial month is divided" error={errors.prorationMethod} hint="Used for new joiners, leavers and mid-month salary changes, and for the value of a loss-of-pay day."><select className={inputCls} value={v.prorationMethod} onChange={(e) => setF({ ...v, prorationMethod: e.target.value })}>{Object.entries(METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {v.prorationMethod === 'fixed_days' && <Field label="Days in a month" error={errors.fixedDays}><input className={inputCls} type="number" min={1} max={31} value={v.fixedDays} onChange={(e) => setF({ ...v, fixedDays: e.target.value })} /></Field>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.requireBankInfo} onChange={(e) => setF({ ...v, requireBankInfo: e.target.checked })} />Missing bank information is an error (otherwise a warning)</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.requireStatutoryInfo} onChange={(e) => setF({ ...v, requireStatutoryInfo: e.target.checked })} />Missing UAN (PF) or ESI number is an error (otherwise ignored)</label>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Significant change (%)" error={errors.comparisonThresholdPct} hint="Month-on-month comparison"><input className={inputCls} inputMode="decimal" value={v.comparisonThresholdPct ?? ''} onChange={(e) => setF({ ...v, comparisonThresholdPct: e.target.value })} /></Field>
            <Field label="…and at least (amount)" error={errors.comparisonMinAmount}><input className={inputCls} inputMode="decimal" value={v.comparisonMinAmount ?? ''} onChange={(e) => setF({ ...v, comparisonMinAmount: e.target.value })} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.recoverBalanceOnExit !== false} onChange={(e) => setF({ ...v, recoverBalanceOnExit: e.target.checked })} />A leaver's last payroll recovers the open recovery balance (as far as net pay allows)</label>
          <p className="text-xs text-slate-500">Changing these settings marks calculated payrolls for recalculation. Finalized payrolls are not affected.</p>
          <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
        </form>)}
    </Modal>
  );
};

const Eligibility: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const [q, setQ] = useState(''), [filter, setFilter] = useState(''), [page, setPage] = useState(1), [hold, setHold] = useState<Row | null>(null);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/eligibility${qs({ q: dq, filter, page, limit: 15 })}`), [period.id, dq, filter, page, period.updatedAt]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employees" />
        <FilterSelect label="All employees" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[{ value: 'eligible', label: 'Eligible' }, { value: 'excluded', label: 'Excluded' }]} />
        {data && <span className="text-sm text-slate-500">{data.eligible} eligible · {data.excluded} excluded</span>}</div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No employees" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Employee', 'Department', 'Status', 'Payroll', 'Why', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.id} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={td}><span className="font-mono text-xs">{r.code}</span> {r.name}</td><td className={td}>{r.department || '—'}</td><td className={`${td} capitalize`}>{r.status.replace('_', ' ')}</td>
                <td className={td}><Badge s={r.eligible ? 'approved' : 'cancelled'} label={r.eligible ? 'Included' : 'Excluded'} /></td>
                <td className={`${td} text-slate-600 dark:text-slate-300`}><ul className="list-disc ml-4">{r.reasons.map((x: string) => <li key={x}>{x}</li>)}{r.flags.map((x: string) => <li key={x} className="text-amber-700">{x}</li>)}</ul></td>
                <td className={td}>{!period.editable ? null : <button className="text-brand-600 hover:underline whitespace-nowrap text-xs" onClick={() => setHold(r)}>{r.payrollEligible ? 'Hold out of payroll' : 'Include in payroll'}</button>}</td>
              </tr>))}</tbody>
          </table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {hold && <ReasonModal title={hold.payrollEligible ? `Hold ${hold.name} out of payroll` : `Include ${hold.name} in payroll`} label="Reason" confirm="Save" onClose={() => setHold(null)}
        onSubmit={async (reason) => { await api(`/payroll/employees/${hold.id}/eligibility`, 'PUT', { eligible: !hold.payrollEligible, reason }); toast('Payroll eligibility updated'); reload(); onChanged(); }} />}
    </div>
  );
};

const Inputs: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const emps = useAsync<Row>(() => api(`/payroll/periods/${period.id}/eligibility${qs({ filter: 'eligible', limit: 200 })}`), [period.id]);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/inputs?source=manual`), [period.id]);
  const comps = useEarningComponents();
  const blank = { employeeId: '', type: 'bonus', amount: '', reason: '', description: '', target: 'pf', componentCode: '', useComponentAmount: false, effectiveDate: '', remarks: '' };
  const [f, setF] = useState<Row>(blank), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [rm, setRm] = useState<Row | null>(null), [edit, setEdit] = useState<Row | null>(null);
  const open = !!period.editable;
  const name = (id: string) => emps.data?.items.find((e: Row) => e.id === id);
  const [late, setLate] = useState<string | null>(null); // the cut-off message when the rule blocks and a Super Admin may override it
  const send = async (extra: Row = {}) => { await api(`/payroll/periods/${period.id}/inputs`, 'POST', { ...f, ...extra }); toast('Payroll input added'); setF({ ...blank, employeeId: f.employeeId }); reload(); onChanged(); };
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await send(); } catch (x) { if (x instanceof ApiError && x.fields?.cutoff) setLate(x.fields.cutoff); else { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      {open ? (
        <form onSubmit={add} className={`${card} p-4 grid grid-cols-2 lg:grid-cols-6 gap-3 items-start`} noValidate>
          <Field label="Employee" error={errors.employeeId} className="col-span-2"><select className={inputCls} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}><option value="">Choose…</option>{emps.data?.items.map((e: Row) => <option key={e.id} value={e.id}>{e.code} — {e.name}</option>)}</select></Field>
          <Field label="Type" error={errors.type}><select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(INPUT_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {f.type === 'statutory_adjustment' && <Field label="Statutory item" error={errors.target}><select className={inputCls} value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })}>{Object.entries(TARGETS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
          {LINKABLE.includes(f.type) && <Field label="CTC component" error={errors.componentCode} hint="Optional"><select className={inputCls} value={f.componentCode} onChange={(e) => setF({ ...f, componentCode: e.target.value, useComponentAmount: e.target.value ? f.useComponentAmount : false })}><option value="">None</option>{comps.data?.map((c: Row) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>}
          <Field label={f.type.startsWith('lop_') ? 'Days' : 'Amount'} error={errors.amount}>{f.useComponentAmount ? <p className="text-xs text-slate-500 pt-2">From the component's configuration</p> : <input className={inputCls} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />}</Field>
          <Field label={NEEDS_REASON.includes(f.type) ? 'Reason (required)' : 'Reason'} error={errors.reason} className="col-span-2 lg:col-span-1"><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <Field label="Effective date" error={errors.effectiveDate}><input className={inputCls} type="date" value={f.effectiveDate} onChange={(e) => setF({ ...f, effectiveDate: e.target.value })} /></Field>
          <Field label="Remarks" className="col-span-2 lg:col-span-3"><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
          {f.componentCode && f.type !== 'arrears' && <label className="flex items-center gap-2 text-sm pt-6 col-span-2"><input type="checkbox" checked={f.useComponentAmount} onChange={(e) => setF({ ...f, useComponentAmount: e.target.checked })} />Pay one payment of the component as configured</label>}
          <div className="pt-5"><button className={btnPrimary} disabled={busy}><Plus className="w-4 h-4" />Add</button></div>
        </form>
      ) : <p className="text-sm text-slate-500">Inputs cannot be changed while the payroll is {STATUS[period.status].toLowerCase()}.</p>}
      <p className="text-xs text-slate-500">Manual inputs take effect when the payroll is processed or recalculated. Every input is audited; adjustments, LOP changes, recoveries and arrears need a reason, and so does every change.</p>
      <InputSummary period={period} />
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll inputs" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Employee', 'Type', 'Amount', 'Effective', 'Reason / remarks', 'Added by', 'Updated', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((i: Row) => (
              <tr key={i.id} className="align-top"><td className={td}><span className="font-mono text-xs">{i.employeeCode}</span> {name(i.employeeId)?.name}</td><td className={td}>{INPUT_TYPES[i.type]}{i.target ? ` — ${TARGETS[i.target]}` : ''}{i.componentCode ? <span className="block text-xs text-slate-500">against {i.componentCode}</span> : null}</td>
                <td className={`${td} text-right tabular-nums`}>{i.useComponentAmount ? <span className="text-xs text-slate-500">component amount</span> : i.type.startsWith('lop_') ? `${i.amount} d` : money(i.amount)}</td><td className={`${td} whitespace-nowrap`}>{i.effectiveDate ? fmtDate(i.effectiveDate) : '—'}</td><td className={td}>{i.reason || '—'}{i.remarks && <p className="text-xs text-slate-500">{i.remarks}</p>}</td><td className={`${td} text-slate-500`}>{i.createdByName}<p className="text-xs">{fmtDateTime(i.createdAt)}</p></td><td className={`${td} text-slate-500 text-xs whitespace-nowrap`}>{i.updatedByName ? `${i.updatedByName}, ${fmtDateTime(i.updatedAt)}` : '—'}{i.history?.length ? <p>{i.history.length} change(s)</p> : null}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>{open && <><button className="text-brand-600 hover:underline inline-flex items-center gap-1" onClick={() => setEdit(i)}><Pencil className="w-3 h-3" />Edit</button><button className="ml-2 text-rose-600 hover:underline" onClick={() => setRm(i)}>Remove</button></>}</td></tr>))}</tbody>
          </table></div>)}
      </div>
      {rm && <ReasonModal title="Remove payroll input" label="Reason" confirm="Remove" danger required={NEEDS_REASON.includes(rm.type)} onClose={() => setRm(null)} onSubmit={async (reason) => { await api(`/payroll/periods/${period.id}/inputs/${rm.id}`, 'DELETE', { reason }); toast('Payroll input removed'); reload(); onChanged(); }} />}
      {late && <ReasonModal title="Past the payroll cut-off" label={`${late}. Enter the reason to override it`} confirm="Override and add" required onClose={() => setLate(null)} onSubmit={async (reason) => { await send({ cutoffOverride: true, cutoffOverrideReason: reason }); }} />}
      {edit && <EditInputModal period={period} input={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); onChanged(); }} />}
      <SystemInputs period={period} />
    </div>
  );
};

// ---- statutory summary of one employee's payroll (Phase 2)
const StatutorySection: React.FC<{ d: Row; r: Row }> = ({ d, r }) => {
  const pf = d.pf || {}, esi = d.esi || {}, pt = d.pt || {}, lwf = d.lwf || {}, tds = d.tds || {}, mw = d.minimumWage;
  const note = (x: Row, label: string) => x.inUse && !x.applicable ? <span className="text-xs text-slate-500">{label}: {x.reason || x.missing || x.invalid || 'not applicable'}</span> : null;
  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Wages: these are different amounts</h4>
        <KV rows={[['Gross earnings', money(d.wages.gross)], ['Earned after loss of pay', money(d.wages.earnedGross)], ['Statutory wage', money(r.statutoryWage)], ['PF wage (after ceiling)', pf.applicable ? money(pf.pfWage) : '—'], ['ESI wage', esi.applicable ? money(esi.statutoryWage) : '—'], ['Professional Tax wage', pt.statutoryWage != null ? money(pt.statutoryWage) : '—'], ['Taxable income (this period)', tds.applicable ? money(tds.taxableIncome) : '—'], ['Employer cost', money(r.employerCost)]]} />
      </div>
      <div>
        <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Employee</h4>
        <KV rows={[['Employee PF', money(d.employee.pf)], ['Employee ESI', money(d.employee.esi)], ['Professional Tax', money(d.employee.pt)], ['TDS', money(d.employee.tds)], ['Other statutory (LWF)', money(d.employee.lwf)], ['Manual adjustments', money(d.employee.adjustments)], ['Total statutory deductions', money(d.employee.total)]]} />
        <div className="mt-1 space-y-0.5">{note(pf, 'PF')}{' '}{note(esi, 'ESI')}{' '}{note(pt, 'Professional Tax')}{' '}{note(lwf, 'LWF')}</div>
      </div>
      <div>
        <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Employer</h4>
        <KV rows={[['Employer PF (EPF share)', money(d.employer.employerPf)], ['EPS', money(d.employer.eps)], ['Employer PF total', money(d.employer.pf)], ['Employer ESI', money(d.employer.esi)], ['Other (LWF)', money(d.employer.lwf)], ['Total employer statutory', money(d.employer.total)]]} />
        {pf.applicable && <p className="text-xs text-slate-500 mt-1">PF: {pf.employeeRate}% employee / {pf.employerRate}% employer on {money(pf.pfWage)}{pf.note ? ` (${pf.note})` : ''}{pf.epsRate ? `; EPS ${pf.epsRate}%` : ''}</p>}
        {esi.applicable && <p className="text-xs text-slate-500">ESI: {esi.employeeRate}% employee / {esi.employerRate}% employer on {money(esi.wage ?? esi.statutoryWage)}</p>}
        {pt.applicable && pt.slab && <p className="text-xs text-slate-500">Professional Tax slab: {money(pt.slab.from)} – {pt.slab.to != null ? money(pt.slab.to) : 'and above'} = {money(pt.slab.amount)} ({pt.frequency?.replace('_', '-')}){pt.deducted === false ? '; not a deduction month' : ''}</p>}
      </div>
      <div>
        <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Tax (TDS)</h4>
        {tds.applicable ? (<>
          <KV rows={[['Tax regime', tds.regimeName || tds.regime], ['Taxable income (period)', money(tds.taxableIncome)], ['Annual estimated income', money(tds.annualEstimatedIncome)], ['Annual taxable income', money(tds.annualTaxableIncome)], ['Estimated annual tax', money(tds.estimatedAnnualTax)], ['Tax already deducted', money(tds.taxAlreadyDeducted)], ['Remaining tax', money(tds.remainingTax)], ['Remaining periods', tds.remainingPeriods], ['Current TDS', money(tds.current)]]} />
          <p className="text-xs text-slate-500 mt-1">{tds.calculation}. Earlier periods {money(tds.incomeBreakdown.earnedInEarlierPeriods)} + this period {money(tds.incomeBreakdown.thisPeriod)} + projected {money(tds.incomeBreakdown.projectedRemaining)} + previous employer {money(tds.incomeBreakdown.previousEmployer)} + other income {money(tds.incomeBreakdown.otherIncome)}; standard deduction {money(tds.standardDeduction)}, declarations {money(tds.declarations)}.</p>
        </>) : tds.inUse ? <p className="text-sm text-amber-700">TDS not calculated: {tds.reason || tds.invalidConfig || tds.invalidRule || tds.error}</p> : <p className="text-sm text-slate-500">No TDS rules are configured.</p>}
      </div>
      {mw && (
        <div>
          <h4 className="text-xs font-semibold text-slate-500 mb-1.5">Minimum wage</h4>
          <KV rows={[['Status', <Badge key="m" s={mw.status === 'Compliant' ? 'approved' : mw.status === 'No Rule Found' ? 'draft' : mw.status === 'Warning' ? 'with_exceptions' : 'failed'} label={mw.status} />], ['Applicable minimum', mw.applicableMinimumWage != null ? money(mw.applicableMinimumWage) : '—'], ['Employee wage', mw.calculatedWage != null ? money(mw.calculatedWage) : '—'], ['Enforcement', mw.enforcement?.replace('_', ' ') || '—'], ['Action', mw.action]]} />
        </div>)}
      {d.rules?.length > 0 && <p className="text-xs text-slate-500">Rules applied: {d.rules.map((x: Row) => `${x.type.toUpperCase()} v${x.version} (from ${x.effectiveFrom})`).join(' · ')}</p>}
      <p className="text-xs text-slate-500">Calculation order: {d.order.join(' → ')}</p>
    </div>
  );
};

// ---- statutory comparison with the previous month (Phase 2)
const Comparison: React.FC<{ period: Row }> = ({ period }) => {
  const [only, setOnly] = useState(true), [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/statutory/periods/${period.id}/comparison${qs({ significant: only ? 'true' : '', page, limit: 25 })}`), [period.id, only, page, period.updatedAt]);
  const delta = (c: Row) => <span className={`${c.significant && c.change ? 'font-semibold' : ''} ${c.change > 0 ? 'text-emerald-700' : c.change < 0 ? 'text-rose-700' : 'text-slate-400'}`}>{c.change > 0 ? '+' : ''}{money(c.change)}{c.pct != null && c.change ? ` (${c.pct}%)` : ''}</span>;
  return (
    <div className="space-y-3">
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.previous ? <EmptyState title="No previous payroll month" hint="The comparison appears once an earlier payroll period has been calculated." /> : (
        <>
          <p className="text-sm text-slate-500">{period.payrollMonth} compared with {data.previous.payrollMonth}. A change is significant at {data.thresholds.pct}% and {money(data.thresholds.min)} or more.</p>
          <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['', ...data.metrics.map((m: Row) => m.label)]} /><tbody>
            {([['This month', 'current'], ['Previous month', 'previous']] as const).map(([l, k]) => <tr key={k} className="tabular-nums border-t border-slate-100 dark:border-slate-800"><td className={`${td} font-medium`}>{l}</td>{data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right`}>{money(data.totals[m.key]?.[k])}</td>)}</tr>)}
            <tr className="tabular-nums border-t border-slate-100 dark:border-slate-800"><td className={`${td} font-medium`}>Change</td>{data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right`}>{data.totals[m.key] && delta(data.totals[m.key])}</td>)}</tr></tbody></table></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={only} onChange={(e) => { setOnly(e.target.checked); setPage(1); }} />Show only significant changes</label>
          <div className={`${card} overflow-hidden`}>
            {!data.items.length ? <EmptyState title="No changes to show" /> : (
              <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', ...data.metrics.map((m: Row) => m.label), 'Why']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((i: Row) => (
                <tr key={i.employeeId} className={`align-top tabular-nums ${i.significant ? 'bg-amber-50/60 dark:bg-amber-500/5' : ''}`}><td className={td}><span className="font-mono text-xs">{i.code}</span> {i.name}{i.state !== 'changed' && <span className="ml-1 text-xs text-slate-500">({i.state === 'new' ? 'new' : 'not on this payroll'})</span>}</td>
                  {data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right whitespace-nowrap`}>{delta(i.cells[m.key])}</td>)}
                  <td className={`${td} text-xs min-w-[220px]`}>{i.reasons.length ? i.reasons.map((x: string, n: number) => <p key={n}>{x}</p>) : '—'}</td></tr>))}</tbody></table></div>)}
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </div>
        </>)}
    </div>
  );
};

// ---- employee drill-down
export const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => <section><h3 className="text-sm font-semibold mb-2 text-slate-900 dark:text-white">{title}</h3>{children}</section>;
export const KV: React.FC<{ rows: [string, React.ReactNode][] }> = ({ rows }) => <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-sm">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>;

const RecordDetail: React.FC<{ period: Row; employeeId: string; onClose: () => void }> = ({ period, employeeId, onClose }) => {
  const { data: r, error, loading } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/records/${employeeId}`), [period.id, employeeId]);
  return (
    <Modal title={r ? `${r.name} · ${period.payrollMonth}` : 'Payroll record'} size="lg" onClose={onClose}>
      {error ? <ErrorState error={error} /> : loading || !r ? <Spinner /> : (
        <div className="space-y-5 max-h-[70vh] overflow-y-auto pr-1">
          <KV rows={[['Employee ID', r.code], ['Department', r.employee.department || '—'], ['Designation', r.employee.designation || '—'], ['Location', r.employee.location || '—'], ['Employment type', r.employee.employmentType || '—'], ['Date of joining', fmtDate(r.employee.dateOfJoining)], ['Date of exit', r.employee.dateOfExit ? fmtDate(r.employee.dateOfExit) : '—'], ['Calculation status', <Badge key="s" s={r.status} />], ['Calculated', `v${r.calcVersion} · ${fmtDateTime(r.calculatedAt)} · ${r.calculatedByName}`]]} />
          {r.exceptions.length > 0 && <Section title="Exceptions"><ul className="space-y-1 text-sm">{r.exceptions.map((x: Row) => <li key={x.id} className={x.status === 'cleared' ? 'text-slate-400 line-through' : x.severity === 'error' ? 'text-rose-700' : 'text-amber-700'}>{x.message}{x.status === 'waived' && ` (dismissed: ${x.note})`}{x.status === 'resolved' && ' (resolved: recalculate to confirm)'}</li>)}</ul></Section>}
          <Section title="Result">
            <KV rows={[['Gross earnings', money(r.result.grossEarnings)], ['Loss of pay', `− ${money(r.result.lop)}`], ['Reimbursements', money(r.result.reimbursements)], ['Arrears', money(r.result.arrears)], ['Adjustments', money(r.result.adjustments)], ['Structure deductions', `− ${money(r.result.structureDeductions)}`], ['Statutory deductions', `− ${money(r.result.employeeStatutory)}`], ['Other deductions', `− ${money(r.result.otherDeductions)}`], ['Recoveries', `− ${money(r.result.recoveries)}`], ['Total deductions', `− ${money(r.result.deductions)}`], ['Net pay', money(r.result.netPay)], ['Employer contributions', money(r.result.employerContributions)], ['Employer cost', money(r.result.employerCost)]]} />
            <p className="text-xs text-slate-500 mt-2">{r.result.formula}</p>{r.result.costFormula && <p className="text-xs text-slate-500">{r.result.costFormula}</p>}
          </Section>
          {r.statutoryDetail && <Section title="Statutory calculation"><StatutorySection d={r.statutoryDetail} r={r} /></Section>}
          <Section title="Salary structure used">
            <p className="text-sm mb-2">{r.structure?.assignments?.map((a: Row) => `Structure from ${fmtDate(a.effectiveFrom)} for ${fmtDate(a.from)} – ${fmtDate(a.to)}`).join('; ') || '—'}</p>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Code', 'Component', 'Type', 'Monthly', 'This payroll', 'Source']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {r.components.map((c: Row) => <tr key={c.code} className="align-top"><td className={`${td} font-mono text-xs`}>{c.code}</td><td className={td}>{c.name}</td><td className={`${td} capitalize`}>{c.type.replace(/_/g, ' ')}{c.replacedByStatutory ? ' (see Statutory)' : ''}</td><td className={`${td} text-right tabular-nums`}>{money(c.fullMonthly)}</td><td className={`${td} text-right tabular-nums font-medium`}>{money(c.payable)}</td><td className={`${td} text-xs text-slate-500`}>{c.source}{c.notes?.length ? ` — ${c.notes.join('; ')}` : ''}</td></tr>)}</tbody></table></div>
          </Section>
          <Section title="Proration"><KV rows={[['Method', r.proration?.method?.replace('_', ' ')], ['Divisor (days)', r.proration?.divisor], ['Days employed', r.proration?.employedDays], ['Employed', `${fmtDate(r.proration?.window?.from)} – ${fmtDate(r.proration?.window?.to)}`]]} /></Section>
          <Section title="Attendance inputs"><KV rows={[['Working days', r.attendance?.workingDays], ['Present', r.attendance?.present], ['Absent', r.attendance?.absent], ['Half days', r.attendance?.halfDay], ['Weekly offs', r.attendance?.weeklyOff], ['Holidays', r.attendance?.holiday], ['WFH', r.attendance?.wfh], ['On duty', r.attendance?.onDuty], ['Missing punches', r.attendance?.missedPunch], ['Leave', r.attendance?.leave]]} /></Section>
          <Section title="Leave inputs"><KV rows={[['Paid leave (days)', r.leave?.paidLeave], ['Unpaid leave (days)', r.leave?.unpaidLeave], ['Leave adjustments (days)', r.leave?.leaveAdjustments]]} />{r.leave?.requests?.length > 0 && <p className="text-xs text-slate-500 mt-1">{r.leave.requests.map((q: Row) => `${q.requestNo} ${q.code} ${q.paid ? 'paid' : 'unpaid'} ${q.days}d`).join(' · ')}</p>}</Section>
          <Section title="Loss of pay">
            <KV rows={[['Payable days', r.lop.payableDays ?? '—'], ['Paid leave days', r.lop.paidLeaveDays ?? r.leave?.paidLeave], ['Unpaid leave days', r.lop.unpaidLeaveDays ?? r.leave?.unpaidLeave], ['Attendance deduction', money(r.lop.attendanceDeduction)], ['Source', r.lop.dataSource || '—'], ['LOP days', r.lop.days], ['LOP amount', money(r.lop.amount)], ['From attendance (absent / half day)', `${r.lop.sources?.attendanceAbsent} / ${r.lop.sources?.attendanceHalfDay}`], ['From unpaid leave', r.lop.sources?.unpaidLeave], ['Payroll adjustment', r.lop.sources?.payrollAdjustment]]} />
            {r.lop.override && <p className="text-xs text-amber-700 mt-2">Overridden to {r.lop.override.days} day(s) by {r.lop.override.by} (calculated {r.lop.derivedDays}): {r.lop.override.reason}</p>}
            <p className="text-xs text-slate-500 mt-2">{r.lop.calculation}</p>
            {r.lop.details?.length > 0 && <p className="text-xs text-slate-500 mt-1">{r.lop.details.map((d: Row) => `${d.date} (${d.days}) ${d.source}`).join(' · ')}</p>}
          </Section>
          <Section title="Bonus, incentive and other inputs">
            <KV rows={[['Bonus', money(r.earnings.bonus)], ['Incentive', money(r.earnings.incentive)], ['Variable pay', money(r.earnings.variable)], ['Other earnings', money(r.earnings.otherEarnings)], ['Other deductions', money(r.deductionsDetail.other)], ['Recoveries', money(r.deductionsDetail.recoveries)]]} />
            {r.inputs.length > 0 && <ul className="text-xs text-slate-500 mt-2 space-y-0.5">{r.inputs.map((i: Row) => <li key={i.id}>{INPUT_TYPES[i.type]}{i.componentCode ? ` (${i.componentCode}${i.fromComponent ? ', from its configuration' : ''})` : ''}: {i.type.startsWith('lop_') ? `${i.amount} day(s)` : money(i.amount)}{i.reason ? ` — ${i.reason}` : ''}{i.remarks ? ` · ${i.remarks}` : ''} ({i.by})</li>)}</ul>}
          </Section>
          <DrilldownExtras period={period} r={r} />
          <Section title="Calculation history">
            <ul className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">{[...(r.calcHistory || [])].reverse().map((h: Row) => <li key={h.version}>v{h.version} · {fmtDateTime(h.at)} · {h.byName}{h.reason ? ` · ${h.reason}` : ''} · net {money(h.netPay)}</li>)}</ul>
          </Section>
        </div>)}
    </Modal>
  );
};

const Results: React.FC<{ period: Row }> = ({ period }) => {
  const FLAG: Record<string, string> = { joiner: 'Joiner', leaver: 'Leaver', revision: 'Revision', lop_override: 'LOP override' };
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [department, setDepartment] = useState(''), [sort, setSort] = useState('code'), [dir, setDir] = useState('asc'), [page, setPage] = useState(1), [open, setOpen] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/records${qs({ q: dq, status, department, sort, dir, page, limit: 15 })}`), [period.id, dq, status, department, sort, dir, page, period.updatedAt]);
  const head = (key: string, label: string, right = false) => (
    <th key={key} className={`px-4 py-2.5 font-medium whitespace-nowrap ${right ? 'text-right' : ''}`}><button className="inline-flex items-center gap-1 cursor-pointer" onClick={() => { if (sort === key) setDir(dir === 'asc' ? 'desc' : 'asc'); else { setSort(key); setDir('asc'); } setPage(1); }}>{label}{sort === key && (dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}</button></th>);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search by name, ID or department" />
        <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={Object.entries(REC_STATUS).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="All departments" value={department} onChange={(v) => { setDepartment(v); setPage(1); }} options={(data?.departments || []).map((d: string) => ({ value: d, label: d }))} /></div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll results" hint="Process the payroll to see the calculation." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>{head('code', 'Employee ID')}{head('name', 'Name')}{head('department', 'Department')}{head('gross', 'Gross', true)}{head('deductions', 'Deductions', true)}{head('employerContributions', 'Employer contrib.', true)}{head('lop', 'LOP', true)}{head('arrears', 'Arrears', true)}{head('adjustments', 'Other adj.', true)}{head('netPay', 'Net pay', true)}{head('employerCost', 'Employer cost', true)}{head('status', 'Status')}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.id} onClick={() => setOpen(r.employeeId)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 tabular-nums">
                <td className={`${td} font-mono text-xs`}>{r.code}</td><td className={`${td} font-medium text-brand-600`}>{r.name}{r.flags?.map((f: string) => <span key={f} className="ml-1 text-[10px] uppercase tracking-wide text-slate-500 bg-slate-100 dark:bg-slate-800 rounded px-1">{FLAG[f]}</span>)}</td><td className={td}>{r.department || '—'}</td>
                <td className={`${td} text-right`}>{money(r.grossEarnings)}</td><td className={`${td} text-right`}>{money(r.deductions)}</td><td className={`${td} text-right`}>{money(r.employerContributions)}</td><td className={`${td} text-right`} title={`${r.lopDays} day(s)`}>{money(r.lopAmount)}</td>
                <td className={`${td} text-right`}>{money(r.arrears)}</td><td className={`${td} text-right`}>{money(r.otherAdjustments)}</td><td className={`${td} text-right font-semibold`}>{money(r.netPay)}</td><td className={`${td} text-right`}>{money(r.employerCost)}</td>
                <td className={td}><Badge s={r.status} />{(r.exceptions.errors > 0 || r.exceptions.warnings > 0) && <span className="ml-1 text-xs text-amber-700">{r.exceptions.errors + r.exceptions.warnings} issue(s)</span>}</td>
              </tr>))}</tbody>
          </table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {open && <RecordDetail period={period} employeeId={open} onClose={() => setOpen('')} />}
    </div>
  );
};

export const PayrollProcessPage: React.FC = () => {
  const toast = useToast(), confirm = useConfirm();
  const { data: list, error: listErr } = usePeriods();
  const [pick, setPick] = useState(() => new URLSearchParams(location.hash.split('?')[1] || '').get('period') || '');
  const [tab, setTab] = useState('Eligibility'), [busy, setBusy] = useState(false), [ask, setAsk] = useState<'reopen' | 'cancel' | 'recalc' | 'return' | ''>(''), [settings, setSettings] = useState(false), [drill, setDrill] = useState('');
  const id = pick || list?.items.find((p: Row) => p.status !== 'cancelled')?.id || '';
  const { data: p, error, loading, reload } = useAsync<Row>(() => (id ? api(`/payroll/periods/${id}`) : Promise.resolve(null as any)), [id]);
  const act = async (path: string, msg: string, body: unknown = {}) => {
    setBusy(true);
    try { await api(`/payroll/periods/${id}/${path}`, 'POST', body); toast(msg); reload(); } catch (x) { toast(failMsg(x), 'error'); reload(); } finally { setBusy(false); }
  };
  const go = async (path: string, msg: string, title: string, message: string, danger = false) => { if (await confirm({ title, message, confirmLabel: title, danger })) act(path, msg); };
  const s = p?.summary || {};
  const has = (a: string) => !!p?.allowedActions?.includes(a);
  const btn = (label: string, icon: React.ReactNode, onClick: () => void, primary = true) => <button key={label} className={primary ? btnPrimary : btnGhost} disabled={busy} onClick={onClick}>{icon}{label}</button>;
  return (
    <div className="space-y-4">
      <PageHeader title="Process Payroll" subtitle="Check who is included, enter inputs, calculate, review exceptions, then approve and finalize." actions={<button className={btnGhost} onClick={() => setSettings(true)}><Settings2 className="w-4 h-4" />Payroll settings</button>} />
      {listErr ? <ErrorState error={listErr} /> : !list ? <Spinner /> : !list.items.length ? <EmptyState title="No payroll period yet" hint="Create a payroll period first." action={<a className={btnPrimary} href="#/payroll-periods">Payroll Periods</a>} /> : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label="Payroll period" className={`${inputCls} !w-auto`} value={id} onChange={(e) => setPick(e.target.value)}>{list.items.map((x: Row) => <option key={x.id} value={x.id}>{x.payrollMonth} — {STATUS[x.status]}</option>)}</select>
          </div>
          {error ? <ErrorState error={error} onRetry={reload} /> : loading && !p ? <Spinner /> : p && (
            <>
              <div className={`${card} p-4 space-y-3`}>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <div><p className="text-xs text-slate-500">Period</p><p className="font-semibold">{p.payrollMonth} <span className="text-sm font-normal text-slate-500">{fmtDate(p.startDate)} – {fmtDate(p.endDate)}</span></p></div>
                  <div><p className="text-xs text-slate-500">Status</p><Badge s={p.status} /></div>
                  <div><p className="text-xs text-slate-500">Last calculated</p><p className="text-sm">{p.lastCalculatedAt ? `${fmtDateTime(p.lastCalculatedAt)} by ${p.lastCalculatedByName} (run ${p.calcCount})` : 'Not yet'}</p></div>
                  {p.reopened?.length > 0 && <div><p className="text-xs text-slate-500">Reopened</p><p className="text-sm">{p.reopened.length}× · last by {p.reopened.at(-1).byName} on {fmtDateTime(p.reopened.at(-1).at)}: {p.reopened.at(-1).reason}</p></div>}
                  <div><p className="text-xs text-slate-500">Employees</p><p className="text-sm">{s.records ?? 0} on payroll{s.eligible != null ? ` of ${s.eligible} eligible` : ''}</p></div>
                  <div><p className="text-xs text-slate-500">Open exceptions</p><p className="text-sm">{s.openExceptions ?? (s.employeesWithErrors ?? 0)}{s.employeesWithErrors ? ` · ${s.employeesWithErrors} employee(s) with errors` : ''}</p></div>
                </div>
                {p.status === 'failed' && <p className="text-sm text-rose-700 bg-rose-50 dark:bg-rose-500/10 rounded px-3 py-2">{p.lastError || 'The last processing run did not complete.'}</p>}
                {p.reopenActive && <p className="text-sm text-amber-700 bg-amber-50 dark:bg-amber-500/10 rounded px-3 py-2">Reopened for correction. Every change is recorded under the reopen until the payroll is finalized again.</p>}
                {p.needsRecalc && <p className="text-sm text-amber-700 bg-amber-50 dark:bg-amber-500/10 rounded px-3 py-2">Inputs, eligibility or settings changed after the last calculation. Recalculate before moving on.</p>}
                {p.readOnly && <p className="text-sm text-emerald-700 flex items-center gap-1.5"><Lock className="w-4 h-4" />{p.status === 'locked' ? 'Locked.' : 'Finalized.'} Records and inputs are read-only and attendance, leave or salary changes do not reach this payroll; reopen it (with a reason) to correct it.</p>}
                <div className="flex flex-wrap gap-2">
                  {['draft', 'failed'].includes(p.status) && btn('Load inputs', <ListChecks className="w-4 h-4" />, () => act('load-inputs', 'System inputs loaded: review them under Inputs'), false)}
                  {has('process') && btn(p.status === 'failed' ? 'Process again' : 'Process payroll', <Play className="w-4 h-4" />, () => go('process', 'Payroll processed', 'Process payroll', `Calculate payroll for ${p.payrollMonth} for every eligible employee?`))}
                  {has('recalculate') && btn('Recalculate', <RefreshCw className="w-4 h-4" />, () => setAsk('recalc'), p.needsRecalc)}
                  {has('review') && btn('Send for review', <Send className="w-4 h-4" />, () => go('review', 'Payroll sent for review', 'Send for review', 'Move this payroll to Under Review?'), !p.needsRecalc)}
                  {has('approve') && btn('Approve', <ShieldCheck className="w-4 h-4" />, () => go('approve', 'Payroll approved', 'Approve', 'Approve this payroll? It can then be finalized.'), !p.needsRecalc)}
                  {has('return') && btn('Return to review', <Undo2 className="w-4 h-4" />, () => setAsk('return'), false)}
                  {has('finalize') && btn('Finalize', <CheckCircle2 className="w-4 h-4" />, () => go('finalize', 'Payroll finalized', 'Finalize', 'Finalize this payroll? Records become read-only until it is reopened.'))}
                  {has('lock') && btn('Lock', <Lock className="w-4 h-4" />, () => go('lock', 'Payroll locked', 'Lock', 'Lock this finalized payroll? It stays read-only; only a reopen (with a reason) can change it.'))}
                  {has('reopen') && btn('Reopen', <RotateCcw className="w-4 h-4" />, () => setAsk('reopen'), false)}
                  {has('cancel') && btn('Cancel period', <Ban className="w-4 h-4" />, () => setAsk('cancel'), false)}
                </div>
              </div>
              {p.status !== 'draft' && p.status !== 'cancelled' && (
                <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                  <Stat label="Processed" value={`${s.processed ?? 0} / ${s.eligible ?? 0}`} hint={`${s.employeesWithErrors ?? 0} with errors`} /><Stat label="Gross" value={money(s.grossEarnings)} /><Stat label="Deductions" value={money(s.deductions)} />
                  <Stat label="Employer contributions" value={money(s.employerContributions)} /><Stat label="Net pay" value={money(s.netPay)} /><Stat label="Employer cost" value={money(s.employerCost)} />
                  <Stat label="Loss of pay" value={money(s.lopAmount)} /><Stat label="Arrears" value={money(s.arrears)} /><Stat label="Recoveries" value={money(s.recoveries)} /><Stat label="Open exceptions" value={s.openExceptions ?? 0} hint={`${s.openWarnings ?? 0} warning(s)`} />
                  {s.statutory && <><Stat label="PF (employee)" value={money(s.statutory.pf)} hint={`Employer ${money(s.statutory.employerPf)}`} /><Stat label="ESI (employee)" value={money(s.statutory.esi)} hint={`Employer ${money(s.statutory.employerEsi)}`} /><Stat label="Professional Tax" value={money(s.statutory.pt)} /><Stat label="TDS" value={money(s.statutory.tds)} /><Stat label="Taxable income" value={money(s.statutory.taxableIncome)} /><Stat label="Statutory exceptions" value={s.statutoryExceptions ?? 0} hint="open" /></>}
                </div>)}
              <ReopenLog period={p} />
              <div className="overflow-x-auto"><Tabs tabs={['Eligibility', 'Inputs', 'LOP', 'Arrears', 'Recoveries', 'Results', 'Comparison', 'Statutory comparison', 'Exceptions']} value={tab} onChange={setTab} /></div>
              {tab === 'Eligibility' && <Eligibility period={p} onChanged={reload} />}
              {tab === 'Inputs' && <Inputs period={p} onChanged={reload} />}
              {tab === 'LOP' && <LopReview period={p} onChanged={reload} />}
              {tab === 'Arrears' && <Arrears period={p} onChanged={reload} />}
              {tab === 'Recoveries' && <Recoveries period={p} onChanged={reload} />}
              {tab === 'Results' && <Results period={p} />}
              {tab === 'Comparison' && <PayrollComparison period={p} onOpen={setDrill} />}
              {tab === 'Statutory comparison' && <Comparison period={p} />}
              {tab === 'Exceptions' && <ExceptionsPanel period={p} onChanged={reload} />}
              {drill && <RecordDetail period={p} employeeId={drill} onClose={() => setDrill('')} />}
              {ask === 'return' && <ReasonModal title="Return to review" label="Why does this approved payroll need another look?" confirm="Return to review" onClose={() => setAsk('')} onSubmit={async (reason) => { await api(`/payroll/periods/${id}/return`, 'POST', { reason }); toast('Payroll returned to review'); reload(); }} />}
              {ask === 'reopen' && <ReasonModal title={`Reopen ${STATUS[p.status].toLowerCase()} payroll`} label="Why is this payroll being reopened?" confirm="Reopen" danger onClose={() => setAsk('')} onSubmit={async (reason) => { await api(`/payroll/periods/${id}/reopen`, 'POST', { reason }); toast('Payroll reopened. Recalculate, review, approve and finalize again.'); setTab('Results'); reload(); }} />}
              {ask === 'cancel' && <ReasonModal title="Cancel payroll period" label={p.status === 'draft' ? 'Reason (optional)' : 'Reason'} confirm="Cancel period" required={p.status !== 'draft'} danger onClose={() => setAsk('')} onSubmit={async (reason) => { await api(`/payroll/periods/${id}/cancel`, 'POST', { reason }); toast('Payroll period cancelled'); reload(); }} />}
              {ask === 'recalc' && <ReasonModal title="Recalculate payroll" label="Reason (optional)" confirm="Recalculate" required={false} onClose={() => setAsk('')} onSubmit={async (reason) => { await api(`/payroll/periods/${id}/recalculate`, 'POST', { reason }); toast('Payroll recalculated'); reload(); }} />}
            </>)}
        </>)}
      {settings && <ConfigModal onClose={() => setSettings(false)} onSaved={() => { setSettings(false); reload(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- History
export const PayrollHistoryPage: React.FC = () => {
  const [q, setQ] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/history${qs({ q: dq, page, limit: 20 })}`), [dq, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll History" subtitle="Every employee's payroll for every period." />
      <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search by name, ID or department" />
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll history" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Month', 'Employee ID', 'Name', 'Department', 'Gross', 'Deductions', 'Net pay', 'Employer cost', 'Run', 'Status']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.id} className="tabular-nums"><td className={td}><a className="text-brand-600 hover:underline" href={`#/payroll-process?period=${r.periodId}`}>{r.payrollMonth}</a></td><td className={`${td} font-mono text-xs`}>{r.code}</td><td className={td}>{r.name}</td><td className={td}>{r.department || '—'}</td>
                <td className={`${td} text-right`}>{money(r.grossEarnings)}</td><td className={`${td} text-right`}>{money(r.deductions)}</td><td className={`${td} text-right font-medium`}>{money(r.netPay)}</td><td className={`${td} text-right`}>{money(r.employerCost)}</td><td className={td}>v{r.calcVersion}</td>
                <td className={td}>{r.finalized ? <Badge s="finalized" /> : <Badge s={r.status} />}</td></tr>))}</tbody>
          </table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- Reports
const REPORTS: Record<string, string> = { register: 'Payroll Register', department: 'Department Summary', lop: 'Loss of Pay', exceptions: 'Payroll Exceptions' };
export const PayrollReportsPage: React.FC = () => {
  const toast = useToast();
  const { data: list } = usePeriods();
  const [period, setPeriod] = useState(''), [type, setType] = useState('register'), [busy, setBusy] = useState(false), [out, setOut] = useState<Row | null>(null);
  const id = period || list?.items.find((p: Row) => p.status !== 'cancelled')?.id || '';
  const run = async () => { setBusy(true); try { setOut(await api(`/payroll/reports/${type}?periodId=${id}`)); } catch (x) { toast(failMsg(x), 'error'); } finally { setBusy(false); } };
  const csv = async () => { try { await download(`/payroll/reports/${type}?periodId=${id}&format=csv`, `payroll-${type}.csv`); } catch (x) { toast(failMsg(x), 'error'); } };
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll Reports" subtitle="Generating a report is recorded in the audit log." />
      <div className="flex flex-wrap gap-2 items-center">
        <select aria-label="Payroll period" className={`${inputCls} !w-auto`} value={id} onChange={(e) => { setPeriod(e.target.value); setOut(null); }}>{list?.items.map((x: Row) => <option key={x.id} value={x.id}>{x.payrollMonth} — {STATUS[x.status]}</option>)}</select>
        <select aria-label="Report" className={`${inputCls} !w-auto`} value={type} onChange={(e) => { setType(e.target.value); setOut(null); }}>{Object.entries(REPORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className={btnPrimary} disabled={busy || !id} onClick={run}><FileText className="w-4 h-4" />Generate</button>
        <button className={btnGhost} disabled={!id} onClick={csv}><Download className="w-4 h-4" />Download CSV</button>
      </div>
      <div className="flex flex-wrap gap-2 items-center">
        <span className="text-sm text-slate-500">Portal files (finalized payroll):</span>
        {([['pf', 'portal', 'EPFO ECR file', 'ecr.txt'], ['pf', 'challan', 'EPF challan', 'epf-challan.csv'], ['esi', 'portal', 'ESIC contribution file', 'esic.csv']] as const).map(([k, fmt, l, n]) =>
          <button key={fmt + k} className={btnGhost} disabled={!id} onClick={() => download(`/payroll/outputs/exports/statutory/${k}?periodId=${id}&format=${fmt}`, n).catch((x) => toast(failMsg(x), 'error'))}><Download className="w-4 h-4" />{l}</button>)}
      </div>
      {out && (
        <div className={`${card} overflow-hidden`}>{!out.rows.length ? <EmptyState title="Nothing to report" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={out.columns} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{out.rows.map((r: any[], i: number) => <tr key={i}>{r.map((c, j) => <td key={j} className={`${td} ${typeof c === 'number' ? 'text-right tabular-nums' : ''}`}>{c ?? '—'}</td>)}</tr>)}</tbody></table></div>)}</div>)}
    </div>
  );
};
