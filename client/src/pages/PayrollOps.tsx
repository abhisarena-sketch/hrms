// Payroll Phase 3 screens used by Process Payroll: input summary, LOP review, arrears, recoveries, the payroll comparison,
// exception handling with history, the reopen log and the calculation history of one employee. The server enforces every rule; these only show it.
import React, { useState } from 'react';
import { Calculator, History, Plus, Undo2 } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';
import { failMsg } from './Rules';
import { Row } from './Shifts';
import { Badge, KV, money, ReasonModal, Section, td } from './Payroll';

const label = (s?: string) => (s || '').replace(/_/g, ' ');
const tbody = 'divide-y divide-slate-100 dark:divide-slate-800';
const useEmployees = (periodId: string) => useAsync<Row>(() => api(`/payroll/periods/${periodId}/eligibility${qs({ filter: 'eligible', limit: 200 })}`), [periodId]);
const EmpSelect: React.FC<{ periodId: string; value: string; onChange: (v: string) => void; error?: string; className?: string }> = ({ periodId, value, onChange, error, className }) => {
  const emps = useEmployees(periodId);
  return <Field label="Employee" error={error} className={className}><select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{emps.data?.items.map((e: Row) => <option key={e.id} value={e.id}>{e.code} — {e.name}</option>)}</select></Field>;
};
export const useEarningComponents = () => useAsync<Row[]>(() => api('/compensation/ctc-components?type=earning'), []);
const editableStatus = (p: Row) => !!p.editable;

// ---------------------------------------------------------------- input summary
export const InputSummary: React.FC<{ period: Row }> = ({ period }) => {
  const { data, error, loading } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/inputs/summary`), [period.id, period.updatedAt]);
  if (error) return <ErrorState error={error} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  return (
    <div className={`${card} p-4 space-y-3`}>
      <p className="text-sm font-semibold">Payroll input summary <span className="font-normal text-slate-500">· {data.manualCount} manual · {data.systemCount} system-generated</span></p>
      {!data.inputs.length ? <p className="text-sm text-slate-500">No inputs yet. Load the system inputs (attendance, leave, LOP, joiners, exits, revisions) or add manual inputs.</p> : (
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Source', 'Type', 'Entries', 'Employees', 'Total']} /><tbody className={tbody}>
          {data.inputs.map((i: Row) => <tr key={`${i.source}${i.type}`}><td className={td}><Badge s={i.source === 'system' ? 'calculated' : 'draft'} label={i.source === 'system' ? 'System' : 'Manual'} /></td><td className={`${td} capitalize`}>{label(i.type)}</td><td className={`${td} tabular-nums`}>{i.count}</td><td className={`${td} tabular-nums`}>{i.employees}</td><td className={`${td} text-right tabular-nums`}>{i.unit === 'days' ? `${i.total} days` : money(i.total)}</td></tr>)}
        </tbody></table></div>)}
      {(data.arrears.length > 0 || data.recoveries.length > 0) && <p className="text-xs text-slate-500">Arrears: {data.arrears.map((a: Row) => `${a.count} ${a.status} (${money(a.total)})`).join(' · ') || 'none'} · Recoveries in this payroll: {data.recoveries.map((a: Row) => `${label(a.recoveryType)} ${money(a.total)}`).join(' · ') || 'none'}</p>}
    </div>
  );
};

// ---------------------------------------------------------------- system inputs and editing a manual input
export const SystemInputs: React.FC<{ period: Row }> = ({ period }) => {
  const [type, setType] = useState('');
  const { data, error, loading } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/inputs${qs({ source: 'system', type })}`), [period.id, type, period.updatedAt]);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2"><p className="text-sm font-semibold">System-generated inputs</p><FilterSelect label="All types" value={type} onChange={setType} options={(data?.systemTypes || []).map((t: string) => ({ value: t, label: label(t) }))} /></div>
      <div className={`${card} overflow-hidden`}>{error ? <ErrorState error={error} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No system inputs" hint="They are loaded before processing and refreshed by every calculation." /> : (
        <div className="overflow-x-auto max-h-80 overflow-y-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Type', 'Value', 'Effective', 'Detail']} /><tbody className={tbody}>{data.items.map((i: Row) => (
          <tr key={i.id} className="align-top"><td className={`${td} font-mono text-xs`}>{i.employeeCode}</td><td className={`${td} capitalize`}>{label(i.type)}</td><td className={`${td} tabular-nums`}>{i.type === 'salary_revision' ? money(i.amount) : `${i.amount} day(s)`}</td><td className={td}>{i.effectiveDate ? fmtDate(i.effectiveDate) : '—'}</td>
            <td className={`${td} text-xs text-slate-500`}>{i.type === 'leave' ? `Paid ${i.data?.paidLeave} · unpaid ${i.data?.unpaidLeave}` : i.type === 'lop' ? `Absent ${i.data?.sources?.attendanceAbsent} · half day ${i.data?.sources?.attendanceHalfDay} · unpaid leave ${i.data?.sources?.unpaidLeave}${i.data?.override ? ` · overridden (calculated ${i.data.derivedDays})` : ''}` : i.type === 'attendance' ? `Employed ${i.data?.employedDays} · present ${i.data?.present} · absent ${i.data?.absent}` : i.type === 'salary_revision' ? `Monthly gross ${money(i.data?.previousMonthlyGross)} → ${money(i.data?.currentMonthlyGross)}; difference this period ${money(i.data?.difference)}` : i.data?.note || ''}</td></tr>))}</tbody></table></div>)}</div>
    </div>
  );
};

export const EditInputModal: React.FC<{ period: Row; input: Row; onClose: () => void; onSaved: () => void }> = ({ period, input, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>({ amount: input.amount, remarks: input.remarks || '', effectiveDate: input.effectiveDate || '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body: Row = { remarks: f.remarks, effectiveDate: f.effectiveDate, reason: f.reason };
    if (!input.useComponentAmount || String(f.amount) !== String(input.amount)) body.amount = f.amount;
    try { await api(`/payroll/periods/${period.id}/inputs/${input.id}`, 'PUT', body); toast('Payroll input changed'); onSaved(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Change ${label(input.type)} · ${input.employeeCode}`} onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <div className="grid grid-cols-2 gap-3">
          <Field label={input.type === 'lop_override' ? 'LOP days' : 'Amount'} error={errors.amount} hint={input.useComponentAmount ? 'Currently from the component configuration; entering an amount replaces it' : undefined}><input className={inputCls} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="Effective date" error={errors.effectiveDate}><input className={inputCls} type="date" value={f.effectiveDate} onChange={(e) => setF({ ...f, effectiveDate: e.target.value })} /></Field>
        </div>
        <Field label="Remarks" error={errors.remarks}><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></Field>
        <Field label="Reason for the change" required error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        {input.history?.length > 0 && <p className="text-xs text-slate-500">Earlier values: {input.history.map((h: Row) => `${money(h.amount)} (${h.byName}, ${fmtDateTime(h.at)})`).join(' · ')}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save change</button></div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------- LOP review
export const LopReview: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const [q, setQ] = useState(''), [only, setOnly] = useState(true), [page, setPage] = useState(1), [edit, setEdit] = useState<Row | null>(null), [rm, setRm] = useState<Row | null>(null);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/lop${qs({ q: dq, only: only ? 'lop' : '', page, limit: 20 })}`), [period.id, dq, only, page, period.updatedAt]);
  const [days, setDays] = useState(''), [reason, setReason] = useState(''), [errs, setErrs] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrs({});
    try { await api(`/payroll/periods/${period.id}/lop/${edit!.employeeId}`, 'PUT', { days, reason }); toast('LOP override saved. Recalculate to apply it'); setEdit(null); reload(); onChanged(); } catch (x) { if (x instanceof ApiError && x.fields) setErrs(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employees" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={only} onChange={(e) => { setOnly(e.target.checked); setPage(1); }} />Only employees with loss of pay</label></div>
      <p className="text-xs text-slate-500">LOP comes from attendance and approved unpaid leave. An override replaces the LOP days for this payroll only; attendance is never changed. Every override is audited.</p>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title={period.status === 'draft' ? 'Process the payroll to review LOP' : 'No loss of pay'} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Employed days', 'Payable days', 'Paid leave', 'Unpaid leave', 'Absent / half days', 'LOP days', 'LOP amount', 'Attendance deduction', 'Source', '']} /><tbody className={tbody}>{data.items.map((r: Row) => (
            <tr key={r.employeeId} className="tabular-nums align-top"><td className={td}><span className="font-mono text-xs">{r.code}</span> {r.name}</td><td className={td}>{r.employedDays ?? '—'}</td><td className={td}>{r.payableDays ?? '—'}</td><td className={td}>{r.paidLeaveDays}</td><td className={td}>{r.unpaidLeaveDays}</td><td className={td}>{r.absent} / {r.halfDays}</td>
              <td className={`${td} font-semibold`}>{r.lopDays}{r.override && <span className="block text-xs font-normal text-amber-700">overridden (calculated {r.derivedDays})</span>}</td><td className={`${td} text-right`}>{money(r.lopAmount)}</td><td className={`${td} text-right`}>{money(r.attendanceDeduction)}</td>
              <td className={`${td} text-xs text-slate-500`}>{r.dataSource}{r.override && <span className="block">{r.override.by}: {r.override.reason}</span>}</td>
              <td className={`${td} whitespace-nowrap`}>{data.editable && <><button className="text-indigo-600 hover:underline text-xs" onClick={() => { setEdit(r); setDays(String(r.lopDays)); setReason(''); setErrs({}); }}>Override</button>{r.override && <button className="ml-2 text-rose-600 hover:underline text-xs" onClick={() => setRm(r)}>Remove</button>}</>}</td></tr>))}</tbody></table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {edit && <Modal title={`Correct LOP · ${edit.name}`} size="sm" onClose={() => setEdit(null)}>
        <form onSubmit={save} className="space-y-3" noValidate>
          <p className="text-xs text-slate-500">Calculated from attendance and leave: {edit.derivedDays} day(s). Employed: {edit.employedDays} day(s).</p>
          <Field label="LOP days for this payroll" error={errs.days} required><input className={inputCls} inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="Reason" error={errs.reason} required><textarea className={inputCls} rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary} disabled={busy}>Save override</button></div>
        </form></Modal>}
      {rm && <ReasonModal title={`Remove LOP override · ${rm.name}`} label="Reason" confirm="Remove override" danger onClose={() => setRm(null)} onSubmit={async (r) => { await api(`/payroll/periods/${period.id}/lop/${rm.employeeId}`, 'DELETE', { reason: r }); toast('LOP override removed. Recalculate to apply it'); reload(); onChanged(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- arrears
const ARREAR_TYPES: Record<string, string> = { salary: 'Salary arrear', allowance: 'Allowance arrear', bonus: 'Bonus arrear', incentive: 'Incentive arrear', other: 'Other arrear' };
export const Arrears: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const comps = useEarningComponents();
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/arrears`), [period.id, period.updatedAt]);
  const blank = { employeeId: '', arrearType: 'salary', componentCode: '', amount: '', effectiveFrom: '', effectiveTo: '', reason: '', remarks: '' };
  const [f, setF] = useState<Row>(blank), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [cancel, setCancel] = useState<Row | null>(null);
  const [calcFor, setCalcFor] = useState(''), [calcOut, setCalcOut] = useState<Row | null>(null);
  const open = editableStatus(period);
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api(`/payroll/periods/${period.id}/arrears`, 'POST', f); toast('Arrear added'); setF({ ...blank, employeeId: f.employeeId }); reload(); onChanged(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const calc = async () => {
    setBusy(true);
    try { const out = await api<Row>(`/payroll/periods/${period.id}/arrears/calculate`, 'POST', { employeeId: calcFor }); setCalcOut(out); toast(out.created.length ? `${out.created.length} arrear(s) calculated` : 'No new arrears'); reload(); onChanged(); } catch (x) { toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      {open ? (<>
        <form onSubmit={add} className={`${card} p-4 grid grid-cols-2 lg:grid-cols-4 gap-3 items-start`} noValidate>
          <EmpSelect periodId={period.id} value={f.employeeId} onChange={(v) => set('employeeId', v)} error={errors.employeeId} className="col-span-2" />
          <Field label="Arrear type" error={errors.arrearType}><select className={inputCls} value={f.arrearType} onChange={(e) => set('arrearType', e.target.value)}>{Object.entries(ARREAR_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Component" error={errors.componentCode} hint="Statutory wages follow the component"><select className={inputCls} value={f.componentCode} onChange={(e) => set('componentCode', e.target.value)}><option value="">None (general arrear)</option>{comps.data?.map((c: Row) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>
          <Field label="Amount" error={errors.amount}><input className={inputCls} inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
          <Field label="Relates to (from month)" error={errors.effectiveFrom}><input className={inputCls} type="month" value={f.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} /></Field>
          <Field label="To month" error={errors.effectiveTo}><input className={inputCls} type="month" value={f.effectiveTo} onChange={(e) => set('effectiveTo', e.target.value)} /></Field>
          <Field label="Reason (required)" error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
          <Field label="Remarks" className="col-span-2 lg:col-span-3"><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
          <div className="pt-5"><button className={btnPrimary} disabled={busy}><Plus className="w-4 h-4" />Add arrear</button></div>
        </form>
        <div className={`${card} p-4 flex flex-wrap gap-3 items-end`}>
          <EmpSelect periodId={period.id} value={calcFor} onChange={setCalcFor} className="min-w-[260px]" />
          <button className={btnGhost} disabled={busy || !calcFor} onClick={calc}><Calculator className="w-4 h-4" />Calculate salary arrears</button>
          <p className="text-xs text-slate-500 basis-full">For a salary revision dated into months that are already finalized: each such month is calculated again with the revised structure and the difference becomes an arrear here.</p>
          {calcOut && <ul className="text-xs basis-full space-y-0.5">{calcOut.checked.map((c: Row) => <li key={c.payrollMonth}>{c.payrollMonth}: {c.skipped || `${money(c.amount)} (${c.components.map((x: Row) => `${x.code} ${money(x.amount)}`).join(', ')})`}</li>)}</ul>}
        </div>
      </>) : <p className="text-sm text-slate-500">Arrears cannot be changed while the payroll is {label(period.status)}.</p>}
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No arrears in this payroll" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Type', 'Component', 'Amount', 'Period', 'Reason', 'Source', 'Status', '']} /><tbody className={tbody}>{data.items.map((a: Row) => (
            <tr key={a.id} className="align-top"><td className={`${td} font-mono text-xs`}>{a.employeeCode}</td><td className={td}>{ARREAR_TYPES[a.arrearType]}</td><td className={`${td} text-xs`}>{a.components?.length ? a.components.map((c: Row) => `${c.code} ${money(c.amount)}`).join(', ') : a.componentCode || '—'}</td>
              <td className={`${td} text-right tabular-nums`}>{money(a.amount)}</td><td className={td}>{a.effectiveFrom}{a.effectiveTo && a.effectiveTo !== a.effectiveFrom ? ` – ${a.effectiveTo}` : ''}</td><td className={td}>{a.reason}{a.remarks && <p className="text-xs text-slate-500">{a.remarks}</p>}</td>
              <td className={td}><Badge s={a.source === 'system' ? 'calculated' : 'draft'} label={a.source === 'system' ? 'Calculated' : 'Manual'} /></td><td className={`${td} capitalize`}>{a.status}</td>
              <td className={td}>{open && ['pending', 'included'].includes(a.status) && <button className="text-rose-600 hover:underline text-xs" onClick={() => setCancel(a)}>Cancel</button>}</td></tr>))}</tbody></table></div>)}
      </div>
      {cancel && <ReasonModal title="Cancel arrear" label="Reason" confirm="Cancel arrear" danger onClose={() => setCancel(null)} onSubmit={async (r) => { await api(`/payroll/periods/${period.id}/arrears/${cancel.id}/cancel`, 'POST', { reason: r }); toast('Arrear cancelled'); reload(); onChanged(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- recoveries
const RECOVERY_TYPES: Record<string, string> = { advance: 'Advance recovery', loan: 'Loan recovery', excess_payment: 'Excess payment recovery', other_recovery: 'Other recovery', other_deduction: 'Other deduction' };
export const Recoveries: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const [status, setStatus] = useState('active'), [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/recoveries${qs({ status, page, limit: 20 })}`), [status, page, period.updatedAt]);
  const blank = { employeeId: '', recoveryType: 'advance', mode: 'one_time', startMonth: period.payrollMonth, endMonth: '', installmentAmount: '', totalAmount: '', reason: '', remarks: '' };
  const [f, setF] = useState<Row>(blank), [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false), [cancel, setCancel] = useState<Row | null>(null), [hold, setHold] = useState<Row | null>(null);
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api('/payroll/recoveries', 'POST', f); toast('Recovery added'); setF(blank); reload(); onChanged(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <form onSubmit={add} className={`${card} p-4 grid grid-cols-2 lg:grid-cols-4 gap-3 items-start`} noValidate>
        <EmpSelect periodId={period.id} value={f.employeeId} onChange={(v) => set('employeeId', v)} error={errors.employeeId} className="col-span-2" />
        <Field label="Type" error={errors.recoveryType}><select className={inputCls} value={f.recoveryType} onChange={(e) => set('recoveryType', e.target.value)}>{Object.entries(RECOVERY_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Mode" error={errors.mode}><select className={inputCls} value={f.mode} onChange={(e) => set('mode', e.target.value)}><option value="one_time">One-time</option><option value="recurring">Recurring</option></select></Field>
        <Field label={f.mode === 'one_time' ? 'Amount' : 'Each month'} error={errors.installmentAmount}><input className={inputCls} inputMode="decimal" value={f.installmentAmount} onChange={(e) => set('installmentAmount', e.target.value)} /></Field>
        {f.mode === 'recurring' && <Field label="Total to recover" error={errors.totalAmount} hint="Or give an end month"><input className={inputCls} inputMode="decimal" value={f.totalAmount} onChange={(e) => set('totalAmount', e.target.value)} /></Field>}
        <Field label="Start month" error={errors.startMonth}><input className={inputCls} type="month" value={f.startMonth} onChange={(e) => set('startMonth', e.target.value)} /></Field>
        {f.mode === 'recurring' && <Field label="End month" error={errors.endMonth}><input className={inputCls} type="month" value={f.endMonth} onChange={(e) => set('endMonth', e.target.value)} /></Field>}
        <Field label="Reason (required)" error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
        <Field label="Remarks"><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
        <div className="pt-5"><button className={btnPrimary} disabled={busy}><Plus className="w-4 h-4" />Add recovery</button></div>
      </form>
      <p className="text-xs text-slate-500">Recoveries are deducted by each payroll in their months. Finalized payrolls keep what they recovered; changes reach open payrolls only. A leaver's last payroll recovers the open balance as far as net pay allows (Payroll settings).</p>
      <div className="flex gap-2 items-center"><FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={['active', 'on_hold', 'completed', 'cancelled'].map((s) => ({ value: s, label: label(s) }))} /></div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No recoveries" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Type', 'Mode', 'Installment', 'Total', 'Recovered', 'In open payroll', 'Remaining', 'Months', 'Status', '']} /><tbody className={tbody}>{data.items.map((r: Row) => (
            <tr key={r.id} className="tabular-nums align-top"><td className={`${td} font-mono text-xs`}>{r.employeeCode}</td><td className={td}>{RECOVERY_TYPES[r.recoveryType]}<p className="text-xs text-slate-500">{r.reason}</p></td><td className={`${td} capitalize`}>{label(r.mode)}</td>
              <td className={`${td} text-right`}>{money(r.installmentAmount)}</td><td className={`${td} text-right`}>{r.totalAmount != null ? money(r.totalAmount) : '—'}</td><td className={`${td} text-right`}>{money(r.balance.recovered)}</td><td className={`${td} text-right`}>{money(r.balance.inOpenPayroll)}</td><td className={`${td} text-right font-medium`}>{r.balance.remaining != null ? money(r.balance.remaining) : '—'}</td>
              <td className={td}>{r.startMonth}{r.endMonth ? ` – ${r.endMonth}` : ''}</td><td className={`${td} capitalize`}>{label(r.status)}</td>
              <td className={`${td} whitespace-nowrap text-xs`}>{['active', 'on_hold'].includes(r.status) && <><button className="text-indigo-600 hover:underline" onClick={() => setHold(r)}>{r.status === 'active' ? 'Hold' : 'Resume'}</button><button className="ml-2 text-rose-600 hover:underline" onClick={() => setCancel(r)}>Cancel</button></>}</td></tr>))}</tbody></table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {hold && <ReasonModal title={hold.status === 'active' ? 'Put recovery on hold' : 'Resume recovery'} label="Reason" confirm="Save" onClose={() => setHold(null)} onSubmit={async (r) => { await api(`/payroll/recoveries/${hold.id}`, 'PUT', { status: hold.status === 'active' ? 'on_hold' : 'active', reason: r }); toast('Recovery updated'); reload(); onChanged(); }} />}
      {cancel && <ReasonModal title="Cancel recovery" label="Reason" confirm="Cancel recovery" danger onClose={() => setCancel(null)} onSubmit={async (r) => { await api(`/payroll/recoveries/${cancel.id}/cancel`, 'POST', { reason: r }); toast('Recovery cancelled'); reload(); onChanged(); }} />}
    </div>
  );
};

// ---------------------------------------------------------------- payroll comparison (current vs previous period)
export const PayrollComparison: React.FC<{ period: Row; onOpen: (employeeId: string) => void }> = ({ period, onOpen }) => {
  const [only, setOnly] = useState(true), [page, setPage] = useState(1), [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/comparison${qs({ significant: only ? 'true' : '', q: dq, page, limit: 25 })}`), [period.id, only, dq, page, period.updatedAt]);
  const delta = (c: Row) => <span className={`${c.significant ? 'font-semibold' : ''} ${c.change > 0 ? 'text-emerald-700' : c.change < 0 ? 'text-rose-700' : 'text-slate-400'}`}>{c.change > 0 ? '+' : ''}{money(c.change)}{c.pct != null && c.change ? ` (${c.pct}%)` : ''}</span>;
  return (
    <div className="space-y-3">
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.previous ? <EmptyState title="No previous payroll period" hint="The comparison appears once an earlier payroll period has been calculated." /> : (<>
        <p className="text-sm text-slate-500">{period.payrollMonth} compared with {data.previous.payrollMonth} ({label(data.previous.status)}). A change is significant at {data.thresholds.pct}% and {money(data.thresholds.min)} or more (Payroll settings). {data.significantCount} employee(s) with significant changes.</p>
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['', ...data.metrics.map((m: Row) => m.label)]} /><tbody>
          {([['This period', 'current'], ['Previous period', 'previous']] as const).map(([l, k]) => <tr key={k} className="tabular-nums border-t border-slate-100 dark:border-slate-800"><td className={`${td} font-medium`}>{l}</td>{data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right`}>{money(data.totals[m.key]?.[k])}</td>)}</tr>)}
          <tr className="tabular-nums border-t border-slate-100 dark:border-slate-800"><td className={`${td} font-medium`}>Change</td>{data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right`}>{data.totals[m.key] && delta(data.totals[m.key])}</td>)}</tr></tbody></table></div>
        <div className="flex flex-wrap gap-3 items-center"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employees" /><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={only} onChange={(e) => { setOnly(e.target.checked); setPage(1); }} />Only significant changes</label></div>
        <div className={`${card} overflow-hidden`}>
          {!data.items.length ? <EmptyState title="No changes to show" /> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', ...data.metrics.map((m: Row) => m.label), 'Why']} /><tbody className={tbody}>{data.items.map((i: Row) => (
              <tr key={i.employeeId} onClick={() => i.state !== 'removed' && onOpen(i.employeeId)} className={`align-top tabular-nums cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 ${i.significant ? 'bg-amber-50/60 dark:bg-amber-500/5' : ''}`}><td className={td}><span className="font-mono text-xs">{i.code}</span> <span className="text-indigo-600">{i.name}</span>{i.state !== 'changed' && <span className="ml-1 text-xs text-slate-500">({i.state === 'new' ? 'new' : i.state === 'removed' ? 'not on this payroll' : 'unchanged'})</span>}</td>
                {data.metrics.map((m: Row) => <td key={m.key} className={`${td} text-right whitespace-nowrap`}>{delta(i.cells[m.key])}</td>)}
                <td className={`${td} text-xs min-w-[240px]`}>{i.reasons.length ? i.reasons.map((x: string, n: number) => <p key={n}>{x}</p>) : '—'}</td></tr>))}</tbody></table></div>)}
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
        </div>
      </>)}
    </div>
  );
};

// ---------------------------------------------------------------- exceptions with resolve / dismiss and history
const EXC_STATUS: Record<string, string> = { open: 'Open', resolved: 'Resolved (recalculate)', waived: 'Dismissed', cleared: 'Cleared' };
export const ExceptionsPanel: React.FC<{ period: Row; onChanged: () => void }> = ({ period, onChanged }) => {
  const toast = useToast();
  const [status, setStatus] = useState(''), [severity, setSeverity] = useState(''), [page, setPage] = useState(1), [act, setAct] = useState<{ x: Row; kind: 'resolve' | 'dismiss' } | null>(null), [hist, setHist] = useState<Row | null>(null);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/periods/${period.id}/exceptions${qs({ status, severity, page, limit: 20 })}`), [period.id, status, severity, page, period.updatedAt]);
  const can = ['calculated', 'under_review', 'approved'].includes(period.status);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 items-center">
        <FilterSelect label="Open, resolved and dismissed" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[...Object.entries(EXC_STATUS).map(([value, l]) => ({ value, label: l })), { value: 'all', label: 'All, including cleared' }]} />
        <FilterSelect label="All severities" value={severity} onChange={(v) => { setSeverity(v); setPage(1); }} options={[{ value: 'error', label: 'Required' }, { value: 'warning', label: 'Warning' }]} />
        {data && <span className="text-sm text-slate-500">{data.openErrors} required exception(s) open. Resolve the cause and recalculate, or dismiss with a note where permitted, before finalization.</span>}</div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No exceptions" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Exception', 'Severity', 'Details', 'Status', '']} /><tbody className={tbody}>{data.items.map((x: Row) => (
            <tr key={x.id} className="align-top"><td className={td}><span className="font-mono text-xs">{x.employeeCode}</span> {x.employeeName}</td><td className={`${td} capitalize`}>{label(x.code)}</td>
              <td className={td}><Badge s={x.severity === 'error' ? 'failed' : 'with_exceptions'} label={x.severity === 'error' ? 'Required' : 'Warning'} /></td><td className={td}>{x.message}{x.note && <p className="text-xs text-slate-500">{x.handledByName}: {x.note}</p>}</td>
              <td className={td}>{EXC_STATUS[x.status]}</td>
              <td className={`${td} whitespace-nowrap text-xs space-x-2`}>{can && ['open', 'waived'].includes(x.status) && <button className="text-indigo-600 hover:underline" onClick={() => setAct({ x, kind: 'resolve' })}>Resolve…</button>}{can && x.status === 'open' && x.dismissible && <button className="text-indigo-600 hover:underline" onClick={() => setAct({ x, kind: 'dismiss' })}>Dismiss…</button>}<button className="text-slate-500 hover:underline" onClick={() => setHist(x)}>History</button></td></tr>))}</tbody></table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {act && <ReasonModal title={act.kind === 'resolve' ? 'Mark exception resolved' : 'Dismiss exception'} label={act.kind === 'resolve' ? 'What was corrected? (the payroll must be recalculated to confirm it)' : 'Why is this acceptable as it is?'} confirm={act.kind === 'resolve' ? 'Mark resolved' : 'Dismiss'} onClose={() => setAct(null)}
        onSubmit={async (r) => { await api(`/payroll/periods/${period.id}/exceptions/${act.x.id}/${act.kind}`, 'POST', { reason: r }); toast(act.kind === 'resolve' ? 'Marked resolved. Recalculate to confirm' : 'Exception dismissed'); reload(); onChanged(); }} />}
      {hist && <Modal title={`Exception history · ${label(hist.code)}`} size="sm" onClose={() => setHist(null)}>
        <ul className="text-sm space-y-1.5">{(hist.history || []).map((h: Row, i: number) => <li key={i}><span className="text-xs text-slate-500">{fmtDateTime(h.at)} · {h.byName}</span><p>{h.action}{h.note ? ` — ${h.note}` : ''}</p></li>)}</ul>
      </Modal>}
    </div>
  );
};

// ---------------------------------------------------------------- reopen log
export const ReopenLog: React.FC<{ period: Row }> = ({ period }) => !period.reopened?.length ? null : (
  <div className={`${card} p-4 space-y-3`}>
    <p className="text-sm font-semibold flex items-center gap-1.5"><Undo2 className="w-4 h-4" />Reopened {period.reopened.length}×</p>
    {period.reopened.map((r: Row, i: number) => (
      <div key={i} className="text-sm border-t border-slate-100 dark:border-slate-800 pt-2">
        <p><span className="font-medium">{r.byName}</span> on {fmtDateTime(r.at)} from <Badge s={r.previousStatus || 'finalized'} />: {r.reason}</p>
        <p className="text-xs text-slate-500">Net pay before {money(r.previousSummary?.netPay)}{r.refinalizedAt ? ` · after (finalized again ${fmtDateTime(r.refinalizedAt)}) ${money(r.finalSummary?.netPay)}` : ' · not finalized again yet'}</p>
        {r.changes?.length > 0 && <ul className="text-xs text-slate-600 dark:text-slate-300 mt-1 space-y-0.5 list-disc ml-4">{r.changes.map((c: Row, n: number) => <li key={n}>{fmtDateTime(c.at)} · {c.byName} · {c.action}{c.employeeCode ? ` · ${c.employeeCode}` : ''}{c.detail ? ` · ${c.detail}` : ''}{c.reason ? ` — ${c.reason}` : ''}</li>)}</ul>}
      </div>))}
  </div>
);

// ---------------------------------------------------------------- drill-down additions
export const DrilldownExtras: React.FC<{ period: Row; r: Row }> = ({ period, r }) => {
  const [hist, setHist] = useState(false);
  const versions = useAsync<Row>(() => (hist ? api(`/payroll/periods/${period.id}/records/${r.employeeId}/history`) : Promise.resolve(null as any)), [hist]);
  const c = r.comparison;
  return (
    <>
      {(r.joiner || r.leaver) && <Section title={r.joiner ? 'Joining in this period' : 'Leaving in this period'}>
        {r.joiner && <KV rows={[['Joining date', fmtDate(r.joiner.joiningDate)], ['Eligible days', `${r.joiner.eligibleDays} of ${r.joiner.divisor}`], ['Proration', `${label(r.joiner.method)} · factor ${r.joiner.factor}`], ['LOP days', r.joiner.lopDays]]} />}
        {r.leaver && <><KV rows={[['Last working date', fmtDate(r.leaver.lastWorkingDate)], ['Eligible days', `${r.leaver.eligibleDays} of ${r.leaver.divisor}`], ['Proration', `${label(r.leaver.method)} · factor ${r.leaver.factor}`], ['LOP days', r.leaver.lopDays], ['Pending earnings (inputs)', money(r.leaver.pendingEarnings)], ['Recovered', money(r.leaver.recoveries)], ['Recovery balance left', money(r.leaver.balanceLeft)]]} /><p className="text-xs text-slate-500 mt-1">{r.leaver.note}</p></>}
      </Section>}
      {r.revision && <Section title={`Salary revision effective ${fmtDate(r.revision.effectiveDate)}`}>
        <KV rows={[['Previous monthly gross', money(r.revision.previous.monthlyGross)], ['New monthly gross', money(r.revision.current.monthlyGross)], ['Gross with previous structure only', money(r.revision.grossWithPreviousStructure)], ['Actual gross (both structures)', money(r.revision.actualGross)], ['Difference this period', money(r.revision.difference)]]} />
        <div className="overflow-x-auto mt-2"><table className="w-full text-sm"><Th cols={['Days', 'Structure from', 'Share of month', 'Monthly gross', 'Paid']} /><tbody className={tbody}>{r.revision.segments.map((s: Row) => <tr key={s.from} className="tabular-nums"><td className={td}>{fmtDate(s.from)} – {fmtDate(s.to)}</td><td className={td}>{fmtDate(s.assignmentFrom)}</td><td className={td}>{Math.round(s.factor * 10000) / 100}%</td><td className={`${td} text-right`}>{money(s.monthlyGross)}</td><td className={`${td} text-right`}>{money(s.paid)}</td></tr>)}</tbody></table></div>
        {r.revision.componentChanges?.length > 0 && <p className="text-xs text-slate-500 mt-1">Component changes (monthly): {r.revision.componentChanges.map((x: Row) => `${x.code} ${money(x.previous)} → ${money(x.current)}`).join(' · ')}</p>}
      </Section>}
      {r.arrearLines?.length > 0 && <Section title="Arrears"><ul className="text-sm space-y-0.5">{r.arrearLines.map((a: Row) => <li key={a.id}>{label(a.arrearType)} {money(a.amount)} for {a.effectiveFrom}{a.effectiveTo && a.effectiveTo !== a.effectiveFrom ? ` – ${a.effectiveTo}` : ''}{a.componentCode ? ` (${a.componentCode})` : a.components?.length ? ` (${a.components.map((x: Row) => `${x.code} ${money(x.amount)}`).join(', ')})` : ''} — {a.reason}</li>)}</ul></Section>}
      {r.recoveryLines?.length > 0 && <Section title="Recoveries"><ul className="text-sm space-y-0.5">{r.recoveryLines.map((l: Row) => <li key={l.id}>{label(l.recoveryType)} ({label(l.mode)}): {money(l.amount)}{l.balanceBefore != null ? ` · balance ${money(l.balanceBefore)} → ${money(l.balanceAfter)}` : ''}{l.fullBalance ? ' · open balance recovered on exit' : ''}{l.note ? ` · ${l.note}` : ''}</li>)}</ul></Section>}
      {r.systemInputs?.length > 0 && <Section title="System inputs used"><ul className="text-xs text-slate-600 dark:text-slate-300 space-y-0.5">{r.systemInputs.map((i: Row) => <li key={i.id} className="capitalize">{label(i.type)}: {i.type === 'salary_revision' ? money(i.amount) : `${i.amount} day(s)`}{i.effectiveDate ? ` from ${i.effectiveDate}` : ''}</li>)}</ul></Section>}
      {c && <Section title={`Compared with ${c.previous.payrollMonth}`}>{!c.item ? <p className="text-sm text-slate-500">No change.</p> : <>
        <KV rows={c.metrics.map((m: Row) => [m.label, <span key={m.key} className={c.item.cells[m.key].significant ? 'text-amber-700' : ''}>{money(c.item.cells[m.key].previous)} → {money(c.item.cells[m.key].current)}</span>])} />
        {c.item.reasons.length > 0 && <ul className="text-xs text-slate-500 mt-1 list-disc ml-4">{c.item.reasons.map((x: string, n: number) => <li key={n}>{x}</li>)}</ul>}</>}</Section>}
      <Section title="Calculation versions">
        {!hist ? <button className={btnGhost} onClick={() => setHist(true)}><History className="w-4 h-4" />Show every calculation</button> : versions.loading || !versions.data ? <Spinner /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Version', 'When', 'By', 'Reason', 'Gross', 'Deductions', 'Net pay', 'Employer cost']} /><tbody className={tbody}>{versions.data.items.map((h: Row) => <tr key={h.version} className="tabular-nums"><td className={td}>v{h.version}</td><td className={`${td} whitespace-nowrap`}>{fmtDateTime(h.at)}</td><td className={td}>{h.byName}</td><td className={td}>{h.reason || '—'}</td><td className={`${td} text-right`}>{money(h.grossEarnings)}</td><td className={`${td} text-right`}>{money(h.deductions)}</td><td className={`${td} text-right`}>{money(h.netPay)}</td><td className={`${td} text-right`}>{money(h.employerCost)}</td></tr>)}</tbody></table></div>)}
      </Section>
    </>
  );
};
