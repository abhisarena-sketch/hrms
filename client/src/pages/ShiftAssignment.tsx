// Attendance → Shift Assignment: assign / change / remove shifts (individually or in bulk), shift history and weekly off.
import React, { useState } from 'react';
import { ArrowRight, CalendarOff, History, Repeat, Trash2, Users } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pagination, RowActions, SearchBox, Spinner, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';
import { Check, DayPicker, failMsg, Tabs } from './Rules';
import { useMasters } from './Employees';
import { dayNames, Row, shiftColor, timing, useShifts } from './Shifts';

const today = () => new Date().toISOString().slice(0, 10);
const opts = (l?: { id: string; name: string; active: boolean }[]) => (l || []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }));

export const ShiftAssignmentPage: React.FC = () => {
  const [tab, setTab] = useState('Assignments');
  return (
    <div className="space-y-4">
      <PageHeader title="Shift Assignment" subtitle="Assign shifts to employees. Earlier assignments are kept as history." />
      <Tabs tabs={['Assignments', 'Change history']} value={tab} onChange={setTab} />
      {tab === 'Assignments' ? <Assignments /> : <ChangeHistory />}
    </div>
  );
};

// ---------- assign: choose, review (confirmation), apply ----------
const AssignModal: React.FC<{ ids: string[]; onClose: () => void; onDone: () => void }> = ({ ids, onClose, onDone }) => {
  const toast = useToast();
  const shifts = useShifts();
  const rotations = useAsync(() => api<Row[]>('/shift-rotations'), []);
  const [f, setF] = useState({ target: '', effectiveFrom: today(), effectiveTo: '', remark: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const body = () => {
    const [kind, id] = f.target.split(':');
    return { employeeIds: ids, [kind === 'r' ? 'rotationId' : 'shiftId']: id || undefined, effectiveFrom: f.effectiveFrom, effectiveTo: f.effectiveTo || undefined, remark: f.remark || undefined };
  };
  const fail = (x: unknown) => { if (x instanceof ApiError && x.fields) { setErrors(x.fields); setReview(null); } else toast(failMsg(x), 'error'); };
  const preview = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { setReview(await api<Row>('/shift-assignments/preview', 'POST', body())); } catch (x) { fail(x); } finally { setBusy(false); }
  };
  const apply = async () => {
    setBusy(true);
    try {
      const r = await api<Row>('/shift-assignments/assign', 'POST', body());
      toast(`${r.applied} employee${r.applied === 1 ? '' : 's'} updated${r.unchanged ? `, ${r.unchanged} already on it` : ''}`); onDone();
    } catch (x) { fail(x); } finally { setBusy(false); }
  };
  if (review) {
    return (
      <Modal title="Confirm shift assignment" size="lg" onClose={onClose}>
        <div className="space-y-3">
          <p className="text-sm text-slate-700 dark:text-slate-200">
            <strong>{review.shift}</strong> will apply to <strong>{review.willChange}</strong> employee{review.willChange === 1 ? '' : 's'} from <strong>{fmtDate(review.effectiveFrom)}</strong>{review.effectiveTo ? <> to <strong>{fmtDate(review.effectiveTo)}</strong></> : ''}.
            {review.unchanged > 0 && <> {review.unchanged} already on it will be left as they are.</>} Attendance already recorded is not changed.
          </p>
          {review.skipped.length > 0 && <p className="text-xs text-amber-600">Skipped (not active): {review.skipped.map((s: Row) => s.code).join(', ')}</p>}
          <div className="max-h-72 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg"><table className="w-full text-sm">
            <Th cols={['Employee', 'Current shift', '', 'New shift']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{review.rows.map((r: Row) => (
              <tr key={r.id} className={r.unchanged ? 'text-slate-400' : ''}>
                <td className="px-3 py-2"><div className="font-medium">{r.name}</div><div className="text-xs text-slate-500">{r.code}</div></td>
                <td className="px-3 py-2">{r.previous}</td><td><ArrowRight className="w-3.5 h-3.5" /></td><td className="px-3 py-2">{r.unchanged ? 'No change' : r.next}</td>
              </tr>))}</tbody>
          </table></div>
          <div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => setReview(null)} disabled={busy}>Back</button><button className={btnPrimary} onClick={apply} disabled={busy || !review.willChange}>{busy ? 'Applying…' : `Confirm and apply to ${review.willChange}`}</button></div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title={ids.length === 1 ? 'Assign / change shift' : `Assign shift to ${ids.length} employees`} onClose={onClose}>
      <form onSubmit={preview} className="grid sm:grid-cols-2 gap-3" noValidate>
        <Field label="Shift or rotation" required error={errors.shiftId || errors.rotationId} className="sm:col-span-2">
          <select className={inputCls} value={f.target} onChange={(e) => set('target', e.target.value)}>
            <option value="">Select…</option>
            <optgroup label="Shifts">{(shifts.data || []).filter((s) => s.active).map((s) => <option key={s.id} value={`s:${s.id}`}>{s.code} — {s.name} ({timing(s.startTime, s.endTime, s.type === 'flexible')})</option>)}</optgroup>
            <optgroup label="Rotations">{(rotations.data || []).filter((r) => r.active).map((r) => <option key={r.id} value={`r:${r.id}`}>{r.name} ({r.steps.map((s: Row) => s.code).join(' → ')})</option>)}</optgroup>
          </select></Field>
        <Field label="Effective From" required error={errors.effectiveFrom}><input type="date" className={inputCls} value={f.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} /></Field>
        <Field label="Effective To" error={errors.effectiveTo} hint="Optional. Leave blank to keep it until changed"><input type="date" className={inputCls} value={f.effectiveTo} min={f.effectiveFrom} onChange={(e) => set('effectiveTo', e.target.value)} /></Field>
        <Field label="Remark" className="sm:col-span-2"><input className={inputCls} maxLength={200} value={f.remark} onChange={(e) => set('remark', e.target.value)} /></Field>
        {errors.employeeIds && <p className="sm:col-span-2 text-xs text-rose-600" role="alert">{errors.employeeIds}</p>}
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy || !f.target}>{busy ? 'Checking…' : 'Review'}</button></div>
      </form>
    </Modal>
  );
};

// ---------- weekly off ----------
const WeeklyOffModal: React.FC<{ ids: string[]; current?: Row; onClose: () => void; onDone: () => void }> = ({ ids, current, onClose, onDone }) => {
  const toast = useToast();
  const [custom, setCustom] = useState(current ? current.weeklyOffCustom : true);
  const [days, setDays] = useState<number[]>(current ? current.weeklyOff : [0]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr('');
    try { const r = await api<Row>('/weekly-off', 'PUT', { employeeIds: ids, weeklyOff: custom ? days : null }); toast(`Weekly off updated for ${r.changed} employee${r.changed === 1 ? '' : 's'}`); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields?.weeklyOff) setErr(x.fields.weeklyOff); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={ids.length === 1 && current ? `Weekly off — ${current.name}` : `Weekly off for ${ids.length} employees`} size="sm" onClose={onClose}>
      <div className="space-y-3">
        <Check label="Follow the shift / organization weekly off" checked={!custom} onChange={(on) => setCustom(!on)} />
        {custom && <Field group label="Weekly off days" error={err} hint="Pick one or more, e.g. Saturday + Sunday"><DayPicker value={days} onChange={setDays} /></Field>}
        <p className="text-xs text-slate-500">Applies to days without attendance; days already worked are not changed.</p>
        <div className="flex justify-end gap-2"><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} onClick={save} disabled={busy}>Save</button></div>
      </div>
    </Modal>
  );
};

// ---------- history ----------
const HistoryTable: React.FC<{ employeeId?: string; all?: boolean }> = ({ employeeId, all }) => {
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/shift-history' + qs({ employeeId, page })), [employeeId, page]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data.items.length) return <EmptyState title="No shift changes yet" />;
  return (
    <>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <Th cols={[...(all ? ['Employee'] : []), 'Previous Shift', 'New Shift', 'Effective Date', 'Changed By', 'Changed Date']} />
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((h: Row) => (
          <tr key={h.id}>
            {all && <td className="px-4 py-2.5"><div className="font-medium text-slate-900 dark:text-white">{h.employee?.name}</div><div className="text-xs text-slate-500">{h.employee?.code}</div></td>}
            <td className="px-4 py-2.5">{h.previous || '—'}</td>
            <td className="px-4 py-2.5">{h.kind === 'removed' ? <span className="text-amber-600">Removed → {h.next}</span> : h.next}{h.bulk && <span className="ml-1 text-[11px] text-slate-400">bulk</span>}{h.remark && <div className="text-xs text-slate-500">{h.remark}</div>}</td>
            <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(h.effectiveFrom)}{h.effectiveTo ? ` – ${fmtDate(h.effectiveTo)}` : ''}</td>
            <td className="px-4 py-2.5">{h.changedBy || '—'}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(h.changedAt)}</td>
          </tr>))}</tbody>
      </table></div>
      <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
    </>
  );
};
const ChangeHistory: React.FC = () => <section className={card}><HistoryTable all /></section>;

// ---------- assignments ----------
const Assignments: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const masters = useMasters();
  const shifts = useShifts();
  const [f, setF] = useState({ departmentId: '', designationId: '', locationId: '', businessUnitId: '', employeeTypeId: '', shiftId: '', status: '' });
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [assign, setAssign] = useState<string[] | null>(null);
  const [off, setOff] = useState<{ ids: string[]; row?: Row } | null>(null);
  const [hist, setHist] = useState<Row | null>(null);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/shift-assignments' + qs({ ...f, q: dq, page })), [f, dq, page]);
  const m = masters.data;
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const filter = (k: keyof typeof f, label: string, o: { value: string; label: string }[]) => <FilterSelect key={k} label={label} value={f[k]} onChange={(v) => set(k, v)} options={o} />;
  const pageIds: string[] = data?.items.map((r: Row) => r.id) || [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => sel.has(id));
  const toggle = (id: string, on: boolean) => setSel((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });
  const selectAll = async () => {
    try { const r = await api<Row>('/shift-assignments' + qs({ ...f, q: dq, idsOnly: 1 })); setSel(new Set<string>(r.ids)); } catch (x) { toast(failMsg(x), 'error'); }
  };
  const remove = async (ids: string[], label: string) => {
    if (!(await confirm({ title: 'Remove shift', message: `${label} will follow the organization's default shift from today. Past attendance and shift history are kept.`, confirmLabel: 'Remove shift', danger: true }))) return;
    try { const r = await api<Row>('/shift-assignments/remove', 'POST', { employeeIds: ids }); toast(r.removed ? 'Shift removed' : 'No assigned shift to remove'); setSel(new Set()); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  const done = () => { setAssign(null); setOff(null); setSel(new Set()); reload(); };
  return (
    <div className="space-y-4">
      <section className={card}>
        <div className="p-4 flex flex-wrap items-center gap-2">
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search by ID or name" />
          {filter('departmentId', 'All departments', opts(m?.department))}{filter('designationId', 'All designations', opts(m?.designation))}{filter('locationId', 'All locations', opts(m?.location))}
          {filter('businessUnitId', 'All business units', opts(m?.businessUnit))}{filter('employeeTypeId', 'All employee types', opts(m?.employeeType))}
          {filter('shiftId', 'Any shift', (shifts.data || []).map((s) => ({ value: s.id, label: s.name })))}
          {filter('status', 'Any status', [{ value: 'assigned', label: 'Assigned' }, { value: 'unassigned', label: 'Not assigned' }])}
        </div>
        {sel.size > 0 && (
          <div className="px-4 py-2 flex flex-wrap items-center gap-2 bg-indigo-50 dark:bg-indigo-500/10 border-y border-indigo-100 dark:border-indigo-900 text-sm">
            <span className="font-medium text-indigo-800 dark:text-indigo-200">{sel.size} selected</span>
            {data && sel.size < data.total && <button className="text-indigo-600 hover:underline cursor-pointer" onClick={selectAll}>Select all {data.total} matching</button>}
            <button className="text-slate-500 hover:underline cursor-pointer" onClick={() => setSel(new Set())}>Clear</button>
            <div className="ml-auto flex gap-2">
              <button className={btnPrimary} onClick={() => setAssign([...sel])}><Users className="w-4 h-4" />Assign shift</button>
              <button className={btnGhost} onClick={() => setOff({ ids: [...sel] })}><CalendarOff className="w-4 h-4" />Weekly off</button>
              <button className={btnGhost} onClick={() => remove([...sel], `${sel.size} employees`)}><Trash2 className="w-4 h-4" />Remove shift</button>
            </div>
          </div>
        )}
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No employees found" hint="Try different filters." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>
                <th className="px-4 py-2.5 w-8"><input type="checkbox" aria-label="Select all on this page" checked={allOnPage} onChange={(e) => setSel((s) => { const n = new Set(s); pageIds.forEach((id) => (e.target.checked ? n.add(id) : n.delete(id))); return n; })} /></th>
                {['Employee', 'Employee ID', 'Department', 'Current Shift', 'Effective From', 'Effective To', 'Weekly Off', 'Status', ''].map((c) => <th key={c} className="px-4 py-2.5 font-medium whitespace-nowrap">{c}</th>)}</tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="px-4 py-2.5"><input type="checkbox" aria-label={`Select ${r.name}`} checked={sel.has(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} /></td>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{r.name}</td><td className="px-4 py-2.5">{r.code}</td><td className="px-4 py-2.5 text-slate-500">{r.department || '—'}</td>
                  <td className="px-4 py-2.5"><span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold mr-1.5 ${shiftColor(r.shift.code)}`}>{r.shift.code || 'DEF'}</span>{r.shift.name}<div className="text-xs text-slate-500">{timing(r.shift.start, r.shift.end, r.shift.flexible)}{r.shift.via === 'rotation' ? ` · today ${r.shift.today}` : ''}</div>
                    {r.upcoming && <div className="text-xs text-indigo-600">Next: {r.upcoming.shift} from {fmtDate(r.upcoming.from)}</div>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{r.effectiveFrom ? fmtDate(r.effectiveFrom) : '—'}</td><td className="px-4 py-2.5 whitespace-nowrap">{r.effectiveTo ? fmtDate(r.effectiveTo) : r.effectiveFrom ? 'Open' : '—'}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dayNames(r.weeklyOff)}{r.weeklyOffCustom && <span className="ml-1 text-[11px] text-indigo-600">custom</span>}</td>
                  <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${r.status === 'assigned' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'}`}>{r.status === 'assigned' ? 'Assigned' : 'Default'}</span></td>
                  <td className="px-4 py-2.5"><RowActions>
                    <IconBtn label={`Change shift for ${r.name}`} onClick={() => setAssign([r.id])}><Repeat className="w-4 h-4" /></IconBtn>
                    <IconBtn label={`Weekly off for ${r.name}`} onClick={() => setOff({ ids: [r.id], row: r })}><CalendarOff className="w-4 h-4" /></IconBtn>
                    <IconBtn label={`Shift history of ${r.name}`} onClick={() => setHist(r)}><History className="w-4 h-4" /></IconBtn>
                    {r.status === 'assigned' && <IconBtn label={`Remove shift of ${r.name}`} danger onClick={() => remove([r.id], r.name)}><Trash2 className="w-4 h-4" /></IconBtn>}
                  </RowActions></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {assign && <AssignModal ids={assign} onClose={() => setAssign(null)} onDone={done} />}
      {off && <WeeklyOffModal ids={off.ids} current={off.row} onClose={() => setOff(null)} onDone={done} />}
      {hist && <Modal title={`Shift history — ${hist.name} (${hist.code})`} size="lg" onClose={() => setHist(null)}><HistoryTable employeeId={hist.id} /></Modal>}
    </div>
  );
};
