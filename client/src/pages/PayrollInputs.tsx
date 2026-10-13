// Super Admin → Payroll → Payroll Inputs: bulk import (upload, validate, preview, confirm), manual inputs, controlled adjustments, corrections and reversals, history.
// The server decides every rule (component treatment, cut-offs, finalized payroll, duplicates, rights); these screens only show it and send the Super Admin's requests.
import React, { useState } from 'react';
import { Download, Pencil, Plus, Trash2, Undo2, Upload } from 'lucide-react';
import { api, ApiError, download, fmtDate, fmtDateTime, qs, readFile } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';
import { Tabs, failMsg } from './Rules';
import { Row } from './Shifts';
import { Badge, money, ReasonModal, td } from './Payroll';

const tbody = 'divide-y divide-slate-100 dark:divide-slate-800';
const TONE: Record<string, string> = { ok: 'calculated', error: 'failed', duplicate: 'under_review' };
const STATUS_LABEL: Record<string, string> = { ok: 'Valid', error: 'Invalid', duplicate: 'Duplicate' };
const ORIGIN: Record<string, string> = { manual: 'Manual', import: 'Import', adjustment: 'Adjustment', reversal: 'Reversal' };
const useMeta = () => useAsync<Row>(() => api('/payroll-inputs/meta'), []);
const Stat: React.FC<{ label: string; value: number; tone?: string }> = ({ label, value, tone = 'text-slate-900 dark:text-white' }) => <div className={`${card} p-4`}><div className={`text-2xl font-semibold ${tone}`}>{value}</div><div className="text-xs text-slate-500">{label}</div></div>;
const save = (name: string, path: string) => download(path, name);

// ---------------------------------------------------------------- bulk import
const RowsTable: React.FC<{ rows: Row[] }> = ({ rows }) => (
  <div className="overflow-x-auto max-h-96 overflow-y-auto"><table className="w-full text-sm"><Th cols={['Row', 'Employee', 'Month', 'Component', 'Type', 'Amount', 'Effective', 'Result']} /><tbody className={tbody}>
    {rows.map((r) => (
      <tr key={r.row} className="align-top"><td className={`${td} font-mono text-xs`}>{r.row}</td><td className={td}>{r.employeeId}{r.employeeName && <span className="block text-xs text-slate-500">{r.employeeName}</span>}</td><td className={td}>{r.payrollMonth}</td>
        <td className={td}>{r.componentCode}{r.treatment && <span className="block text-xs text-slate-500 capitalize">{r.treatment}</span>}</td><td className={td}>{r.inputType}</td><td className={`${td} text-right tabular-nums`}>{typeof r.amount === 'number' ? money(r.amount) : r.amount}</td><td className={td}>{r.effectiveDate}</td>
        <td className={td}><Badge s={TONE[r.status]} label={STATUS_LABEL[r.status]} />{[...(r.messages || [])].map((m: string) => <p key={m} className="text-xs text-rose-600 dark:text-rose-400 mt-1">{m}</p>)}{(r.warnings || []).map((m: string) => <p key={m} className="text-xs text-amber-600 mt-1">{m}</p>)}</td></tr>))}
  </tbody></table></div>
);
const BulkImport: React.FC = () => {
  const toast = useToast();
  const [file, setFile] = useState<{ name: string; data: string } | null>(null), [batch, setBatch] = useState<Row | null>(null), [skip, setSkip] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [show, setShow] = useState('');
  const past = useAsync<Row>(() => api('/payroll-inputs/imports?limit=10'), [batch?.status]);
  const fail = (e: unknown) => setError(e instanceof ApiError ? e.fields?.file || e.message : 'Something went wrong');
  const pick = async (f?: File) => { setBatch(null); setError(''); setSkip(false); setFile(null); if (f) try { setFile(await readFile(f)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not read the file'); } };
  const check = async () => { setBusy(true); setError(''); try { setBatch(await api('/payroll-inputs/imports/validate', 'POST', { file })); } catch (e) { setBatch(null); fail(e); } finally { setBusy(false); } };
  const confirm = async () => {
    setBusy(true); setError('');
    try { const b = await api<Row>(`/payroll-inputs/imports/${batch!.id}/confirm`, 'POST', { skipInvalid: skip }); setBatch(b); toast(`${b.summary.imported} input${b.summary.imported === 1 ? '' : 's'} imported`); }
    catch (e) { fail(e); try { setBatch(await api(`/payroll-inputs/imports/${batch!.id}`)); } catch { /* keep the preview that is shown */ } } finally { setBusy(false); }
  };
  const discard = async () => { try { await api(`/payroll-inputs/imports/${batch!.id}/discard`, 'POST', {}); setBatch(null); setFile(null); } catch (e) { fail(e); } };
  const s = batch?.summary, done = batch?.status === 'confirmed', problems = s ? s.errors + s.duplicates : 0;
  const rows = (batch?.rows || []).filter((r: Row) => !show || r.status === show);
  return (
    <div className="space-y-4">
      <section className={`${card} p-5 space-y-3`}>
        <p className="text-sm text-slate-600 dark:text-slate-300">Upload the template as Excel or CSV. The file is checked first against the employees, payroll periods, component master and cut-offs; nothing reaches payroll until you confirm. Whether a component is an earning or a deduction comes from the component master, never from the file.</p>
        <div className="flex flex-wrap items-center gap-2">
          <button className={btnGhost} onClick={() => save('payroll-input-template.xlsx', '/payroll-inputs/template?format=xlsx').catch(fail)}><Download className="w-4 h-4" />Excel template</button>
          <button className={btnGhost} onClick={() => save('payroll-input-template.csv', '/payroll-inputs/template?format=csv').catch(fail)}><Download className="w-4 h-4" />CSV template</button>
          <input type="file" aria-label="Payroll input file" accept=".csv,.xlsx" className={`${inputCls} max-w-xs`} onChange={(e) => pick(e.target.files?.[0])} />
          <button className={btnPrimary} disabled={!file || busy} onClick={check}><Upload className="w-4 h-4" />{busy && !batch ? 'Checking…' : 'Check file'}</button>
        </div>
        {error && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{error}</p>}
      </section>
      {batch && s && (<>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3"><Stat label="Rows in file" value={s.total} /><Stat label={done ? 'Imported' : 'Valid'} value={done ? s.imported : s.valid} tone="text-emerald-600" /><Stat label="Invalid" value={s.errors} tone={s.errors ? 'text-rose-600' : 'text-slate-400'} /><Stat label="Duplicates" value={s.duplicates} tone={s.duplicates ? 'text-amber-600' : 'text-slate-400'} /></div>
        {!!batch.ignoredColumns?.length && <p className="text-xs text-slate-500">Ignored columns: {batch.ignoredColumns.join(', ')}</p>}
        <section className={`${card} overflow-hidden`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2"><h2 className="text-sm font-semibold">{done ? 'Imported batch' : 'Preview'} · {batch.fileName}</h2><FilterSelect label="All rows" value={show} onChange={setShow} options={[{ value: 'ok', label: 'Valid' }, { value: 'error', label: 'Invalid' }, { value: 'duplicate', label: 'Duplicates' }]} /></div>
            {problems > 0 && <div className="flex gap-2"><button className={btnGhost} onClick={() => save('payroll-input-errors.xlsx', `/payroll-inputs/imports/${batch.id}/errors`).catch(fail)}><Download className="w-4 h-4" />Error report (Excel)</button><button className={btnGhost} onClick={() => save('payroll-input-errors.csv', `/payroll-inputs/imports/${batch.id}/errors?format=csv`).catch(fail)}>CSV</button></div>}
          </div>
          <RowsTable rows={rows} />
        </section>
        {!done && <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
          {problems > 0 && s.valid > 0 ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />Skip the {problems} invalid / duplicate row{problems === 1 ? '' : 's'} and import the {s.valid} valid one{s.valid === 1 ? '' : 's'}</label>
            : <span className="text-sm text-slate-600 dark:text-slate-300">{s.valid ? `All ${s.valid} rows are valid.` : 'Nothing can be imported from this file. Fix the rows (the error report lists them) and check the file again.'}</span>}
          <div className="flex gap-2"><button className={btnGhost} onClick={discard}>Discard</button><button className={btnPrimary} disabled={busy || !s.valid || (problems > 0 && !skip)} onClick={confirm}>{busy ? 'Importing…' : `Confirm and import ${s.valid}`}</button></div>
        </div>}
      </>)}
      <section className="space-y-2"><h2 className="text-sm font-semibold">Recent import batches</h2><div className={`${card} overflow-hidden`}>
        {past.error ? <ErrorState error={past.error} /> : past.loading && !past.data ? <Spinner /> : !past.data?.items.length ? <EmptyState title="No imports yet" /> : <table className="w-full text-sm"><Th cols={['File', 'Status', 'Rows', 'Imported', 'By', 'When']} /><tbody className={tbody}>{past.data.items.map((b: Row) => (
          <tr key={b.id}><td className={td}>{b.fileName}</td><td className={`${td} capitalize`}>{b.status}</td><td className={`${td} tabular-nums`}>{b.summary?.total}</td><td className={`${td} tabular-nums`}>{b.summary?.imported ?? '—'}</td><td className={td}>{b.createdByName}</td><td className={td}>{fmtDateTime(b.createdAt)}</td></tr>))}</tbody></table>}</div></section>
    </div>
  );
};

// ---------------------------------------------------------------- inputs
const EntryForm: React.FC<{ meta: Row; initial?: Row; adjustment?: boolean; onClose: () => void; onSaved: () => void }> = ({ meta, initial, adjustment, onClose, onSaved }) => {
  const toast = useToast(), editing = !!initial;
  const [f, setF] = useState<Row>({ employeeId: initial?.employeeId || '', payrollMonth: initial?.payrollMonth || '', componentCode: initial?.componentCode || '', inputType: initial?.typeLabel || 'Bonus', adjustmentType: initial?.adjustmentType || 'addition', amount: initial?.amount ?? '', effectiveDate: initial?.effectiveDate || '', remarks: initial?.remarks || '', referenceId: initial?.referenceId || '', reason: '', correctsMonth: initial?.correctsMonth || '', newReason: initial?.reason || '' });
  const [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => { setF({ ...f, [k]: e.target.value }); setErrors({ ...errors, [k]: '' }); };
  const open = (meta.periods as Row[]).filter((p) => p.open), closed = (meta.periods as Row[]).filter((p) => p.closed);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      if (adjustment && !editing) await api('/payroll-inputs/adjustments', 'POST', { employeeId: f.employeeId, payrollMonth: f.payrollMonth, componentCode: f.componentCode, adjustmentType: f.adjustmentType, amount: f.amount, effectiveDate: f.effectiveDate, reason: f.reason, remarks: f.remarks, referenceId: f.referenceId, correctsMonth: f.correctsMonth || undefined });
      else if (adjustment) await api(`/payroll-inputs/adjustments/${initial!.id}`, 'PUT', { amount: f.amount, effectiveDate: f.effectiveDate, referenceId: f.referenceId, remarks: f.remarks, reason: f.reason });
      else if (editing) await api(`/payroll-inputs/inputs/${initial!.id}`, 'PUT', { componentCode: f.componentCode, amount: f.amount, effectiveDate: f.effectiveDate, remarks: f.remarks, referenceId: f.referenceId, reason: f.reason });
      else await api('/payroll-inputs/inputs', 'POST', { employeeId: f.employeeId, payrollMonth: f.payrollMonth, componentCode: f.componentCode, inputType: f.inputType, amount: f.amount, effectiveDate: f.effectiveDate, remarks: f.remarks, referenceId: f.referenceId });
      toast(editing ? 'Change saved' : adjustment ? 'Adjustment created' : 'Input added'); onSaved(); onClose();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields._ ? { _: x.fields._ } : x.fields); else setErrors({ _: failMsg(x) }); } finally { setBusy(false); }
  };
  const comps = (meta.components as Row[]);
  return (
    <Modal title={`${editing ? 'Correct' : 'New'} ${adjustment ? 'adjustment' : 'payroll input'}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {!editing && <div className="grid grid-cols-2 gap-3">
          <Field label="Employee ID" required error={errors.employeeId}><input className={inputCls} value={f.employeeId} onChange={set('employeeId')} autoFocus /></Field>
          <Field label="Payroll month" required error={errors.payrollMonth}><select className={inputCls} value={f.payrollMonth} onChange={set('payrollMonth')}><option value="">Choose…</option>{open.map((p) => <option key={p.month}>{p.month}</option>)}</select></Field>
          {adjustment ? <Field label="Adjustment type" required error={errors.adjustmentType}><select className={inputCls} value={f.adjustmentType} onChange={set('adjustmentType')}><option value="addition">Addition (pays the employee)</option><option value="deduction">Deduction (recovers from the employee)</option></select></Field>
            : <Field label="Input type" required error={errors.inputType}><select className={inputCls} value={f.inputType} onChange={set('inputType')}>{(meta.manualTypes as Row[]).map((t) => <option key={t.value}>{t.label}</option>)}</select></Field>}
          <Field label="Component" required={adjustment || undefined} error={errors.componentCode}><select className={inputCls} value={f.componentCode} onChange={set('componentCode')}><option value="">{adjustment ? 'Choose…' : 'None'}</option>{comps.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name} ({c.treatment})</option>)}</select></Field>
        </div>}
        {editing && !adjustment && <Field label="Component" error={errors.componentCode}><select className={inputCls} value={f.componentCode} onChange={set('componentCode')}><option value="">None</option>{comps.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" required error={errors.amount}><input className={inputCls} inputMode="decimal" value={f.amount} onChange={set('amount')} /></Field>
          <Field label="Effective date" required error={errors.effectiveDate}><input type="date" className={inputCls} value={f.effectiveDate} onChange={set('effectiveDate')} /></Field>
        </div>
        {adjustment && !editing && <Field label="Corrects finalized payroll (optional)" error={errors.correctsMonth} hint="Links the adjustment to the finalized month it corrects. That payroll itself is never changed."><select className={inputCls} value={f.correctsMonth} onChange={set('correctsMonth')}><option value="">None</option>{closed.map((p) => <option key={p.month}>{p.month}</option>)}</select></Field>}
        {adjustment && !editing && <Field label="Reason" required error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={set('reason')} /></Field>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Remarks" required={!adjustment} error={errors.remarks}><input className={inputCls} maxLength={300} value={f.remarks} onChange={set('remarks')} /></Field>
          <Field label="Reference ID" error={errors.referenceId}><input className={inputCls} maxLength={60} value={f.referenceId} onChange={set('referenceId')} /></Field>
        </div>
        {editing && <Field label="Reason for this change" required error={errors.reason} hint="The previous value is kept in the history."><input className={inputCls} maxLength={300} value={f.reason} onChange={set('reason')} /></Field>}
        {errors._ && <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">{errors._}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{editing ? 'Save change' : adjustment ? 'Create adjustment' : 'Add input'}</button></div>
      </form>
    </Modal>
  );
};
// Reverse: an open period's entry is cancelled in place; a finalized period's entry needs the open period that takes the opposite entry.
const ReverseModal: React.FC<{ meta: Row; item: Row; adjustment?: boolean; onClose: () => void; onDone: () => void }> = ({ meta, item, adjustment, onClose, onDone }) => {
  const toast = useToast(), month = item.payrollMonth, closed = !!(meta.periods as Row[]).find((p) => p.month === month)?.closed;
  const [reason, setReason] = useState(''), [target, setTarget] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { const r = await api<Row>(`/payroll-inputs/${adjustment ? 'adjustments' : 'inputs'}/${item.id}/reverse`, 'POST', { reason, targetMonth: closed ? target : undefined }); toast(`Reversed in the ${r.appliedIn} payroll`); onDone(); onClose(); }
    catch (x) { setErr(x instanceof ApiError ? Object.values(x.fields || {})[0] || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Reverse ${adjustment ? 'adjustment' : 'input'}`} size="sm" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <p className="text-sm text-slate-600 dark:text-slate-300">{closed ? `The ${month} payroll is finalized and is not changed. An opposite entry is added to the open payroll you choose.` : 'The entry stays in the records, marked as reversed, and is no longer paid.'}</p>
        {closed && <Field label="Apply in payroll month" required><select className={inputCls} value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Choose…</option>{(meta.periods as Row[]).filter((p) => p.open && p.month > month).map((p) => <option key={p.month}>{p.month}</option>)}</select></Field>}
        <Field label="Reason" required error={err}><textarea className={inputCls} rows={3} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} autoFocus /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Reverse</button></div>
      </form>
    </Modal>
  );
};
const Inputs: React.FC<{ meta: Row }> = ({ meta }) => {
  const toast = useToast();
  const [f, setF] = useState({ month: '', type: '', origin: '', status: '', employee: '' }), [page, setPage] = useState(1), emp = useDebounced(f.employee);
  const [modal, setModal] = useState<{ kind: 'add' | 'edit' | 'remove' | 'reverse'; item?: Row } | null>(null);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll-inputs/inputs${qs({ ...f, employee: emp, page })}`), [f.month, f.type, f.origin, f.status, emp, page]);
  const up = (k: string) => (v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={f.employee} onChange={up('employee')} label="Search by employee ID" />
        <FilterSelect label="All months" value={f.month} onChange={up('month')} options={(meta.periods as Row[]).map((p) => ({ value: p.month, label: p.month }))} />
        <FilterSelect label="All types" value={f.type} onChange={up('type')} options={meta.manualTypes as { value: string; label: string }[]} />
        <FilterSelect label="All sources" value={f.origin} onChange={up('origin')} options={Object.entries(ORIGIN).map(([value, label]) => ({ value, label }))} />
        <FilterSelect label="Active" value={f.status} onChange={up('status')} options={[{ value: 'removed', label: 'Removed' }, { value: 'all', label: 'All' }]} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => setModal({ kind: 'add' })}><Plus className="w-4 h-4" />Add input</button>
      </div>
      <div className={`${card} overflow-hidden`}>{error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll inputs" hint="Import a file or add one." /> : (<>
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Month', 'Type', 'Component', 'Amount', 'Effective', 'Source', 'Remarks', '']} /><tbody className={tbody}>{data.items.map((i: Row) => (
          <tr key={i.id} className={`align-top ${i.voided ? 'opacity-60' : ''}`}><td className={td}>{i.employeeId}<span className="block text-xs text-slate-500">{i.employeeName}</span></td><td className={td}>{i.payrollMonth}<span className="block text-xs text-slate-500 capitalize">{i.periodStatus?.replace('_', ' ')}</span></td><td className={td}>{i.typeLabel}</td><td className={td}>{i.componentCode || '—'}</td>
            <td className={`${td} text-right tabular-nums`}>{money(i.amount)}</td><td className={td}>{i.effectiveDate ? fmtDate(i.effectiveDate) : '—'}</td><td className={td}>{ORIGIN[i.origin]}{i.reversedBy && <span className="block text-xs text-amber-600">Reversed</span>}{i.voided && <span className="block text-xs text-slate-500">Removed</span>}</td>
            <td className={`${td} max-w-xs text-xs text-slate-500`}>{i.remarks}{i.referenceId && <span className="block">Ref {i.referenceId}</span>}</td>
            <td className={td}>{!i.voided && !i.reversedBy && i.origin !== 'adjustment' && i.origin !== 'reversal' && <div className="flex justify-end">{i.editable && <IconBtn label="Correct" onClick={() => setModal({ kind: 'edit', item: i })}><Pencil className="w-4 h-4" /></IconBtn>}{i.editable && <IconBtn label="Remove" danger onClick={() => setModal({ kind: 'remove', item: i })}><Trash2 className="w-4 h-4" /></IconBtn>}<IconBtn label="Reverse" onClick={() => setModal({ kind: 'reverse', item: i })}><Undo2 className="w-4 h-4" /></IconBtn></div>}</td></tr>))}</tbody></table></div>
        <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></>)}</div>
      {modal?.kind === 'add' && <EntryForm meta={meta} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'edit' && <EntryForm meta={meta} initial={modal.item} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'remove' && <ReasonModal title="Remove payroll input" label="Reason" confirm="Remove" required danger onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/payroll-inputs/inputs/${modal.item!.id}`, 'DELETE', { reason }); toast('Input removed'); reload(); }} />}
      {modal?.kind === 'reverse' && <ReverseModal meta={meta} item={modal.item!} onClose={() => setModal(null)} onDone={reload} />}
    </div>
  );
};

// ---------------------------------------------------------------- adjustments
const Adjustments: React.FC<{ meta: Row }> = ({ meta }) => {
  const [f, setF] = useState({ month: '', status: '', employee: '' }), [page, setPage] = useState(1), emp = useDebounced(f.employee);
  const [modal, setModal] = useState<{ kind: 'add' | 'edit' | 'reverse'; item?: Row } | null>(null);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll-inputs/adjustments${qs({ ...f, employee: emp, page })}`), [f.month, f.status, emp, page]);
  const up = (k: string) => (v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox value={f.employee} onChange={up('employee')} label="Search by employee ID" />
        <FilterSelect label="All months" value={f.month} onChange={up('month')} options={(meta.periods as Row[]).map((p) => ({ value: p.month, label: p.month }))} />
        <FilterSelect label="All statuses" value={f.status} onChange={up('status')} options={[{ value: 'active', label: 'Active' }, { value: 'reversed', label: 'Reversed' }]} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => setModal({ kind: 'add' })}><Plus className="w-4 h-4" />New adjustment</button>
      </div>
      <div className={`${card} overflow-hidden`}>{error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No adjustments" hint="An adjustment corrects pay in an open payroll period, and can link to the finalized month it corrects." /> : (<>
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Applied in', 'Corrects', 'Component', 'Type', 'Amount', 'Reason', 'Status', '']} /><tbody className={tbody}>{data.items.map((a: Row) => (
          <tr key={a.id} className="align-top"><td className={td}>{a.employeeId}</td><td className={td}>{a.payrollMonth}</td><td className={td}>{a.correctsMonth || '—'}</td><td className={td}>{a.componentCode}</td><td className={`${td} capitalize`}>{a.adjustmentType}</td><td className={`${td} text-right tabular-nums`}>{money(a.amount)}</td>
            <td className={`${td} max-w-xs text-xs text-slate-500`}>{a.reason}{a.referenceId && <span className="block">Ref {a.referenceId}</span>}{a.reverseReason && <span className="block">Reversed: {a.reverseReason}</span>}</td><td className={`${td} capitalize`}>{a.status}</td>
            <td className={td}>{a.status === 'active' && <div className="flex justify-end"><IconBtn label="Correct" onClick={() => setModal({ kind: 'edit', item: a })}><Pencil className="w-4 h-4" /></IconBtn><IconBtn label="Reverse" onClick={() => setModal({ kind: 'reverse', item: a })}><Undo2 className="w-4 h-4" /></IconBtn></div>}</td></tr>))}</tbody></table></div>
        <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></>)}</div>
      {modal?.kind === 'add' && <EntryForm meta={meta} adjustment onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'edit' && <EntryForm meta={meta} adjustment initial={modal.item} onClose={() => setModal(null)} onSaved={reload} />}
      {modal?.kind === 'reverse' && <ReverseModal meta={meta} adjustment item={modal.item!} onClose={() => setModal(null)} onDone={reload} />}
    </div>
  );
};

// ---------------------------------------------------------------- history
const val = (v?: Row) => (v ? Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== '').map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(' · ') : '—');
const History: React.FC<{ meta: Row }> = ({ meta }) => {
  const [f, setF] = useState({ month: '', employee: '' }), [page, setPage] = useState(1), emp = useDebounced(f.employee);
  const { data, error, loading } = useAsync<Row>(() => api(`/payroll-inputs/history${qs({ ...f, employee: emp, page })}`), [f.month, emp, page]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><SearchBox value={f.employee} onChange={(v) => { setF({ ...f, employee: v }); setPage(1); }} label="Search by employee ID" /><FilterSelect label="All months" value={f.month} onChange={(v) => { setF({ ...f, month: v }); setPage(1); }} options={(meta.periods as Row[]).map((p) => ({ value: p.month, label: p.month }))} /></div>
      <div className={`${card} overflow-hidden`}>{error ? <ErrorState error={error} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No history yet" /> : (<>
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['When', 'By', 'Action', 'Employee', 'Month', 'Original value', 'Revised value', 'Reason']} /><tbody className={tbody}>{data.items.map((h: Row) => (
          <tr key={h.id} className="align-top"><td className={`${td} whitespace-nowrap`}>{fmtDateTime(h.at)}</td><td className={td}>{h.byName}</td><td className={`${td} capitalize`}>{h.action.replace('_', ' ')}<span className="block text-xs text-slate-500 capitalize">{h.source}</span></td><td className={td}>{h.employeeId}</td><td className={td}>{h.payrollMonth}</td>
            <td className={`${td} text-xs text-slate-500 max-w-xs`}>{val(h.original)}</td><td className={`${td} text-xs text-slate-500 max-w-xs`}>{val(h.revised)}</td><td className={`${td} text-xs max-w-xs`}>{h.reason}</td></tr>))}</tbody></table></div>
        <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} /></>)}</div>
    </div>
  );
};

export const PayrollInputsPage: React.FC = () => {
  const [tab, setTab] = useState('Bulk import'), meta = useMeta();
  return (
    <div className="space-y-5">
      <PageHeader title="Payroll Inputs & Adjustments" subtitle="Bulk and manual payroll inputs, controlled adjustments, corrections and reversals. Confirmed inputs feed the payroll calculation; finalized payroll is never changed." />
      <Tabs tabs={['Bulk import', 'Inputs', 'Adjustments', 'History']} value={tab} onChange={setTab} />
      {meta.error ? <ErrorState error={meta.error} onRetry={meta.reload} /> : !meta.data ? <Spinner /> : tab === 'Bulk import' ? <BulkImport /> : tab === 'Inputs' ? <Inputs meta={meta.data} /> : tab === 'Adjustments' ? <Adjustments meta={meta.data} /> : <History meta={meta.data} />}
    </div>
  );
};
