// Leave → Leave Policies and Leave → Manage Balances (adjustments, opening balances, encashment, accrual, carry forward). HR/Admin only.
import React, { useState } from 'react';
import { Pencil, Plus, Power } from 'lucide-react';
import { api, ApiError } from '../api';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, Spinner, Th, useAsync, useConfirm, useToast,
} from '../components/ui';
import { Check, Tabs } from './Rules';
import { useMasters } from './Employees';
import { useEmployeeOptions } from './Leave';

type Row = Record<string, any>;
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');
const today = () => new Date().toISOString().slice(0, 10);
const FREQ = [['', 'Leave type default'], ['none', 'None'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half-yearly'], ['yearly', 'Yearly']];
const TRI = [['', 'Default'], ['yes', 'Yes'], ['no', 'No']];
const tri = (v: boolean | undefined) => (v === undefined || v === null ? '' : v ? 'yes' : 'no');
const unTri = (v: string) => (v === '' ? undefined : v === 'yes');

// ======================================================================
// Leave policies
// ======================================================================
const blankRule = { entitlement: '', accrualFrequency: '', carryForward: '', maxCarryForward: '', encashmentAllowed: '', allowNegative: false, countHolidays: false, countWeeklyOffs: false, minServiceMonths: '', allowedInProbation: true };

const PolicyModal: React.FC<{ policy: Row | null; onClose: () => void; onSaved: () => void }> = ({ policy, onClose, onSaved }) => {
  const toast = useToast();
  const masters = useMasters();
  const types = useAsync(() => api<Row[]>('/leave-types'), []);
  const workflows = useAsync(() => api<Row[]>('/approval-workflows?requestType=leave'), []);
  const [f, setF] = useState<Row>(() => ({
    name: policy?.name || '', description: policy?.description || '', active: policy?.active ?? true, gender: policy?.gender || 'any', workflowId: policy?.workflowId || '',
    employeeTypeIds: policy?.employeeTypeIds || [], departmentIds: policy?.departmentIds || [], locationIds: policy?.locationIds || [],
  }));
  const [rules, setRules] = useState<Record<string, Row>>(() => Object.fromEntries((policy?.rules || []).map((r: Row) => [r.leaveTypeId, {
    ...blankRule, ...r, entitlement: r.entitlement ?? '', accrualFrequency: r.accrualFrequency || '', carryForward: tri(r.carryForward), maxCarryForward: r.maxCarryForward ?? '', encashmentAllowed: tri(r.encashmentAllowed), minServiceMonths: r.minServiceMonths || '',
  }])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const rule = (id: string, k: string, v: any) => { setRules((r) => ({ ...r, [id]: { ...r[id], [k]: v } })); setErrors((e) => ({ ...e, rules: '' })); };
  const toggle = (k: string, id: string, on: boolean) => set(k, on ? [...f[k], id] : f[k].filter((x: string) => x !== id));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body = {
      ...f, workflowId: f.workflowId || undefined,
      rules: Object.entries(rules).map(([leaveTypeId, r]) => ({
        leaveTypeId, entitlement: r.entitlement === '' ? null : Number(r.entitlement), accrualFrequency: r.accrualFrequency || null, carryForward: unTri(r.carryForward), maxCarryForward: r.maxCarryForward === '' ? null : Number(r.maxCarryForward),
        encashmentAllowed: unTri(r.encashmentAllowed), allowNegative: r.allowNegative, countHolidays: r.countHolidays, countWeeklyOffs: r.countWeeklyOffs, minServiceMonths: r.minServiceMonths === '' ? 0 : Number(r.minServiceMonths), allowedInProbation: r.allowedInProbation,
      })),
    };
    try { await api(`/leave/policies${policy ? '/' + policy.id : ''}`, policy ? 'PUT' : 'POST', body); toast('Leave policy saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(errText(x), 'error'); } finally { setBusy(false); }
  };
  const m = masters.data;
  const group = (label: string, k: string, list?: Row[]) => (
    <Field label={label} group hint="None selected = everyone">
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 pt-1">{list?.filter((x) => x.active).map((x) => <Check key={x.id} label={x.name} checked={f[k].includes(x.id)} onChange={(on) => toggle(k, x.id, on)} />)}</div>
    </Field>
  );
  return (
    <Modal title={`${policy ? 'Edit' : 'Add'} leave policy`} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Policy name" required error={errors.name}><input className={inputCls} autoFocus maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Description"><input className={inputCls} maxLength={300} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
          <Field label="Gender" error={errors.gender}><select className={inputCls} value={f.gender} onChange={(e) => set('gender', e.target.value)}><option value="any">Any</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option></select></Field>
          <Field label="Approval workflow" error={errors.workflowId} hint="Default: the active leave workflow">
            <select className={inputCls} value={f.workflowId} onChange={(e) => set('workflowId', e.target.value)}><option value="">Default leave workflow</option>{workflows.data?.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        </div>
        {!m ? <Spinner /> : (
          <div className="space-y-3">
            {group('Employee types', 'employeeTypeIds', m.employeeType)}
            {group('Departments', 'departmentIds', m.department)}
            {group('Locations', 'locationIds', m.location)}
          </div>
        )}
        <div>
          <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Leave types in this policy</h3>
          <p className="text-xs text-slate-500 mb-2">Tick the leave types it grants. Blank fields follow the leave type; fill one in to override it for this group.</p>
          {errors.rules && <p className="text-xs text-rose-600 mb-2" role="alert">{errors.rules}</p>}
          <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-xs"><Th cols={['', 'Leave', 'Entitlement', 'Accrual', 'Carry fwd', 'Max carry', 'Encash', 'Min service (mo)', 'Negative', 'Count holidays', 'Count weekly offs', 'In probation']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{types.data?.filter((t) => t.active).map((t) => {
                const r = rules[t.id];
                return (
                  <tr key={t.id}>
                    <td className="px-3 py-2"><input type="checkbox" aria-label={`Include ${t.name}`} checked={!!r} onChange={(e) => setRules((x) => { const c = { ...x }; if (e.target.checked) c[t.id] = { ...blankRule }; else delete c[t.id]; return c; })} /></td>
                    <td className="px-3 py-2 font-medium whitespace-nowrap">{t.name} <span className="text-slate-400 font-mono">{t.code}</span></td>
                    {r ? (<>
                      <td className="px-2 py-1"><input type="number" min={0} max={366} step="0.5" className={inputCls} style={{ minWidth: 70 }} placeholder={String(t.annualEntitlement)} value={r.entitlement} onChange={(e) => rule(t.id, 'entitlement', e.target.value)} /></td>
                      <td className="px-2 py-1"><select className={inputCls} value={r.accrualFrequency} onChange={(e) => rule(t.id, 'accrualFrequency', e.target.value)}>{FREQ.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                      <td className="px-2 py-1"><select className={inputCls} value={r.carryForward} onChange={(e) => rule(t.id, 'carryForward', e.target.value)}>{TRI.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                      <td className="px-2 py-1"><input type="number" min={0} max={366} step="0.5" className={inputCls} style={{ minWidth: 70 }} placeholder={String(t.maxCarryForward)} value={r.maxCarryForward} onChange={(e) => rule(t.id, 'maxCarryForward', e.target.value)} /></td>
                      <td className="px-2 py-1"><select className={inputCls} value={r.encashmentAllowed} onChange={(e) => rule(t.id, 'encashmentAllowed', e.target.value)}>{TRI.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                      <td className="px-2 py-1"><input type="number" min={0} max={120} className={inputCls} style={{ minWidth: 60 }} placeholder="0" value={r.minServiceMonths} onChange={(e) => rule(t.id, 'minServiceMonths', e.target.value)} /></td>
                      {(['allowNegative', 'countHolidays', 'countWeeklyOffs', 'allowedInProbation'] as const).map((k) => <td key={k} className="px-3 py-2 text-center"><input type="checkbox" aria-label={`${t.name}: ${k}`} checked={r[k]} onChange={(e) => rule(t.id, k, e.target.checked)} /></td>)}
                    </>) : <td colSpan={10} className="px-3 py-2 text-slate-400">Not granted by this policy</td>}
                  </tr>
                );
              })}</tbody></table>
          </div>
        </div>
        <Check label="Active" checked={f.active} onChange={(b) => set('active', b)} />
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save policy</button></div>
      </form>
    </Modal>
  );
};

export const LeavePoliciesPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const list = useAsync(() => api<Row[]>('/leave/policies'), []);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const toggle = async (p: Row) => {
    if (p.active && !(await confirm({ title: 'Deactivate policy', message: `"${p.name}" will stop applying. Employees fall back to their other matching policies.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/leave/policies/${p.id}`, 'PUT', { ...p, active: !p.active, rules: p.rules.map((r: Row) => ({ ...r, leaveTypeId: r.leaveTypeId })) }); reload(); } catch (x) { toast(errText(x), 'error'); }
  };
  const reload = list.reload;
  const applies = (p: Row) => [...p.applies.employeeTypes, ...p.applies.departments, ...p.applies.locations, p.gender !== 'any' ? p.gender : ''].filter(Boolean).join(' · ') || 'Everyone';
  return (
    <div className="space-y-4">
      <PageHeader title="Leave Policies" subtitle="Different leave rules for different groups of employees. An employee gets the leave types of every policy that matches them." actions={<button className={btnPrimary} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add Policy</button>} />
      <div className={`${card} overflow-hidden`}>
        {list.error ? <ErrorState error={list.error} onRetry={reload} /> : list.loading && !list.data ? <Spinner /> : !list.data!.length ? <EmptyState title="No leave policies yet" hint="Without a policy, everyone gets every active leave type with its default rules." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Policy', 'Applies to', 'Leave types', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{list.data!.map((p) => (
              <tr key={p.id}><td className="px-4 py-2.5 font-medium whitespace-nowrap">{p.name}{p.description && <div className="text-xs text-slate-500 font-normal">{p.description}</div>}</td>
                <td className="px-4 py-2.5">{applies(p)}</td><td className="px-4 py-2.5 font-mono text-xs">{p.rules.map((r: Row) => r.leaveType?.code).join(', ')}</td>
                <td className="px-4 py-2.5"><Pill on={p.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${p.name}`} onClick={() => setEdit(p)}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${p.active ? 'Deactivate' : 'Activate'} ${p.name}`} onClick={() => toggle(p)}><Power className="w-4 h-4" /></IconBtn></RowActions></td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && <PolicyModal policy={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};

// ======================================================================
// Manage balances
// ======================================================================
const useTypes = () => useAsync(() => api<Row[]>('/leave-types?status=active&paid=paid'), []);

const Form: React.FC<{ submitLabel: string; onSubmit: () => Promise<string | void>; children: (errors: Record<string, string>) => React.ReactNode; note?: string }> = ({ submitLabel, onSubmit, children, note }) => {
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  return (
    <form className={`${card} p-5 grid sm:grid-cols-2 gap-3 max-w-3xl`} noValidate onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setErrors({}); setResult('');
      try { const msg = await onSubmit(); if (msg) { setResult(msg); toast(msg); } } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(errText(x), 'error'); } finally { setBusy(false); }
    }}>
      {children(errors)}
      {note && <p className="sm:col-span-2 text-xs text-slate-500">{note}</p>}
      <div className="sm:col-span-2 flex items-center justify-end gap-3">{result && <span className="text-sm text-emerald-700 dark:text-emerald-400" role="status">{result}</span>}<button className={btnPrimary} disabled={busy}>{submitLabel}</button></div>
    </form>
  );
};

const EmployeeField: React.FC<{ value: string; onChange: (v: string) => void; error?: string; optional?: boolean; people?: { id: string; label: string }[] }> = ({ value, onChange, error, optional, people }) => (
  <Field label="Employee" required={!optional} error={error}><select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{optional ? 'All employees' : 'Select…'}</option>{people?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></Field>
);
const TypeField: React.FC<{ value: string; onChange: (v: string) => void; error?: string; optional?: boolean; types?: Row[] }> = ({ value, onChange, error, optional, types }) => (
  <Field label="Leave type" required={!optional} error={error}><select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{optional ? 'All leave types' : 'Select…'}</option>{types?.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}</select></Field>
);

export const LeaveManagePage: React.FC = () => {
  const [tab, setTab] = useState('Adjustment');
  const people = useEmployeeOptions(true);
  const types = useTypes();
  const [f, setF] = useState({ employeeId: '', leaveTypeId: '', amount: '', days: '', date: today(), year: String(new Date().getFullYear()), reason: '', asOf: today(), fromYear: String(new Date().getFullYear() - 1) });
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const num = (v: string) => (v === '' ? '' : Number(v));
  const years = Array.from({ length: 8 }, (_, i) => new Date().getFullYear() - i);
  return (
    <div className="space-y-4">
      <PageHeader title="Manage Leave Balances" subtitle="Every change is recorded in the employee’s leave transactions. Balances are never overwritten." />
      <Tabs tabs={['Adjustment', 'Opening Balance', 'Encashment', 'Accrual', 'Carry Forward']} value={tab} onChange={setTab} />
      {tab === 'Adjustment' && (
        <Form submitLabel="Apply adjustment" onSubmit={async () => { const r = await api<Row>('/leave/adjustments', 'POST', { employeeId: f.employeeId, leaveTypeId: f.leaveTypeId, amount: num(f.amount), reason: f.reason, date: f.date }); return `Adjusted. New ${r.year} balance: ${r.balance}`; }}>
          {(e) => (<>
            <EmployeeField value={f.employeeId} onChange={(v) => set('employeeId', v)} error={e.employeeId} people={people.data} />
            <TypeField value={f.leaveTypeId} onChange={(v) => set('leaveTypeId', v)} error={e.leaveTypeId} types={types.data} />
            <Field label="Adjustment (days)" required error={e.amount} hint="Positive adds days, negative removes them"><input type="number" step="0.5" className={inputCls} value={f.amount} onChange={(x) => set('amount', x.target.value)} /></Field>
            <Field label="Date" required error={e.date} hint="Decides which leave year is adjusted"><input type="date" className={inputCls} value={f.date} onChange={(x) => set('date', x.target.value)} /></Field>
            <Field label="Reason" required error={e.reason} className="sm:col-span-2"><input className={inputCls} maxLength={300} value={f.reason} onChange={(x) => set('reason', x.target.value)} /></Field>
          </>)}
        </Form>
      )}
      {tab === 'Opening Balance' && (
        <Form submitLabel="Set opening balance" note="An opening balance can be set once per employee, leave type and year. Use an adjustment to change it afterwards."
          onSubmit={async () => { await api('/leave/opening-balances', 'POST', { employeeId: f.employeeId, leaveTypeId: f.leaveTypeId, year: Number(f.year), days: num(f.days), reason: f.reason || undefined }); return 'Opening balance recorded'; }}>
          {(e) => (<>
            <EmployeeField value={f.employeeId} onChange={(v) => set('employeeId', v)} error={e.employeeId} people={people.data} />
            <TypeField value={f.leaveTypeId} onChange={(v) => set('leaveTypeId', v)} error={e.leaveTypeId} types={types.data} />
            <Field label="Leave year" required error={e.year}><select className={inputCls} value={f.year} onChange={(x) => set('year', x.target.value)}>{[...years, new Date().getFullYear() + 1].sort().reverse().map((y) => <option key={y}>{y}</option>)}</select></Field>
            <Field label="Days" required error={e.days}><input type="number" min={0} step="0.5" className={inputCls} value={f.days} onChange={(x) => set('days', x.target.value)} /></Field>
            <Field label="Note" className="sm:col-span-2"><input className={inputCls} maxLength={300} value={f.reason} onChange={(x) => set('reason', x.target.value)} /></Field>
          </>)}
        </Form>
      )}
      {tab === 'Encashment' && (
        <Form submitLabel="Record encashment" note="Only leave types and policies that allow encashment can be encashed, and only from the available balance."
          onSubmit={async () => { const r = await api<Row>('/leave/encashments', 'POST', { employeeId: f.employeeId, leaveTypeId: f.leaveTypeId, days: num(f.days), date: f.date, reason: f.reason || undefined }); return `Encashed. New ${r.year} balance: ${r.balance}`; }}>
          {(e) => (<>
            <EmployeeField value={f.employeeId} onChange={(v) => set('employeeId', v)} error={e.employeeId} people={people.data} />
            <TypeField value={f.leaveTypeId} onChange={(v) => set('leaveTypeId', v)} error={e.leaveTypeId} types={types.data} />
            <Field label="Days to encash" required error={e.days}><input type="number" min={0} step="0.5" className={inputCls} value={f.days} onChange={(x) => set('days', x.target.value)} /></Field>
            <Field label="Date" required error={e.date}><input type="date" className={inputCls} value={f.date} onChange={(x) => set('date', x.target.value)} /></Field>
            <Field label="Note" className="sm:col-span-2"><input className={inputCls} maxLength={300} value={f.reason} onChange={(x) => set('reason', x.target.value)} /></Field>
          </>)}
        </Form>
      )}
      {tab === 'Accrual' && (
        <Form submitLabel="Run accrual" note="Credits every accrual period that has started by this date (monthly, quarterly, half-yearly, yearly). Running it again never credits the same period twice. The system also runs it automatically every day."
          onSubmit={async () => { const r = await api<Row>('/leave/accrual/run', 'POST', { asOf: f.asOf, employeeId: f.employeeId || undefined, leaveTypeId: f.leaveTypeId || undefined }); return `${r.year}: ${r.credited} credit${r.credited === 1 ? '' : 's'} added for ${r.employees} employees (${r.skipped} already credited)`; }}>
          {(e) => (<>
            <Field label="Accrue up to" required error={e.asOf}><input type="date" className={inputCls} max={today()} value={f.asOf} onChange={(x) => set('asOf', x.target.value)} /></Field>
            <div />
            <EmployeeField optional value={f.employeeId} onChange={(v) => set('employeeId', v)} error={e.employeeId} people={people.data} />
            <TypeField optional value={f.leaveTypeId} onChange={(v) => set('leaveTypeId', v)} error={e.leaveTypeId} types={types.data} />
          </>)}
        </Form>
      )}
      {tab === 'Carry Forward' && (
        <Form submitLabel="Run carry forward" note="At the end of a leave year: the unused balance is carried into the next year up to each leave type’s limit and the rest lapses. Past leave requests are not changed, and running it again has no further effect."
          onSubmit={async () => { const r = await api<Row>('/leave/carry-forward/run', 'POST', { fromYear: Number(f.fromYear), employeeId: f.employeeId || undefined }); return `${r.carried} day(s) carried into ${r.toYear}, ${r.expired} day(s) lapsed`; }}>
          {(e) => (<>
            <Field label="Close leave year" required error={e.fromYear}><select className={inputCls} value={f.fromYear} onChange={(x) => set('fromYear', x.target.value)}>{years.filter((y) => y < new Date().getFullYear()).map((y) => <option key={y}>{y}</option>)}</select></Field>
            <EmployeeField optional value={f.employeeId} onChange={(v) => set('employeeId', v)} error={e.employeeId} people={people.data} />
          </>)}
        </Form>
      )}
    </div>
  );
};
