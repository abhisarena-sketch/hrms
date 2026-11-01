import React, { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, Spinner, Th, useAsync, useConfirm, useToast,
} from '../components/ui';

type Row = Record<string, any>;

const BADGE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300', approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300',
  rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300', withdrawn: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  completed: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300',
};
const Badge: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium capitalize ${BADGE[s]}`}>{s === 'approved' ? 'In notice' : s}</span>;
const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium text-slate-900 dark:text-white">{value}</div></div>
);
const TYPES = [{ value: 'resignation', label: 'Resignation' }, { value: 'retirement', label: 'Retirement' }, { value: 'termination', label: 'Termination' }];
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');

type Preset = 'self' | 'resignation' | 'termination';
const RequestModal: React.FC<{ preset: Preset; onClose: () => void; onSaved: () => void }> = ({ preset, onClose, onSaved }) => {
  const toast = useToast();
  const { role } = useAuth();
  const hr = role === 'super_admin' || role === 'hr_admin';
  const people = useAsync(() => (hr ? api<Row[]>('/employees/options') : Promise.resolve([])), [hr]);
  const reasons = useAsync(() => api<Row[]>('/separation-reasons'), []);
  const workflows = useAsync(() => (hr ? api<Row[]>('/separation-workflows') : Promise.resolve([])), [hr]);
  const onBehalf = preset !== 'self';
  const [f, setF] = useState({ employeeId: '', type: preset === 'termination' ? 'termination' : 'resignation', reasonId: '', reason: '', lastWorkingDay: '', sendForApproval: false, workflowId: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string | boolean) => { setF({ ...f, [k]: v }); setErrors({ ...errors, [k]: '' }); };
  const type = onBehalf ? f.type : 'resignation';
  const usable = (reasons.data || []).filter((r: Row) => !r.appliesTo.length || r.appliesTo.includes(type));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api('/separations', 'POST', { ...f, type, employeeId: onBehalf ? f.employeeId : undefined, reasonId: f.reasonId || undefined, lastWorkingDay: f.lastWorkingDay || undefined, workflowId: f.workflowId || undefined, sendForApproval: f.sendForApproval || undefined });
      toast(preset === 'termination' ? 'Termination recorded' : onBehalf ? 'Resignation recorded' : 'Resignation submitted'); onSaved();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); } finally { setBusy(false); }
  };
  const title = preset === 'termination' ? 'Terminate employee' : preset === 'resignation' ? 'Resign on behalf of employee' : 'Resign';
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        {onBehalf && <>
          <Field label="Employee" required error={errors.employeeId}>
            <select className={inputCls} value={f.employeeId} onChange={(e) => set('employeeId', e.target.value)}><option value="">Choose employee</option>{(people.data || []).map((p: Row) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
          <Field label="Type" error={errors.type}><select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, reasonId: '' })}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        </>}
        <Field label="Reason" error={errors.reasonId}><select className={inputCls} value={f.reasonId} onChange={(e) => set('reasonId', e.target.value)}><option value="">Choose a reason</option>{usable.map((r: Row) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Field label={f.reasonId ? 'Details' : 'Reason details'} required={!f.reasonId} error={errors.reason}><textarea className={inputCls} rows={3} maxLength={500} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
        <Field label="Last working day" hint={type === 'termination' ? 'Leave blank for 30 days from today; choose today for an immediate termination' : 'Leave blank for 30 days from today'} error={errors.lastWorkingDay}><input type="date" className={inputCls} value={f.lastWorkingDay} onChange={(e) => set('lastWorkingDay', e.target.value)} /></Field>
        {onBehalf && !!workflows.data?.filter((w: Row) => w.active).length && (
          <Field label="Workflow" hint="Leave on automatic to use the one tagged to this type or reason" error={errors.workflowId}>
            <select className={inputCls} value={f.workflowId} onChange={(e) => set('workflowId', e.target.value)}><option value="">Automatic</option>{workflows.data!.filter((w: Row) => w.active).map((w: Row) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
        )}
        {onBehalf && !f.workflowId && <label className="flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" className="mt-0.5" checked={f.sendForApproval} onChange={(e) => set('sendForApproval', e.target.checked)} />Send through the approval flow instead of recording it straight away (a matching custom workflow decides this itself)</label>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={preset === 'termination' ? btnDanger : btnPrimary} disabled={busy}>{preset === 'termination' ? 'Terminate' : 'Submit'}</button></div>
      </form>
    </Modal>
  );
};

const Detail: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const toast = useToast();
  const confirm = useConfirm();
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/separations/${id}`), [id]);
  const [comment, setComment] = useState('');
  const [lwd, setLwd] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (path: string, body: Row, msg: string) => {
    setBusy(true);
    try { await api(`/separations/${id}/${path}`, 'POST', body); toast(msg); setComment(''); reload(); onChanged(); } catch (x) { toast(fail(x), 'error'); } finally { setBusy(false); }
  };
  const withdraw = async () => { if (await confirm({ title: 'Withdraw separation', message: 'The employee goes back to their previous status.', confirmLabel: 'Withdraw', danger: true })) act('withdraw', {}, 'Withdrawn'); };
  const complete = async () => { if (await confirm({ title: 'Complete exit', message: 'Employment ends and the login is removed. This cannot be undone.', confirmLabel: 'Complete exit', danger: true })) act('complete', {}, 'Exit completed'); };
  return (
    <Modal title="Separation" onClose={onClose} size="lg">
      {loading && !r ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Item label="Employee" value={`${r.employee.name} (${r.employee.code})`} />
            <Item label="Type" value={r.typeLabel} />
            <Item label="Status" value={<><Badge s={r.status} />{r.awaiting && <span className="ml-2 text-xs text-slate-500">awaiting {r.awaiting}</span>}</>} />
            <Item label="Last working day" value={fmtDate(r.lastWorkingDay)} />
            {r.lastWorkingDay !== r.requestedLwd && <Item label="Requested" value={fmtDate(r.requestedLwd)} />}
            <Item label="Reason" value={r.reason} />
            {r.onBehalf && <Item label="Recorded by" value={`${r.raisedBy} (on behalf)`} />}
            {r.workflowName && <Item label="Workflow" value={r.workflowName} />}
          </div>
          {!!r.levels.length && (
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Approval</h4>
              <ol className="space-y-1.5 text-sm">{r.levels.map((l: Row) => (
                <li key={l.sequence} className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-400">Level {l.sequence}</span><span>{l.approver || (l.role === 'hr_admin' ? 'HR Admin' : 'Approver')}</span><Badge s={l.status} />
                  {l.actedBy && <span className="text-xs text-slate-500">{l.actedBy}, {fmtDateTime(l.actedAt)}{l.comment ? ` — ${l.comment}` : ''}</span>}</li>))}</ol>
            </div>
          )}
          {!!r.clearance.length && (
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Exit clearance</h4>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">{r.clearance.map((c: Row) => (
                <li key={c.key} className="py-1.5 flex items-center gap-2">
                  <span className={c.cleared ? 'text-emerald-600' : 'text-slate-300'}><Check className="w-4 h-4" /></span>
                  <span className="flex-1">{c.label}{c.by && <span className="ml-2 text-xs text-slate-500">{c.by}, {fmtDateTime(c.at)}{c.remarks ? ` — ${c.remarks}` : ''}</span>}</span>
                  {r.canManage && <button className={btnGhost} disabled={busy} onClick={() => act('clearance', { key: c.key, cleared: !c.cleared }, c.cleared ? 'Reopened' : 'Cleared')}>{c.cleared ? 'Reopen' : 'Mark cleared'}</button>}
                </li>))}</ul>
            </div>
          )}
          {r.canDecide && (
            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <Field label="Comment" hint="Required when rejecting"><input className={inputCls} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
                <Field label="Agreed last working day" hint="Optional"><input type="date" className={inputCls} value={lwd} onChange={(e) => setLwd(e.target.value)} /></Field>
              </div>
              <div className="flex justify-end gap-2"><button className={btnDanger} disabled={busy} onClick={() => act('reject', { comment }, 'Rejected')}>Reject</button><button className={btnPrimary} disabled={busy} onClick={() => act('approve', { comment, lastWorkingDay: lwd || undefined }, 'Approved')}>Approve</button></div>
            </div>
          )}
          {(r.canWithdraw || r.canManage) && (
            <div className="flex justify-end gap-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              {r.canWithdraw && <button className={btnGhost} disabled={busy} onClick={withdraw}>Withdraw</button>}
              {r.canManage && <button className={btnDanger} disabled={busy} onClick={complete}>Complete exit</button>}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

export const SeparationPage: React.FC = () => {
  const { me, role } = useAuth();
  const [scope, setScope] = useState(role === 'employee' ? 'mine' : '');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState<Preset | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const list = useAsync(() => api<Row>('/separations' + qs({ scope, status, page })), [scope, status, page, me?.user.mode]);
  const staff = role !== 'employee';
  return (
    <div className="space-y-4">
      <PageHeader title="Separation" subtitle="Resignation, notice period, exit clearance and completion"
        actions={<>
          {staff && role !== 'manager' && <button className={btnGhost} onClick={() => setForm('resignation')}><Plus className="w-4 h-4" />Resign on behalf</button>}
          {staff && role !== 'manager' && <button className={btnDanger} onClick={() => setForm('termination')}><Plus className="w-4 h-4" />Terminate</button>}
          {me?.user.employeeId && <button className={btnPrimary} onClick={() => setForm('self')}><Plus className="w-4 h-4" />Resign</button>}
        </>} />
      <section className={card}>
        <div className="p-4 flex flex-wrap items-center gap-2">
          {staff && <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden text-sm">
            {[['', role === 'manager' ? 'Team' : 'All'], ['mine', 'Mine']].map(([v, l]) => (
              <button key={v} onClick={() => { setScope(v); setPage(1); }} aria-pressed={scope === v} className={`px-3 py-1.5 cursor-pointer ${scope === v ? 'bg-brand-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'}`}>{l}</button>))}</div>}
          <div className="ml-auto"><FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={['pending', 'approved', 'rejected', 'withdrawn', 'completed'].map((v) => ({ value: v, label: v === 'approved' ? 'In notice' : v[0].toUpperCase() + v.slice(1) }))} /></div>
        </div>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data.items.length ? <EmptyState title="No separations" hint="Resignations and exits will appear here." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Employee', 'Type', 'Last working day', 'Status', 'Awaiting']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.items.map((r: Row) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                  <td className="px-4 py-2.5"><div className="font-medium text-slate-900 dark:text-white">{r.employee.name}</div><div className="text-xs text-slate-500">{r.employee.code}</div></td>
                  <td className="px-4 py-2.5">{r.typeLabel}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(r.lastWorkingDay)}</td>
                  <td className="px-4 py-2.5"><Badge s={r.status} /></td>
                  <td className="px-4 py-2.5 text-slate-500">{r.awaiting || '—'}{r.canDecide && <span className="ml-2 text-xs text-brand-600">Your action</span>}</td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={setPage} />
          </>
        )}
      </section>
      {form && <RequestModal preset={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); list.reload(); }} />}
      {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
};
