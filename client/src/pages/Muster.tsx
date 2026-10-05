// Reports → Muster Roll: a monthly attendance matrix (employees down, dates across) built by the server one page of employees at a time.
import React, { useRef, useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { api, ApiError, fmtDateTime, MONTHS, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, PageHeader, Spinner, useAsync, useDebounced, useToast } from '../components/ui';
import { DayDetailModal, ExportMenu, Filters, FilterBar, Totals } from './Reports';
import { Row } from './Shifts';

const CODE_CLS: Record<string, string> = {
  P: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300', A: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300', L: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
  WO: 'bg-slate-100 text-slate-500 dark:bg-slate-800/80 dark:text-slate-400', H: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300', HD: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  WFH: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300', OD: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300', MP: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
};
const META = { range: 'month', filters: ['month', 'employeeId', 'employeeCode', 'departmentId', 'locationId', 'businessUnitId', 'employeeTypeId', 'shiftId', 'q'] };
const SUMMARY: [string, string, string][] = [['workingDays', 'WD', 'Total working days'], ['present', 'P', 'Present'], ['absent', 'A', 'Absent'], ['halfDay', 'HD', 'Half day'], ['leave', 'L', 'Leave'], ['weeklyOff', 'WO', 'Weekly off'], ['holiday', 'H', 'Holidays'],
  ['wfh', 'WFH', 'Work from home'], ['onDuty', 'OD', 'On duty'], ['missedPunch', 'MP', 'Missing punch'], ['totalHours', 'Hrs', 'Total working hours'], ['effectiveHours', 'Eff', 'Effective working hours']];
const monthLabel = (m: string) => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;

const ReasonModal: React.FC<{ title: string; hint: string; month: string; mode: 'lock' | 'unlock'; onClose: () => void; onDone: () => void }> = ({ title, hint, month, mode, onClose, onDone }) => {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/reports/muster-roll/${mode}`, 'POST', { month, reason }); toast(mode === 'lock' ? 'Muster Roll locked' : 'Muster Roll unlocked'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields?.reason) setErr(x.fields.reason); else toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <p className="text-xs text-slate-500">{hint}</p>
        <Field label={mode === 'lock' ? 'Note (optional)' : 'Reason'} required={mode === 'unlock'} error={err}><input className={inputCls} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{mode === 'lock' ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}{mode === 'lock' ? 'Lock' : 'Unlock'}</button></div>
      </form>
    </Modal>
  );
};

export const MusterRollPage: React.FC = () => {
  const { can } = useAuth();
  const [filters, setFilters] = useState<Filters>({});
  const [empLabel, setEmpLabel] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [totalsKey, setTotalsKey] = useState(0);
  const [cell, setCell] = useState<{ emp: string; date: string } | null>(null);
  const [lockMode, setLockMode] = useState<'lock' | 'unlock' | null>(null);
  const [history, setHistory] = useState(false);
  const df = { ...filters, q: useDebounced(filters.q || '') };
  const lastTotals = useRef<Row[] | null>(null);
  const lastKey = useRef(-1);
  const { data, loading, error, reload } = useAsync(async () => {
    const again = lastKey.current === totalsKey && !!lastTotals.current;
    const r = await api<Row>('/reports/muster-roll' + qs({ ...df, page, limit, totals: again ? '0' : undefined }));
    if (r.totals) { lastTotals.current = r.totals; lastKey.current = totalsKey; }
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(df), page, limit, totalsKey]);
  const change = (v: Filters) => { setFilters(v); setPage(1); setTotalsKey((k) => k + 1); };
  const lock = data?.lock;

  return (
    <div className="space-y-4">
      <PageHeader title="Muster Roll" subtitle={data ? `${monthLabel(data.month)} · ${data.timezone}` : 'Monthly attendance for every employee'}
        actions={data && <ExportMenu path="/reports/muster-roll/export" params={{ ...df }} baseName={`muster-roll-${data.month}`} />} />
      <section className={`${card} p-4`}><FilterBar meta={META} value={filters} onChange={change} empLabel={empLabel} onEmpLabel={setEmpLabel} /></section>
      {lock && (
        <section className={`${card} p-4 flex flex-wrap items-center gap-3`} aria-label="Lock status">
          <span className={`px-2.5 py-1 rounded-full text-xs font-medium ${lock.locked ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300'}`}>{lock.locked ? 'Locked' : 'Not locked'}</span>
          <div className="text-sm text-slate-600 dark:text-slate-300 mr-auto">
            {lock.locked ? <>Locked by <strong>{lock.current.lockedBy}</strong> on {fmtDateTime(lock.current.lockedAt)}{lock.current.reason ? ` · ${lock.current.reason}` : ''}. Attendance for this month cannot be changed until it is unlocked.</>
              : <>Attendance for {monthLabel(lock.month)} can still be changed.{lock.lockedDates.length > 0 && ` ${lock.lockedDates.length} individual date${lock.lockedDates.length === 1 ? ' is' : 's are'} locked.`}</>}
          </div>
          {lock.history.length > 0 && <button className={btnGhost} onClick={() => setHistory(true)}>History</button>}
          {can('musterLock') && (lock.locked
            ? <button className={btnGhost} onClick={() => setLockMode('unlock')}><Unlock className="w-4 h-4" />Unlock</button>
            : <button className={btnPrimary} onClick={() => setLockMode('lock')}><Lock className="w-4 h-4" />Lock month</button>)}
        </section>)}
      <Totals totals={data?.totals || lastTotals.current} loading={loading && !data} />
      {data && <div className="flex flex-wrap gap-1.5 text-xs" aria-label="Legend">{data.legend.map((l: Row) => <span key={l.code} className={`px-2 py-0.5 rounded ${CODE_CLS[l.code]}`}><strong>{l.code}</strong> = {l.label}</span>)}</div>}
      <section className={card}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.rows.length ? <EmptyState title="No employees" hint="Nothing matches these filters." /> : (
          <>
            <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
              <table className="text-xs border-separate border-spacing-0">
                <thead><tr className="text-slate-500 dark:text-slate-400">
                  <th className="sticky left-0 z-10 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-left font-medium min-w-52 border-b border-slate-200 dark:border-slate-700">Employee</th>
                  {data.days.map((d: Row) => <th key={d.d} className="bg-slate-50 dark:bg-slate-800 px-0 py-1 w-8 min-w-8 text-center font-medium border-b border-slate-200 dark:border-slate-700"><div>{d.d}</div><div className="text-[10px] font-normal opacity-70">{d.dow}</div></th>)}
                  {SUMMARY.map(([k, short, label]) => <th key={k} title={label} className="bg-slate-50 dark:bg-slate-800 px-2 py-2 text-center font-medium border-b border-l first:border-l border-slate-200 dark:border-slate-700 whitespace-nowrap">{short}</th>)}
                </tr></thead>
                <tbody>{data.rows.map((r: Row) => (
                  <tr key={r.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="sticky left-0 z-10 bg-white dark:bg-slate-900 px-3 py-1.5 border-b border-slate-100 dark:border-slate-800"><div className="font-medium text-slate-900 dark:text-white whitespace-nowrap">{r.name}</div><div className="text-[11px] text-slate-500">{r.code}{r.department ? ` · ${r.department}` : ''}</div></td>
                    {data.days.map((d: Row, i: number) => {
                      const c = r.cells[i];
                      return <td key={d.d} className="p-0 border-b border-slate-100 dark:border-slate-800 text-center">{c
                        ? <button type="button" title={`${r.name} · ${d.date}`} onClick={() => setCell({ emp: r._emp, date: d.date })} className={`w-8 h-7 text-[11px] font-semibold cursor-pointer hover:ring-2 hover:ring-indigo-400 hover:ring-inset ${CODE_CLS[c]}`}>{c}</button>
                        : <span className="block w-8 h-7 leading-7 text-slate-300">·</span>}</td>;
                    })}
                    {SUMMARY.map(([k]) => <td key={k} className="px-2 py-1.5 text-center tabular-nums border-b border-l border-slate-100 dark:border-slate-800 whitespace-nowrap">{r.summary[k]}</td>)}
                  </tr>))}</tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-slate-200 dark:border-slate-800 text-sm text-slate-500 dark:text-slate-400">
              <span>{data.total.toLocaleString('en-IN')} employee{data.total === 1 ? '' : 's'}</span>
              <div className="flex items-center gap-2">
                <select aria-label="Rows per page" className={inputCls} style={{ width: 'auto' }} value={limit} onChange={(e) => { setLimit(+e.target.value); setPage(1); }}>{[25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}</select>
                <button className={btnGhost} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <span>Page {data.page} of {data.pages}</span>
                <button className={btnGhost} disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            </div>
          </>)}
      </section>
      {cell && <DayDetailModal employeeId={cell.emp} date={cell.date} onClose={() => setCell(null)} />}
      {lockMode && data && <ReasonModal mode={lockMode} month={data.month} title={`${lockMode === 'lock' ? 'Lock' : 'Unlock'} ${monthLabel(data.month)}`}
        hint={lockMode === 'lock' ? 'Nobody can punch, edit, regularize or apply leave into this month until it is unlocked.' : 'Anyone with access can change attendance in this month again. The unlock is recorded with your name and reason.'}
        onClose={() => setLockMode(null)} onDone={() => { setLockMode(null); reload(); }} />}
      {history && lock && (
        <Modal title={`Lock history · ${monthLabel(lock.month)}`} onClose={() => setHistory(false)}>
          <ul className="space-y-3 text-sm">{lock.history.map((h: Row) => (
            <li key={h.id} className="border-b border-slate-100 dark:border-slate-800 pb-2">
              <div><strong>Locked</strong> by {h.lockedBy} · {fmtDateTime(h.lockedAt)}{h.reason ? ` · ${h.reason}` : ''}</div>
              {!h.active && h.unlockedAt && <div className="text-slate-500"><strong>Unlocked</strong> by {h.unlockedBy} · {fmtDateTime(h.unlockedAt)} · {h.unlockReason}</div>}
            </li>))}</ul>
        </Modal>)}
    </div>
  );
};
