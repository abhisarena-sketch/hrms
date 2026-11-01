import React, { useState } from 'react';
import { ArrowRight, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { api, ApiError } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, PageHeader, Spinner, Th, useAsync, useConfirm, useToast } from '../components/ui';

type Row = Record<string, any>;
const TYPES = [{ value: 'resignation', label: 'Resignation' }, { value: 'retirement', label: 'Retirement' }, { value: 'termination', label: 'Termination' }];
const APPROVERS = [{ value: 'reporting_manager', label: 'Reporting Manager' }, { value: 'hr_manager', label: 'HR Manager' }, { value: 'department_head', label: 'Department Head' }, { value: 'business_unit_head', label: 'Business Unit Head' }, { value: 'role', label: 'Role' }, { value: 'employee', label: 'Specific employee' }];
const ROLES = [{ value: 'hr_admin', label: 'HR Admin' }, { value: 'super_admin', label: 'Super Admin' }];
const NOTIFY = [{ value: 'employee', label: 'The employee' }, { value: 'reporting_manager', label: 'Reporting manager' }, { value: 'hr_manager', label: 'HR manager' }, { value: 'hr_admins', label: 'HR / Admin' }];
const CLEARANCE = [{ value: 'it', label: 'IT assets & access' }, { value: 'finance', label: 'Finance & dues' }, { value: 'admin', label: 'Admin & facilities' }, { value: 'hr', label: 'HR & documents' }];
const label = (list: { value: string; label: string }[], v: string) => list.find((x) => x.value === v)?.label || v;
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');

const Checks: React.FC<{ options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }> = ({ options, value, onChange }) => (
  <div className="flex flex-wrap gap-x-4 gap-y-1.5">{options.map((o) => (
    <label key={o.value} className="flex items-center gap-1.5 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))} />{o.label}</label>))}</div>
);

// The approval chain: who approves, in what order. Used by the default flow and by each custom workflow.
const LevelsEditor: React.FC<{ levels: Row[]; onChange: (l: Row[]) => void; people: { value: string; label: string }[]; error?: string }> = ({ levels, onChange, people, error }) => {
  const set = (i: number, patch: Row) => onChange(levels.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const next = Math.max(0, ...levels.map((l) => Number(l.sequence) || 0)) + 1;
  return (
    <div>
      <div className="flex items-center justify-between mb-2"><h3 className="text-xs font-medium text-slate-700 dark:text-slate-300">Approval levels</h3>
        <button type="button" className={btnGhost} onClick={() => onChange([...levels, { sequence: next, approverType: 'hr_manager', role: '', approverId: '', active: true }])}><Plus className="w-4 h-4" />Add level</button></div>
      {error && <p className="text-xs text-rose-600 dark:text-rose-400 mb-2" role="alert">{error}</p>}
      <div className="space-y-2">{levels.map((l, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 p-2">
          <label className="text-xs text-slate-500">Sequence<input type="number" min={1} aria-label={`Level ${i + 1} sequence`} className={`${inputCls} w-16 ml-1`} value={l.sequence} onChange={(e) => set(i, { sequence: e.target.value })} /></label>
          <select aria-label={`Level ${i + 1} approver`} className={`${inputCls} w-auto`} value={l.approverType} onChange={(e) => set(i, { approverType: e.target.value })}>{APPROVERS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select>
          {l.approverType === 'role' && <select aria-label={`Level ${i + 1} role`} className={`${inputCls} w-auto`} value={l.role} onChange={(e) => set(i, { role: e.target.value })}><option value="">Choose role</option>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>}
          {l.approverType === 'employee' && <select aria-label={`Level ${i + 1} employee`} className={`${inputCls} w-auto max-w-xs`} value={l.approverId} onChange={(e) => set(i, { approverId: e.target.value })}><option value="">Choose employee</option>{people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>}
          <label className="flex items-center gap-1.5 text-xs text-slate-500 ml-auto"><input type="checkbox" checked={l.active} onChange={(e) => set(i, { active: e.target.checked })} />Active</label>
          <button type="button" aria-label={`Remove level ${i + 1}`} className="text-slate-400 hover:text-rose-600 cursor-pointer" onClick={() => onChange(levels.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
        </div>))}</div>
    </div>
  );
};
const cleanLevels = (levels: Row[]) => levels.map((l) => ({ sequence: Number(l.sequence), approverType: l.approverType, active: l.active, ...(l.approverType === 'role' && { role: l.role }), ...(l.approverType === 'employee' && { approverId: l.approverId }) }));
const usePeople = () => useAsync(async () => (await api<{ id: string; label: string }[]>('/employees/options')).map((e) => ({ value: e.id, label: e.label })), []);
const chain = (levels: Row[]) => (
  <span className="inline-flex flex-wrap items-center gap-1">Employee{levels.filter((l) => l.active).map((l) => <React.Fragment key={l.sequence}><ArrowRight className="w-3.5 h-3.5 text-slate-400" aria-hidden />{l.approverType === 'role' ? label(ROLES, l.role) : l.approverType === 'employee' ? (l.approver || 'Employee') : label(APPROVERS, l.approverType)}</React.Fragment>)}</span>
);
const Pill: React.FC<{ on: boolean }> = ({ on }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}`}>{on ? 'Active' : 'Inactive'}</span>;

// ---------- reasons ----------
const Reasons: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const list = useAsync(() => api<Row[]>('/separation-reasons?all=1'), []);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/separation-reasons${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', { name: edit!.name, appliesTo: edit!.appliesTo, active: edit!.active }); toast('Reason saved'); setEdit(null); list.reload(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  const toggle = async (r: Row) => { try { await api(`/separation-reasons/${r.id}`, 'PUT', { name: r.name, appliesTo: r.appliesTo, active: !r.active }); list.reload(); } catch (x) { toast(fail(x), 'error'); } };
  const remove = async (r: Row) => {
    if (!(await confirm({ title: 'Delete reason', message: `Delete "${r.name}"?`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/separation-reasons/${r.id}`, 'DELETE'); list.reload(); } catch (x) { toast(fail(x), 'error'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button className={btnPrimary} onClick={() => { setErrors({}); setEdit({ name: '', appliesTo: [], active: true }); }}><Plus className="w-4 h-4" />Add reason</button></div>
      <div className={`${card} overflow-hidden`}>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data!.length ? <EmptyState title="No reasons yet" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Reason', 'Used for', 'Times used', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{list.data!.map((r) => (
              <tr key={r.id}><td className="px-4 py-2.5 font-medium">{r.name}</td><td className="px-4 py-2.5">{r.appliesTo.length ? r.appliesTo.map((t: string) => label(TYPES, t)).join(', ') : 'All types'}</td><td className="px-4 py-2.5">{r.used}</td><td className="px-4 py-2.5"><Pill on={r.active} /></td>
                <td className="px-4 py-2.5 whitespace-nowrap text-right">
                  <button aria-label={`Edit ${r.name}`} className="p-1.5 text-slate-500 hover:text-brand-600 cursor-pointer" onClick={() => { setErrors({}); setEdit({ ...r }); }}><Pencil className="w-4 h-4" /></button>
                  <button aria-label={`${r.active ? 'Deactivate' : 'Activate'} ${r.name}`} className="p-1.5 text-slate-500 hover:text-brand-600 cursor-pointer" onClick={() => toggle(r)}><Power className="w-4 h-4" /></button>
                  {!r.used && <button aria-label={`Delete ${r.name}`} className="p-1.5 text-slate-500 hover:text-rose-600 cursor-pointer" onClick={() => remove(r)}><Trash2 className="w-4 h-4" /></button>}</td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} separation reason`} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="space-y-4" noValidate>
            <Field label="Reason" error={errors.name} required><input className={inputCls} autoFocus maxLength={80} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Applies to" hint="Leave all unticked to offer it for every type" error={errors.appliesTo} group><Checks options={TYPES} value={edit.appliesTo} onChange={(v) => setEdit({ ...edit, appliesTo: v })} /></Field>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ---------- default approval flow ----------
const Flow: React.FC = () => {
  const toast = useToast();
  const people = usePeople();
  const flows = useAsync(() => api<Row[]>('/approval-workflows?requestType=separation'), []);
  const [levels, setLevels] = useState<Row[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const current = flows.data?.find((w) => w.active);
  const shown = levels || (current ? current.levels.map((l: Row) => ({ ...l, role: l.role || '', approverId: l.approverId || '' })) : [{ sequence: 1, approverType: 'reporting_manager', role: '', approverId: '', active: true }]);
  const save = async () => {
    try {
      await api(`/approval-workflows${current ? '/' + current.id : ''}`, current ? 'PUT' : 'POST', { name: current?.name || 'Separation approval', requestType: 'separation', active: true, levels: cleanLevels(shown) });
      toast('Approval flow saved'); setLevels(null); setErrors({}); flows.reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  if (flows.error) return <ErrorState error={flows.error} onRetry={flows.reload} />;
  if (flows.loading && !flows.data) return <Spinner />;
  return (
    <div className={`${card} p-5 space-y-4`}>
      <p className="text-sm text-slate-600 dark:text-slate-300">Applies to every separation that no custom workflow covers: an employee's own resignation, or one HR sends for approval. A level that cannot be resolved (no manager, or the employee is the approver) is skipped; with nothing left, HR Admin approves.</p>
      <LevelsEditor levels={shown} onChange={setLevels} people={people.data || []} error={errors.levels} />
      <div className="flex justify-end gap-2">{levels && <button className={btnGhost} onClick={() => { setLevels(null); setErrors({}); }}>Discard changes</button>}<button className={btnPrimary} disabled={!levels} onClick={save}>Save approval flow</button></div>
    </div>
  );
};

// ---------- custom workflows ----------
const blank = (): Row => ({ name: '', active: true, types: [], reasonIds: [], requireApproval: true, levels: [{ sequence: 1, approverType: 'reporting_manager', role: '', approverId: '', active: true }], onApproved: { notify: ['employee'], message: '', clearance: [] }, onRejected: { notify: ['employee'], message: '' } });
const Workflows: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const people = usePeople();
  const reasons = useAsync(() => api<Row[]>('/separation-reasons?all=1'), []);
  const list = useAsync(() => api<Row[]>('/separation-workflows'), []);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: any) => { setEdit({ ...edit!, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const sub = (k: 'onApproved' | 'onRejected', patch: Row) => set(k, { ...edit![k], ...patch });
  const open = (w?: Row) => { setErrors({}); setEdit(w ? { ...w, levels: w.levels.map((l: Row) => ({ ...l, role: l.role || '', approverId: l.approverId || '' })) } : blank()); };
  const body = (w: Row, active = w.active) => ({ name: w.name, active, types: w.types, reasonIds: w.reasonIds, requireApproval: w.requireApproval, levels: cleanLevels(w.levels), onApproved: w.onApproved, onRejected: w.onRejected });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/separation-workflows${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', body(edit!)); toast('Workflow saved'); setEdit(null); list.reload(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  const toggle = async (w: Row) => { try { await api(`/separation-workflows/${w.id}`, 'PUT', body(w, !w.active)); list.reload(); } catch (x) { toast(fail(x), 'error'); } };
  const remove = async (w: Row) => {
    if (!(await confirm({ title: 'Delete workflow', message: `Delete "${w.name}"?`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/separation-workflows/${w.id}`, 'DELETE'); list.reload(); } catch (x) { toast(fail(x), 'error'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600 dark:text-slate-300 max-w-3xl">A workflow has its own approval levels and says what happens when the separation is approved or rejected. Tag it to separation types and/or reasons; a reason-specific workflow wins over a type-wide one. Anything not covered uses the default approval flow.</p>
        <button className={btnPrimary} onClick={() => open()}><Plus className="w-4 h-4" />Add workflow</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data!.length ? <EmptyState title="No custom workflows" hint="Separations use the default approval flow." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Workflow', 'Tagged to', 'Approval', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{list.data!.map((w) => (
              <tr key={w.id}><td className="px-4 py-2.5 font-medium">{w.name}</td>
                <td className="px-4 py-2.5">{[...w.types.map((t: string) => label(TYPES, t)), ...w.reasons].join(', ')}</td>
                <td className="px-4 py-2.5">{w.requireApproval ? chain(w.levels) : 'Recorded without approval'}</td>
                <td className="px-4 py-2.5"><Pill on={w.active} /></td>
                <td className="px-4 py-2.5 whitespace-nowrap text-right">
                  <button aria-label={`Edit ${w.name}`} className="p-1.5 text-slate-500 hover:text-brand-600 cursor-pointer" onClick={() => open(w)}><Pencil className="w-4 h-4" /></button>
                  <button aria-label={`${w.active ? 'Deactivate' : 'Activate'} ${w.name}`} className="p-1.5 text-slate-500 hover:text-brand-600 cursor-pointer" onClick={() => toggle(w)}><Power className="w-4 h-4" /></button>
                  <button aria-label={`Delete ${w.name}`} className="p-1.5 text-slate-500 hover:text-rose-600 cursor-pointer" onClick={() => remove(w)}><Trash2 className="w-4 h-4" /></button></td></tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} separation workflow`} onClose={() => setEdit(null)} size="lg">
          <form onSubmit={save} className="space-y-5" noValidate>
            <Field label="Workflow name" error={errors.name} required><input className={inputCls} autoFocus maxLength={80} value={edit.name} onChange={(e) => set('name', e.target.value)} /></Field>
            <Field label="Tag to separation types" error={errors.types} group><Checks options={TYPES} value={edit.types} onChange={(v) => set('types', v)} /></Field>
            <Field label="Tag to reasons" hint="Optional. With reasons ticked, the workflow applies to those reasons only." error={errors.reasonIds} group>
              <Checks options={(reasons.data || []).filter((r) => r.active).map((r) => ({ value: r.id, label: r.name }))} value={edit.reasonIds} onChange={(v) => set('reasonIds', v)} /></Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.requireApproval} onChange={(e) => set('requireApproval', e.target.checked)} />Needs approval (otherwise it is recorded straight away, and "approved" actions run at once)</label>
            {edit.requireApproval && <LevelsEditor levels={edit.levels} onChange={(l) => set('levels', l)} people={people.data || []} error={errors.levels} />}
            <fieldset className="rounded-lg border border-emerald-200 dark:border-emerald-900 p-3 space-y-3">
              <legend className="px-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">When approved</legend>
              <Field label="Notify" group><Checks options={NOTIFY} value={edit.onApproved.notify} onChange={(v) => sub('onApproved', { notify: v })} /></Field>
              <Field label="Exit clearance needed from" hint="None ticked = all four departments" group><Checks options={CLEARANCE} value={edit.onApproved.clearance} onChange={(v) => sub('onApproved', { clearance: v })} /></Field>
              <Field label="Message" hint="{employee}, {type} and {lastWorkingDay} are filled in" error={errors.onApproved}><textarea className={inputCls} rows={2} maxLength={500} value={edit.onApproved.message} onChange={(e) => sub('onApproved', { message: e.target.value })} /></Field>
            </fieldset>
            <fieldset className="rounded-lg border border-rose-200 dark:border-rose-900 p-3 space-y-3">
              <legend className="px-1 text-xs font-semibold text-rose-700 dark:text-rose-400">When rejected</legend>
              <Field label="Notify" group><Checks options={NOTIFY} value={edit.onRejected.notify} onChange={(v) => sub('onRejected', { notify: v })} /></Field>
              <Field label="Message" error={errors.onRejected}><textarea className={inputCls} rows={2} maxLength={500} value={edit.onRejected.message} onChange={(e) => sub('onRejected', { message: e.target.value })} /></Field>
            </fieldset>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary}>Save workflow</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

const TABS = [{ key: 'reasons', path: 'separation-reasons', label: 'Reasons' }, { key: 'flow', path: 'separation-flow', label: 'Approval flow' }, { key: 'workflows', path: 'separation-workflows', label: 'Custom workflows' }];
export const SeparationSettingsPage: React.FC<{ tab: 'reasons' | 'flow' | 'workflows' }> = ({ tab }) => (
  <div className="space-y-4">
    <PageHeader title="Separation Settings" subtitle="Reasons, the default approval flow, and custom workflows with their own approvals and outcomes" />
    <nav aria-label="Separation settings" className="flex gap-1 border-b border-slate-200 dark:border-slate-800">
      {TABS.map((t) => <a key={t.key} href={`#/${t.path}`} aria-current={tab === t.key ? 'page' : undefined} className={`px-3 py-2 text-sm -mb-px border-b-2 ${tab === t.key ? 'border-brand-600 text-brand-700 dark:text-brand-300 font-medium' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-white'}`}>{t.label}</a>)}
    </nav>
    {tab === 'reasons' ? <Reasons /> : tab === 'flow' ? <Flow /> : <Workflows />}
  </div>
);
