// Leave module pages: Apply Leave, My Requests, Approvals, Leave Calendar, Leave Balance (with the transaction history).
import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, Paperclip, Plus } from 'lucide-react';
import { api, ApiError, fmtDateTime, MONTHS, qs, readFile } from '../api';
import { useAuth } from '../context/AuthContext';
import { go } from '../components/Layout';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, Spinner, Th, useAsync, useToast,
} from '../components/ui';
import { Tabs } from './Rules';

type Row = Record<string, any>;

export const fmtYmd = (s: string) => new Date(s).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' });
const fmtDow = (s: string) => new Date(s).toLocaleDateString('en-IN', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: 'short' });
const range = (r: Row) => (r.from === r.to ? fmtYmd(r.from) : `${fmtYmd(r.from)} – ${fmtYmd(r.to)}`);
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');
export const useEmployeeOptions = (enabled: boolean) => useAsync(() => (enabled ? api<{ id: string; label: string }[]>('/employees/options') : Promise.resolve([])), [enabled]);

const BADGE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300', pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300', rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300',
  cancelled: 'bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-400',
};
export const LeaveBadge: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium capitalize ${BADGE[s] || BADGE.draft}`}>{s}</span>;
const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (<div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm text-slate-900 dark:text-slate-100">{value || '—'}</div></div>);
const STATUS_FILTER = [{ value: 'draft', label: 'Draft' }, { value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'cancelled', label: 'Cancelled' }];

// ======================================================================
// Request detail: approval trail, approve / reject, cancel, submit a draft
// ======================================================================
const RequestDetail: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const toast = useToast();
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/leave/requests/${id}`), [id]);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (action: string, body: Row, msg: string) => {
    setBusy(true);
    try { await api(`/leave/requests/${id}/${action}`, 'POST', body); toast(msg); setComment(''); reload(); onChanged(); }
    catch (x) { toast(errText(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Leave request" onClose={onClose}>
      {loading && !r ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Item label="Request ID" value={r.requestNo} />
            <Item label="Status" value={<><LeaveBadge s={r.status} />{r.currentApprover && <span className="ml-2 text-xs text-slate-500">awaiting {r.currentApprover}</span>}</>} />
            <Item label="Employee" value={`${r.employee.name} (${r.employee.code})`} />
            <Item label="Leave type" value={`${r.leaveType.name} (${r.leaveType.code})${r.leaveType.paid ? '' : ' · unpaid'}`} />
            <Item label="Dates" value={range(r)} />
            <Item label="Days" value={`${r.days}${r.halfDay ? ` (half day, ${r.halfDaySession} half)` : ''}`} />
            <Item label="Reason" value={r.reason} />
            <Item label="Submitted" value={r.submittedAt ? fmtDateTime(r.submittedAt) : 'Not submitted'} />
            {r.holidays.length > 0 && <Item label="Holidays in period (not counted)" value={r.holidays.map((h: Row) => `${fmtDow(h.date)} ${h.name}`).join(', ')} />}
            {r.weeklyOffs.length > 0 && <Item label="Weekly offs in period (not counted)" value={r.weeklyOffs.map(fmtDow).join(', ')} />}
            {r.attachment && <Item label="Attachment" value={<a className="inline-flex items-center gap-1 text-indigo-600 hover:underline" href={`/api/leave/requests/${r.id}/attachment`}><Paperclip className="w-3.5 h-3.5" />{r.attachment.name}</a>} />}
            {r.rejectionReason && <Item label="Rejection reason" value={r.rejectionReason} />}
            {r.status === 'cancelled' && <Item label="Cancelled" value={`${r.cancelledBy || ''}${r.cancelReason ? ` — ${r.cancelReason}` : ''}`} />}
          </div>
          {r.levels.length > 0 && (
            <div>
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Approval</h4>
              <ol className="space-y-1.5 text-sm">{r.levels.map((l: Row) => (
                <li key={l.sequence} className="flex flex-wrap items-center gap-2"><span className="text-xs text-slate-400">Level {l.sequence}</span><span>{l.approver || (l.role === 'hr_admin' ? 'HR Admin' : 'Approver')}</span><LeaveBadge s={l.status} />
                  {l.actedBy && <span className="text-xs text-slate-500">{l.actedBy}, {fmtDateTime(l.actedAt)}{l.comment ? ` — ${l.comment}` : ''}</span>}</li>))}</ol>
            </div>
          )}
          {(r.canDecide || r.canCancel || r.canSubmit) && (
            <div className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-3">
              <Field label="Comment / reason" hint={r.canDecide ? 'Required when rejecting' : 'Optional unless you are cancelling someone else’s leave'}><input className={inputCls} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
              <div className="flex flex-wrap justify-end gap-2">
                {r.canCancel && <button className={btnGhost} disabled={busy} onClick={() => act('cancel', { reason: comment }, 'Leave cancelled')}>Cancel leave</button>}
                {r.canSubmit && <button className={btnPrimary} disabled={busy} onClick={() => act('submit', {}, 'Submitted for approval')}>Submit</button>}
                {r.canDecide && <button className={btnDanger} disabled={busy} onClick={() => act('reject', { comment }, 'Leave rejected')}>Reject</button>}
                {r.canDecide && <button className={btnPrimary} disabled={busy} onClick={() => act('approve', { comment }, 'Approved')}>Approve</button>}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};

// ======================================================================
// Leave → Apply Leave
// ======================================================================
export const ApplyLeavePage: React.FC = () => {
  const toast = useToast();
  const { me, isAdmin } = useAuth();
  const [f, setF] = useState({ employeeId: '', leaveTypeId: '', from: '', to: '', halfDay: false, halfDaySession: 'first', reason: '' });
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const people = useEmployeeOptions(isAdmin);
  const types = useAsync(() => api<Row[]>('/leave/types' + qs({ employeeId: f.employeeId, year: f.from ? f.from.slice(0, 4) : undefined })), [f.employeeId, f.from.slice(0, 4)]);
  const type = types.data?.find((t) => t.id === f.leaveTypeId);
  const ready = !!(f.leaveTypeId && f.from && f.to);
  const preview = useAsync(() => (ready ? api<Row>('/leave/preview' + qs({ employeeId: f.employeeId, leaveTypeId: f.leaveTypeId, from: f.from, to: f.to, halfDay: f.halfDay ? 'true' : '', halfDaySession: f.halfDaySession, attachment: file ? 'true' : '' })) : Promise.resolve(null)),
    [ready, f.employeeId, f.leaveTypeId, f.from, f.to, f.halfDay, f.halfDaySession, !!file]);
  const set = (k: string, v: string | boolean) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const setFrom = (v: string) => setF((x) => ({ ...x, from: v, to: !x.to || x.to < v ? v : x.to }));
  const p = preview.data;
  const submit = async (draft: boolean) => {
    setBusy(true); setErrors({});
    try {
      await api('/leave/requests', 'POST', { ...f, employeeId: f.employeeId || undefined, draft, attachment: file || undefined });
      toast(draft ? 'Draft saved' : 'Leave submitted for approval'); go('my-requests');
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(errText(x), 'error'); } finally { setBusy(false); }
  };
  const err = (k: string) => errors[k] || (p?.field === k ? p.error : undefined);
  return (
    <div className="space-y-4">
      <PageHeader title="Apply Leave" subtitle="Leave is counted from your own holiday calendar and weekly off" />
      <div className="grid lg:grid-cols-3 gap-4">
        <form className={`${card} p-5 lg:col-span-2 grid sm:grid-cols-2 gap-3 content-start`} onSubmit={(e) => { e.preventDefault(); submit(false); }} noValidate>
          {isAdmin && (
            <Field label="Apply on behalf of" hint="Leave empty to apply for yourself" className="sm:col-span-2">
              <select className={inputCls} value={f.employeeId} onChange={(e) => setF((x) => ({ ...x, employeeId: e.target.value, leaveTypeId: '' }))}><option value="">Myself ({me?.user.name})</option>{people.data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
            </Field>
          )}
          <Field label="Leave type" required error={err('leaveTypeId')} className="sm:col-span-2">
            <select className={inputCls} value={f.leaveTypeId} onChange={(e) => set('leaveTypeId', e.target.value)}>
              <option value="">Select…</option>{types.data?.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code}){t.paid ? ` — ${t.available} available` : ' — unpaid'}</option>)}</select>
          </Field>
          <Field label="From date" required error={err('from')}><input type="date" className={inputCls} value={f.from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="To date" required error={err('to')}><input type="date" className={inputCls} value={f.to} min={f.from} onChange={(e) => set('to', e.target.value)} /></Field>
          {(!type || type.allowHalfDay) && (
            <div className="sm:col-span-2 flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.halfDay} onChange={(e) => set('halfDay', e.target.checked)} />Half day</label>
              {f.halfDay && <select aria-label="Which half" className={inputCls} style={{ width: 'auto' }} value={f.halfDaySession} onChange={(e) => set('halfDaySession', e.target.value)}><option value="first">First half</option><option value="second">Second half</option></select>}
              {err('halfDay') && <span className="text-xs text-rose-600" role="alert">{err('halfDay')}</span>}
            </div>
          )}
          <Field label="Reason" required error={errors.reason} className="sm:col-span-2"><textarea className={inputCls} rows={3} maxLength={500} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>
          <Field label="Attachment" hint={type?.requiresAttachment ? `Required${type.attachmentAfterDays ? ` for more than ${type.attachmentAfterDays} day(s)` : ''}. PDF, PNG, JPG or WebP, up to 5 MB` : 'PDF, PNG, JPG or WebP, up to 5 MB'} error={err('attachment')} className="sm:col-span-2">
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className={inputCls} onChange={async (e) => { const x = e.target.files?.[0]; if (!x) return setFile(null); try { setFile(await readFile(x)); setErrors((z) => ({ ...z, attachment: '' })); } catch (er) { setFile(null); setErrors((z) => ({ ...z, attachment: errText(er) })); } }} />
          </Field>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" className={btnGhost} disabled={busy} onClick={() => submit(true)}>Save as draft</button>
            <button className={btnPrimary} disabled={busy}>Submit for approval</button>
          </div>
        </form>
        <aside className={`${card} p-5 space-y-3 content-start`} aria-live="polite">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Summary</h2>
          {!ready ? <p className="text-sm text-slate-500">Choose a leave type and dates to see what this leave will take.</p> : preview.loading && !p ? <Spinner /> : p && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Item label="Days requested" value={<span className="text-lg font-semibold">{p.days ?? '—'}</span>} />
                <Item label="Available balance" value={<span className="text-lg font-semibold">{p.available ?? 'n/a (unpaid)'}</span>} />
              </div>
              {p.error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{p.error}</p>}
              <div className="text-sm"><div className="text-xs text-slate-500 mb-1">Holidays in this period</div>{p.holidays?.length ? <ul className="space-y-0.5">{p.holidays.map((h: Row) => <li key={h.date}>{fmtDow(h.date)} — {h.name}</li>)}</ul> : <span className="text-slate-400">None</span>}</div>
              <div className="text-sm"><div className="text-xs text-slate-500 mb-1">Weekly offs in this period</div>{p.weeklyOffs?.length ? <span>{p.weeklyOffs.map(fmtDow).join(', ')}</span> : <span className="text-slate-400">None</span>}</div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
};

// ======================================================================
// Leave → My Requests
// ======================================================================
export const MyRequestsPage: React.FC = () => {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const list = useAsync(() => api<Row>('/leave/requests' + qs({ status, page })), [status, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="My Requests" subtitle="Your leave applications and where they stand" actions={<a href="#/apply-leave" className={btnPrimary}><Plus className="w-4 h-4" />Apply Leave</a>} />
      <section className={card}>
        <div className="p-4 flex"><div className="ml-auto"><FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={STATUS_FILTER} /></div></div>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data!.items.length ? <EmptyState title="No leave requests" hint="Leave you apply for will appear here." /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Request ID', 'Leave Type', 'From', 'To', 'Days', 'Reason', 'Status', 'Submitted']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                  <td className="px-4 py-2.5 font-mono text-xs">{r.requestNo}</td><td className="px-4 py-2.5">{r.leaveType.name}</td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{fmtYmd(r.from)}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtYmd(r.to)}</td>
                  <td className="px-4 py-2.5">{r.days}{r.halfDay ? ' (half)' : ''}</td><td className="px-4 py-2.5 max-w-xs truncate" title={r.reason}>{r.reason || '—'}</td>
                  <td className="px-4 py-2.5"><LeaveBadge s={r.status} /></td><td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{r.submittedAt ? fmtYmd(r.submittedAt) : '—'}</td>
                </tr>))}</tbody></table></div>
            <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </section>
      {open && <RequestDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
};

// ======================================================================
// Leave → Approvals (Managers, HR/Admin)
// ======================================================================
export const LeaveApprovalsPage: React.FC = () => {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const list = useAsync(() => api<Row>('/leave/approvals' + qs({ status, page })), [status, page]);
  const tab = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', '': 'All' }[status] as string;
  return (
    <div className="space-y-4">
      <PageHeader title="Leave Approvals" subtitle="Leave requests waiting for you and those you have decided" />
      <Tabs tabs={['Pending', 'Approved', 'Rejected', 'Cancelled', 'All']} value={tab} onChange={(t) => { setStatus(t === 'All' ? '' : t.toLowerCase()); setPage(1); }} />
      <section className={card}>
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data!.items.length ? <EmptyState title={status === 'pending' ? 'Nothing waiting for approval' : 'No requests'} /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Employee ID', 'Leave Type', 'Dates', 'Days', 'Reason', 'Current Approver', 'Status', '']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
                <tr key={r.id} onClick={() => setOpen(r.id)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer">
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{r.employee.name}</td><td className="px-4 py-2.5 text-slate-500">{r.employee.code}</td>
                  <td className="px-4 py-2.5">{r.leaveType.name}</td><td className="px-4 py-2.5 whitespace-nowrap">{range(r)}</td><td className="px-4 py-2.5">{r.days}{r.halfDay ? ' (half)' : ''}</td>
                  <td className="px-4 py-2.5 max-w-xs truncate" title={r.reason}>{r.reason}</td><td className="px-4 py-2.5 text-slate-500">{r.currentApprover || '—'}</td>
                  <td className="px-4 py-2.5"><LeaveBadge s={r.status} /></td>
                  <td className="px-4 py-2.5 text-right">{r.canDecide && <span className="text-xs text-indigo-600">Review</span>}</td>
                </tr>))}</tbody></table></div>
            <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
          </>
        )}
      </section>
      {open && <RequestDetail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
};

// ======================================================================
// Leave → Leave Calendar
// ======================================================================
const monthShift = (m: string, n: number) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
export const LeaveCalendarPage: React.FC = () => {
  const { me, role, isAdmin } = useAuth();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [employeeId, setEmployeeId] = useState('');
  const people = useEmployeeOptions(isAdmin);
  const cal = useAsync(() => api<Row>('/leave/calendar' + qs({ month, employeeId })), [month, employeeId]);
  const d = cal.data;
  const scope = role === 'employee' ? 'Your leave' : role === 'manager' ? 'Your team’s leave' : 'All employees';
  const lead = d ? ((d.firstWeekday - (d.weekStartDay ?? 1) + 7) % 7) : 0;
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const heads = d ? names.map((_, i) => names[(i + (d.weekStartDay ?? 1)) % 7]) : [];
  const own = role === 'employee';
  const chip = (l: Row) => `${own ? '' : `${l.employee.name.split(' ')[0]} · `}${l.leaveType.code}${l.halfDay ? ' ½' : ''}`;
  return (
    <div className="space-y-4">
      <PageHeader title="Leave Calendar" subtitle={`${scope}${d ? ` · holidays and weekly offs of ${d.calendarOf}` : ''}`}
        actions={isAdmin ? <select aria-label="Employee" className={inputCls} style={{ width: 'auto' }} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">All employees</option>{people.data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select> : undefined} />
      <section className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3">
          <button className={btnGhost} onClick={() => setMonth(monthShift(month, -1))} aria-label="Previous month"><ChevronLeft className="w-4 h-4" /></button>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{MONTHS[+month.slice(5) - 1]} {month.slice(0, 4)}</h2>
          <button className={btnGhost} onClick={() => setMonth(monthShift(month, 1))} aria-label="Next month"><ChevronRight className="w-4 h-4" /></button>
        </div>
        {cal.error ? <ErrorState error={cal.error} onRetry={cal.reload} /> : !d ? <Spinner /> : (
          <>
            <div className="grid grid-cols-7 gap-1 text-xs text-slate-500 text-center mb-1">{heads.map((h) => <div key={h}>{h}</div>)}</div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: lead }).map((_, i) => <div key={`b${i}`} />)}
              {d.days.map((x: Row) => {
                const leaves = d.leaves.filter((l: Row) => l.dates.includes(x.date));
                return (
                  <div key={x.date} className={`min-h-20 rounded-lg border p-1.5 text-xs ${x.holiday ? 'bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-900' : x.weeklyOff ? 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'}`}>
                    <div className="font-medium text-slate-700 dark:text-slate-300">{+x.date.slice(8)}</div>
                    {x.holiday && <div className="text-purple-700 dark:text-purple-300 truncate" title={x.holiday}>{x.holiday}</div>}
                    {x.weeklyOff && !x.holiday && <div className="text-slate-400">Weekly off</div>}
                    <div className="mt-0.5 space-y-0.5">{leaves.slice(0, 3).map((l: Row) => (
                      <div key={l.id} title={`${l.employee.name} — ${l.leaveType.name} (${l.status})`}
                        className={`truncate rounded px-1 ${l.status === 'approved' ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300' : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-dashed border-amber-400'}`}>{chip(l)}</div>))}
                      {leaves.length > 3 && <div className="text-slate-500">+{leaves.length - 3} more</div>}</div>
                  </div>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-4 mt-4 text-xs text-slate-600 dark:text-slate-400" aria-label="Legend">
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-emerald-200 dark:bg-emerald-900" />Approved</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-amber-200 dark:bg-amber-900 border border-dashed border-amber-500" />Pending</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-purple-200 dark:bg-purple-900" />Holiday</span>
              <span className="flex items-center gap-1.5"><i className="w-3 h-3 rounded bg-slate-200 dark:bg-slate-700" />Weekly off</span>
              <span className="text-slate-400">{me?.user.name}</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
};

// ======================================================================
// Leave → Leave Balance (and the transaction history behind it)
// ======================================================================
const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ''));
export const LeaveBalancePage: React.FC = () => {
  const { me, isAdmin } = useAuth();
  const [employeeId, setEmployeeId] = useState('');
  const [year, setYear] = useState(new Date().getFullYear());
  const [typeId, setTypeId] = useState('');
  const [page, setPage] = useState(1);
  const people = useEmployeeOptions(isAdmin);
  const bal = useAsync(() => api<Row>('/leave/balances' + qs({ employeeId, year })), [employeeId, year]);
  const tx = useAsync(() => api<Row>('/leave/transactions' + qs({ employeeId, year, leaveTypeId: typeId, page })), [employeeId, year, typeId, page, bal.data]);
  const whose = employeeId ? bal.data?.employee.name : me?.user.name;
  return (
    <div className="space-y-4">
      <PageHeader title="Leave Balance" subtitle={whose ? `${whose} · ${year}` : undefined}
        actions={<>
          {isAdmin && <select aria-label="Employee" className={inputCls} style={{ width: 'auto' }} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setTypeId(''); setPage(1); }}><option value="">Myself</option>{people.data?.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}
          <select aria-label="Leave year" className={inputCls} style={{ width: 'auto' }} value={year} onChange={(e) => { setYear(+e.target.value); setPage(1); }}>{Array.from({ length: 6 }, (_, i) => new Date().getFullYear() + 1 - i).map((y) => <option key={y} value={y}>{y}</option>)}</select>
        </>} />
      <section className={`${card} overflow-hidden`}>
        {bal.error ? <ErrorState error={bal.error} onRetry={bal.reload} /> : bal.loading && !bal.data ? <Spinner /> : !bal.data!.items.length ? <EmptyState title="No leave balances" hint="Balances appear once leave is accrued or granted." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Leave Type', 'Entitlement', 'Opening', 'Accrued', 'Adjusted', 'Carried Fwd', 'Used', 'Pending', 'Available']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{bal.data!.items.map((b: Row) => (
              <tr key={b.leaveType.id} onClick={() => { setTypeId(typeId === b.leaveType.id ? '' : b.leaveType.id); setPage(1); }} className={`cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 ${typeId === b.leaveType.id ? 'bg-indigo-50/60 dark:bg-indigo-500/10' : ''}`}>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white whitespace-nowrap">{b.leaveType.name} <span className="text-xs text-slate-400 font-mono">{b.leaveType.code}</span></td>
                <td className="px-4 py-2.5">{num(b.entitlement)}</td><td className="px-4 py-2.5">{num(b.opening)}</td><td className="px-4 py-2.5">{num(b.accrued)}</td><td className="px-4 py-2.5">{num(b.adjusted)}</td>
                <td className="px-4 py-2.5">{num(b.carriedForward)}</td><td className="px-4 py-2.5">{num(b.used)}</td><td className="px-4 py-2.5">{num(b.pending)}</td>
                <td className={`px-4 py-2.5 font-semibold ${b.available < 0 ? 'text-rose-600' : 'text-emerald-700 dark:text-emerald-400'}`}>{num(b.available)}</td>
              </tr>))}</tbody></table></div>
        )}
        <p className="px-4 py-2 text-xs text-slate-500 border-t border-slate-100 dark:border-slate-800">Available = Opening + Accrued + Adjusted + Carried Forward − Used − Pending (less anything encashed or lapsed). Select a row to filter the history below.</p>
      </section>
      <section className={`${card} overflow-hidden`}>
        <h2 className="px-4 pt-4 text-sm font-semibold text-slate-900 dark:text-white">Transactions</h2>
        {tx.error ? <ErrorState error={tx.error} onRetry={tx.reload} /> : tx.loading && !tx.data ? <Spinner /> : !tx.data!.items.length ? <EmptyState title="No transactions" /> : (
          <>
            <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Date', 'Leave', 'Type', 'Amount', 'Balance', 'Reason', 'Created By']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{tx.data!.items.map((t: Row) => (
                <tr key={t.id}><td className="px-4 py-2.5 whitespace-nowrap">{fmtYmd(t.date)}</td><td className="px-4 py-2.5 font-mono text-xs">{t.leaveType.code}</td><td className="px-4 py-2.5">{t.typeLabel}</td>
                  <td className={`px-4 py-2.5 font-medium ${t.amount < 0 ? 'text-rose-600' : t.amount > 0 ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>{t.amount > 0 ? '+' : ''}{num(t.amount)}</td>
                  <td className="px-4 py-2.5">{t.balance === undefined ? '—' : num(t.balance)}</td><td className="px-4 py-2.5 max-w-sm truncate" title={t.reason}>{t.reason || '—'}</td><td className="px-4 py-2.5 text-slate-500">{t.createdBy || 'System'}</td></tr>))}</tbody></table></div>
            <Pagination page={tx.data!.page} pages={tx.data!.pages} total={tx.data!.total} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
};

