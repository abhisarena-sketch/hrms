import React, { useState } from 'react';
import { ArrowRight, Pencil, Plus, Power, X } from 'lucide-react';
import { api, ApiError, DAYS, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, SearchBox, Spinner, STATUS_OPTS, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';

type Row = Record<string, any>;
export const failMsg = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
const yn = (b: boolean) => (b ? 'Yes' : 'No');
export const Check: React.FC<{ label: string; checked: boolean; onChange: (b: boolean) => void; disabled?: boolean }> = ({ label, checked, onChange, disabled }) => (
  <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);
export const Tabs: React.FC<{ tabs: string[]; value: string; onChange: (t: string) => void }> = ({ tabs, value, onChange }) => (
  <div className="flex gap-1 border-b border-slate-200 dark:border-slate-800" role="tablist">
    {tabs.map((t) => <button key={t} role="tab" aria-selected={value === t} onClick={() => onChange(t)} className={`px-3 py-2 text-sm -mb-px border-b-2 cursor-pointer ${value === t ? 'border-brand-600 text-brand-600 dark:text-brand-400 font-medium' : 'border-transparent text-slate-500 dark:text-slate-400'}`}>{t}</button>)}
  </div>
);
export const DayPicker: React.FC<{ value: number[]; onChange: (v: number[]) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => (
  <div className="flex flex-wrap gap-3 pt-1">{DAYS.map((d, i) => <Check key={d} label={d} disabled={disabled} checked={value.includes(i)} onChange={(on) => onChange((on ? [...value, i] : value.filter((x) => x !== i)).sort())} />)}</div>
);

// ======================================================================
// Attendance configuration
// ======================================================================
const ACTIONS = [{ value: 'none', label: 'No action' }, { value: 'half_day', label: 'Mark half day' }, { value: 'loss_of_pay', label: 'Loss of pay' }, { value: 'deduct_leave', label: 'Deduct from leave' }];
const CATEGORIES = [{ value: 'present', label: 'Present' }, { value: 'absent', label: 'Absent' }, { value: 'half_day', label: 'Half Day' }, { value: 'leave', label: 'Leave' }, { value: 'weekly_off', label: 'Weekly Off' }, { value: 'holiday', label: 'Holiday' }];
const label = (opts: { value: string; label: string }[], v: string) => opts.find((o) => o.value === v)?.label || v;

export const AttendanceConfigPage: React.FC = () => {
  const [tab, setTab] = useState('Rules');
  return (
    <div className="space-y-4">
      <PageHeader title="Attendance Configuration" subtitle="Rules and codes the Attendance module will use. Nothing is calculated yet." />
      <Tabs tabs={['Rules', 'Attendance Codes']} value={tab} onChange={setTab} />
      {tab === 'Rules' ? <AttendanceRules /> : <AttendanceCodes />}
    </div>
  );
};

const AttendanceRules: React.FC = () => {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/config'), []);
  const [v, setV] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (data && !v) setV(data);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !v) return <Spinner />;
  if (!v) return <Spinner />;
  const set = (k: string, val: any) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const num = (k: string, lbl: string, hint?: string, step = '1') => (
    <Field label={lbl} error={errors[k]} hint={hint}><input type="number" min={0} step={step} className={inputCls} value={v[k]} onChange={(e) => set(k, e.target.value)} /></Field>
  );
  const rule = (k: 'lateComing' | 'earlyLeaving', title: string) => (
    <div className="space-y-3">
      <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">{title}</h3>
      <Field label="Allowed occurrences per month" error={errors[k]}><input type="number" min={0} max={31} className={inputCls} value={v[k].allowedPerMonth} onChange={(e) => set(k, { ...v[k], allowedPerMonth: e.target.value })} /></Field>
      <Field label="Action after that"><select className={inputCls} value={v[k].action} onChange={(e) => set(k, { ...v[k], action: e.target.value })}>{ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></Field>
    </div>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const n = (x: any) => (x === '' ? x : Number(x));
    try {
      const body = { ...v, gracePeriodMinutes: n(v.gracePeriodMinutes), minimumWorkingHours: n(v.minimumWorkingHours), halfDayHours: n(v.halfDayHours), fullDayHours: n(v.fullDayHours),
        lateComing: { ...v.lateComing, allowedPerMonth: n(v.lateComing.allowedPerMonth) }, earlyLeaving: { ...v.earlyLeaving, allowedPerMonth: n(v.earlyLeaving.allowedPerMonth) } };
      setV(await api<Row>('/attendance/config', 'PUT', body)); setErrors({}); toast('Attendance rules saved');
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-4 max-w-3xl" noValidate>
      <section className={`${card} p-5 space-y-4`}>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Working days</h2>
        <Field group label="Working Days" error={errors.workingDays}><DayPicker value={v.workingDays} onChange={(d) => set('workingDays', d)} /></Field>
        <Field group label="Weekly Off" error={errors.weeklyOff}><DayPicker value={v.weeklyOff} onChange={(d) => set('weeklyOff', d)} /></Field>
        <div className="grid sm:grid-cols-3 gap-4">
          <Field label="Shift Start" error={errors.shiftStart}><input type="time" className={inputCls} value={v.shiftStart} onChange={(e) => set('shiftStart', e.target.value)} /></Field>
          <Field label="Shift End" error={errors.shiftEnd}><input type="time" className={inputCls} value={v.shiftEnd} onChange={(e) => set('shiftEnd', e.target.value)} /></Field>
          {num('gracePeriodMinutes', 'Grace Period (minutes)', 'Minutes after shift start before a person is late')}
        </div>
      </section>
      <section className={`${card} p-5 grid sm:grid-cols-2 gap-6`}>{rule('lateComing', 'Late coming rule')}{rule('earlyLeaving', 'Early leaving rule')}</section>
      <section className={`${card} p-5 grid sm:grid-cols-3 gap-4`}>
        {num('minimumWorkingHours', 'Minimum Working Hours', 'Below this the day is not counted', '0.25')}{num('halfDayHours', 'Half Day Rule (hours)', 'At least this many hours = half day', '0.25')}{num('fullDayHours', 'Full Day Rule (hours)', 'At least this many hours = full day', '0.25')}
      </section>
      <div className="flex justify-end"><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save rules'}</button></div>
    </form>
  );
};

const AttendanceCodes: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [f, setF] = useState({ status: '', category: '' });
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/attendance/codes' + qs({ q: dq, ...f })), [dq, f]);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/attendance/codes${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', edit); toast('Attendance code saved'); setEdit(null); reload(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); }
  };
  const toggle = async (c: Row) => {
    if (c.active && !(await confirm({ title: 'Deactivate code', message: `"${c.code}" will no longer be available for attendance marking.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/attendance/codes/${c.id}`, 'PUT', { ...c, active: !c.active }); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  const filtered = !!(dq || f.status || f.category);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <SearchBox value={q} onChange={setQ} label="Search codes" />
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS_OPTS} />
        <FilterSelect label="All categories" value={f.category} onChange={(v) => setF({ ...f, category: v })} options={CATEGORIES} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => { setErrors({}); setEdit({ code: '', name: '', category: 'present', description: '', active: true }); }}><Plus className="w-4 h-4" />Add Code</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title={filtered ? 'No codes match your search' : 'No attendance codes yet'} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Code', 'Name', 'Category', 'Description', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((c) => (
              <tr key={c.id}><td className="px-4 py-2.5 font-mono font-medium">{c.code}</td><td className="px-4 py-2.5">{c.name}</td><td className="px-4 py-2.5">{label(CATEGORIES, c.category)}</td>
                <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{c.description || '—'}</td><td className="px-4 py-2.5"><Pill on={c.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${c.code}`} onClick={() => { setErrors({}); setEdit({ ...c, description: c.description || '' }); }}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${c.active ? 'Deactivate' : 'Activate'} ${c.code}`} onClick={() => toggle(c)}><Power className="w-4 h-4" /></IconBtn></RowActions></td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} attendance code`} onClose={() => setEdit(null)} size="sm">
          <form onSubmit={save} className="space-y-4" noValidate>
            <Field label="Code" error={errors.code} required hint="1-12 letters, digits, - or _"><input className={inputCls} autoFocus maxLength={12} value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} /></Field>
            <Field label="Name" error={errors.name} required><input className={inputCls} maxLength={60} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Category" error={errors.category} required><select className={inputCls} value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></Field>
            <Field label="Description"><input className={inputCls} maxLength={200} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ======================================================================
// Leave configuration
// ======================================================================
const ACCRUAL = [{ value: 'none', label: 'None' }, { value: 'monthly', label: 'Monthly' }, { value: 'quarterly', label: 'Quarterly' }, { value: 'half_yearly', label: 'Half-yearly' }, { value: 'yearly', label: 'Yearly' }];
const NEW_LEAVE = { name: '', code: '', paid: true, annualEntitlement: 0, accrualFrequency: 'yearly', carryForward: false, maxCarryForward: 0, encashmentAllowed: false, requiresApproval: true, minDays: 0.5, maxDays: 0, allowHalfDay: true, requiresAttachment: false, attachmentAfterDays: 0, active: true };

export const LeaveConfigPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [f, setF] = useState({ status: '', paid: '' });
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/leave-types' + qs({ q: dq, ...f })), [dq, f]);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: any) => { setEdit({ ...edit!, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api(`/leave-types${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', { ...edit, annualEntitlement: edit!.annualEntitlement === '' ? '' : Number(edit!.annualEntitlement), maxCarryForward: Number(edit!.maxCarryForward || 0), minDays: Number(edit!.minDays), maxDays: Number(edit!.maxDays || 0), attachmentAfterDays: Number(edit!.attachmentAfterDays || 0) });
      toast('Leave type saved'); setEdit(null); reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); }
  };
  const toggle = async (l: Row) => {
    if (l.active && !(await confirm({ title: 'Deactivate leave type', message: `"${l.name}" will no longer be offered for new leave requests.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/leave-types/${l.id}`, 'PUT', { ...l, active: !l.active }); toast(`Leave type ${l.active ? 'deactivated' : 'activated'}`); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  const filtered = !!(dq || f.status || f.paid);
  return (
    <div className="space-y-4">
      <PageHeader title="Leave Configuration" subtitle="Leave types and their defaults. Leave policies can override them for groups of employees."
        actions={<button className={btnPrimary} onClick={() => { setErrors({}); setEdit({ ...NEW_LEAVE }); }}><Plus className="w-4 h-4" />Add Leave Type</button>} />
      <div className="flex flex-wrap gap-2">
        <SearchBox value={q} onChange={setQ} label="Search leave types" />
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS_OPTS} />
        <FilterSelect label="Paid & unpaid" value={f.paid} onChange={(v) => setF({ ...f, paid: v })} options={[{ value: 'paid', label: 'Paid' }, { value: 'unpaid', label: 'Unpaid' }]} />
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title={filtered ? 'No leave types match your search' : 'No leave types yet'} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Leave', 'Code', 'Paid', 'Entitlement', 'Accrual', 'Carry Forward', 'Encashment', 'Days / request', 'Approval', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((l) => (
              <tr key={l.id}><td className="px-4 py-2.5 font-medium whitespace-nowrap">{l.name}</td><td className="px-4 py-2.5 font-mono">{l.code}</td><td className="px-4 py-2.5">{l.paid ? 'Paid' : 'Unpaid'}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{l.annualEntitlement} days/yr</td><td className="px-4 py-2.5">{label(ACCRUAL, l.accrualFrequency)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{l.carryForward ? `Yes (max ${l.maxCarryForward})` : 'No'}</td><td className="px-4 py-2.5">{yn(l.encashmentAllowed)}</td><td className="px-4 py-2.5 whitespace-nowrap">{l.minDays}–{l.maxDays ? l.maxDays : 'no limit'}</td><td className="px-4 py-2.5">{l.requiresApproval ? 'Required' : 'Not required'}</td>
                <td className="px-4 py-2.5"><Pill on={l.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${l.name}`} onClick={() => { setErrors({}); setEdit({ ...l }); }}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${l.active ? 'Deactivate' : 'Activate'} ${l.name}`} onClick={() => toggle(l)}><Power className="w-4 h-4" /></IconBtn></RowActions></td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} leave type`} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="space-y-4" noValidate>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Leave Name" error={errors.name} required><input className={inputCls} autoFocus maxLength={60} value={edit.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Leave Code" error={errors.code} required hint="1-12 letters, digits, - or _"><input className={inputCls} maxLength={12} value={edit.code} onChange={(e) => set('code', e.target.value.toUpperCase())} /></Field>
              <Field label="Paid / Unpaid" error={errors.paid}><select className={inputCls} value={edit.paid ? 'paid' : 'unpaid'} onChange={(e) => setEdit({ ...edit, paid: e.target.value === 'paid', ...(e.target.value === 'unpaid' && { annualEntitlement: 0 }) })}><option value="paid">Paid</option><option value="unpaid">Unpaid</option></select></Field>
              <Field label="Annual Entitlement (days)" error={errors.annualEntitlement}><input type="number" min={0} max={366} step="0.5" className={inputCls} value={edit.annualEntitlement} onChange={(e) => set('annualEntitlement', e.target.value)} disabled={!edit.paid} /></Field>
              <Field label="Accrual Frequency" error={errors.accrualFrequency}><select className={inputCls} value={edit.accrualFrequency} onChange={(e) => set('accrualFrequency', e.target.value)}>{ACCRUAL.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></Field>
              <Field label="Maximum Carry Forward (days)" error={errors.maxCarryForward}><input type="number" min={0} max={366} step="0.5" className={inputCls} value={edit.carryForward ? edit.maxCarryForward : 0} onChange={(e) => set('maxCarryForward', e.target.value)} disabled={!edit.carryForward} /></Field>
              <Field label="Minimum Days per request" error={errors.minDays}><input type="number" min={0.5} max={366} step="0.5" className={inputCls} value={edit.minDays} onChange={(e) => set('minDays', e.target.value)} /></Field>
              <Field label="Maximum Days per request" error={errors.maxDays} hint="0 = no limit"><input type="number" min={0} max={366} step="0.5" className={inputCls} value={edit.maxDays} onChange={(e) => set('maxDays', e.target.value)} /></Field>
              <Field label="Attachment needed after (days)" error={errors.attachmentAfterDays} hint="0 = for every request"><input type="number" min={0} max={366} step="0.5" className={inputCls} value={edit.requiresAttachment ? edit.attachmentAfterDays : 0} onChange={(e) => set('attachmentAfterDays', e.target.value)} disabled={!edit.requiresAttachment} /></Field>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              <Check label="Half day allowed" checked={edit.allowHalfDay} onChange={(b) => set('allowHalfDay', b)} />
              <Check label="Attachment required" checked={edit.requiresAttachment} onChange={(b) => set('requiresAttachment', b)} />
              <Check label="Carry forward" checked={edit.carryForward} onChange={(b) => set('carryForward', b)} />
              <Check label="Encashment allowed" checked={edit.encashmentAllowed} onChange={(b) => set('encashmentAllowed', b)} />
              <Check label="Requires approval" checked={edit.requiresApproval} onChange={(b) => set('requiresApproval', b)} />
              <Check label="Active" checked={edit.active} onChange={(b) => set('active', b)} />
            </div>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ======================================================================
// Approval workflows
// ======================================================================
const REQUEST_TYPES = [{ value: 'leave', label: 'Leave' }, { value: 'attendance_regularization', label: 'Attendance Regularization' }, { value: 'employee_request', label: 'Employee Request' }, { value: 'payroll', label: 'Payroll' }, { value: 'separation', label: 'Separation' }, { value: 'job_requisition', label: 'Job Requisition' }, { value: 'other', label: 'Other' }];
const APPROVER_TYPES = [{ value: 'reporting_manager', label: 'Reporting Manager' }, { value: 'hr_manager', label: 'HR Manager' }, { value: 'department_head', label: 'Department Head' }, { value: 'business_unit_head', label: 'Business Unit Head' }, { value: 'role', label: 'A role' }, { value: 'employee', label: 'A named employee' }];
const ROLES = [{ value: 'hr_admin', label: 'HR Admin' }, { value: 'super_admin', label: 'Super Admin' }];
const approverLabel = (l: Row) => (l.approverType === 'role' ? label(ROLES, l.role) : l.approverType === 'employee' ? (l.approver || 'Employee') : label(APPROVER_TYPES, l.approverType));

export const WorkflowsPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [f, setF] = useState({ status: '', requestType: '' });
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/approval-workflows' + qs({ q: dq, ...f })), [dq, f]);
  const people = useAsync(async () => (await api<{ id: string; label: string }[]>('/employees/options')).map((e) => ({ value: e.id, label: e.label })), []);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: any) => { setEdit({ ...edit!, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const setLevel = (i: number, patch: Row) => set('levels', edit!.levels.map((l: Row, j: number) => (j === i ? { ...l, ...patch } : l)));
  const open = (w?: Row) => { setErrors({}); setEdit(w ? { ...w, levels: w.levels.map((l: Row) => ({ ...l, approverId: l.approverId || '', role: l.role || '' })) } : { name: '', requestType: 'leave', active: true, levels: [{ sequence: 1, approverType: 'reporting_manager', role: '', approverId: '', active: true }] }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const levels = edit!.levels.map((l: Row) => ({ sequence: Number(l.sequence), approverType: l.approverType, active: l.active, ...(l.approverType === 'role' && { role: l.role }), ...(l.approverType === 'employee' && { approverId: l.approverId }) }));
      await api(`/approval-workflows${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', { name: edit!.name, requestType: edit!.requestType, active: edit!.active, levels });
      toast('Approval workflow saved'); setEdit(null); reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); }
  };
  const toggle = async (w: Row) => {
    if (w.active && !(await confirm({ title: 'Deactivate workflow', message: `Requests of this type will have no approval flow until another workflow is active.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/approval-workflows/${w.id}`, 'PUT', { name: w.name, requestType: w.requestType, active: !w.active, levels: w.levels.map((l: Row) => ({ sequence: l.sequence, approverType: l.approverType, active: l.active, role: l.role, approverId: l.approverId })) }); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  const filtered = !!(dq || f.status || f.requestType);
  const nextSeq = edit ? Math.max(0, ...edit.levels.map((l: Row) => Number(l.sequence) || 0)) + 1 : 1;
  return (
    <div className="space-y-4">
      <PageHeader title="Approval Workflows" subtitle="Reusable approval chains for leave, regularization, requests and payroll" actions={<button className={btnPrimary} onClick={() => open()}><Plus className="w-4 h-4" />Add Workflow</button>} />
      <div className="flex flex-wrap gap-2">
        <SearchBox value={q} onChange={setQ} label="Search workflows" />
        <FilterSelect label="All request types" value={f.requestType} onChange={(v) => setF({ ...f, requestType: v })} options={REQUEST_TYPES} />
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS_OPTS} />
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? <EmptyState title={filtered ? 'No workflows match your search' : 'No approval workflows yet'} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Workflow', 'Request Type', 'Approval Flow', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((w) => (
              <tr key={w.id}><td className="px-4 py-2.5 font-medium">{w.name}</td><td className="px-4 py-2.5 whitespace-nowrap">{label(REQUEST_TYPES, w.requestType)}</td>
                <td className="px-4 py-2.5"><span className="inline-flex flex-wrap items-center gap-1">Employee{w.levels.filter((l: Row) => l.active).map((l: Row) => <React.Fragment key={l.sequence}><ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden />{approverLabel(l)}</React.Fragment>)}</span></td>
                <td className="px-4 py-2.5"><Pill on={w.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${w.name}`} onClick={() => open(w)}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${w.active ? 'Deactivate' : 'Activate'} ${w.name}`} onClick={() => toggle(w)}><Power className="w-4 h-4" /></IconBtn></RowActions></td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} approval workflow`} onClose={() => setEdit(null)} size="lg">
          <form onSubmit={save} className="space-y-4" noValidate>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Workflow Name" error={errors.name} required><input className={inputCls} autoFocus maxLength={80} value={edit.name} onChange={(e) => set('name', e.target.value)} /></Field>
              <Field label="Request Type" error={errors.requestType} required><select className={inputCls} value={edit.requestType} onChange={(e) => set('requestType', e.target.value)}>{REQUEST_TYPES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></Field>
            </div>
            <div>
              <div className="flex items-center justify-between mb-2"><h3 className="text-xs font-medium text-slate-700 dark:text-slate-300">Approval levels</h3>
                <button type="button" className={btnGhost} onClick={() => set('levels', [...edit.levels, { sequence: nextSeq, approverType: 'hr_manager', role: '', approverId: '', active: true }])}><Plus className="w-4 h-4" />Add level</button></div>
              {errors.levels && <p className="text-xs text-rose-600 dark:text-rose-400 mb-2" role="alert">{errors.levels}</p>}
              <div className="space-y-2">{edit.levels.map((l: Row, i: number) => (
                <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-2">
                  <label className="text-xs text-slate-500">Sequence<input type="number" min={1} aria-label={`Level ${i + 1} sequence`} className={`${inputCls} w-16 ml-1`} value={l.sequence} onChange={(e) => setLevel(i, { sequence: e.target.value })} /></label>
                  <select aria-label={`Level ${i + 1} approver`} className={`${inputCls} w-auto`} value={l.approverType} onChange={(e) => setLevel(i, { approverType: e.target.value })}>{APPROVER_TYPES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select>
                  {l.approverType === 'role' && <select aria-label={`Level ${i + 1} role`} className={`${inputCls} w-auto`} value={l.role} onChange={(e) => setLevel(i, { role: e.target.value })}><option value="">Select role…</option>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>}
                  {l.approverType === 'employee' && <select aria-label={`Level ${i + 1} employee`} className={`${inputCls} w-auto max-w-56`} value={l.approverId} onChange={(e) => setLevel(i, { approverId: e.target.value })}><option value="">Select employee…</option>{(people.data || []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>}
                  <Check label="Active" checked={l.active} onChange={(b) => setLevel(i, { active: b })} />
                  <IconBtn label={`Remove level ${i + 1}`} danger onClick={() => set('levels', edit.levels.filter((_: Row, j: number) => j !== i))}><X className="w-4 h-4" /></IconBtn>
                </div>))}</div>
            </div>
            <Check label="Workflow is active (only one active workflow per request type)" checked={edit.active} onChange={(b) => set('active', b)} />
            {errors.requestType && edit.requestType && <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">{errors.requestType}</p>}
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};
