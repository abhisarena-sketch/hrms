// Super Admin → Payroll → Year-End: review a financial year, reconcile annual tax with the TDS deducted, record approved adjustments, run the
// Review → Reconciliation → Exception Resolution → Final Approval → Year-End Closed workflow, and download the restricted year-end reports.
// The server decides every rule and number (and builds the reports on request, storing nothing); these screens only show it and send the Super Admin's requests.
import React, { useState } from 'react';
import { CheckCircle2, Download, Lock, Play, RotateCcw, ShieldCheck, XCircle } from 'lucide-react';
import { api, ApiError, download, fmtDateTime, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast } from '../components/ui';
import { Tabs, failMsg } from './Rules';
import { Row } from './Shifts';
import { money, ReasonModal, Stat, td } from './Payroll';

const tbody = 'divide-y divide-slate-100 dark:divide-slate-800';
const STATUS_TONE: Record<string, string> = { reconciled: 'bg-emerald-50 text-emerald-700', shortfall: 'bg-rose-50 text-rose-700', excess: 'bg-amber-50 text-amber-700', incomplete: 'bg-slate-100 text-slate-600' };
const label = (s?: string) => (s || '').replace(/_/g, ' ');
const Chip: React.FC<{ tone?: string; children: React.ReactNode }> = ({ tone = 'bg-slate-100 text-slate-600', children }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tone}`}>{children}</span>;
const FORMATS: [string, string][] = [['csv', 'CSV'], ['xlsx', 'Excel'], ['pdf', 'PDF']];

export const YearEndPage: React.FC = () => {
  const toast = useToast();
  const years = useAsync<Row>(() => api('/payroll/year-end/years'), []);
  const [picked, setFy] = useState(''), [tab, setTab] = useState('Overview'), [modal, setModal] = useState<'reopen' | null>(null), [busy, setBusy] = useState('');
  const fy = picked || years.data?.items?.[0]?.financialYear || '';
  const { data: d, error, loading, reload } = useAsync<Row>(() => (fy ? api(`/payroll/year-end/years/${fy}`) : Promise.resolve(null)), [fy]);
  const call = async (key: string, path: string, ok: string) => { setBusy(key); try { await api(path, 'POST', {}); toast(ok); reload(); years.reload(); } catch (e) { toast(failMsg(e), 'error'); reload(); } finally { setBusy(''); } };
  if (years.error) return <ErrorState error={years.error} onRetry={years.reload} />;
  if (years.loading && !years.data) return <Spinner />;
  if (!years.data?.items.length) return <EmptyState title="No financial year yet" hint="Year-end opens once payroll periods exist." />;
  const A = d?.actions || {}, step = d ? d.stages.findIndex((s: Row) => s.key === d.stage) : 0;
  return (
    <div className="space-y-4">
      <PageHeader title="Year-End Payroll & Tax Closure" subtitle="Reconcile each employee's annual tax with the TDS deducted, settle the differences with approved adjustments, and close the financial year."
        actions={<>
          <FilterSelect label="Financial year" value={fy} onChange={setFy} options={years.data.items.map((y: Row) => ({ value: y.financialYear, label: `${y.financialYear}${y.stage === 'closed' ? ' · closed' : ''}` }))} />
          {A.reconcile && <button className={btnGhost} disabled={!!busy} onClick={() => call('run', `/payroll/year-end/years/${fy}/reconcile`, 'Reconciliation run')}><Play className="w-4 h-4" />{d.reconciliation.runNo ? 'Run again' : 'Run reconciliation'}</button>}
          {A.approve && <button className={btnPrimary} disabled={!!busy} onClick={() => call('approve', `/payroll/year-end/years/${fy}/approve`, 'Year-end approved')}><ShieldCheck className="w-4 h-4" />Approve</button>}
          {A.close && <button className={btnPrimary} disabled={!!busy} onClick={() => call('close', `/payroll/year-end/years/${fy}/close`, 'Year-end closed')}><Lock className="w-4 h-4" />Close year</button>}
          {A.reopen && <button className={btnGhost} disabled={!!busy} onClick={() => setModal('reopen')}><RotateCcw className="w-4 h-4" />Reopen</button>}
        </>} />
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !d ? <Spinner /> : d && (<>
        <ol className="flex flex-wrap gap-2" aria-label="Closure workflow">
          {d.stages.map((s: Row, i: number) => <li key={s.key} className={`px-3 py-1.5 rounded-lg text-xs font-medium ${i < step || d.closed ? 'bg-emerald-50 text-emerald-700' : i === step ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'}`}>{i + 1}. {s.label}</li>)}
        </ol>
        <Tabs tabs={['Overview', 'Employee tax records', 'Reports', 'History']} value={tab} onChange={setTab} />
        {tab === 'Overview' && <Overview d={d} />}
        {tab === 'Employee tax records' && <Records fy={fy} d={d} onChange={() => { reload(); years.reload(); }} />}
        {tab === 'Reports' && <Reports fy={fy} />}
        {tab === 'History' && <div className={`${card} p-4`}>{!d.history.length ? <p className="text-sm text-slate-500">Nothing recorded yet.</p> : <ul className="space-y-2 text-sm">{[...d.history].reverse().map((h: Row, i: number) => <li key={i}><span className="text-slate-500">{fmtDateTime(h.at)}</span> · {h.byName} · {h.action}{h.to && h.from !== h.to ? ` (${label(h.from)} → ${label(h.to)})` : ''}{h.reason ? <span className="text-slate-600"> — {h.reason}</span> : null}</li>)}</ul>}</div>}
      </>)}
      {modal === 'reopen' && <ReasonModal title={`Reopen ${fy}`} label="Why is the year-end being reopened? It is recorded in the audit history" confirm="Reopen year-end" danger onClose={() => setModal(null)} onSubmit={async (reason) => { await api(`/payroll/year-end/years/${fy}/reopen`, 'POST', { reason }); toast('Year-end reopened'); reload(); years.reload(); }} />}
    </div>
  );
};

const Overview: React.FC<{ d: Row }> = ({ d }) => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <Stat label="Payroll periods" value={`${d.periods.filter((p: Row) => p.processed).length} / ${d.periods.length}`} hint={d.pending.length ? `Pending: ${d.pending.join(', ')}` : 'All finalized'} />
      <Stat label="Annual earnings" value={money(d.totals.annualEarnings)} hint={`${d.totals.employees} employees`} />
      <Stat label="Taxable income (payroll)" value={money(d.totals.taxableIncome)} />
      <Stat label="Annual tax" value={money(d.totals.annualTax)} />
      <Stat label="TDS deducted" value={money(d.totals.tdsDeducted)} />
      <Stat label="Shortfall (+) / excess (−)" value={money(d.totals.difference)} />
      <Stat label="Statutory (employee / employer)" value={`${money(d.totals.statutoryEmployee)} / ${money(d.totals.statutoryEmployer)}`} />
      <Stat label="Open payroll exceptions" value={d.exceptions.open} hint={`${d.exceptions.errors} need a fix`} />
    </div>
    <div className={`${card} p-4 space-y-2`} aria-label="Mandatory checks">
      <p className="text-sm font-medium">Mandatory checks before closure</p>
      {d.checks.map((c: Row) => <div key={c.key} className="flex items-start gap-2 text-sm">{c.passed ? <CheckCircle2 className="w-4 h-4 mt-0.5 text-emerald-600 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 text-rose-600 shrink-0" />}<span><span className="font-medium">{c.label}</span><span className="block text-xs text-slate-500">{c.detail}</span></span></div>)}
    </div>
    {d.reconciliation.runNo > 0 && <p className="text-xs text-slate-500">Reconciliation run {d.reconciliation.runNo} by {d.reconciliation.runByName} on {fmtDateTime(d.reconciliation.runAt)}{d.reconciliation.refs?.rules?.length ? ` · tax rules used: ${d.reconciliation.refs.rules.map((r: Row) => `${r.name} v${r.version}`).join(', ')}` : ''}</p>}
    {d.incomplete.length > 0 && (
      <div className={`${card} overflow-hidden`}><p className="px-4 pt-3 text-sm font-medium">Employees with incomplete or inconsistent tax information ({d.incomplete.length})</p>
        <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Issues']} /><tbody className={tbody}>{d.incomplete.map((r: Row) => <tr key={r.employeeId}><td className={`${td} whitespace-nowrap`}>{r.code} · {r.name}</td><td className={td}>{r.problems.join('; ')}</td></tr>)}</tbody></table></div></div>)}
  </div>
);

const Records: React.FC<{ fy: string; d: Row; onChange: () => void }> = ({ fy, d, onChange }) => {
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1), [adj, setAdj] = useState<Row | null>(null);
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/payroll/year-end/years/${fy}/employees${qs({ q: dq, status, page, limit: 25 })}`), [fy, dq, status, page, d.reconciliation.runNo]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2"><SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search employee" />
        <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={['reconciled', 'shortfall', 'excess', 'incomplete'].map((s) => ({ value: s, label: label(s) }))} /></div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No annual tax records" hint={d.reconciliation.runNo ? 'No employee matches.' : 'Run the reconciliation to build them.'} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={['Employee', 'Regime', 'Annual earnings', 'Taxable income', 'Annual tax', 'TDS deducted', 'Difference', 'Adjustments', 'Balance', 'Status', '']} /><tbody className={tbody}>
            {data.items.map((r: Row) => (
              <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={`${td} whitespace-nowrap`}>{r.employeeCode} · {r.employeeName}<span className="block text-xs text-slate-500">PAN {r.panOnFile ? 'on file' : label(r.panStatus)}</span></td>
                <td className={td}>{r.regime || '—'}</td>
                <td className={`${td} text-right tabular-nums`}>{money(r.annualEarnings)}</td><td className={`${td} text-right tabular-nums`}>{money(r.annualTaxableIncome)}</td>
                <td className={`${td} text-right tabular-nums`}>{money(r.annualTax)}</td><td className={`${td} text-right tabular-nums`}>{money(r.tdsDeducted)}</td>
                <td className={`${td} text-right tabular-nums`}>{money(r.difference)}</td><td className={`${td} text-right tabular-nums`}>{money(r.adjustmentsTotal)}</td><td className={`${td} text-right tabular-nums font-medium`}>{money(r.balance)}</td>
                <td className={td}><Chip tone={STATUS_TONE[r.status]}>{label(r.status)}</Chip>{r.problems.length > 0 && <span className="block text-xs text-slate-500 mt-1 max-w-xs">{r.problems.join('; ')}</span>}</td>
                <td className={td}>{!d.closed && (r.status === 'shortfall' || r.status === 'excess') && <button className={btnGhost} onClick={() => setAdj(r)}>Adjust</button>}</td></tr>))}
          </tbody></table></div>)}
        {data && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {adj && <AdjustModal fy={fy} r={adj} onClose={() => setAdj(null)} onDone={() => { setAdj(null); reload(); onChange(); }} />}
    </div>
  );
};

const AdjustModal: React.FC<{ fy: string; r: Row; onClose: () => void; onDone: () => void }> = ({ fy, r, onClose, onDone }) => {
  const shortfall = r.balance > 0, toast = useToast();
  const [kind, setKind] = useState(shortfall ? 'recovery' : 'refund'), [amount, setAmount] = useState(String(Math.abs(r.balance))), [reason, setReason] = useState(''), [errs, setErrs] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrs({});
    try { await api(`/payroll/year-end/years/${fy}/employees/${r.employeeId}/adjustments`, 'POST', { kind, amount: Number(amount), reason }); toast('Adjustment recorded'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrs(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Approved adjustment · ${r.employeeCode}`} size="sm" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <p className="text-sm text-slate-600">{shortfall ? `Tax still due: ${money(r.balance)}` : `Excess deducted: ${money(-r.balance)}`}. The payroll itself is not changed.</p>
        <Field label="Settlement" error={errs.kind}><select className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}>{shortfall ? <><option value="recovery">Recover from the employee</option><option value="write_off">Write off</option></> : <option value="refund">Refund to the employee</option>}</select></Field>
        <Field label="Amount" error={errs.amount} required><input className={inputCls} type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Reason" error={errs.reason} required><textarea className={inputCls} rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Record adjustment</button></div>
      </form>
    </Modal>
  );
};

const Reports: React.FC<{ fy: string }> = ({ fy }) => {
  const toast = useToast();
  const { data, error, reload } = useAsync<Row>(() => api(`/payroll/year-end/years/${fy}/reports`), [fy]);
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return (
    <div className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>
      <p className="px-4 py-3 text-xs text-slate-500">Reports are built when you ask for them and are not stored on the server. They contain no PAN or Aadhaar numbers. Each download is recorded in the audit log.</p>
      {(data?.items || []).map((r: Row) => (
        <div key={r.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"><span className="text-sm font-medium">{r.title}</span>
          <span className="flex gap-2">{FORMATS.map(([f, l]) => <button key={f} className={btnGhost} onClick={() => download(`/payroll/year-end/years/${fy}/reports/${r.key}?format=${f}`, `year-end-${r.key}-${fy}.${f}`).catch((e) => toast(failMsg(e), 'error'))}><Download className="w-4 h-4" />{l}</button>)}</span></div>))}
    </div>
  );
};
