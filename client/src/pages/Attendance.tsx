import React, { useEffect, useState } from 'react';
import { AlertTriangle, Briefcase, CalendarCheck, CalendarDays, Check, ChevronLeft, ChevronRight, Clock, Coffee, Home, Lock, LogIn, LogOut, Paperclip, Pencil, PieChart, Plus, Undo2, Users, X } from 'lucide-react';
import { api, ApiError, DAYS, fmtDateTime, MONTHS, qs, readFile } from '../api';
import { useAuth } from '../context/AuthContext';
import { go } from '../components/Layout';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Avatar, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast,
} from '../components/ui';
import { timing } from './Shifts';

type Row = Record<string, any>;

// ---------- shared ----------
const STATUS: Record<string, { label: string; short: string; cls: string }> = {
  present: { label: 'Present', short: 'P', cls: 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800' },
  absent: { label: 'Absent', short: 'A', cls: 'bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 border-rose-300 dark:border-rose-800' },
  half_day: { label: 'Half Day', short: 'HD', cls: 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800' },
  weekly_off: { label: 'Weekly Off', short: 'WO', cls: 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 border-slate-200 dark:border-slate-700' },
  holiday: { label: 'Holiday', short: 'H', cls: 'bg-purple-100 dark:bg-purple-950/60 text-purple-800 dark:text-purple-300 border-purple-300 dark:border-purple-800' },
  leave: { label: 'Leave', short: 'L', cls: 'bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border-blue-300 dark:border-blue-800' },
  wfh: { label: 'Work From Home', short: 'WFH', cls: 'bg-cyan-100 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border-cyan-300 dark:border-cyan-800' },
  on_duty: { label: 'On Duty', short: 'OD', cls: 'bg-brand-100 dark:bg-brand-950/60 text-brand-800 dark:text-brand-300 border-brand-300 dark:border-brand-800' },
  missed_punch: { label: 'Missed Punch', short: 'MP', cls: 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300 border-orange-400' },
};
const STATUS_OPTS = Object.entries(STATUS).map(([value, s]) => ({ value, label: s.label }));
const SOURCE: Record<string, string> = { web: 'Web', mobile: 'Mobile', biometric: 'Biometric', api: 'API', sql: 'SQL Database', sftp: 'SFTP', manual: 'Manual', import: 'Import' };

const Pill: React.FC<{ status?: string | null }> = ({ status }) => status && STATUS[status]
  ? <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium border ${STATUS[status].cls}`}>{STATUS[status].label}</span> : <span className="text-slate-400">—</span>;

const fmtT = (d?: string | null, tz?: string) => (d ? new Date(d).toLocaleTimeString('en-IN', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: true }) : '—');
const fmtDay = (ymd: string) => new Date(ymd).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
const hoursText = (h?: number | null) => (h == null ? '—' : `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`);
const minText = (m?: number) => (m ? (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`) : '—');
const PUNCH: Record<string, string> = { in: 'Check In', break_out: 'Break Out', break_in: 'Break In', out: 'Check Out' };
const ACTION: Record<string, { label: string; icon: React.ElementType }> = { check_in: { label: 'Check In', icon: LogIn }, break_out: { label: 'Break Out', icon: Coffee }, break_in: { label: 'Break In', icon: Coffee }, check_out: { label: 'Check Out', icon: LogOut } };
const pad = (n: number) => String(n).padStart(2, '0');
const monthOf = (ymd: string) => ymd.slice(0, 7);
const shiftMonth = (m: string, d: number) => { const x = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + d, 1)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}`; };

const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium text-slate-900 dark:text-white">{value}</div></div>
);

// ---------- one day in detail (expected vs actual, punch trail) ----------
const DayPanel: React.FC<{ date: string; employeeId?: string; canManage?: boolean; reloadKey?: number; onChanged: () => void }> = ({ date, employeeId, canManage, reloadKey, onChanged }) => {
  const { data: d, error, loading, reload } = useAsync(() => api<Row>('/attendance/day' + qs({ date, employeeId })), [date, employeeId, reloadKey]);
  const [edit, setEdit] = useState<string | null>(null); // null = closed, '' = open, or a status to preset
  if (loading && !d) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const tz = d.timezone;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h3 className="text-lg font-bold text-slate-900 dark:text-white">{fmtDay(d.date)}</h3>{d.note && <p className="text-xs text-slate-500">{d.note}</p>}</div>
        <div className="flex items-center gap-2"><Pill status={d.status} />
          {canManage && <button className={btnGhost} onClick={() => setEdit('')}><Pencil className="w-3.5 h-3.5" />Change</button>}
          {!employeeId && d.status && d.status !== 'weekly_off' && d.status !== 'holiday' && <button className={btnGhost} onClick={() => go(`regularization?date=${d.date}`)}><Undo2 className="w-3.5 h-3.5" />Regularize</button>}
        </div>
      </div>
      {d.locked && <p className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400"><Lock className="w-3.5 h-3.5" />This date is locked. HR/Admin must unlock it before attendance can change.</p>}
      {canManage && !d.locked && (
        <div className="flex flex-wrap items-center gap-1.5"><span className="text-xs text-slate-500">Mark as</span>
          {['present', 'absent', 'half_day', 'wfh', 'on_duty'].map((s) => <button key={s} className={`${btnGhost} !px-2 !py-1 text-xs`} onClick={() => setEdit(s)}>{STATUS[s].label}</button>)}</div>
      )}
      {d.pending && <p className="text-xs text-slate-500">Not checked in yet.</p>}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Item label="Shift" value={`${d.shift.name} · ${timing(d.shift.start, d.shift.end, d.shift.flexible)}${d.shift.overnight ? ' (overnight)' : ''}`} />
        <Item label="Expected check-in" value={d.shift.flexible ? 'Flexible' : fmtT(d.expectedCheckIn, tz)} />
        <Item label="Actual check-in" value={fmtT(d.checkIn, tz)} />
        <Item label="Late by" value={d.lateByMinutes ? <span className="text-amber-600">{minText(d.lateByMinutes)}</span> : d.checkIn ? `On time (grace ${d.graceMinutes}m)` : '—'} />
        <Item label="Expected check-out" value={d.shift.flexible ? `${d.shift.workingHours} h required` : fmtT(d.expectedCheckOut, tz)} />
        <Item label="Actual check-out" value={fmtT(d.checkOut, tz)} />
        <Item label="Early by" value={d.earlyByMinutes ? <span className="text-amber-600">{minText(d.earlyByMinutes)}</span> : '—'} />
        <Item label="Working hours" value={hoursText(d.totalHours)} />
        <Item label="Break" value={hoursText(d.breakHours)} />
        <Item label="Effective hours" value={hoursText(d.effectiveHours)} />
        <Item label="Source" value={SOURCE[d.source] || '—'} />
        <Item label="Remarks" value={d.remarks || '—'} />
      </div>
      {d.punches.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Punch history</h4>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg text-sm">
            {d.punches.map((p: Row) => (
              <li key={p.id} className={`px-3 py-2 ${p.active ? '' : 'bg-slate-50 dark:bg-slate-800/40 text-slate-500'}`}>
                <div className="flex flex-wrap items-center gap-x-3"><span className={`font-medium ${p.active ? 'text-slate-900 dark:text-white' : 'line-through'}`}>{PUNCH[p.type]}</span><span>{fmtT(p.at, tz)}</span>
                  <span className="text-xs text-slate-400">{SOURCE[p.source]}</span>{!p.active && <span className="text-xs text-orange-600">Superseded</span>}{p.replaces && <span className="text-xs text-brand-600">Correction</span>}</div>
                {!p.active && <div className="text-xs mt-0.5">Changed by {p.supersededBy || 'system'} on {fmtDateTime(p.supersededAt)} — {p.supersedeReason}</div>}
                {p.replaces && <div className="text-xs mt-0.5 text-slate-500">Added by {p.by || 'system'} — {p.reason}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.regularizations.length > 0 && <p className="text-xs text-slate-500">Regularization requests: {d.regularizations.map((r: Row) => `${r.type.replace('_', ' ')} (${r.status})`).join(', ')}</p>}
      {edit !== null && <ManualModal d={d} employeeId={employeeId!} preset={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); onChanged(); }} />}
    </div>
  );
};

// HR/Admin: change a day directly. The old punches stay in the history.
const ManualModal: React.FC<{ d: Row; employeeId: string; preset?: string; onClose: () => void; onSaved: () => void }> = ({ d, employeeId, preset = '', onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState({ status: preset, checkIn: '', checkOut: '', remarks: d.remarks || '', reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api('/attendance/manual', 'POST', { employeeId, date: d.date, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }); toast('Attendance updated'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`${preset ? `Mark ${STATUS[preset].label}` : 'Change attendance'} — ${fmtDay(d.date)}`} onClose={onClose}>
      <form onSubmit={save} className="grid sm:grid-cols-2 gap-3">
        <Field label="Status" error={errors.status} hint="Leave as is to keep the calculated status" className="sm:col-span-2">
          <select className={inputCls} value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">No change</option><option value="auto">Back to automatic</option>{STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
        <Field label="Check-in (replaces current)" error={errors.checkIn}><input type="time" className={inputCls} value={f.checkIn} onChange={(e) => set('checkIn', e.target.value)} /></Field>
        <Field label="Check-out (replaces current)" error={errors.checkOut}><input type="time" className={inputCls} value={f.checkOut} onChange={(e) => set('checkOut', e.target.value)} /></Field>
        <Field label="Remarks" className="sm:col-span-2"><input className={inputCls} maxLength={300} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
        <Field label="Reason for change" required error={errors.reason} hint="Recorded with your name; the original punches are kept" className="sm:col-span-2"><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
};

// ---------- HR/Admin: everything that happened to an employee's attendance ----------
const LOG_KIND: Record<string, string> = { punch: 'Punch', manual: 'Manual change', regularization: 'Regularization', shift: 'Shift' };
const LOG_CLS: Record<string, string> = { punch: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', manual: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300', regularization: 'bg-brand-100 text-brand-800 dark:bg-brand-950/60 dark:text-brand-300', shift: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300' };
const FIELD_LABEL: Record<string, string> = { status: 'Status', checkIn: 'Check-in', checkOut: 'Check-out', remarks: 'Remarks' };
const ChangeLog: React.FC<{ employeeId: string; reloadKey: number }> = ({ employeeId, reloadKey }) => {
  const [f, setF] = useState({ from: '', to: '' });
  const [page, setPage] = useState(1);
  const { data, error, loading, reload } = useAsync(() => api<Row>('/attendance/change-log' + qs({ ...f, employeeId, page })), [employeeId, f.from, f.to, page, reloadKey]);
  const val = (field: string, v?: string, tz?: string) => (!v ? '—' : field === 'status' ? STATUS[v]?.label || v : field === 'remarks' ? v : fmtT(v, tz));
  return (
    <section className={card}>
      <div className="p-4 flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white mr-auto">Attendance change log</h2>
        <label className="text-xs text-slate-500 flex items-center gap-1">From<input type="date" aria-label="Log from date" className={inputCls} style={{ width: 'auto' }} value={f.from} onChange={(e) => { setF({ ...f, from: e.target.value }); setPage(1); }} /></label>
        <label className="text-xs text-slate-500 flex items-center gap-1">To<input type="date" aria-label="Log to date" className={inputCls} style={{ width: 'auto' }} value={f.to} onChange={(e) => { setF({ ...f, to: e.target.value }); setPage(1); }} /></label>
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="Nothing recorded in this period" hint="Original punches, manual changes, regularizations and shift changes appear here." /> : (
        <>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">{data.items.map((i: Row, n: number) => (
            <li key={n} className="px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${LOG_CLS[i.kind]}`}>{LOG_KIND[i.kind]}</span>
                <span className="font-medium text-slate-900 dark:text-white">{i.title}</span>
                <span className="text-xs text-slate-500">for {fmtDay(i.date)}</span>
                {i.statusChanged && <span className="text-[11px] text-orange-600">status changed</span>}
                <span className="ml-auto text-xs text-slate-500">{i.by ? `${i.by} · ` : ''}{fmtDateTime(i.at)}</span>
              </div>
              {i.time && <div className="text-xs text-slate-500 mt-0.5">{fmtT(i.time, data.timezone)} · {SOURCE[i.source] || i.source}{i.superseded ? ` · superseded: ${i.superseded.reason}` : ''}</div>}
              {i.changes?.length > 0 && <ul className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{i.changes.map((c: Row) => <li key={c.field}>{FIELD_LABEL[c.field]}: <span className="line-through text-slate-400">{val(c.field, c.from, data.timezone)}</span> → <strong>{val(c.field, c.to, data.timezone)}</strong></li>)}</ul>}
              {i.previous && <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{i.previous} → <strong>{i.next}</strong></div>}
              {i.reason && <div className="text-xs text-slate-500 mt-0.5">Reason: {i.reason}</div>}
            </li>))}</ul>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
};

// HR/Admin: add attendance for any employee and date (fills in a day nobody punched, or corrects one)
const AddAttendanceModal: React.FC<{ onClose: () => void; onSaved: () => void }> = ({ onClose, onSaved }) => {
  const people = useAsync(() => api<{ id: string; label: string }[]>('/employees/options'), []);
  const [pick, setPick] = useState({ employeeId: '', date: '' });
  const [go, setGo] = useState(false);
  if (go) return <ManualModal d={{ date: pick.date }} employeeId={pick.employeeId} onClose={onClose} onSaved={onSaved} />;
  return (
    <Modal title="Add attendance manually" size="sm" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); setGo(true); }} className="space-y-3">
        <Field label="Employee" required><select className={inputCls} required value={pick.employeeId} onChange={(e) => setPick({ ...pick, employeeId: e.target.value })}><option value="">Select…</option>{(people.data || []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field label="Date" required><input type="date" required className={inputCls} max={new Date().toISOString().slice(0, 10)} value={pick.date} onChange={(e) => setPick({ ...pick, date: e.target.value })} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!pick.employeeId || !pick.date}>Continue</button></div>
      </form>
    </Modal>
  );
};

// ---------- monthly calendar ----------
const Calendar: React.FC<{ employeeId?: string; selected: string; onSelect: (d: string) => void; reloadKey: number }> = ({ employeeId, selected, onSelect, reloadKey }) => {
  const [month, setMonth] = useState(monthOf(selected));
  const { data, error, loading, reload } = useAsync(() => api<Row>('/attendance/calendar' + qs({ month, employeeId })), [month, employeeId, reloadKey]);
  const first = new Date(`${month}-01`).getUTCDay(), count = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate();
  const start = data?.weekStartDay ?? 1;
  const lead = (first - start + 7) % 7;
  const byDate = new Map<string, Row>((data?.days || []).map((x: Row) => [x.date, x]));
  const [y, m] = [+month.slice(0, 4), +month.slice(5)];
  return (
    <section className={`${card} p-4`}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">{MONTHS[m - 1]} {y}</h2>
        <div className="flex gap-1">
          <button className={btnGhost} onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft className="w-4 h-4" /></button>
          <button className={btnGhost} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className={loading ? 'opacity-60' : ''}>
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">{[0, 1, 2, 3, 4, 5, 6].map((i) => <div key={i}>{DAYS[(start + i) % 7]}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
            {Array.from({ length: count }, (_, i) => {
              const ymd = `${month}-${pad(i + 1)}`, r = byDate.get(ymd), s = r && STATUS[r.status];
              return (
                <button key={ymd} type="button" onClick={() => onSelect(ymd)} title={s ? `${fmtDay(ymd)} — ${s.label}` : fmtDay(ymd)} aria-label={`${fmtDay(ymd)}${s ? `, ${s.label}` : ''}`} aria-pressed={selected === ymd}
                  className={`h-14 rounded-xl border text-sm flex flex-col items-center justify-center cursor-pointer transition ${selected === ymd ? 'bg-brand-600 border-brand-600 text-white shadow-sm' : s ? s.cls : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900'}`}>
                  <span className="font-semibold">{i + 1}</span><span className="text-[10px]">{s?.short}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 text-[11px] text-slate-500">{Object.entries(STATUS).map(([k, s]) => <span key={k} className="flex items-center gap-1"><span className={`w-2.5 h-2.5 rounded-full border ${s.cls}`} />{s.label}</span>)}</div>
    </section>
  );
};

// ---------- history table ----------
const History: React.FC<{ employeeId?: string; reloadKey: number; onSelect: (d: string) => void }> = ({ employeeId, reloadKey, onSelect }) => {
  const [f, setF] = useState({ from: '', to: '', status: '', q: '' });
  const [page, setPage] = useState(1);
  const q = useDebounced(f.q);
  const { data, error, loading, reload } = useAsync(() => api<Row>('/attendance/history' + qs({ ...f, q, page, employeeId })), [f.from, f.to, f.status, q, page, employeeId, reloadKey]);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  return (
    <section className={card}>
      <div className="p-4 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-slate-900 dark:text-white mr-auto">Attendance history</h2>
        <label className="text-xs text-slate-500 flex items-center gap-1">From<input type="date" aria-label="From date" className={inputCls} style={{ width: 'auto' }} value={f.from} onChange={(e) => set('from', e.target.value)} /></label>
        <label className="text-xs text-slate-500 flex items-center gap-1">To<input type="date" aria-label="To date" className={inputCls} style={{ width: 'auto' }} value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => set('status', v)} options={STATUS_OPTS} />
        <SearchBox value={f.q} onChange={(v) => set('q', v)} label="Search history" />
      </div>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No attendance found" hint="Try a different date range or filter." /> : (
        <>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Date', 'Shift', 'Check-in', 'Check-out', 'Working Hours', 'Effective Hours', 'Status', 'Source']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.date} onClick={() => onSelect(r.date)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                <td className="px-4 py-2.5 whitespace-nowrap">{fmtDay(r.date)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{r.shift || '—'}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{fmtT(r.checkIn, data.timezone)}{r.lateByMinutes > 0 && <span className="ml-1 text-[11px] text-amber-600">late {minText(r.lateByMinutes)}</span>}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{fmtT(r.checkOut, data.timezone)}{r.earlyByMinutes > 0 && <span className="ml-1 text-[11px] text-amber-600">early {minText(r.earlyByMinutes)}</span>}</td>
                <td className="px-4 py-2.5">{r.totalHours ? hoursText(r.totalHours) : '—'}</td>
                <td className="px-4 py-2.5">{r.effectiveHours ? hoursText(r.effectiveHours) : '—'}</td>
                <td className="px-4 py-2.5"><Pill status={r.status} />{r.note && <span className="ml-1 text-xs text-slate-500">{r.note}</span>}</td>
                <td className="px-4 py-2.5">{SOURCE[r.source] || '—'}</td>
              </tr>))}</tbody>
          </table></div>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
        </>
      )}
    </section>
  );
};

// Calendar + day detail + history for one employee (self, or someone HR/Manager picked)
const EmployeeAttendance: React.FC<{ employeeId?: string; canManage?: boolean; reloadKey?: number; today: string }> = ({ employeeId, canManage, reloadKey = 0, today }) => {
  const [sel, setSel] = useState(today);
  const [bump, setBump] = useState(0);
  const key = reloadKey + bump;
  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-2 gap-4">
        <Calendar employeeId={employeeId} selected={sel} onSelect={setSel} reloadKey={key} />
        <section className={`${card} p-4`}><DayPanel date={sel} employeeId={employeeId} canManage={canManage} reloadKey={key} onChanged={() => setBump((b) => b + 1)} /></section>
      </div>
      <History employeeId={employeeId} reloadKey={key} onSelect={setSel} />
      {canManage && employeeId && <ChangeLog employeeId={employeeId} reloadKey={key} />}
    </div>
  );
};

// ---------- Attendance → My Attendance ----------
// Today's status + punch buttons; shared by My Attendance and the employee dashboard
export const TodayPunch: React.FC<{ onPunched?: () => void }> = ({ onPunched }) => {
  const toast = useToast();
  const { me } = useAuth();
  const [bump, setBump] = useState(0);
  const [busy, setBusy] = useState(false);
  const { data, error, loading, reload } = useAsync(() => api<Row>('/attendance/today'), [bump, me?.user.mode]);
  // Show the last known state at once (and a ready-made card on the very first visit); the live answer replaces it a moment later
  const cacheKey = `punch:${me?.user.id}`;
  const cached: Row | null = (() => { try { const c = JSON.parse(sessionStorage.getItem(cacheKey) || 'null'); return c && Date.now() - c.at < 12 * 36e5 ? c.t : null; } catch { return null; } })();
  useEffect(() => { if (data) try { sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), t: data })); } catch { /* storage unavailable: no instant display next time */ } }, [data, cacheKey]);
  const t = data ?? cached;
  const device = t?.webPunch?.allowed === false;
  useEffect(() => { if (!device) return; const i = setInterval(() => setBump((b) => b + 1), 60000); return () => clearInterval(i); }, [device]); // machine punches arrive by sync: look again every minute
  const punch = async (action: string) => {
    setBusy(true);
    try { await api('/attendance/punch', 'POST', { action }); toast(`${ACTION[action].label} recorded`); setBump((b) => b + 1); onPunched?.(); }
    catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } finally { setBusy(false); }
  };
  if (error && !t) return <ErrorState error={error} onRetry={reload} />;
  if (!t) return ( // first visit: the card is there immediately, its buttons wait for the answer
    <section className={`${card} p-4 flex flex-wrap items-center gap-x-8 gap-y-3`} aria-busy={loading}>
      <div className="mr-auto"><div className="text-xs text-slate-500">Today</div><div className="h-5 w-20 mt-1 rounded-full bg-slate-100 dark:bg-slate-800 animate-pulse" /></div>
      {['Check-in', 'Check-out', 'Effective'].map((l) => <Item key={l} label={l} value="—" />)}
      <button disabled className={btnPrimary}><LogIn className="w-4 h-4" />Check In</button>
    </section>
  );
  const tz = t.timezone;
  return (
      <section className={`${card} p-5 flex flex-wrap items-center gap-x-8 gap-y-3`}>
        <div className="mr-auto flex flex-wrap items-center gap-x-4 gap-y-1">
          <CalendarDays className="w-6 h-6 text-brand-600 shrink-0" />
          <div className="text-base font-bold text-slate-900 dark:text-white">Today · {fmtDay(t.date)}</div>
          <div className="flex items-center gap-2"><Pill status={t.status} />{t.state !== 'out' && <span className="text-xs text-emerald-600">{t.state === 'break' ? 'On a break' : 'Checked in'}</span>}</div>
        </div>
        <div className="hidden md:block self-stretch w-px bg-slate-200 dark:bg-slate-800" />
        <Item label={device ? 'In punch' : 'Check-in'} value={fmtT(t.checkIn, tz)} />
        <Item label={device ? 'Out punch' : 'Check-out'} value={fmtT(t.checkOut, tz)} />
        <Item label="Effective" value={hoursText(t.effectiveHours)} />
        {!device && <div className="flex gap-2">{t.actions.map((a: string) => {
          const I = ACTION[a].icon;
          return <button key={a} disabled={busy || t.webPunch?.allowed === false} onClick={() => punch(a)} className={a === 'check_in' || a === 'check_out' ? (a === 'check_out' ? btnDanger : btnPrimary) : btnGhost}><I className="w-4 h-4" />{ACTION[a].label}</button>;
        })}</div>}
        {t.webPunch?.allowed === false && <p className="basis-full text-xs text-slate-500" role="status">{t.webPunch.reason}</p>}
      </section>
  );
};

export const MyAttendancePage: React.FC = () => {
  const [bump, setBump] = useState(0);
  const { data: t } = useAsync(() => api<Row>('/attendance/today'), [bump]);
  return (
    <div className="space-y-4">
      <PageHeader plain title="My Attendance" subtitle={t ? `Times shown in ${t.timezone}` : undefined} />
      <TodayPunch onPunched={() => setBump((b) => b + 1)} />
      {t && <EmployeeAttendance reloadKey={bump} today={t.date} />}
    </div>
  );
};

// ---------- Attendance → Attendance Dashboard ----------
const TILES: [string, string, string][] = [['totalEmployees', 'Total Employees', ''], ['present', 'Present Today', 'present'], ['absent', 'Absent Today', 'absent'], ['late', 'Late Today', 'late'], ['halfDay', 'Half Day', 'half_day'],
  ['onLeave', 'On Leave', 'leave'], ['wfh', 'WFH', 'wfh'], ['onDuty', 'On Duty', 'on_duty'], ['missingPunches', 'Missing Punches', 'missed_punch']];

const TILE_STYLE: Record<string, [React.ElementType, string]> = {
  totalEmployees: [Users, 'bg-brand-100 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300'], present: [Check, 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20'],
  absent: [X, 'bg-rose-100 text-rose-500 dark:bg-rose-500/20'], late: [Clock, 'bg-amber-100 text-amber-500 dark:bg-amber-500/20'], halfDay: [PieChart, 'bg-brand-100 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300'],
  onLeave: [CalendarCheck, 'bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-300'], wfh: [Home, 'bg-brand-100 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300'],
  onDuty: [Briefcase, 'bg-brand-100 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300'], missingPunches: [AlertTriangle, 'bg-rose-100 text-rose-500 dark:bg-rose-500/20'],
};

export const AttendanceDashboardPage: React.FC = () => {
  const { role } = useAuth();
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const [pick, setPick] = useState<Row | null>(null);
  const [add, setAdd] = useState(false);
  const sum = useAsync(() => api<Row>('/attendance/dashboard' + qs({ date })), [date]);
  const list = useAsync(() => api<Row>('/attendance/employees' + qs({ date, status, q: dq, page })), [date, status, dq, page]);
  const shown = sum.data?.date || date;
  const canManage = role === 'super_admin' || role === 'hr_admin';
  return (
    <div className="space-y-4">
      <PageHeader plain title="Attendance Dashboard" subtitle={sum.data ? `Real-time attendance overview for ${sum.data.timezone} · ${fmtDay(sum.data.date)}` : undefined}
        actions={<>{role !== 'manager' && <button className={`${btnGhost} !text-brand-700 !border-brand-300 dark:!text-brand-300`} onClick={() => setAdd(true)}><Plus className="w-4 h-4" />Add attendance</button>}<input type="date" aria-label="Date" className={inputCls} style={{ width: 'auto' }} max={sum.data?.date && !date ? sum.data.date : undefined} value={shown} onChange={(e) => { setDate(e.target.value); setPage(1); }} /></>} />
      {sum.error ? <ErrorState error={sum.error} onRetry={sum.reload} /> : (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">{TILES.map(([k, label, filter]) => {
          const [Icon, tone] = TILE_STYLE[k], big = k === 'totalEmployees';
          return (
            <button key={k} type="button" onClick={() => { setStatus(filter); setPage(1); }} aria-pressed={!!filter && status === filter}
              className={`${card} text-left cursor-pointer hover:shadow-md transition-shadow flex items-center gap-4 ${big ? 'col-span-2 lg:col-span-1 lg:row-span-2 p-6 bg-gradient-to-br from-brand-50 to-brand-100/70 dark:from-brand-500/10 dark:to-brand-500/5 border-brand-100' : 'p-4'} ${filter && status === filter ? 'ring-2 ring-brand-500' : ''}`}>
              <span className={`rounded-full flex items-center justify-center shrink-0 ${big ? 'w-20 h-20' : 'w-12 h-12'} ${tone}`}><Icon className={big ? 'w-9 h-9' : 'w-6 h-6'} /></span>
              <span><span className="block text-sm text-slate-700 dark:text-slate-300">{label}</span><span className={`block font-bold text-slate-900 dark:text-white ${big ? 'text-5xl mt-1' : 'text-3xl'}`}>{sum.data ? sum.data[k] : '…'}</span></span>
            </button>);
        })}</div>
      )}
      <section className={card}>
        <div className="p-4 flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white mr-auto">Employee Attendance</h2>
          <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[...STATUS_OPTS, { value: 'late', label: 'Late' }]} />
          <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search by ID or name" />
        </div>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data.items.length ? <EmptyState title="No employees found" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Employee', 'Department', 'Check-in', 'Check-out', 'Working Hours', 'Effective Hours', 'Status']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.items.map((r: Row) => (
                <tr key={r.employee.id} onClick={() => setPick(r)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                  <td className="px-4 py-2.5"><div className="flex items-center gap-3"><Avatar name={r.employee.name} size={40} /><div><div className="font-semibold text-slate-900 dark:text-white">{r.employee.name}</div><div className="text-xs text-slate-500">{r.employee.code}</div></div></div></td>
                  <td className="px-4 py-2.5 text-slate-500">{r.employee.department || '—'}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{fmtT(r.checkIn, list.data.timezone)}{r.lateByMinutes > 0 && <span className="ml-1 text-[11px] text-amber-600">late {minText(r.lateByMinutes)}</span>}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{fmtT(r.checkOut, list.data.timezone)}</td>
                  <td className="px-4 py-2.5">{r.totalHours ? hoursText(r.totalHours) : '—'}</td>
                  <td className="px-4 py-2.5">{r.effectiveHours ? hoursText(r.effectiveHours) : '—'}</td>
                  <td className="px-4 py-2.5"><Pill status={r.status} /></td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={setPage} />
          </>
        )}
      </section>
      {add && <AddAttendanceModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); sum.reload(); list.reload(); }} />}
      {pick && (
        <Modal title={`${pick.employee.name} (${pick.employee.code})`} size="lg" onClose={() => { setPick(null); sum.reload(); list.reload(); }}>
          <EmployeeAttendance employeeId={pick.employee.id} canManage={canManage} today={shown} />
        </Modal>
      )}
    </div>
  );
};

// ---------- Attendance → Regularization ----------
const REG_TYPES = [['missing_checkin', 'Missing Check-in'], ['missing_checkout', 'Missing Check-out'], ['wrong_punch', 'Wrong Punch'], ['wrong_status', 'Wrong Attendance Status']];
const REG_BADGE: Record<string, string> = { pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300', approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' };
const RegBadge: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium capitalize ${REG_BADGE[s]}`}>{s}</span>;

const RequestModal: React.FC<{ initialDate: string; onClose: () => void; onSaved: () => void }> = ({ initialDate, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState({ type: 'missing_checkout', date: initialDate, checkIn: '', checkOut: '', requestedStatus: '', reason: '', remarks: '' });
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  const times = f.type !== 'wrong_status', needIn = f.type !== 'missing_checkout', needOut = f.type !== 'missing_checkin';
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api('/regularizations', 'POST', { ...f, attachment: file || undefined }); toast('Request sent for approval'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Request attendance correction" onClose={onClose}>
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        <Field label="What needs correcting" required error={errors.type}><select className={inputCls} value={f.type} onChange={(e) => set('type', e.target.value)}>{REG_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Date" required error={errors.date}><input type="date" className={inputCls} value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>
        {times && needIn && <Field label="Requested check-in" required={f.type === 'missing_checkin'} error={errors.checkIn}><input type="time" className={inputCls} value={f.checkIn} onChange={(e) => set('checkIn', e.target.value)} /></Field>}
        {times && needOut && <Field label="Requested check-out" required={f.type === 'missing_checkout'} error={errors.checkOut}><input type="time" className={inputCls} value={f.checkOut} onChange={(e) => set('checkOut', e.target.value)} /></Field>}
        {!times && <Field label="Correct status" required error={errors.requestedStatus}><select className={inputCls} value={f.requestedStatus} onChange={(e) => set('requestedStatus', e.target.value)}><option value="">Select…</option>{STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>}
        <Field label="Reason" required error={errors.reason} className="sm:col-span-2"><textarea className={inputCls} rows={2} maxLength={500} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
        <Field label="Remarks" className="sm:col-span-2"><input className={inputCls} maxLength={500} value={f.remarks} onChange={(e) => set('remarks', e.target.value)} /></Field>
        <Field label="Attachment" hint="PDF, PNG, JPG or WebP, up to 5 MB" error={errors.attachment} className="sm:col-span-2">
          <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className={inputCls} onChange={async (e) => { const x = e.target.files?.[0]; if (!x) return setFile(null); try { setFile(await readFile(x)); setErrors((z) => ({ ...z, attachment: '' })); } catch (er: any) { setFile(null); setErrors((z) => ({ ...z, attachment: er.message })); } }} /></Field>
        <div className="sm:col-span-2 flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Submit request</button></div>
      </form>
    </Modal>
  );
};

const RequestDetail: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const toast = useToast();
  const tz = useAuth().me!.org.timezone;
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/regularizations/${id}`), [id]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const decide = async (verdict: 'approve' | 'reject') => {
    setBusy(true);
    try { await api(`/regularizations/${id}/${verdict}`, 'POST', { comment }); toast(verdict === 'approve' ? 'Approved' : 'Rejected'); setComment(''); reload(); onChanged(); }
    catch (x) { toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Regularization request" onClose={onClose}>
      {loading && !r ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Item label="Employee" value={`${r.employee.name} (${r.employee.code})`} />
            <Item label="Date" value={fmtDay(r.date)} />
            <Item label="Type" value={r.typeLabel} />
            <Item label="Status" value={<><RegBadge s={r.status} />{r.awaiting && <span className="ml-2 text-xs text-slate-500">awaiting {r.awaiting}</span>}</>} />
            {r.requestedCheckIn && <Item label="Requested check-in" value={fmtT(r.requestedCheckIn, tz)} />}
            {r.requestedCheckOut && <Item label="Requested check-out" value={fmtT(r.requestedCheckOut, tz)} />}
            {r.requestedStatus && <Item label="Requested status" value={STATUS[r.requestedStatus]?.label} />}
            <Item label="Reason" value={r.reason} />
            {r.remarks && <Item label="Remarks" value={r.remarks} />}
            {r.attachment && <Item label="Attachment" value={<a className="inline-flex items-center gap-1 text-brand-600 hover:underline" href={`/api/regularizations/${r.id}/attachment`}><Paperclip className="w-3.5 h-3.5" />{r.attachment.name}</a>} />}
          </div>
          <div>
            <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Approval</h4>
            <ol className="space-y-1.5 text-sm">{r.levels.map((l: Row) => (
              <li key={l.sequence} className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-400">Level {l.sequence}</span><span>{l.approver || (l.role === 'hr_admin' ? 'HR Admin' : 'Approver')}</span><RegBadge s={l.status} />
                {l.actedBy && <span className="text-xs text-slate-500">{l.actedBy}, {fmtDateTime(l.actedAt)}{l.comment ? ` — ${l.comment}` : ''}</span>}</li>))}</ol>
          </div>
          {r.canDecide && (
            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <Field label="Comment" hint="Required when rejecting"><input className={inputCls} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              <div className="flex justify-end gap-2"><button className={btnDanger} disabled={busy} onClick={() => decide('reject')}>Reject</button><button className={btnPrimary} disabled={busy} onClick={() => decide('approve')}>Approve</button></div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
export const RegularizationPage: React.FC<{ initialDate?: string }> = ({ initialDate }) => {
  const { me, role } = useAuth();
  const [scope, setScope] = useState(role === 'employee' ? 'mine' : '');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(!!initialDate);
  const [open, setOpen] = useState<string | null>(null);
  const list = useAsync(() => api<Row>('/regularizations' + qs({ scope, status, page })), [scope, status, page, me?.user.mode]);
  const staff = role !== 'employee';
  return (
    <div className="space-y-4">
      <PageHeader title="Attendance Regularization" subtitle="Request a correction for a missing or wrong punch or status"
        actions={me?.user.employeeId ? <button className={btnPrimary} onClick={() => setForm(true)}><Plus className="w-4 h-4" />New request</button> : undefined} />
      <section className={card}>
        <div className="p-4 flex flex-wrap items-center gap-2">
          {staff && <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden text-sm">
            {[['', role === 'manager' ? 'Team requests' : 'All requests'], ['mine', 'My requests']].map(([v, l]) => (
              <button key={v} onClick={() => { setScope(v); setPage(1); }} aria-pressed={scope === v} className={`px-3 py-1.5 cursor-pointer ${scope === v ? 'bg-brand-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'}`}>{l}</button>))}</div>}
          <div className="ml-auto"><FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }]} /></div>
        </div>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data.items.length ? <EmptyState title="No requests" hint="Corrections you raise will appear here." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Employee', 'Date', 'Type', 'Reason', 'Status', 'Awaiting']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data.items.map((r: Row) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                  <td className="px-4 py-2.5"><div className="font-medium text-slate-900 dark:text-white">{r.employee.name}</div><div className="text-xs text-slate-500">{r.employee.code}</div></td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{fmtDay(r.date)}</td><td className="px-4 py-2.5">{r.typeLabel}</td>
                  <td className="px-4 py-2.5 max-w-xs truncate" title={r.reason}>{r.reason}</td>
                  <td className="px-4 py-2.5"><RegBadge s={r.status} /></td>
                  <td className="px-4 py-2.5 text-slate-500">{r.awaiting || '—'}{r.canDecide && <span className="ml-2 text-xs text-brand-600">Your action</span>}</td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={setPage} />
          </>
        )}
      </section>
      {form && <RequestModal initialDate={initialDate || ''} onClose={() => setForm(false)} onSaved={() => { setForm(false); list.reload(); }} />}
      {open && <RequestDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
};
