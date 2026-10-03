import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, qs } from '../api';
import { btnDanger, btnGhost, btnPrimary, card, ErrorState, Field, inputCls, PageHeader, Spinner, useAsync, useConfirm, useToast } from '../components/ui';

type Row = Record<string, any>;

export const DayRecordsPage: React.FC = () => {
  const toast = useToast();
  const confirm = useConfirm();
  const people = useAsync(() => api<{ id: string; label: string }[]>('/employees/options'), []);
  const leaveTypes = useAsync(() => api<Row[]>('/leave-types?status=active'), []);
  const codes = useAsync(() => api<Row[]>('/attendance/codes?status=active'), []);
  const [employeeId, setEmployee] = useState('');
  const [date, setDate] = useState('');
  const [add, setAdd] = useState({ leaveTypeId: '', codeId: '' });
  const day = useAsync(() => (employeeId && date ? api<Row>('/day-records' + qs({ employeeId, date })) : Promise.resolve(null)), [employeeId, date]);
  const fail = (x: unknown) => toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error');

  const remove = async (kind: 'leave' | 'attendance') => {
    const who = people.data?.find((p) => p.id === employeeId)?.label;
    if (!(await confirm({ title: `Delete ${kind} record`, message: `Delete the ${kind} record for ${who} on ${fmtDate(date)}? This cannot be undone. The deletion is recorded in the audit log.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/day-records/${kind}${qs({ employeeId, date })}`, 'DELETE'); toast(`${kind === 'leave' ? 'Leave' : 'Attendance'} record deleted`); day.reload(); } catch (x) { fail(x); }
  };
  const create = async (kind: 'leave' | 'attendance', field: 'leaveTypeId' | 'codeId') => {
    try { await api(`/day-records/${kind}`, 'POST', { employeeId, date, [field]: add[field] }); toast('Record added'); setAdd({ ...add, [field]: '' }); day.reload(); } catch (x) { fail(x); }
  };

  const section = (title: string, kind: 'leave' | 'attendance', field: 'leaveTypeId' | 'codeId', current: string | undefined, opts: { value: string; label: string }[]) => (
    <section className={`${card} p-5`}>
      <h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">{title}</h2>
      {current ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-slate-700 dark:text-slate-200">{current}</span>
          <button className={btnDanger} onClick={() => remove(kind)}><Trash2 className="w-4 h-4" />Delete for this day</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-500 dark:text-slate-400">No record for this day.</span>
          <select aria-label={`${title} to add`} className={inputCls} style={{ width: 'auto' }} value={add[field]} onChange={(e) => setAdd({ ...add, [field]: e.target.value })}><option value="">Add…</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
          <button className={btnGhost} disabled={!add[field]} onClick={() => create(kind, field)}>Add</button>
        </div>
      )}
    </section>
  );

  return (
    <div className="space-y-4 max-w-3xl">
      <PageHeader title="Day Records" subtitle="Delete the leave or attendance record of one employee for a particular day. Super Admin only." />
      <div className={`${card} p-5 grid sm:grid-cols-2 gap-4`}>
        <Field label="Employee"><select className={inputCls} value={employeeId} onChange={(e) => setEmployee(e.target.value)}><option value="">Select…</option>{(people.data || []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field label="Date"><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {!employeeId || !date ? null : day.loading && !day.data ? <Spinner /> : day.error ? <ErrorState error={day.error} onRetry={day.reload} /> : day.data && <>
        {section('Leave', 'leave', 'leaveTypeId', day.data.leave?.type, (leaveTypes.data || []).map((l) => ({ value: l.id, label: l.name })))}
        {section('Attendance', 'attendance', 'codeId', day.data.attendance && `${day.data.attendance.code} – ${day.data.attendance.name}`, (codes.data || []).map((c) => ({ value: c.id, label: `${c.code} – ${c.name}` })))}
      </>}
    </div>
  );
};
