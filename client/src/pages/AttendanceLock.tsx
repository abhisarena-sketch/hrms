// Attendance → Attendance Lock (HR/Admin): lock a date or month so nobody can change it, and unlock it with a reason.
import React, { useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { api, ApiError, fmtDateTime, MONTHS, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, Spinner, Th, useAsync, useToast } from '../components/ui';
import { failMsg } from './Rules';
import { Row } from './Shifts';

const period = (l: Row) => (l.scope === 'month' ? `${MONTHS[+l.key.slice(5) - 1]} ${l.key.slice(0, 4)}` : new Date(l.key).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }));

const LockModal: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const toast = useToast();
  const now = new Date().toISOString();
  const [f, setF] = useState({ scope: 'month', date: now.slice(0, 10), month: now.slice(0, 7), reason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await api('/attendance/locks', 'POST', f); toast('Attendance locked'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Lock attendance" size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <p className="text-xs text-slate-500">Nobody can punch, edit or regularize attendance in a locked period until it is unlocked.</p>
        <Field label="Lock a" required error={errors.scope}><select className={inputCls} value={f.scope} onChange={(e) => set('scope', e.target.value)}><option value="month">Whole month</option><option value="date">Single date</option></select></Field>
        {f.scope === 'month'
          ? <Field label="Month" required error={errors.month}><input type="month" className={inputCls} max={now.slice(0, 7)} value={f.month} onChange={(e) => set('month', e.target.value)} /></Field>
          : <Field label="Date" required error={errors.date}><input type="date" className={inputCls} max={now.slice(0, 10)} value={f.date} onChange={(e) => set('date', e.target.value)} /></Field>}
        <Field label="Reason" required error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} placeholder="e.g. Payroll processed" /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}><Lock className="w-4 h-4" />Lock</button></div>
      </form>
    </Modal>
  );
};

const UnlockModal: React.FC<{ lock: Row; onClose: () => void; onDone: () => void }> = ({ lock, onClose, onDone }) => {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/attendance/locks/${lock.id}/unlock`, 'POST', { reason }); toast('Attendance unlocked'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields?.reason) setErr(x.fields.reason); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Unlock ${period(lock)}`} size="sm" onClose={onClose}>
      <form onSubmit={save} className="space-y-3" noValidate>
        <p className="text-xs text-slate-500">Anyone with access can change attendance in this period again. The unlock is recorded with your name and reason.</p>
        <Field label="Reason" required error={err}><input className={inputCls} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}><Unlock className="w-4 h-4" />Unlock</button></div>
      </form>
    </Modal>
  );
};

export const AttendanceLockPage: React.FC = () => {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [lock, setLock] = useState(false);
  const [unlock, setUnlock] = useState<Row | null>(null);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/attendance/locks' + qs({ status, page })), [status, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Attendance Lock" subtitle="Lock a date or month once attendance is final. Only HR/Admin can unlock it." actions={<button className={btnPrimary} onClick={() => setLock(true)}><Lock className="w-4 h-4" />Lock attendance</button>} />
      <section className={card}>
        <div className="p-4"><FilterSelect label="All locks" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'locked', label: 'Locked now' }, { value: 'unlocked', label: 'Unlocked' }]} /></div>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data.items.length ? <EmptyState title="No locks yet" hint="Locked dates and months appear here." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <Th cols={['Period', 'Status', 'Locked By', 'Locked Date', 'Reason', 'Unlocked By', 'Unlocked Date', 'Unlock Reason', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((l: Row) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 whitespace-nowrap font-medium text-slate-900 dark:text-white">{period(l)}<span className="ml-1 text-xs text-slate-400">{l.scope}</span></td>
                  <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${l.active ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300'}`}>{l.active ? 'Locked' : 'Unlocked'}</span></td>
                  <td className="px-4 py-2.5">{l.lockedBy}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(l.lockedAt)}</td><td className="px-4 py-2.5 max-w-xs truncate" title={l.reason}>{l.reason}</td>
                  <td className="px-4 py-2.5">{l.unlockedBy || '—'}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDateTime(l.unlockedAt)}</td><td className="px-4 py-2.5 max-w-xs truncate" title={l.unlockReason}>{l.unlockReason || '—'}</td>
                  <td className="px-4 py-2.5">{l.active && <button className={btnGhost} onClick={() => setUnlock(l)}><Unlock className="w-3.5 h-3.5" />Unlock</button>}</td>
                </tr>))}</tbody>
            </table></div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </section>
      {lock && <LockModal onClose={() => setLock(false)} onDone={() => { setLock(false); reload(); }} />}
      {unlock && <UnlockModal lock={unlock} onClose={() => setUnlock(null)} onDone={() => { setUnlock(null); reload(); }} />}
    </div>
  );
};
