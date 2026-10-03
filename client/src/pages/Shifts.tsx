// Attendance → Shifts: shift setup and rotations. Assignment, calendar and locks live in ShiftAssignment.tsx / ShiftCalendar.tsx / AttendanceLock.tsx.
import React, { useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Pencil, Plus, Power, X } from 'lucide-react';
import { api, ApiError, fmtDate, qs } from '../api';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, SearchBox, Spinner, STATUS_OPTS, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';
import { Check, DayPicker, failMsg, Tabs } from './Rules';
import { DAYS } from '../api';

export type Row = Record<string, any>;

export const t12 = (hm?: string) => { if (!hm) return '—'; const [h, m] = hm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
export const timing = (start?: string, end?: string, flexible?: boolean) => (flexible || !start ? 'Flexible' : `${t12(start)} – ${t12(end)}`);
export const dayNames = (days: number[]) => (days.length ? days.map((d) => DAYS[d]).join(' + ') : 'None');
const TYPES = [{ value: 'fixed', label: 'Fixed' }, { value: 'overnight', label: 'Overnight' }, { value: 'flexible', label: 'Flexible' }];
const ACTIONS = [{ value: 'none', label: 'No action' }, { value: 'half_day', label: 'Mark half day' }, { value: 'loss_of_pay', label: 'Loss of pay' }, { value: 'deduct_leave', label: 'Deduct from leave' }];
const actionLabel = (a?: string) => ACTIONS.find((x) => x.value === a)?.label || '—';
const ruleText = (r?: Row) => (r ? `${r.allowedPerMonth}/month → ${actionLabel(r.action)}` : '—');

// colour a shift consistently wherever it appears
const SHIFT_COLORS = [
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300', 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300', 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300', 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300', 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300',
];
export const shiftColor = (code?: string) => (code ? SHIFT_COLORS[[...code].reduce((a, c) => a + c.charCodeAt(0), 0) % SHIFT_COLORS.length] : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300');

export const useShifts = () => useAsync(() => api<Row[]>('/shifts'), []);

// ======================================================================
export const ShiftsPage: React.FC = () => {
  const [tab, setTab] = useState('Shifts');
  return (
    <div className="space-y-4">
      <PageHeader title="Shifts" subtitle="Define fixed, overnight and flexible shifts, and rotations that cycle employees through them." />
      <Tabs tabs={['Shifts', 'Rotations']} value={tab} onChange={setTab} />
      {tab === 'Shifts' ? <ShiftList /> : <RotationList />}
    </div>
  );
};

// ---------- shifts ----------
const BLANK = {
  name: '', code: '', type: 'fixed', startTime: '09:30', endTime: '18:30', breakMinutes: '60', workingHours: '', minimumWorkingHours: '4', halfDayHours: '4.5', graceMinutes: '15',
  lateComing: { allowedPerMonth: '3', action: 'half_day' }, earlyLeaving: { allowedPerMonth: '3', action: 'half_day' }, ownOff: false, weeklyOff: [0] as number[], active: true,
};
const toForm = (s: Row) => ({
  name: s.name, code: s.code, type: s.type, startTime: s.startTime || '09:30', endTime: s.endTime || '18:30', breakMinutes: String(s.breakMinutes), workingHours: String(s.workingHours),
  minimumWorkingHours: String(s.minimumWorkingHours), halfDayHours: String(s.halfDayHours), graceMinutes: String(s.graceMinutes ?? 0),
  lateComing: s.lateComing ? { ...s.lateComing, allowedPerMonth: String(s.lateComing.allowedPerMonth) } : BLANK.lateComing, earlyLeaving: s.earlyLeaving ? { ...s.earlyLeaving, allowedPerMonth: String(s.earlyLeaving.allowedPerMonth) } : BLANK.earlyLeaving,
  ownOff: !!s.weeklyOff, weeklyOff: s.weeklyOff || [0], active: s.active,
});
const hm = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

const ShiftForm: React.FC<{ shift?: Row; onClose: () => void; onSaved: () => void }> = ({ shift, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>(shift ? toForm(shift) : BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const flexible = f.type === 'flexible';
  const span = !flexible && f.startTime && f.endTime ? ((hm(f.endTime) - hm(f.startTime) + 1440) % 1440 || 1440) : 0;
  const derived = span ? Math.round(((span - (Number(f.breakMinutes) || 0)) / 60) * 100) / 100 : undefined;
  const rule = (k: 'lateComing' | 'earlyLeaving', title: string) => (
    <div className="grid grid-cols-2 gap-2">
      <Field label={`${title} - allowed per month`} error={errors[k]}><input type="number" min={0} max={31} className={inputCls} value={f[k].allowedPerMonth} onChange={(e) => set(k, { ...f[k], allowedPerMonth: e.target.value })} /></Field>
      <Field label="Action after that"><select className={inputCls} value={f[k].action} onChange={(e) => set(k, { ...f[k], action: e.target.value })}>{ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</select></Field>
    </div>
  );
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const n = (x: any) => (x === '' ? x : Number(x));
    const body: Row = {
      name: f.name, code: f.code, type: f.type, breakMinutes: n(f.breakMinutes), minimumWorkingHours: n(f.minimumWorkingHours), halfDayHours: n(f.halfDayHours), active: f.active,
      weeklyOff: f.ownOff ? f.weeklyOff : null,
    };
    if (f.workingHours !== '') body.workingHours = n(f.workingHours);
    if (!flexible) Object.assign(body, { startTime: f.startTime, endTime: f.endTime, graceMinutes: n(f.graceMinutes), lateComing: { ...f.lateComing, allowedPerMonth: n(f.lateComing.allowedPerMonth) }, earlyLeaving: { ...f.earlyLeaving, allowedPerMonth: n(f.earlyLeaving.allowedPerMonth) } });
    try { await api(`/shifts${shift ? '/' + shift.id : ''}`, shift ? 'PUT' : 'POST', body); toast('Shift saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={shift ? `Edit shift — ${shift.name}` : 'Add shift'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-3" noValidate>
        <Field label="Shift Name" required error={errors.name}><input className={inputCls} maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="General Shift" /></Field>
        <Field label="Shift Code" required error={errors.code}><input className={inputCls} maxLength={12} value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} placeholder="GEN" /></Field>
        <Field label="Shift Type" required error={errors.type} hint={f.type === 'overnight' ? 'Ends the next day, e.g. 10:00 PM – 6:00 AM. One attendance record covers the whole shift.' : flexible ? 'No fixed times; the day counts by hours worked.' : undefined}>
          <select className={inputCls} value={f.type} onChange={(e) => set('type', e.target.value)}>{TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
        <Field label="Status"><select className={inputCls} value={f.active ? 'active' : 'inactive'} onChange={(e) => set('active', e.target.value === 'active')}>{STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
        {!flexible && <>
          <Field label="Start Time" required error={errors.startTime}><input type="time" className={inputCls} value={f.startTime} onChange={(e) => set('startTime', e.target.value)} /></Field>
          <Field label="End Time" required error={errors.endTime}><input type="time" className={inputCls} value={f.endTime} onChange={(e) => set('endTime', e.target.value)} /></Field>
        </>}
        <Field label="Break Duration (minutes)" error={errors.breakMinutes}><input type="number" min={0} max={480} className={inputCls} value={f.breakMinutes} onChange={(e) => set('breakMinutes', e.target.value)} /></Field>
        <Field label="Working Hours (full day)" required={flexible} error={errors.workingHours} hint={derived !== undefined ? `Leave blank to use ${derived} h (shift length less the break)` : undefined}>
          <input type="number" min={0.5} max={24} step="0.25" className={inputCls} value={f.workingHours} onChange={(e) => set('workingHours', e.target.value)} /></Field>
        <Field label="Minimum Working Hours" error={errors.minimumWorkingHours} hint="Below this the day is absent"><input type="number" min={0} max={24} step="0.25" className={inputCls} value={f.minimumWorkingHours} onChange={(e) => set('minimumWorkingHours', e.target.value)} /></Field>
        <Field label="Half Day Rule (hours)" error={errors.halfDayHours} hint="At least this many hours = half day"><input type="number" min={0} max={24} step="0.25" className={inputCls} value={f.halfDayHours} onChange={(e) => set('halfDayHours', e.target.value)} /></Field>
        {!flexible && <>
          <Field label="Grace Period (minutes)" error={errors.graceMinutes}><input type="number" min={0} max={180} className={inputCls} value={f.graceMinutes} onChange={(e) => set('graceMinutes', e.target.value)} /></Field>
          <div />
          {rule('lateComing', 'Late Coming Rule')}{rule('earlyLeaving', 'Early Leaving Rule')}
        </>}
        <Field group label="Weekly Off" error={errors.weeklyOff} className="sm:col-span-2">
          <div className="space-y-2 pt-1">
            <Check label="Use the organization's weekly off" checked={!f.ownOff} onChange={(on) => set('ownOff', !on)} />
            {f.ownOff && <DayPicker value={f.weeklyOff} onChange={(d) => set('weeklyOff', d)} />}
          </div>
        </Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save shift'}</button></div>
      </form>
    </Modal>
  );
};

const ShiftList: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/shifts' + qs({ q: dq, status })), [dq, status]);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const toggle = async (s: Row) => {
    if (s.active && !(await confirm({ title: 'Deactivate shift', message: `"${s.name}" can no longer be assigned. Employees already on it keep it, and past attendance is unchanged.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/shifts/${s.id}`, 'PUT', { ...s, active: !s.active }); reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <SearchBox value={q} onChange={setQ} label="Search shifts" />
        <FilterSelect label="All statuses" value={status} onChange={setStatus} options={STATUS_OPTS} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add Shift</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.length ? <EmptyState title="No shifts" hint="Add a shift to start assigning people." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Shift', 'Type', 'Timing', 'Break', 'Working Hours', 'Grace', 'Late Coming', 'Early Leaving', 'Min / Half Day', 'Weekly Off', 'Employees', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5"><span className={`inline-block px-2 py-0.5 rounded text-xs font-semibold mr-2 ${shiftColor(s.code)}`}>{s.code}</span><span className="font-medium text-slate-900 dark:text-white">{s.name}</span></td>
                <td className="px-4 py-2.5 capitalize">{s.type}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{timing(s.startTime, s.endTime, s.type === 'flexible')}</td>
                <td className="px-4 py-2.5">{s.breakMinutes} min</td>
                <td className="px-4 py-2.5">{s.workingHours} h</td>
                <td className="px-4 py-2.5">{s.type === 'flexible' ? '—' : `${s.graceMinutes} min`}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{ruleText(s.lateComing)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{ruleText(s.earlyLeaving)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{s.minimumWorkingHours} h / {s.halfDayHours} h</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{s.weeklyOff ? dayNames(s.weeklyOff) : 'Organization'}</td>
                <td className="px-4 py-2.5">{s.assignedCount}</td>
                <td className="px-4 py-2.5"><Pill on={s.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${s.name}`} onClick={() => setEdit(s)}><Pencil className="w-4 h-4" /></IconBtn><IconBtn label={s.active ? `Deactivate ${s.name}` : `Activate ${s.name}`} onClick={() => toggle(s)} danger={s.active}><Power className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {edit && <ShiftForm shift={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};

// ---------- rotations ----------
const RotationForm: React.FC<{ rotation?: Row; shifts: Row[]; onClose: () => void; onSaved: () => void }> = ({ rotation, shifts, onClose, onSaved }) => {
  const toast = useToast();
  const people = useAsync(() => api<{ id: string; label: string }[]>('/employees/options'), []);
  const [f, setF] = useState<Row>(rotation
    ? { name: rotation.name, unit: rotation.unit, periodLength: String(rotation.periodLength), startDate: rotation.startDate, active: rotation.active, effectiveFrom: '' }
    : { name: '', unit: 'weeks', periodLength: '1', startDate: new Date().toISOString().slice(0, 10), active: true, effectiveFrom: '' });
  const [steps, setSteps] = useState<string[]>(rotation ? rotation.steps.map((s: Row) => s.shiftId) : []);
  const [picked, setPicked] = useState<Set<string>>(new Set(rotation ? rotation.employees.map((e: Row) => e.id) : []));
  const [filter, setFilter] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const byId = new Map(shifts.map((s) => [s.id, s]));
  const move = (i: number, d: number) => setSteps((s) => { const n = [...s]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const addable = shifts.filter((s) => s.active);
  const list = (people.data || []).filter((p) => p.label.toLowerCase().includes(filter.toLowerCase()));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body = { name: f.name, unit: f.unit, periodLength: Number(f.periodLength), startDate: f.startDate, active: f.active, shiftIds: steps, employeeIds: [...picked], effectiveFrom: f.effectiveFrom || undefined };
    try { await api(`/shift-rotations${rotation ? '/' + rotation.id : ''}`, rotation ? 'PUT' : 'POST', body); toast('Rotation saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={rotation ? `Edit rotation — ${rotation.name}` : 'Add rotation'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-3" noValidate>
        <Field label="Rotation Name" required error={errors.name} className="sm:col-span-2"><input className={inputCls} maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="Weekly rotation" /></Field>
        <Field label="Each step lasts" required error={errors.periodLength}>
          <div className="flex gap-2"><input type="number" min={1} className={inputCls} value={f.periodLength} onChange={(e) => set('periodLength', e.target.value)} />
            <select aria-label="Unit" className={inputCls} style={{ width: 'auto' }} value={f.unit} onChange={(e) => set('unit', e.target.value)}><option value="weeks">week(s)</option><option value="days">day(s)</option></select></div></Field>
        <Field label="Start Date" required error={errors.startDate} hint="Step 1 begins on this date; the cycle repeats from there"><input type="date" className={inputCls} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></Field>
        <Field group label="Shifts in rotation order" required error={errors.shiftIds} className="sm:col-span-2">
          <ol className="space-y-1.5">
            {steps.map((id, i) => (
              <li key={i} className="flex items-center gap-2 text-sm">
                <span className="w-16 text-xs text-slate-500">{f.unit === 'weeks' ? 'Week' : 'Day'} {i * Number(f.periodLength || 1) + 1}{Number(f.periodLength) > 1 ? `+` : ''}</span><ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                <span className={`px-2 py-0.5 rounded text-xs font-semibold ${shiftColor(byId.get(id)?.code)}`}>{byId.get(id)?.code}</span><span className="flex-1 truncate">{byId.get(id)?.name} <span className="text-slate-400">{timing(byId.get(id)?.startTime, byId.get(id)?.endTime, byId.get(id)?.type === 'flexible')}</span></span>
                <IconBtn label="Move up" onClick={() => i > 0 && move(i, -1)}><ArrowUp className="w-3.5 h-3.5" /></IconBtn><IconBtn label="Move down" onClick={() => i < steps.length - 1 && move(i, 1)}><ArrowDown className="w-3.5 h-3.5" /></IconBtn>
                <IconBtn label="Remove from rotation" danger onClick={() => setSteps(steps.filter((_, j) => j !== i))}><X className="w-3.5 h-3.5" /></IconBtn>
              </li>))}
          </ol>
          <select aria-label="Add a shift to the rotation" className={`${inputCls} mt-2`} value="" onChange={(e) => e.target.value && setSteps([...steps, e.target.value])}>
            <option value="">+ Add a shift…</option>{addable.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}</select>
        </Field>
        <Field group label={`Employees on this rotation (${picked.size})`} error={errors.employeeIds} className="sm:col-span-2">
          <input className={`${inputCls} mb-2`} placeholder="Filter employees" aria-label="Filter employees" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg p-2 grid sm:grid-cols-2 gap-1">
            {people.loading ? <Spinner /> : list.map((p) => <Check key={p.id} label={p.label} checked={picked.has(p.id)} onChange={(on) => setPicked((s) => { const n = new Set(s); on ? n.add(p.id) : n.delete(p.id); return n; })} />)}
          </div>
        </Field>
        <Field label="Employees follow it from" error={errors.effectiveFrom} hint="Leave blank: the start date, or today if that has passed"><input type="date" className={inputCls} value={f.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} /></Field>
        <Field label="Status"><select className={inputCls} value={f.active ? 'active' : 'inactive'} onChange={(e) => set('active', e.target.value === 'active')}>{STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save rotation'}</button></div>
      </form>
    </Modal>
  );
};

const RotationList: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/shift-rotations'), []);
  const shifts = useShifts();
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex"><button className={`${btnPrimary} ml-auto`} onClick={() => setEdit('new')} disabled={!shifts.data}><Plus className="w-4 h-4" />Add Rotation</button></div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.length ? <EmptyState title="No rotations" hint="Create one to cycle people through shifts, e.g. General → Evening → Night." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Rotation', 'Cycle', 'Start Date', 'Order', 'Employees', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{r.name}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{r.periodLength} {r.unit === 'weeks' ? 'week' : 'day'}{r.periodLength > 1 ? 's' : ''} each</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(r.startDate)}</td>
                <td className="px-4 py-2.5"><div className="flex flex-wrap items-center gap-1">{r.steps.map((s: Row, i: number) => <React.Fragment key={i}>{i > 0 && <ArrowRight className="w-3 h-3 text-slate-400" />}<span title={s.shift} className={`px-2 py-0.5 rounded text-xs font-semibold ${shiftColor(s.code)}`}>{s.code}</span></React.Fragment>)}</div></td>
                <td className="px-4 py-2.5" title={r.employees.map((e: Row) => e.name).join(', ')}>{r.employees.length}</td>
                <td className="px-4 py-2.5"><Pill on={r.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${r.name}`} onClick={() => setEdit(r)}><Pencil className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>
      {edit && shifts.data && <RotationForm rotation={edit === 'new' ? undefined : edit} shifts={shifts.data} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};
