// Reports → Reports Dashboard and the report viewer. Everything is fetched a page at a time from /api/reports (filtering, sorting, paging and totals all happen
// on the server); exports are built by the server too.
import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Columns3, Download, FileSpreadsheet, FileText, FileBarChart, Grid3x3, Search, Table2, X } from 'lucide-react';
import { api, ApiError, download, qs } from '../api';
import { go } from '../components/Layout';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, PageHeader, Spinner, useAsync, useDebounced, useToast } from '../components/ui';
import { Row } from './Shifts';

export const STATUS_CLS: Record<string, string> = {
  present: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', absent: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300', half_day: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  weekly_off: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300', holiday: 'bg-purple-50 text-purple-700 dark:bg-purple-500/10 dark:text-purple-300', leave: 'bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300',
  wfh: 'bg-cyan-50 text-cyan-700 dark:bg-cyan-500/10 dark:text-cyan-300', on_duty: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300', missed_punch: 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300', rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300',
  cancelled: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300', active: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', probation: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  notice_period: 'bg-orange-50 text-orange-700 dark:bg-orange-500/10 dark:text-orange-300', on_hold: 'bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300', resigned: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
  terminated: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300', inactive: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300',
};
export const StatusPill: React.FC<{ k?: string; label: string }> = ({ k, label }) => (k && STATUS_CLS[k] ? <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${STATUS_CLS[k]}`}>{label}</span> : <>{label}</>);

const humanize = (v: string) => v.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
const STATUS_LABEL: Record<string, string> = { wfh: 'Work From Home', half_day: 'Half Day', on_duty: 'On Duty', missed_punch: 'Missing Punch' };
const TYPE_LABEL: Record<string, string> = { missing_checkin: 'Missing Check-in', missing_checkout: 'Missing Check-out', wrong_punch: 'Wrong Punch', wrong_status: 'Wrong Attendance Status', businessUnit: 'Business Unit', employeeType: 'Employee Type', jobLevel: 'Job Level' };
const EMP_STATUSES = ['active', 'probation', 'notice_period', 'on_hold', 'resigned', 'terminated', 'inactive'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface ReportMeta { id: string; title: string; description: string; group: string; kind: string; link?: string; range: string; filters: string[]; statuses?: string[]; types?: string[]; columns: { key: string; label: string; num: boolean; sortable: boolean }[]; defaultColumns: string[] }

// ---------- filters ----------
const Sel: React.FC<{ label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; any?: string }> = ({ label, value, onChange, options, any }) => (
  <Field label={label}><select className={inputCls} value={value || ''} onChange={(e) => onChange(e.target.value)}><option value="">{any || 'All'}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
);

// Search-as-you-type employee picker: the server returns a few matches at a time (only people the viewer may see)
const EmployeePicker: React.FC<{ value: string; label: string; onPick: (id: string, label: string) => void }> = ({ value, label, onPick }) => {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const dq = useDebounced(text);
  const { data } = useAsync(() => (open ? api<Row[]>('/reports/employees' + qs({ q: dq })) : Promise.resolve([] as Row[])), [dq, open]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  return (
    <Field label="Employee">
      <div className="relative" ref={ref}>
        {value ? (
          <div className={`${inputCls} flex items-center justify-between gap-2`}><span className="truncate">{label}</span><button type="button" aria-label="Clear employee" onClick={() => onPick('', '')} className="text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-3.5 h-3.5" /></button></div>
        ) : (
          <input className={inputCls} placeholder="Search name or ID" value={text} onFocus={() => setOpen(true)} onChange={(e) => { setText(e.target.value); setOpen(true); }} />
        )}
        {open && !value && (
          <ul className="absolute z-30 mt-1 w-full max-h-56 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg text-sm">
            {!data ? <li className="px-3 py-2 text-slate-400">Searching…</li> : !data.length ? <li className="px-3 py-2 text-slate-400">No match</li> : data.map((e) => (
              <li key={e.value}><button type="button" className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer" onClick={() => { onPick(e.value, e.label); setOpen(false); setText(''); }}>{e.label}</button></li>))}
          </ul>
        )}
      </div>
    </Field>
  );
};

export type Filters = Record<string, string>;
export const FilterBar: React.FC<{ meta: Pick<ReportMeta, 'filters' | 'statuses' | 'types' | 'range'>; value: Filters; onChange: (v: Filters) => void; skip?: string[]; empLabel?: string; onEmpLabel?: (l: string) => void }> = ({ meta, value, onChange, skip = [], empLabel = '', onEmpLabel }) => {
  const { data: o } = useAsync(() => api<Row>('/reports/filters'), []);
  const has = (k: string) => meta.filters.includes(k) && !skip.includes(k);
  const set = (k: string, v: string) => onChange({ ...value, [k]: v });
  const opts = (k: string) => (o?.[k] || []) as { value: string; label: string }[];
  const year = new Date().getFullYear();
  const [y, m] = (value.month || `${year}-${String(new Date().getMonth() + 1).padStart(2, '0')}`).split('-');
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {has('from') && <Field label="From"><input type="date" className={inputCls} value={value.from || ''} onChange={(e) => set('from', e.target.value)} /></Field>}
      {has('to') && <Field label="To"><input type="date" className={inputCls} value={value.to || ''} onChange={(e) => set('to', e.target.value)} /></Field>}
      {has('date') && <Field label="Date"><input type="date" className={inputCls} value={value.date || ''} onChange={(e) => set('date', e.target.value)} /></Field>}
      {has('month') && <>
        <Field label="Month"><select className={inputCls} value={m} onChange={(e) => set('month', `${y}-${e.target.value}`)}>{MONTH_NAMES.map((n, i) => <option key={n} value={String(i + 1).padStart(2, '0')}>{n}</option>)}</select></Field>
        <Field label="Year"><select className={inputCls} value={y} onChange={(e) => set('month', `${e.target.value}-${m}`)}>{Array.from({ length: 8 }, (_, i) => year + 1 - i).map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
      </>}
      {has('year') && <Field label="Leave year"><select className={inputCls} value={value.year || String(year)} onChange={(e) => set('year', e.target.value)}>{Array.from({ length: 8 }, (_, i) => year + 1 - i).map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>}
      {has('employeeId') && <EmployeePicker value={value.employeeId || ''} label={empLabel} onPick={(id, l) => { onChange({ ...value, employeeId: id }); onEmpLabel?.(l); }} />}
      {has('employeeCode') && <Field label="Employee ID"><input className={inputCls} placeholder="e.g. RLC0004" value={value.employeeCode || ''} onChange={(e) => set('employeeCode', e.target.value)} /></Field>}
      {has('departmentId') && <Sel label="Department" value={value.departmentId} onChange={(v) => set('departmentId', v)} options={opts('departments')} />}
      {has('designationId') && <Sel label="Designation" value={value.designationId} onChange={(v) => set('designationId', v)} options={opts('designations')} />}
      {has('locationId') && <Sel label="Location" value={value.locationId} onChange={(v) => set('locationId', v)} options={opts('locations')} />}
      {has('businessUnitId') && <Sel label="Business Unit" value={value.businessUnitId} onChange={(v) => set('businessUnitId', v)} options={opts('businessUnits')} />}
      {has('employeeTypeId') && <Sel label="Employee Type" value={value.employeeTypeId} onChange={(v) => set('employeeTypeId', v)} options={opts('employeeTypes')} />}
      {has('managerId') && opts('managers').length > 0 && <Sel label="Manager" value={value.managerId} onChange={(v) => set('managerId', v)} options={opts('managers')} />}
      {has('shiftId') && <Sel label="Shift" value={value.shiftId} onChange={(v) => set('shiftId', v)} options={opts('shifts')} />}
      {has('leaveTypeId') && <Sel label="Leave Type" value={value.leaveTypeId} onChange={(v) => set('leaveTypeId', v)} options={opts('leaveTypes')} />}
      {has('status') && <Sel label={meta.statuses?.includes('present') ? 'Attendance Status' : 'Status'} value={value.status} onChange={(v) => set('status', v)} options={(meta.statuses || []).map((s) => ({ value: s, label: STATUS_LABEL[s] || humanize(s) }))} />}
      {has('employmentStatus') && <Sel label="Employment Status" value={value.employmentStatus} onChange={(v) => set('employmentStatus', v)} options={EMP_STATUSES.map((s) => ({ value: s, label: humanize(s) }))} />}
      {has('type') && <Sel label="Type" value={value.type} onChange={(v) => set('type', v)} options={(meta.types || []).map((s) => ({ value: s, label: TYPE_LABEL[s] || humanize(s) }))} />}
      {has('q') && <Field label="Search"><div className="relative"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input className={`${inputCls} pl-9`} placeholder="Name or ID" value={value.q || ''} onChange={(e) => set('q', e.target.value)} /></div></Field>}
    </div>
  );
};

export const Totals: React.FC<{ totals?: Row[] | null; loading?: boolean }> = ({ totals, loading }) => (!totals && !loading ? null : (
  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3" aria-label="Totals">
    {(totals || Array.from({ length: 5 }, () => null)).map((t, i) => (
      <div key={t?.key || i} className={`${card} p-4`}>
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{t?.label || '…'}</div>
        <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white">{t ? Number(t.value).toLocaleString('en-IN') : '…'}</div>
        {t?.hint && <div className="text-[11px] text-slate-400">{t.hint}</div>}
      </div>))}
  </div>
));

export const ExportMenu: React.FC<{ path: string; params: Filters; baseName: string }> = ({ path, params, baseName }) => {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false); document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h); }, []);
  const go = async (format: string) => {
    setOpen(false); setBusy(format);
    try { await download(`${path}${qs({ ...params, format })}`, `${baseName}.${format}`); toast('Export ready'); } catch (e) { toast(e instanceof ApiError ? e.message : 'Export failed', 'error'); } finally { setBusy(''); }
  };
  return (
    <div className="relative" ref={ref}>
      <button className={btnGhost} onClick={() => setOpen(!open)} disabled={!!busy} aria-haspopup="menu" aria-expanded={open}><Download className="w-4 h-4" />{busy ? 'Preparing…' : 'Export'}<ChevronDown className="w-3.5 h-3.5" /></button>
      {open && (
        <div role="menu" className="absolute right-0 mt-1 w-44 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg py-1 z-30 text-sm">
          {[['xlsx', 'Excel (.xlsx)', FileSpreadsheet], ['csv', 'CSV (.csv)', FileText], ['pdf', 'PDF (.pdf)', FileText]].map(([f, l, I]: any) => (
            <button key={f} role="menuitem" onClick={() => go(f)} className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"><I className="w-4 h-4 text-slate-400" />{l}</button>))}
        </div>
      )}
    </div>
  );
};

// ---------- day detail (shared with the Muster Roll) ----------
const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium text-slate-900 dark:text-white">{value || '—'}</div></div>
);
const hrs = (h?: number) => (h ? `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m` : '—');
export const DayDetailModal: React.FC<{ employeeId: string; date: string; onClose: () => void }> = ({ employeeId, date, onClose }) => {
  const { data: d, loading, error, reload } = useAsync(() => api<Row>('/reports/day-detail' + qs({ employeeId, date })), [employeeId, date]);
  return (
    <Modal title="Attendance details" onClose={onClose}>
      {loading && !d ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><div className="font-semibold text-slate-900 dark:text-white">{d.name} <span className="text-xs font-normal text-slate-500">{d.code}</span></div>
              <div className="text-xs text-slate-500">{new Date(d.date).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</div></div>
            <div className="flex items-center gap-2">{d.locked && <span className="text-xs px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">Locked</span>}{d.status ? <StatusPill k={d.statusKey} label={d.status} /> : <span className="text-slate-400">No record</span>}</div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Item label="Check-in" value={d.checkIn} /><Item label="Check-out" value={d.checkOut} /><Item label="Shift" value={d.shift} />
            <Item label="Working hours" value={hrs(d.totalHours)} /><Item label="Effective hours" value={hrs(d.effectiveHours)} /><Item label="Break time" value={hrs(d.breakHours)} />
            <Item label="Late by" value={d.lateBy ? `${d.lateBy} min` : ''} /><Item label="Left early by" value={d.earlyBy ? `${d.earlyBy} min` : ''} /><Item label="Source" value={d.source && humanize(d.source)} />
          </div>
          {d.note && <p className="text-xs text-slate-500">{d.note}</p>}
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1">Breaks</div>
            {d.breaks.length ? <ul className="text-sm space-y-0.5">{d.breaks.map((b: Row, i: number) => <li key={i}>{b.from} – {b.to || 'ongoing'}{b.minutes != null && <span className="text-slate-400"> ({b.minutes} min)</span>}</li>)}</ul> : <p className="text-sm text-slate-400">None recorded</p>}
          </div>
          {d.leave && <Item label="Leave" value={`${d.leave.type}${d.leave.requestNo ? ` (${d.leave.requestNo})` : ''}${d.leave.halfDay ? ' · half day' : ''}`} />}
          <div>
            <div className="text-xs font-medium text-slate-500 mb-1">Regularization</div>
            {d.regularizations.length ? <ul className="text-sm space-y-0.5">{d.regularizations.map((r: Row, i: number) => <li key={i}>{r.type} · <StatusPill k={r.status} label={humanize(r.status)} /> <span className="text-slate-500">{r.reason}</span></li>)}</ul> : <p className="text-sm text-slate-400">None</p>}
          </div>
          {d.remarks && <Item label="Remarks" value={d.remarks} />}
        </div>
      )}
    </Modal>
  );
};

// ---------- the report viewer ----------
const RowDetailModal: React.FC<{ meta: ReportMeta; cols: Row[]; row: Row; onClose: () => void }> = ({ meta, cols, row, onClose }) => (
  <Modal title={meta.title} onClose={onClose}>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">{cols.map((c) => <Item key={c.key} label={c.label} value={row[c.key] === '' || row[c.key] == null ? '' : String(row[c.key])} />)}</dl>
    <div className="flex justify-end gap-2 mt-5">
      {row._emp && meta.kind === 'summary' && <button className={btnGhost} onClick={() => { const m = row._month || new Date().toISOString().slice(0, 7); go(`report/attendance${qs({ employeeId: row._emp, empLabel: `${row.name} (${row.code})`, from: `${m}-01`, to: new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).toISOString().slice(0, 10) })}`); }}>Daily records</button>}
      {row.code && meta.kind !== 'summary' && <button className={btnGhost} onClick={() => go(`employees/${row.code}`)}>Open profile</button>}
      <button className={btnPrimary} onClick={onClose}>Close</button>
    </div>
  </Modal>
);

export const ReportPage: React.FC<{ id: string; initial?: string }> = ({ id, initial }) => {
  const cat = useAsync(() => api<Row>('/reports'), []);
  const meta: ReportMeta | undefined = cat.data?.reports.find((r: ReportMeta) => r.id === id);
  if (cat.error) return <ErrorState error={cat.error} onRetry={cat.reload} />;
  if (cat.loading && !cat.data) return <Spinner />;
  if (!meta) return <ErrorState error="You do not have access to this report." />;
  return <Viewer key={id} meta={meta} initial={initial} />;
};

const Viewer: React.FC<{ meta: ReportMeta; initial?: string }> = ({ meta, initial }) => {
  const init = Object.fromEntries(new URLSearchParams(initial || ''));
  const { empLabel: initLabel = '', ...initFilters } = init;
  const [filters, setFilters] = useState<Filters>(initFilters);
  const [empLabel, setEmpLabel] = useState(initLabel);
  const [cols, setCols] = useState<string[] | null>(null);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [totalsKey, setTotalsKey] = useState(0); // bumped when filters change: totals are recomputed only then, not on every page or sort
  const [showCols, setShowCols] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const df = { ...filters, q: useDebounced(filters.q || '') };
  const lastTotals = useRef<Row[] | null>(null);
  const lastKey = useRef(-1);
  const { data, loading, error, reload } = useAsync(async () => {
    const again = lastKey.current === totalsKey && !!lastTotals.current; // totals only change with the filters, so paging and sorting skip them
    const r = await api<Row>(`/reports/data/${meta.id}` + qs({ ...df, columns: cols?.join(','), sort: sort?.key, dir: sort?.dir, page, limit, totals: again ? '0' : undefined }));
    if (r.totals) { lastTotals.current = r.totals; lastKey.current = totalsKey; }
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.id, JSON.stringify(df), cols?.join(','), sort?.key, sort?.dir, page, limit, totalsKey]);

  const change = (v: Filters) => { setFilters(v); setPage(1); setTotalsKey((k) => k + 1); };
  const shownCols: Row[] = data?.columns || [];
  const toggleSort = (c: Row) => { if (!c.sortable) return; setSort(sort?.key === c.key ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }); setPage(1); };
  const colKeys = cols || meta.defaultColumns;
  const exportParams: Filters = { ...df, columns: cols?.join(',') || '', sort: sort?.key || '', dir: sort?.dir || '' };

  return (
    <div className="space-y-4">
      <PageHeader title={meta.title} subtitle={meta.description}
        actions={<>
          <div className="relative">
            <button className={btnGhost} onClick={() => setShowCols(!showCols)} aria-expanded={showCols}><Columns3 className="w-4 h-4" />Columns</button>
            {showCols && (
              <div className="absolute right-0 mt-1 w-56 max-h-72 overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg p-2 z-30 text-sm">
                {meta.columns.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <input type="checkbox" checked={colKeys.includes(c.key)} onChange={() => { const next = colKeys.includes(c.key) ? colKeys.filter((k) => k !== c.key) : meta.columns.map((x) => x.key).filter((k) => k === c.key || colKeys.includes(k)); if (next.length) setCols(next); }} />{c.label}
                  </label>))}
                <button className="mt-1 w-full text-xs text-indigo-600 hover:underline cursor-pointer" onClick={() => setCols(null)}>Reset to default</button>
              </div>)}
          </div>
          <ExportMenu path={`/reports/export/${meta.id}`} params={exportParams} baseName={meta.id} />
        </>} />
      <section className={`${card} p-4`}><FilterBar meta={meta} value={filters} onChange={change} empLabel={empLabel} onEmpLabel={setEmpLabel} /></section>
      {error instanceof ApiError && error.fields ? <ErrorState error={Object.values(error.fields).join(' · ')} /> : null}
      <Totals totals={data?.totals || lastTotals.current} loading={loading && !data} />
      <section className={card}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.rows.length ? <EmptyState title="No records" hint="Nothing matches these filters." /> : (
          <>
            <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}><table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left"><tr>
                {shownCols.map((c) => (
                  <th key={c.key} className={`px-4 py-2.5 font-medium whitespace-nowrap ${c.num ? 'text-right' : ''}`} aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sortable ? (
                      <button className="inline-flex items-center gap-1 cursor-pointer hover:text-slate-800 dark:hover:text-white" onClick={() => toggleSort(c)}>{c.label}{sort?.key === c.key ? (sort.dir === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />) : <ArrowUpDown className="w-3 h-3 opacity-40" />}</button>
                    ) : c.label}
                  </th>))}
                <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.rows.map((r: Row) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  {shownCols.map((c) => <td key={c.key} className={`px-4 py-2.5 whitespace-nowrap ${c.num ? 'text-right tabular-nums' : ''} ${c.key === 'reason' ? 'max-w-xs truncate' : ''}`} title={c.key === 'reason' ? r[c.key] : undefined}>
                    {c.key === 'status' || c.key === 'employmentStatus' ? <StatusPill k={r.statusKey} label={r[c.key]} /> : r[c.key] === '' || r[c.key] == null ? <span className="text-slate-300">—</span> : String(r[c.key])}</td>)}
                  <td className="px-4 py-2.5 text-right"><button className="text-xs text-indigo-600 hover:underline cursor-pointer" onClick={() => setDetail(r)}>View details</button></td>
                </tr>))}</tbody>
            </table></div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-sm text-slate-500 dark:text-slate-400">
              <span>{data.total.toLocaleString('en-IN')} result{data.total === 1 ? '' : 's'}</span>
              <div className="flex items-center gap-2">
                <select aria-label="Rows per page" className={inputCls} style={{ width: 'auto' }} value={limit} onChange={(e) => { setLimit(+e.target.value); setPage(1); }}>{[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} / page</option>)}</select>
                <button className={btnGhost} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <span>Page {data.page} of {data.pages}</span>
                <button className={btnGhost} disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            </div>
          </>
        )}
      </section>
      {detail && (detail._date && detail._emp
        ? <DayDetailModal employeeId={detail._emp} date={detail._date} onClose={() => setDetail(null)} />
        : <RowDetailModal meta={meta} cols={meta.columns.filter((c) => data?.columns.some((x: Row) => x.key === c.key)).length ? data.columns : meta.columns} row={{ ...detail, _month: filters.month || '' }} onClose={() => setDetail(null)} />)}
    </div>
  );
};

// ---------- Reports → Reports Dashboard ----------
const GROUPS = ['Attendance', 'Leave', 'Employee'];
export const ReportsDashboardPage: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Row>('/reports'), []);
  const [q, setQ] = useState('');
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  const list: ReportMeta[] = data.reports.filter((r: ReportMeta) => `${r.title} ${r.description}`.toLowerCase().includes(q.trim().toLowerCase()));
  const scope = { super_admin: 'every report across the organization', hr_admin: 'HR and attendance reports across the organization', manager: 'your team only', employee: 'your own data only' }[data.role as string];
  return (
    <div className="space-y-5">
      <PageHeader title="Reports Dashboard" subtitle={`Built on live HRMS data. You can see ${scope}.`}
        actions={<div className="relative"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input className={`${inputCls} pl-9 w-64`} placeholder="Find a report" aria-label="Find a report" value={q} onChange={(e) => setQ(e.target.value)} /></div>} />
      {!list.length ? <EmptyState title="No reports match" /> : GROUPS.map((g) => {
        const items = list.filter((r) => r.group === g);
        return !items.length ? null : (
          <section key={g} aria-label={g}>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">{g}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {items.map((r) => (
                <a key={r.id} href={`#/${r.link || `report/${r.id}`}`} className={`${card} p-4 flex gap-3 hover:border-indigo-400 transition-colors`}>
                  <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 flex items-center justify-center shrink-0">{r.kind === 'muster' ? <Grid3x3 className="w-4 h-4" /> : r.kind === 'query' ? <Table2 className="w-4 h-4" /> : <FileBarChart className="w-4 h-4" />}</div>
                  <div className="min-w-0"><div className="text-sm font-medium text-slate-900 dark:text-white">{r.title}</div><p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{r.description}</p></div>
                </a>))}
            </div>
          </section>);
      })}
    </div>
  );
};
