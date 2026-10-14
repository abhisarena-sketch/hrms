// Super Admin → Payroll → Payroll Control: the control dashboard, reconciliation workflow, exception management, period comparison and reports.
// The server decides every rule (rights, workflow, checks, finalization); these screens only show it and send the Super Admin's requests.
// Approving, finalizing and reopening use the existing payroll routes, which consult the reconciliation before they act.
import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, History, ListChecks, Lock, Play, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { api, ApiError, download, fmtDate, fmtDateTime, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';
import { Tabs, failMsg } from './Rules';
import { Row } from './Shifts';
import { Badge, money, ReasonModal, Stat, td } from './Payroll';

const tbody = 'divide-y divide-slate-100 dark:divide-slate-800';
const STAGES = ['Calculated', 'Reconciliation Pending', 'Exceptions Review', 'Reconciled', 'Approved', 'Finalized'];
const SEV: Record<string, string> = { critical: 'bg-rose-100 text-rose-800', error: 'bg-rose-50 text-rose-700', warning: 'bg-amber-50 text-amber-700', info: 'bg-slate-100 text-slate-600' };
const STATE: Record<string, string> = { open: 'bg-rose-50 text-rose-700', investigating: 'bg-sky-50 text-sky-700', resolved: 'bg-emerald-50 text-emerald-700', dismissed: 'bg-slate-100 text-slate-600', cleared: 'bg-slate-100 text-slate-500' };
const CHECK: Record<string, string> = { passed: 'bg-emerald-50 text-emerald-700', warning: 'bg-amber-50 text-amber-700', failed: 'bg-rose-50 text-rose-700', overridden: 'bg-violet-50 text-violet-700', not_run: 'bg-slate-100 text-slate-500' };
const CHECK_LABEL: Record<string, string> = { passed: 'Passed', warning: 'Warnings', failed: 'Failed', overridden: 'Overridden', not_run: 'Not run' };
const label = (s?: string) => (s || '').replace(/_/g, ' ');
const Chip: React.FC<{ tone?: string; children: React.ReactNode }> = ({ tone = 'bg-slate-100 text-slate-600', children }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap capitalize ${tone}`}>{children}</span>;
const stageTone = (s: string) => (s === 'Finalized' || s === 'Approved' || s === 'Reconciled' ? 'bg-emerald-50 text-emerald-700' : s === 'Exceptions Review' ? 'bg-rose-50 text-rose-700' : s === 'Reconciliation Pending' ? 'bg-amber-50 text-amber-700' : 'bg-brand-50 text-brand-700');
const go = (path: string) => { location.hash = `#/${path}`; };

// ---------------------------------------------------------------- dashboard
export const PayrollControlPage: React.FC<{ id?: string }> = ({ id }) => (id ? <PeriodControl key={id} id={id} /> : <ControlDashboard />);

// Upcoming and missed deadlines from the payroll calendar (Payroll Configuration); the server decides every date and state.
const DEADLINE_TONE: Record<string, string> = { overdue: 'bg-rose-50 text-rose-700', due_soon: 'bg-amber-50 text-amber-700', passed: 'bg-slate-100 text-slate-600', upcoming: 'bg-sky-50 text-sky-700', done: 'bg-emerald-50 text-emerald-700' };
const Deadlines: React.FC = () => {
  const { data, error, reload } = useAsync<Row>(() => api('/payroll/control/deadlines'), []);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const live = (data?.periods || []).filter((p: Row) => p.items.some((i: Row) => i.state !== 'done'));
  if (!live.length) return null;
  return (
    <div className={`${card} p-4 space-y-3`} aria-label="Payroll deadlines">
      <div className="flex items-center gap-2 text-sm font-medium">Payroll deadlines{data.overdue.length > 0 && <Chip tone={DEADLINE_TONE.overdue}>{data.overdue.length} overdue</Chip>}{data.dueSoon.length > 0 && <Chip tone={DEADLINE_TONE.due_soon}>{data.dueSoon.length} due soon</Chip>}</div>
      {live.map((p: Row) => (
        <div key={p.periodId}>
          <p className="text-xs text-slate-500 mb-1">{p.payrollMonth} · {label(p.status)}</p>
          <div className="flex flex-wrap gap-2">{p.items.map((i: Row) => (
            <span key={i.key} className={`text-xs rounded-lg px-2.5 py-1.5 ${DEADLINE_TONE[i.state]}`} title={i.action ? `After this date: ${i.action}` : undefined}>
              <span className="font-medium">{i.label}</span> · {fmtDate(i.date)} · {i.state === 'overdue' ? `${-i.daysLeft}d overdue` : i.state === 'passed' ? 'passed' : i.state === 'done' ? 'done' : i.daysLeft === 0 ? 'today' : `in ${i.daysLeft}d`}</span>))}</div>
        </div>))}
    </div>
  );
};

const ControlDashboard: React.FC = () => {
  const toast = useToast();
  const [fy, setFy] = useState(''), [asking, setAsking] = useState(false);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/control/periods${qs({ financialYear: fy, limit: 50 })}`), [fy]);
  const settings = useAsync<Row>(() => api('/payroll/control/settings'), []);
  const years = [...new Set<string>((data?.items || []).map((p: Row) => p.financialYear))];
  const toggle = async (reason: string) => { await api('/payroll/control/settings', 'PUT', { requireReconciliation: !settings.data?.requireReconciliation, reason }); toast('Setting saved'); settings.reload(); };
  return (
    <div className="space-y-4">
      <PageHeader title="Payroll Control & Reconciliation" subtitle="Open a payroll period to check it against its source records, handle exceptions, compare it with an earlier period and approve it for finalization."
        actions={<><FilterSelect label="All financial years" value={fy} onChange={setFy} options={years.map((y) => ({ value: y, label: y }))} />{settings.data && <button className={btnGhost} onClick={() => setAsking(true)}><ShieldCheck className="w-4 h-4" />{settings.data.requireReconciliation ? 'Reconciliation required' : 'Reconciliation optional'}</button>}</>} />
      <Deadlines />
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No payroll periods" hint="Create and calculate a payroll period first." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Period', 'Payroll status', 'Reconciliation', 'Eligible', 'Processed', 'Pending', 'Exceptions', 'Gross pay', 'Deductions', 'Net pay', 'Employer contributions', 'Employer cost', '']} /><tbody className={tbody}>
            {data.items.map((p: Row) => (
              <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={`${td} font-medium whitespace-nowrap`}>{p.payrollMonth}<span className="block text-xs text-slate-500 font-normal">{fmtDate(p.startDate)} – {fmtDate(p.endDate)}</span></td>
                <td className={td}><Badge s={p.status} /></td>
                <td className={td}><Chip tone={stageTone(p.stage)}>{p.stage}</Chip>{p.needsRecalc && <span className="block text-xs text-amber-600 mt-1">Recalculation needed</span>}</td>
                <td className={`${td} tabular-nums`}>{p.eligible ?? '—'}</td><td className={`${td} tabular-nums`}>{p.processed}</td><td className={`${td} tabular-nums ${p.pending ? 'text-rose-600 font-medium' : ''}`}>{p.pending ?? '—'}</td>
                <td className={`${td} tabular-nums`}>{p.exceptions.total ? <span className="text-amber-700 font-medium" title={`${p.exceptions.payroll} payroll · ${p.exceptions.reconciliation} reconciliation`}>{p.exceptions.total}</span> : 0}</td>
                <td className={`${td} text-right tabular-nums`}>{money(p.grossPay)}</td><td className={`${td} text-right tabular-nums`}>{money(p.totalDeductions)}</td><td className={`${td} text-right tabular-nums font-medium`}>{money(p.netPay)}</td>
                <td className={`${td} text-right tabular-nums`}>{money(p.employerContributions)}</td><td className={`${td} text-right tabular-nums`}>{money(p.totalEmployerCost)}</td>
                <td className={td}><button className={btnGhost} onClick={() => go(`payroll-control/${p.id}`)}>Open</button></td></tr>))}
          </tbody></table></div>)}
      </div>
      {asking && <ReasonModal title={settings.data?.requireReconciliation ? 'Make reconciliation optional' : 'Require reconciliation'} label={settings.data?.requireReconciliation ? 'Why is reconciliation no longer required?' : 'Approval and finalization will be refused until the reconciliation is complete. Reason'} confirm="Save" onClose={() => setAsking(false)} onSubmit={toggle} />}
    </div>
  );
};

// ---------------------------------------------------------------- one period
const PeriodControl: React.FC<{ id: string }> = ({ id }) => {
  const toast = useToast();
  const [tab, setTab] = useState('Overview'), [modal, setModal] = useState<'complete' | 'reopen' | null>(null), [busy, setBusy] = useState('');
  const { data: d, error, loading, reload } = useAsync<Row>(() => api(`/payroll/control/periods/${id}`), [id]);
  const call = async (key: string, path: string, ok: string, body: Row = {}) => { setBusy(key); try { await api(path, 'POST', body); toast(ok); reload(); } catch (e) { toast(failMsg(e), 'error'); reload(); } finally { setBusy(''); } };
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !d) return <Spinner />;
  if (!d) return null;
  const A = d.actions, step = STAGES.indexOf(d.stage);
  return (
    <div className="space-y-4">
      <button className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer" onClick={() => go('payroll-control')}><ArrowLeft className="w-4 h-4" />All payroll periods</button>
      <PageHeader title={`Payroll ${d.payrollMonth}`} subtitle={`${fmtDate(d.startDate)} – ${fmtDate(d.endDate)} · payment ${fmtDate(d.paymentDate)}`}
        actions={<>
          <button className={btnGhost} onClick={() => download(`/payroll/control/periods/${id}/report?format=csv`, `payroll-reconciliation-${d.payrollMonth}.csv`).catch((e) => toast(failMsg(e), 'error'))}><Download className="w-4 h-4" />Report</button>
          {A.run && <button className={btnGhost} disabled={!!busy} onClick={() => call('run', `/payroll/control/periods/${id}/reconciliation/run`, 'Reconciliation run')}><Play className="w-4 h-4" />{d.reconciliation.runNo ? 'Run again' : 'Start reconciliation'}</button>}
          {A.complete && <button className={btnPrimary} disabled={!!busy} onClick={() => setModal('complete')}><CheckCircle2 className="w-4 h-4" />Mark reconciled</button>}
          {A.approve && <button className={btnPrimary} disabled={!!busy} onClick={() => call('approve', `/payroll/periods/${id}/approve`, 'Payroll approved')}><ShieldCheck className="w-4 h-4" />Approve</button>}
          {A.finalize && <button className={btnPrimary} disabled={!!busy} onClick={() => call('finalize', `/payroll/periods/${id}/finalize`, 'Payroll finalized')}><Lock className="w-4 h-4" />Finalize</button>}
          {A.reopen && <button className={btnGhost} disabled={!!busy} onClick={() => setModal('reopen')}><RotateCcw className="w-4 h-4" />Reopen</button>}
        </>} />
      <ol className="flex flex-wrap gap-2" aria-label="Workflow">{STAGES.map((s, i) => <li key={s} className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${i === step ? 'bg-brand-600 text-white border-brand-600' : i < step ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-800'}`} aria-current={i === step ? 'step' : undefined}>{i + 1}. {s}</li>)}</ol>
      {d.readOnly && <p className={`${card} p-3 text-sm text-slate-600 dark:text-slate-300 flex items-center gap-2`}><Lock className="w-4 h-4" />This payroll is {d.status} and read-only. Reopen it to make changes; its calculation history is kept.</p>}
      {d.needsRecalc && !d.readOnly && <p className="p-3 rounded-lg bg-amber-50 text-amber-800 text-sm">Inputs or settings changed after the last calculation. Recalculate the payroll on Process Payroll, then run the reconciliation again.</p>}
      <Tabs tabs={['Overview', 'Exceptions', 'Comparison', 'History']} value={tab} onChange={setTab} />
      {tab === 'Overview' && <Overview d={d} />}
      {tab === 'Exceptions' && <Exceptions d={d} onChanged={reload} />}
      {tab === 'Comparison' && <Comparison d={d} />}
      {tab === 'History' && <HistoryTab d={d} />}
      {modal === 'complete' && <CompleteModal d={d} onClose={() => setModal(null)} onDone={() => { setModal(null); toast('Payroll marked reconciled'); reload(); }} />}
      {modal === 'reopen' && <ReasonModal title="Reopen payroll" label="Why is this payroll being reopened? The calculation history is kept and the reconciliation must be run again" confirm="Reopen" onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/payroll/periods/${id}/reopen`, 'POST', { reason }); toast('Payroll reopened'); reload(); }} />}
    </div>
  );
};

const Overview: React.FC<{ d: Row }> = ({ d }) => {
  const t = d.totals;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Eligible employees" value={d.eligible ?? '—'} /><Stat label="Processed" value={d.processed} /><Stat label="Pending employees" value={d.pending ?? '—'} hint={d.pending ? 'Eligible but not processed' : undefined} /><Stat label="Open exceptions" value={d.exceptionCounts.reconciliationOpen + d.exceptionCounts.payrollOpen} hint={`${d.exceptionCounts.payrollOpen} payroll · ${d.exceptionCounts.reconciliationOpen} reconciliation`} />
        <Stat label="Gross pay" value={money(t.gross)} /><Stat label="Total deductions" value={money(t.deductions)} /><Stat label="Net pay" value={money(t.netPay)} /><Stat label="Employer contributions" value={money(t.employerContributions)} />
        <Stat label="Total employer cost" value={money(t.employerCost)} /><Stat label="LOP" value={`${t.lopDays} days`} hint={money(t.lopAmount)} /><Stat label="Arrears · recoveries" value={`${money(t.arrears)} · ${money(t.recoveries)}`} /><Stat label="Reconciliation" value={label(d.reconciliation.status)} hint={d.reconciliation.runNo ? `Run ${d.reconciliation.runNo}${d.reconciliation.fresh ? '' : ' (out of date)'}` : 'Not started'} />
      </div>
      <section className={`${card} overflow-hidden`}>
        <h2 className="px-4 py-3 text-sm font-semibold border-b border-slate-200 dark:border-slate-800">Reconciliation checks</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Check', 'Required', 'Result', 'Unresolved', 'Overridden', 'Warnings', 'Handled']} /><tbody className={tbody}>
          {d.checks.map((c: Row) => <tr key={c.key}><td className={td}>{c.label}</td><td className={td}>{c.mandatory ? 'Mandatory' : 'Advisory'}</td><td className={td}><Chip tone={CHECK[c.status]}>{CHECK_LABEL[c.status]}</Chip></td><td className={`${td} tabular-nums`}>{c.blocking}</td><td className={`${td} tabular-nums`}>{c.overridden}</td><td className={`${td} tabular-nums`}>{c.warnings}</td><td className={`${td} tabular-nums`}>{c.handled}</td></tr>)}
        </tbody></table></div>
      </section>
      <section className={`${card} p-4 space-y-2`}>
        <h2 className="text-sm font-semibold flex items-center gap-2"><ListChecks className="w-4 h-4" />Finalization controls</h2>
        <ul className="space-y-1.5">{d.readiness.items.map((i: Row) => <li key={i.key} className="flex items-start gap-2 text-sm">{i.passed ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 text-rose-600 shrink-0" />}<span><span className="font-medium">{i.label}</span><span className="block text-xs text-slate-500">{i.detail}</span></span></li>)}</ul>
        {d.reconciliation.overridden && <p className="text-xs text-violet-700 bg-violet-50 rounded-lg p-2">Reconciled with an explicit override by {d.reconciliation.completedByName}: {d.reconciliation.overrideReason}</p>}
      </section>
    </div>
  );
};

const CompleteModal: React.FC<{ d: Row; onClose: () => void; onDone: () => void }> = ({ d, onClose, onDone }) => {
  const open = d.readiness.unresolved as number, [override, setOverride] = useState(false), [reason, setReason] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try { await api(`/payroll/control/periods/${d.id}/reconciliation/complete`, 'POST', open ? { override: true, reason } : {}); onDone(); } catch (x) { setErr(x instanceof ApiError ? x.fields?.reason || x.message : 'Something went wrong'); } finally { setBusy(false); }
  };
  return (
    <Modal title="Mark payroll reconciled" size="sm" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!open ? <p className="text-sm text-slate-600 dark:text-slate-300">All required checks are complete. The payroll can then be approved and finalized.</p> : (<>
          <p className="text-sm text-rose-700 bg-rose-50 rounded-lg p-3">{open} reconciliation exception(s) are unresolved. Resolve or dismiss them, or accept them with an explicit override. The override, its reason and who made it are recorded in the audit trail.</p>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} />Override and mark reconciled</label>
          {override && <Field label="Reason for the override" required error={err}><textarea className={inputCls} rows={3} maxLength={300} value={reason} onChange={(e) => { setReason(e.target.value); setErr(''); }} autoFocus /></Field>}
        </>)}
        {!open && err && <p className="text-sm text-rose-600" role="alert">{err}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy || (!!open && (!override || reason.trim().length < 10))}>Mark reconciled</button></div>
      </form>
    </Modal>
  );
};

// ---------------------------------------------------------------- exceptions
const Exceptions: React.FC<{ d: Row; onChanged: () => void }> = ({ d, onChanged }) => {
  const toast = useToast();
  const meta = useAsync<Row>(() => api('/payroll/control/meta'), []);
  const [f, setF] = useState<Row>({ status: '', severity: '', category: '', kind: '', q: '' }), [page, setPage] = useState(1), [act, setAct] = useState<{ x: Row; action: string } | null>(null), [hist, setHist] = useState<Row | null>(null);
  const dq = useDebounced(f.q), set = (k: string) => (v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/control/periods/${d.id}/exceptions${qs({ ...f, q: dq, page, limit: 25 })}`), [d.id, f.status, f.severity, f.category, f.kind, dq, page, d.reconciliation.runNo, d.exceptionCounts.reconciliationOpen]);
  const closed = d.readOnly, can = (x: Row) => !closed && ['open', 'investigating'].includes(x.status) && (x.kind === 'reconciliation' ? ['calculated', 'under_review'].includes(d.status) : ['calculated', 'under_review', 'approved'].includes(d.status));
  const TITLE: Record<string, string> = { investigate: 'Investigate exception', resolve: 'Resolve exception', dismiss: 'Dismiss exception' };
  return (
    <div className="space-y-3">
      {data && <p className="text-sm text-slate-600 dark:text-slate-300">{data.counts.open} open · <span className={data.counts.blocking ? 'text-rose-600 font-medium' : ''}>{data.counts.blocking} blocking</span> · {Object.entries(data.counts.bySeverity).filter(([, n]) => n as number).map(([s, n]) => `${n} ${meta.data?.severities?.[s] || s}`).join(' · ') || 'none by severity'}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox label="Search exceptions" value={f.q} onChange={set('q')} />
        <FilterSelect label="Unresolved and handled" value={f.status} onChange={set('status')} options={['open', 'investigating', 'resolved', 'dismissed', 'cleared', 'all'].map((v) => ({ value: v, label: label(v) }))} />
        <FilterSelect label="All severities" value={f.severity} onChange={set('severity')} options={Object.entries(meta.data?.severities || {}).map(([v, l]) => ({ value: v, label: l as string }))} />
        <FilterSelect label="All categories" value={f.category} onChange={set('category')} options={Object.values(meta.data?.categories || {}).map((v) => ({ value: v as string, label: v as string }))} />
        <FilterSelect label="Both sources" value={f.kind} onChange={set('kind')} options={[{ value: 'reconciliation', label: 'Reconciliation' }, { value: 'payroll', label: 'Payroll calculation' }]} />
      </div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No exceptions" hint="Run the reconciliation to check the payroll against its source records." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee ID', 'Period', 'Type', 'Severity', 'Description', 'Related record', 'Impact', 'Status', 'Remarks', '']} /><tbody className={tbody}>
            {data.items.map((x: Row) => (
              <tr key={`${x.kind}${x.id}`} className="align-top">
                <td className={`${td} font-mono text-xs`}>{x.employeeCode || '—'}</td><td className={td}>{x.payrollMonth}</td>
                <td className={td}><span className="capitalize">{label(x.type)}</span><span className="block text-xs text-slate-500">{x.category} · {x.kind === 'payroll' ? 'Payroll' : 'Reconciliation'}</span></td>
                <td className={td}><Chip tone={SEV[x.severity]}>{x.severityLabel}</Chip></td>
                <td className={`${td} max-w-sm`}>{x.description}</td><td className={`${td} text-xs text-slate-500`}>{x.related ? `${x.related.type}${x.related.label ? `: ${x.related.label}` : ''}` : '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{x.financialImpact == null ? '—' : money(x.financialImpact)}</td>
                <td className={td}><Chip tone={STATE[x.status]}>{x.status}</Chip>{x.overridden && <span className="block text-xs text-violet-700 mt-1">Overridden</span>}</td>
                <td className={`${td} max-w-[12rem] text-xs text-slate-500`}>{x.remarks || '—'}</td>
                <td className={td}><div className="flex flex-wrap gap-1">
                  {can(x) && x.status === 'open' && <button className={btnGhost} onClick={() => setAct({ x, action: 'investigate' })}>Investigate</button>}
                  {can(x) && <button className={btnGhost} onClick={() => setAct({ x, action: 'resolve' })}>Resolve</button>}
                  {can(x) && x.dismissible && <button className={btnGhost} onClick={() => setAct({ x, action: 'dismiss' })}>Dismiss</button>}
                  <button className={btnGhost} aria-label={`History of ${label(x.type)}`} onClick={() => setHist(x)}><History className="w-4 h-4" /></button></div></td></tr>))}
          </tbody></table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {act && <ReasonModal title={TITLE[act.action]} label={act.action === 'investigate' ? 'What is being investigated?' : act.action === 'resolve' ? 'How was it resolved? Run the reconciliation again to confirm it' : 'Why is it being dismissed?'} confirm={act.action === 'investigate' ? 'Start investigation' : act.action === 'resolve' ? 'Mark resolved' : 'Dismiss'} danger={act.action === 'dismiss'} onClose={() => setAct(null)}
        onSubmit={async (reason) => { await api(`/payroll/control/periods/${d.id}/exceptions/${act.x.kind}/${act.x.id}/${act.action}`, 'POST', { reason }); toast('Exception updated'); reload(); onChanged(); }} />}
      {hist && <Modal title={`${label(hist.type)} · ${hist.employeeCode || 'payroll'}`} onClose={() => setHist(null)}>
        <ol className="space-y-3">{hist.history.map((h: Row, i: number) => <li key={i} className="text-sm"><span className="font-medium">{h.action}</span> <span className="text-slate-500">· {h.byName} · {fmtDateTime(h.at)}</span>{h.note && <p className="text-slate-600 dark:text-slate-300 mt-0.5">{h.note}</p>}</li>)}</ol></Modal>}
    </div>
  );
};

// ---------------------------------------------------------------- comparison
const Comparison: React.FC<{ d: Row }> = ({ d }) => {
  const [prev, setPrev] = useState('');
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/control/periods/${d.id}/comparison${qs({ previousId: prev })}`), [d.id, prev]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  if (loading && !data) return <Spinner />;
  if (!data) return null;
  const fmt = (m: Row, v: number) => (m.unit === 'amount' ? money(v) : v);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3"><label className="text-sm text-slate-600 dark:text-slate-300">Compare with</label>
        <select className={`${inputCls} max-w-xs`} aria-label="Previous payroll period" value={prev || data.previous?.id || ''} onChange={(e) => setPrev(e.target.value)}>{!data.available.length && <option value="">No earlier payroll</option>}{data.available.map((a: Row) => <option key={a.id} value={a.id}>{a.payrollMonth} ({label(a.status)})</option>)}</select>
        {data.previous && <span className="text-xs text-slate-500">Unusual = changed by {data.thresholds.pct}% and {money(data.thresholds.min)} or more · {data.flagged} flagged. Nothing here changes the payroll.</span>}</div>
      {!data.previous ? <EmptyState title="No earlier payroll to compare with" hint="A comparison needs a calculated payroll for an earlier month." /> : (<>
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['Measure', data.previous.payrollMonth, d.payrollMonth, 'Change', 'Change %', '']} /><tbody className={tbody}>
          {data.metrics.map((m: Row) => <tr key={m.key} className={m.significant ? 'bg-amber-50/60 dark:bg-amber-900/10' : ''}><td className={td}>{m.label}</td><td className={`${td} text-right tabular-nums`}>{fmt(m, m.previous)}</td><td className={`${td} text-right tabular-nums`}>{fmt(m, m.current)}</td><td className={`${td} text-right tabular-nums`}>{fmt(m, m.change)}</td><td className={`${td} text-right tabular-nums`}>{m.pct == null ? 'new' : `${m.pct}%`}</td><td className={td}>{m.significant && <Chip tone={SEV.warning}>Review</Chip>}</td></tr>)}
        </tbody></table></div>
        <section className={`${card} overflow-hidden`}><h2 className="px-4 py-3 text-sm font-semibold border-b border-slate-200 dark:border-slate-800">Employees with unusual changes ({data.employeesFlagged})</h2>
          {!data.employees.length ? <p className="p-4 text-sm text-slate-500">No employee changed unusually.</p> : <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Gross', 'Deductions', 'Net pay', 'Employer cost', 'Reasons']} /><tbody className={tbody}>
            {data.employees.map((e: Row) => <tr key={e.employeeId} className="align-top"><td className={td}><span className="font-mono text-xs">{e.code}</span> {e.name}</td>{(['gross', 'deductions', 'netPay', 'employerCost'] as const).map((k) => <td key={k} className={`${td} text-right tabular-nums`}>{money(e[k].change)}<span className="block text-xs text-slate-500">{e[k].pct == null ? 'new' : `${e[k].pct}%`}</span></td>)}<td className={`${td} text-xs text-slate-600`}>{e.reasons.join('; ') || '—'}</td></tr>)}
          </tbody></table></div>}</section></>)}
    </div>
  );
};

// ---------------------------------------------------------------- history
const HistoryTab: React.FC<{ d: Row }> = ({ d }) => (
  <div className="grid lg:grid-cols-2 gap-4">
    <section className={`${card} p-4`}><h2 className="text-sm font-semibold mb-2">Reconciliation history</h2>
      {!d.reconciliation.history.length ? <p className="text-sm text-slate-500">Not started.</p> : <ol className="space-y-2">{[...d.reconciliation.history].reverse().map((h: Row, i: number) => <li key={i} className="text-sm"><span className="font-medium">{h.action}</span><span className="text-slate-500"> · {h.byName} · {fmtDateTime(h.at)}</span>{h.reason && <p className="text-xs text-slate-600 dark:text-slate-300">{h.reason}</p>}</li>)}</ol>}
      <h2 className="text-sm font-semibold mt-4 mb-2">Runs</h2>
      {!d.runs.length ? <p className="text-sm text-slate-500">No runs yet.</p> : <ul className="text-sm space-y-1">{d.runs.map((r: Row) => <li key={r.runNo}>Run {r.runNo} · {fmtDateTime(r.at)} · {r.byName} · {r.found} finding(s), {r.pending} pending</li>)}</ul>}
    </section>
    <section className={`${card} p-4`}><h2 className="text-sm font-semibold mb-2">Payroll status history</h2>
      <ol className="space-y-2">{[...d.statusHistory].reverse().map((h: Row, i: number) => <li key={i} className="text-sm"><span className="font-medium capitalize">{label(h.from) || 'new'} → {label(h.to)}</span><span className="text-slate-500"> · {h.byName || 'System'} · {fmtDateTime(h.at)}</span>{h.reason && <p className="text-xs text-slate-600 dark:text-slate-300">{h.reason}</p>}</li>)}</ol>
      {d.reopened.length > 0 && <><h2 className="text-sm font-semibold mt-4 mb-2">Reopened</h2><ul className="text-sm space-y-1">{d.reopened.map((r: Row, i: number) => <li key={i}>{fmtDateTime(r.at)} · {r.byName}: {r.reason}</li>)}</ul></>}
    </section>
  </div>
);
