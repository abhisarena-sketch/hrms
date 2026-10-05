// Reports → Scheduled Reports (HR/Admin): a report, its filters, how often, who gets it and in which format. The server builds and sends it.
import React, { useState } from 'react';
import { Download, History, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, DAYS, download, fmtDateTime, fmtSize } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, IconBtn, inputCls, Modal, PageHeader, Pill, Spinner, Th, useAsync, useConfirm, useToast } from '../components/ui';
import { failMsg } from './Rules';
import { FilterBar, Filters, ReportMeta } from './Reports';
import { Row } from './Shifts';

const FORMATS = [{ value: 'xlsx', label: 'Excel (.xlsx)' }, { value: 'csv', label: 'CSV (.csv)' }, { value: 'pdf', label: 'PDF (.pdf)' }];
const FREQ = [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }];
const SCHED_FILTERS = ['employeeCode', 'departmentId', 'designationId', 'locationId', 'businessUnitId', 'employeeTypeId', 'managerId', 'shiftId', 'leaveTypeId', 'status', 'type', 'employmentStatus'];
const when = (s: Row) => (s.frequency === 'daily' ? 'Every day' : s.frequency === 'weekly' ? `Every ${DAYS[s.dayOfWeek]}` : `Day ${s.dayOfMonth} of each month`) + ` at ${s.time}`;

const Form: React.FC<{ item?: Row; reports: ReportMeta[]; periods: Record<string, string>; onClose: () => void; onDone: () => void }> = ({ item, reports, periods, onClose, onDone }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>({ name: '', reportId: reports[0]?.id || '', period: 'previous_month', format: 'xlsx', frequency: 'monthly', dayOfWeek: 1, dayOfMonth: 1, time: '07:00', active: true, ...item, recipients: (item?.recipients || []).join(', ') });
  const [filters, setFilters] = useState<Filters>(item?.filters || {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const meta = reports.find((r) => r.id === f.reportId);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body = { name: f.name, reportId: f.reportId, period: f.period, format: f.format, frequency: f.frequency, time: f.time, active: f.active, dayOfWeek: +f.dayOfWeek, dayOfMonth: +f.dayOfMonth, recipients: f.recipients, filters: Object.fromEntries(Object.entries(filters).filter(([k, v]) => v && SCHED_FILTERS.includes(k))) };
    try { await (item ? api(`/reports/schedules/${item.id}`, 'PUT', body) : api('/reports/schedules', 'POST', body)); toast(item ? 'Schedule updated' : 'Schedule created'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={item ? 'Edit scheduled report' : 'New scheduled report'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Name" required error={errors.name}><input className={inputCls} maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Report" required error={errors.reportId}><select className={inputCls} value={f.reportId} onChange={(e) => { set('reportId', e.target.value); setFilters({}); }}>{reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}</select></Field>
          <Field label="Period covered" required error={errors.period} hint="Worked out fresh on every run"><select className={inputCls} value={f.period} onChange={(e) => set('period', e.target.value)}>{Object.entries(periods).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          <Field label="Format" required error={errors.format}><select className={inputCls} value={f.format} onChange={(e) => set('format', e.target.value)}>{FORMATS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          <Field label="Frequency" required error={errors.frequency}><select className={inputCls} value={f.frequency} onChange={(e) => set('frequency', e.target.value)}>{FREQ.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>
          {f.frequency === 'weekly' && <Field label="Day of week" required error={errors.dayOfWeek}><select className={inputCls} value={f.dayOfWeek} onChange={(e) => set('dayOfWeek', e.target.value)}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select></Field>}
          {f.frequency === 'monthly' && <Field label="Day of month" required error={errors.dayOfMonth} hint="1 to 28"><input type="number" min={1} max={28} className={inputCls} value={f.dayOfMonth} onChange={(e) => set('dayOfMonth', e.target.value)} /></Field>}
          <Field label="Time (organization time zone)" required error={errors.time}><input type="time" className={inputCls} value={f.time} onChange={(e) => set('time', e.target.value)} /></Field>
        </div>
        <Field label="Recipients" required error={errors.recipients} hint="Email addresses of people in your organization, separated by commas"><textarea rows={2} className={inputCls} value={f.recipients} onChange={(e) => set('recipients', e.target.value)} /></Field>
        {meta && (
          <div><div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Filters (optional)</div>
            <FilterBar meta={{ ...meta, filters: meta.filters.filter((k) => SCHED_FILTERS.includes(k)) }} value={filters} onChange={setFilters} />
            {errors.filters && <p className="text-xs text-rose-600 mt-1" role="alert">{errors.filters}</p>}</div>)}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.active} onChange={(e) => set('active', e.target.checked)} />Active</label>
        <p className="text-xs text-slate-500">The report runs with your access: it can never contain more than you are allowed to see.</p>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{item ? 'Save changes' : 'Create schedule'}</button></div>
      </form>
    </Modal>
  );
};

const Runs: React.FC<{ s: Row; onClose: () => void }> = ({ s, onClose }) => {
  const toast = useToast();
  const { data, loading, error, reload } = useAsync(() => api<Row>(`/reports/schedules/${s.id}/runs`), [s.id]);
  const get = async (r: Row) => { try { await download(`/reports/schedules/${s.id}/runs/${r.id}/file`, r.file.name); } catch (e) { toast(failMsg(e), 'error'); } };
  return (
    <Modal title={`Runs · ${s.name}`} size="lg" onClose={onClose}>
      {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data.items.length ? <EmptyState title="Not run yet" /> : (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <Th cols={['When', 'Status', 'Period', 'Rows', 'File', '']} />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
            <tr key={r.id}>
              <td className="px-4 py-2 whitespace-nowrap">{fmtDateTime(r.at)}</td>
              <td className="px-4 py-2"><Pill on={r.status !== 'failed'} yes={r.status === 'delivered' ? 'Emailed' : 'Generated'} no="Failed" />{r.error && <div className="text-xs text-rose-600 max-w-xs">{r.error}</div>}</td>
              <td className="px-4 py-2 whitespace-nowrap">{r.from ? (r.from === r.to ? r.from : `${r.from} → ${r.to}`) : '—'}</td><td className="px-4 py-2">{r.rows ?? '—'}</td>
              <td className="px-4 py-2">{r.file ? `${r.file.name} (${fmtSize(r.file.size)})` : '—'}</td>
              <td className="px-4 py-2 text-right">{r.file && <button className={btnGhost} onClick={() => get(r)}><Download className="w-3.5 h-3.5" />Download</button>}</td>
            </tr>))}</tbody>
        </table></div>)}
    </Modal>
  );
};

export const ScheduledReportsPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const cat = useAsync(() => api<Row>('/reports'), []);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/reports/schedules'), []);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [runs, setRuns] = useState<Row | null>(null);
  const [busy, setBusy] = useState('');
  const run = async (s: Row) => {
    setBusy(s.id);
    try { const r = await api<Row>(`/reports/schedules/${s.id}/run`, 'POST'); toast(r.status === 'failed' ? r.error || 'The run failed' : r.status === 'delivered' ? 'Report generated and emailed' : 'Report generated. Email is not configured, so it is kept under Runs', r.status === 'failed' ? 'error' : 'success'); reload(); }
    catch (e) { toast(failMsg(e), 'error'); } finally { setBusy(''); }
  };
  const del = async (s: Row) => {
    if (!(await confirm({ title: 'Delete schedule', message: `Delete “${s.name}” and its saved files? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/reports/schedules/${s.id}`, 'DELETE'); toast('Schedule deleted'); reload(); } catch (e) { toast(failMsg(e), 'error'); }
  };
  const reports: ReportMeta[] = cat.data?.reports || [];
  return (
    <div className="space-y-4">
      <PageHeader title="Scheduled Reports" subtitle="Have a report generated and sent automatically every day, week or month." actions={<button className={btnPrimary} onClick={() => setEdit('new')} disabled={!reports.length}><Plus className="w-4 h-4" />New schedule</button>} />
      <section className={card}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No scheduled reports" hint="Create one to have a report emailed on a schedule." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Name', 'Report', 'Runs', 'Period', 'Format', 'Recipients', 'Next run', 'Last run', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((s: Row) => (
              <tr key={s.id}>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{s.name}{!s.active && <span className="ml-2 text-xs text-slate-400">paused</span>}</td>
                <td className="px-4 py-2.5">{s.reportTitle}</td><td className="px-4 py-2.5 whitespace-nowrap">{when(s)}</td><td className="px-4 py-2.5 whitespace-nowrap">{s.periodLabel}</td><td className="px-4 py-2.5 uppercase">{s.format}</td>
                <td className="px-4 py-2.5 max-w-52 truncate" title={s.recipients.join(', ')}>{s.recipients.join(', ')}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{s.nextRunAt ? fmtDateTime(s.nextRunAt) : '—'}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{s.lastRunAt ? <>{fmtDateTime(s.lastRunAt)} <Pill on={s.lastStatus !== 'failed'} yes={s.lastStatus === 'delivered' ? 'Emailed' : 'Generated'} no="Failed" /></> : '—'}</td>
                <td className="px-4 py-2.5"><div className="flex items-center justify-end gap-1">
                  <IconBtn label="Run now" onClick={() => !busy && run(s)}><Play className={`w-4 h-4 ${busy === s.id ? 'animate-pulse' : ''}`} /></IconBtn>
                  <IconBtn label="Run history" onClick={() => setRuns(s)}><History className="w-4 h-4" /></IconBtn>
                  <IconBtn label="Edit" onClick={() => setEdit(s)}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label="Delete" danger onClick={() => del(s)}><Trash2 className="w-4 h-4" /></IconBtn></div></td>
              </tr>))}</tbody>
          </table></div>)}
      </section>
      {edit && <Form item={edit === 'new' ? undefined : edit} reports={reports} periods={data?.periods || {}} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
      {runs && <Runs s={runs} onClose={() => { setRuns(null); reload(); }} />}
    </div>
  );
};
