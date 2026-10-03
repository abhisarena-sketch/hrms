// Attendance → Shift Calendar: who works which shift, by day / week / month. HR sees everyone, a manager the team, an employee only themselves.
import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api, DAYS, MONTHS, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import { btnGhost, card, EmptyState, ErrorState, FilterSelect, PageHeader, Pagination, SearchBox, Spinner, useAsync, useDebounced } from '../components/ui';
import { useMasters } from './Employees';
import { Row, shiftColor, timing, useShifts } from './Shifts';

const VIEWS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month']];
const step = (date: string, view: string, dir: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  if (view === 'month') d.setUTCMonth(d.getUTCMonth() + dir, 1); else d.setUTCDate(d.getUTCDate() + dir * (view === 'week' ? 7 : 1));
  return d.toISOString().slice(0, 10);
};
const heading = (r: Row) => {
  const d = new Date(`${r.from}T00:00:00Z`), e = new Date(`${r.to}T00:00:00Z`);
  const f = (x: Date) => `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()].slice(0, 3)}`;
  return r.view === 'month' ? `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : r.view === 'day' ? `${DAYS[d.getUTCDay()]}, ${f(d)} ${d.getUTCFullYear()}` : `${f(d)} – ${f(e)} ${e.getUTCFullYear()}`;
};

// Your own shift today and over the coming week
const MyShift: React.FC = () => {
  const { data } = useAsync(() => api<Row>('/my-shift'), []);
  if (!data) return null;
  const s = data.shift;
  return (
    <section className={`${card} p-4 flex flex-wrap items-center gap-x-8 gap-y-3`}>
      <div className="mr-auto">
        <div className="text-xs text-slate-500">My shift today</div>
        <div className="mt-1 flex items-center gap-2 text-sm font-medium text-slate-900 dark:text-white"><span className={`px-2 py-0.5 rounded text-xs font-semibold ${shiftColor(s.code)}`}>{s.code || 'DEF'}</span>{s.label}</div>
        <div className="text-xs text-slate-500 mt-0.5">{timing(s.start, s.end, s.flexible)}{s.overnight ? ' (overnight)' : ''}</div>
      </div>
      <div className="flex gap-1" aria-label="Your next seven days">{data.week.map((d: Row) => (
        <div key={d.date} title={`${d.date}${d.off ? ' — weekly off' : ` — ${d.name}`}`} className="text-center">
          <div className="text-[10px] text-slate-500">{DAYS[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}</div>
          <div className={`w-10 py-1 rounded text-[11px] font-semibold ${d.off ? 'bg-slate-100 text-slate-500 dark:bg-slate-800' : shiftColor(d.code)}`}>{d.off ? 'WO' : d.code || 'DEF'}</div>
        </div>))}</div>
    </section>
  );
};

export const ShiftCalendarPage: React.FC = () => {
  const { me, role } = useAuth();
  const staff = role !== 'employee';
  const masters = useMasters();
  const shifts = useAsync(() => (staff ? api<Row[]>('/shifts') : Promise.resolve([] as Row[])), [staff]);
  const [view, setView] = useState('month');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [f, setF] = useState({ departmentId: '', locationId: '', shiftId: '' });
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/shift-calendar' + qs({ view, date, ...f, q: dq, page, limit: 25 })), [view, date, f, dq, page]);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const m = masters.data;
  const todayYmd = new Date().toISOString().slice(0, 10);
  const used = new Map<string, Row>();
  data?.items.forEach((r: Row) => r.days.forEach((c: Row) => c.code && !used.has(c.code) && used.set(c.code, c)));
  return (
    <div className="space-y-4">
      <PageHeader title="Shift Calendar" subtitle={data ? `${heading(data)} · ${data.timezone}` : undefined}
        actions={<>
          <div className="flex rounded-lg border border-slate-300 dark:border-slate-700 overflow-hidden text-sm">{VIEWS.map(([v, l]) => (
            <button key={v} onClick={() => { setView(v); setPage(1); }} aria-pressed={view === v} className={`px-3 py-1.5 cursor-pointer ${view === v ? 'bg-indigo-600 text-white' : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'}`}>{l}</button>))}</div>
          <button className={btnGhost} onClick={() => setDate(step(date, view, -1))} aria-label="Previous"><ChevronLeft className="w-4 h-4" /></button>
          <button className={btnGhost} onClick={() => setDate(todayYmd)}>Today</button>
          <button className={btnGhost} onClick={() => setDate(step(date, view, 1))} aria-label="Next"><ChevronRight className="w-4 h-4" /></button>
        </>} />
      {me?.user.employeeId && <MyShift />}
      <section className={card}>
        {staff && (
          <div className="p-4 flex flex-wrap items-center gap-2">
            <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employee" />
            <FilterSelect label="All departments" value={f.departmentId} onChange={(v) => set('departmentId', v)} options={(m?.department || []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} />
            <FilterSelect label="All locations" value={f.locationId} onChange={(v) => set('locationId', v)} options={(m?.location || []).filter((x) => x.active).map((x) => ({ value: x.id, label: x.name }))} />
            <FilterSelect label="All shifts" value={f.shiftId} onChange={(v) => set('shiftId', v)} options={(shifts.data || []).map((s) => ({ value: s.id, label: s.name }))} />
          </div>
        )}
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No employees to show" hint="Try different filters." /> : (
          <>
            <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}><table className="text-sm border-separate border-spacing-0 min-w-full">
              <thead><tr>
                <th className="sticky left-0 z-10 bg-slate-50 dark:bg-slate-900 px-4 py-2 text-left text-xs font-medium text-slate-500 min-w-48">Employee</th>
                {data.days.map((d: string) => { const x = new Date(`${d}T00:00:00Z`); return (
                  <th key={d} className={`px-1 py-2 text-center text-[11px] font-medium ${d === todayYmd ? 'text-indigo-600' : 'text-slate-500'} ${view === 'day' ? 'min-w-56' : view === 'week' ? 'min-w-24' : 'min-w-11'}`}>
                    <div>{DAYS[x.getUTCDay()]}</div><div className="text-sm">{x.getUTCDate()}</div></th>); })}
              </tr></thead>
              <tbody>{data.items.map((r: Row) => (
                <tr key={r.employee.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 px-4 py-2 border-t border-slate-100 dark:border-slate-800"><div className="font-medium text-slate-900 dark:text-white truncate">{r.employee.name}</div><div className="text-xs text-slate-500">{r.employee.code}{r.employee.department ? ` · ${r.employee.department}` : ''}</div></td>
                  {r.days.map((c: Row, i: number) => (
                    <td key={i} className="px-1 py-1.5 text-center border-t border-slate-100 dark:border-slate-800" title={`${data.days[i]} — ${c.off ? 'Weekly off' : `${c.name} ${timing(c.start, c.end, c.flexible)}`}${c.holiday ? ` · ${c.holiday}` : ''}`}>
                      {c.off
                        ? <span className="inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold bg-slate-100 text-slate-500 dark:bg-slate-800">{view === 'month' ? 'WO' : 'Weekly off'}</span>
                        : <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-semibold ${shiftColor(c.code)}`}>{view === 'day' ? `${c.name} · ${timing(c.start, c.end, c.flexible)}` : c.code || 'DEF'}</span>}
                      {c.holiday && !c.off && <div className="text-[10px] text-purple-600">{view === 'month' ? 'H' : c.holiday}</div>}
                    </td>))}
                </tr>))}</tbody>
            </table></div>
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
              {[...used.values()].map((c) => <span key={c.code} className="flex items-center gap-1"><span className={`px-1.5 rounded font-semibold ${shiftColor(c.code)}`}>{c.code}</span>{c.name}</span>)}
              <span className="flex items-center gap-1"><span className="px-1.5 rounded font-semibold bg-slate-100 text-slate-500 dark:bg-slate-800">WO</span>Weekly off</span>
              <span className="flex items-center gap-1"><span className="px-1.5 rounded font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800">DEF</span>Organization default</span>
            </div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
};
