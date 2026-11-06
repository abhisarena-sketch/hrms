import React, { useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, Download, Pause, Play, Plus, Archive, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import { RoundsSection, ScheduleForm, ScheduleModal } from './Interviews';
import { OfferForm, OfferModal } from './Offers';
import {
  Avatar, btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, Pagination, SearchBox, Spinner, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';
import { Bar, Chip, fail, go, Item, JOB_STATUSES, JobChip, L, Row, Tabs } from './recruitUi';

// ---------- job openings ----------
const JOB_TABS = [{ key: '', label: 'All openings' }, { key: 'published', label: 'Open' }, { key: 'approved', label: 'Draft' }, { key: 'on_hold', label: 'On Hold' }, { key: 'closed', label: 'Archived' }];

export const JobsPage: React.FC<{ id?: string }> = ({ id }) => {
  const [f, setF] = useState({ tab: '', q: '' });
  const [page, setPage] = useState(1);
  const dq = useDebounced(f.q);
  const sum = useAsync(() => api<Row>('/recruitment/requisitions-summary'), [id]);
  const list = useAsync(() => api<Row>('/recruitment/requisitions' + qs({ ...(f.tab ? { status: f.tab } : { jobs: 'true' }), q: dq, page })), [f.tab, dq, page]);
  if (id) return <JobDetail key={id} id={id} />;
  const st: Row = sum.data?.status || {};
  const counts: Record<string, number> = { '': JOB_STATUSES.reduce((t, k) => t + (st[k] || 0), 0), published: st.published || 0, approved: st.approved || 0, on_hold: st.on_hold || 0, closed: st.closed || 0 };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">Job Openings</h1><p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">A job is created automatically when its requisition is fully approved. Publish it to start receiving candidates.</p></div>
        <button className={btnGhost} onClick={() => go('recruitment')}>Go to requisitions</button>
      </div>
      <div className={card}>
        <div className="px-4 pt-2 flex flex-wrap items-center justify-between gap-2">
          <Tabs tabs={JOB_TABS.map((t) => ({ ...t, count: sum.data ? counts[t.key] : undefined }))} value={f.tab} onChange={(tab) => { setF({ ...f, tab }); setPage(1); }} />
          <SearchBox label="Search jobs" value={f.q} onChange={(q) => { setF({ ...f, q }); setPage(1); }} />
        </div>
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No job openings" hint="Approved requisitions show up here as jobs." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm"><Th cols={['Job', 'Department', 'Location', 'Status', 'Positions', 'Candidates', 'Target joining']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`jobs/${r.id}`)}>
                  <td className="px-4 py-3"><div className="font-medium text-brand-700 dark:text-brand-300">{r.title}</div><div className="text-xs text-slate-500">{r.jobCode}</div></td>
                  <td className="px-4 py-3">{r.department || '—'}</td>
                  <td className="px-4 py-3">{r.location || '—'}<div className="text-xs text-slate-500">{L(r.workMode)}</div></td>
                  <td className="px-4 py-3"><JobChip status={r.status} /></td>
                  <td className="px-4 py-3"><div className="space-y-1"><Bar done={r.filled} total={r.vacancies} /><div className="text-xs text-slate-500">{r.filled} of {r.vacancies} filled</div></div></td>
                  <td className="px-4 py-3">{r.applications}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-500">{r.targetJoiningDate ? fmtDate(r.targetJoiningDate) : '—'}</td></tr>))}</tbody></table>
            <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
          </div>
        )}
      </div>
    </div>
  );
};

const QuestionForm: React.FC<{ reqId: string; q?: Row; onClose: () => void; onSaved: () => void }> = ({ reqId, q, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState<Row>(q ? { ...q, options: (q.options || []).join('\n') } : { text: '', type: 'yes_no', options: '', required: false, knockout: false, knockoutAnswers: [] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const choices: string[] = v.type === 'yes_no' ? ['Yes', 'No'] : v.type === 'dropdown' ? String(v.options).split('\n').map((s) => s.trim()).filter(Boolean) : [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/recruitment/requisitions/${reqId}/questions${q ? '/' + q.id : ''}`, q ? 'PUT' : 'POST', { ...v, options: String(v.options).split('\n') }); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={q ? 'Edit question' : 'Add screening question'} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Question" required error={errors.text}><input className={inputCls} value={v.text} onChange={(e) => setV({ ...v, text: e.target.value })} /></Field>
        <Field label="Answer type" error={errors.type}><select className={inputCls} value={v.type} onChange={(e) => setV({ ...v, type: e.target.value, knockout: e.target.value === 'text' ? false : v.knockout })}><option value="yes_no">Yes / No</option><option value="dropdown">Dropdown</option><option value="text">Text</option></select></Field>
        {v.type === 'dropdown' && <Field label="Options" hint="One per line" error={errors.options}><textarea className={inputCls} rows={4} value={v.options} onChange={(e) => setV({ ...v, options: e.target.value })} /></Field>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.required || v.knockout} disabled={v.knockout} onChange={(e) => setV({ ...v, required: e.target.checked })} />Mandatory</label>
        {v.type !== 'text' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.knockout} onChange={(e) => setV({ ...v, knockout: e.target.checked })} />Knockout question <span className="text-xs text-slate-500">(flags candidates who give another answer — never auto-rejects)</span></label>}
        {v.knockout && <Field label="Passing answers" error={errors.knockoutAnswers || errors.knockout} group><div className="flex flex-wrap gap-3">{choices.map((c) => <label key={c} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={v.knockoutAnswers.includes(c)} onChange={(e) => setV({ ...v, knockoutAnswers: e.target.checked ? [...v.knockoutAnswers, c] : v.knockoutAnswers.filter((x: string) => x !== c) })} />{c}</label>)}</div></Field>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save</button></div>
      </form>
    </Modal>
  );
};

const FormFields: React.FC<{ r: Row; onSaved: () => void }> = ({ r, onSaved }) => {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(r.additionalFields.map((f: Row) => ({ ...f, options: (f.options || []).join(', ') })));
  const save = async () => { try { await api(`/recruitment/requisitions/${r.id}/form`, 'PUT', { additionalFields: rows.map((f) => ({ ...f, options: String(f.options).split(',').map((s) => s.trim()).filter(Boolean) })) }); toast('Application form saved'); onSaved(); } catch (x) { toast(fail(x), 'error'); } };
  return (
    <div className="space-y-2">
      {rows.map((f, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-12 items-center">
          <input aria-label="Field label" placeholder="Label" className={`${inputCls} sm:col-span-4`} value={f.label} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label: e.target.value, key: undefined } : x)))} />
          <select aria-label="Field type" className={`${inputCls} sm:col-span-2`} value={f.type} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}>{['text', 'textarea', 'number', 'date', 'select'].map((t) => <option key={t}>{t}</option>)}</select>
          <input aria-label="Dropdown options" placeholder={f.type === 'select' ? 'Options, comma separated' : ''} disabled={f.type !== 'select'} className={`${inputCls} sm:col-span-3`} value={f.options} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, options: e.target.value } : x)))} />
          <label className="sm:col-span-2 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={f.required} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)))} />Required</label>
          <button type="button" className="sm:col-span-1 text-rose-600 cursor-pointer" aria-label="Remove field" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button>
        </div>))}
      <div className="flex gap-2"><button className={btnGhost} onClick={() => setRows([...rows, { label: '', type: 'text', options: '', required: false }])}><Plus className="w-4 h-4" />Add field</button><button className={btnPrimary} onClick={save}>Save fields</button></div>
    </div>
  );
};

// Candidates of one job: the funnel on top, the people below
const JobCandidates: React.FC<{ reqId: string }> = ({ reqId }) => {
  const [stage, setStage] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const counts = useAsync(() => api<Row>(`/recruitment/applications-counts${qs({ requisitionId: reqId })}`), [reqId]);
  const list = useAsync(() => api<Row>(`/recruitment/applications${qs({ requisitionId: reqId, stage, q: dq, page, limit: 20 })}`), [reqId, stage, dq, page]);
  const pick = (s: string) => { setStage(s); setPage(1); };
  const chip = (key: string, label: string, n: number) => (
    <button key={key} onClick={() => pick(key)} aria-pressed={stage === key} className={`px-3 py-1.5 rounded-full border text-sm cursor-pointer transition-colors ${stage === key ? 'bg-brand-600 border-brand-600 text-white' : 'border-slate-200 dark:border-slate-700 hover:border-brand-400'}`}>{label} <span className={`ml-1 text-xs ${stage === key ? 'text-white/80' : 'text-slate-500'}`}>{n}</span></button>
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">{chip('', 'All candidates', counts.data?.total ?? 0)}{(counts.data?.stages || []).map((s: Row) => chip(s.name, s.name, s.count))}</div>
      <SearchBox label="Search by name, email or phone" value={q} onChange={(v) => { setQ(v); setPage(1); }} />
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title={stage || q ? 'No candidates match' : 'No candidates yet'} hint={stage || q ? undefined : 'Applications from the career page appear here.'} /> : (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-sm"><Th cols={['Candidate', 'Stage', 'Source', 'Applied', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((a: Row) => (
              <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`application/${a.id}`)}>
                <td className="px-4 py-2.5"><div className="flex items-center gap-3"><Avatar name={a.name || '?'} /><div><div className="font-medium">{a.name} {a.knockoutFailed && <span className="text-rose-600" title="Failed a knockout question">⚑</span>} {a.duplicate && <span className="text-amber-600" title="Possible duplicate">⧉</span>}</div><div className="text-xs text-slate-500">{a.email}</div></div></div></td>
                <td className="px-4 py-2.5"><Chip s={a.stage} /></td><td className="px-4 py-2.5">{L(a.source)}</td><td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{fmtDate(a.appliedAt)}</td>
                <td className="px-4 py-2.5 text-right"><button className={btnGhost}>View</button></td></tr>))}</tbody></table>
          <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
        </div>)}
    </div>
  );
};

// ---------- offers for this job ----------
const LIVE_OFFER = ['draft', 'pending_approval', 'approved', 'sent', 'viewed', 'negotiation_requested'];
const JobOffers: React.FC<{ r: Row; closed: boolean }> = ({ r, closed }) => {
  const offers = useAsync(() => api<Row>(`/offers${qs({ requisitionId: r.id })}`), [r.id]);
  const apps = useAsync(() => api<Row>(`/recruitment/applications${qs({ requisitionId: r.id, limit: 200 })}`), [r.id]);
  const [choose, setChoose] = useState(false);
  const [app, setApp] = useState<Row | null>(null);
  const [open, setOpen] = useState('');
  const items: Row[] = offers.data?.items || [];
  const busy = new Set(items.filter((o) => LIVE_OFFER.includes(o.status)).map((o) => String(o.applicationId)));
  const ready: Row[] = (apps.data?.items || []).filter((a: Row) => a.selection === 'select' && /offer/i.test(a.stage) && !busy.has(String(a.id)));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-500">Offers for candidates of this job. An offer can be made only once a candidate has been selected after their interviews and has reached the Offer stage.</p>
        {!closed && <button className={btnPrimary} onClick={() => setChoose(true)}><Plus className="w-4 h-4" />Generate offer</button>}
      </div>
      {offers.loading && !offers.data ? <Spinner /> : offers.error ? <ErrorState error={offers.error} onRetry={offers.reload} /> : !items.length ? <EmptyState title="No offers yet" hint="Generate one for a candidate at the Offer stage. The CTC table comes from your configured salary structure." /> : (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-sm"><Th cols={['Candidate', 'Total / year', 'Version', 'Status', 'Updated']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{items.map((o) => (
              <tr key={o.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => setOpen(o.id)}>
                <td className="px-4 py-2.5 font-medium">{o.candidate}</td><td className="px-4 py-2.5 whitespace-nowrap">₹{(o.totalPay || 0).toLocaleString('en-IN')} {o.exceedsBudget && <span className="text-rose-600" title="Above the requisition budget">⚑</span>}</td>
                <td className="px-4 py-2.5">{o.version}</td><td className="px-4 py-2.5"><Chip s={o.status} /></td><td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{fmtDate(o.updatedAt || o.createdAt)}</td></tr>))}</tbody></table>
        </div>)}
      {choose && (
        <Modal title="Generate offer" onClose={() => setChoose(false)}>
          {apps.loading ? <Spinner /> : !ready.length ? <p className="text-sm text-slate-500">No candidate is at the Offer stage yet. Open a candidate, finish their interview rounds and choose Select in their hiring flow; they move to Offer automatically.</p> : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">{ready.map((a) => <li key={a.id} className="py-2 flex items-center justify-between gap-3 text-sm"><span><span className="font-medium">{a.name}</span> <span className="text-xs text-slate-500">{a.email}</span></span><button className={btnPrimary} onClick={() => { setChoose(false); setApp(a); }}>Prepare offer</button></li>)}</ul>)}
        </Modal>)}
      {app && <OfferForm app={app} onClose={() => setApp(null)} onSaved={(oid) => { setApp(null); offers.reload(); setOpen(oid); }} />}
      {open && <OfferModal id={open} onClose={() => setOpen('')} onChanged={() => { offers.reload(); apps.reload(); }} />}
    </div>
  );
};

// ---------- the hiring flow: pipeline stages with the job's interview rounds in the middle ----------
type Step = { key: string; kind: 'stage' | 'round' | 'decision' | 'offer'; name: string; round?: Row; stage?: Row };
const isInterview = (s: Row) => /interview/i.test(s.name);
const isOffer = (s: Row) => /offer/i.test(s.name);
// The organization's pipeline, with the "Interviewing" stage opened up into this job's rounds followed by the selection decision
export const flowSteps = (stages: Row[], rounds: Row[]): Step[] => {
  const mid: Step[] = [...rounds.map((r) => ({ key: `round:${r.id}`, kind: 'round' as const, name: r.name, round: r })), { key: 'decision', kind: 'decision', name: 'Selection decision' }];
  const out: Step[] = []; let placed = false;
  for (const s of stages.filter((x) => x.kind !== 'rejected')) {
    if (isInterview(s)) { out.push(...mid); placed = true; continue; }
    if (!placed && isOffer(s)) { out.push(...mid); placed = true; }
    out.push({ key: `stage:${s.name}`, kind: isOffer(s) ? 'offer' : 'stage', name: s.name, stage: s });
  }
  if (!placed) out.splice(Math.max(out.length - 1, 0), 0, ...mid);
  return out;
};

export type FlowItem = { key: string; title: string; state: 'done' | 'current' | 'upcoming' | 'bad'; badge?: string; tone?: string; detail?: React.ReactNode; actions?: React.ReactNode };
export const FlowStepper: React.FC<{ items: FlowItem[] }> = ({ items }) => (
  <ol>{items.map((it, i) => (
    <li key={it.key} className="flex gap-3">
      <div className="flex flex-col items-center">
        <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${it.state === 'done' ? 'bg-emerald-500 text-white' : it.state === 'current' ? 'bg-brand-600 text-white ring-4 ring-brand-100 dark:ring-brand-500/20' : it.state === 'bad' ? 'bg-rose-500 text-white' : 'border-2 border-slate-300 dark:border-slate-600 text-slate-400'}`}>{it.state === 'done' ? <Check className="w-4 h-4" /> : it.state === 'bad' ? '✕' : i + 1}</span>
        {i < items.length - 1 && <span className={`w-0.5 flex-1 my-1 ${it.state === 'done' ? 'bg-emerald-300 dark:bg-emerald-700' : 'bg-slate-200 dark:bg-slate-700'}`} />}
      </div>
      <div className={`flex-1 min-w-0 mb-3 p-3.5 rounded-xl border ${it.state === 'current' ? 'border-brand-300 dark:border-brand-500/50 bg-brand-50/40 dark:bg-brand-500/5' : 'border-slate-200 dark:border-slate-800'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2"><span className={`font-medium text-sm ${it.state === 'upcoming' ? 'text-slate-500' : ''}`}>{it.title}</span>{it.badge && <Chip s="x" label={it.badge} tone={it.tone} />}</div>
          {it.actions && <div className="flex flex-wrap gap-2">{it.actions}</div>}
        </div>
        {it.detail && <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 space-y-0.5">{it.detail}</div>}
      </div>
    </li>))}</ol>
);

const FLOW_NOTE = 'Stages before and after the interviews are set by your organization in Hiring Configuration.';
const JobFlow: React.FC<{ r: Row; canEdit: boolean }> = ({ r, canEdit }) => {
  const { can } = useAuth();
  const stages = useAsync(() => api<Row>('/recruitment/stages'), []);
  const rounds = useAsync(() => (can('interviewManage') ? api<Row>(`/interviews/rounds${qs({ requisitionId: r.id })}`) : Promise.resolve({ items: [] })), [r.id]);
  const steps = stages.data ? flowSteps(stages.data.items, rounds.data?.items || []) : [];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {can('interviewManage') ? <section className={`${card} p-5`}><RoundsSection reqId={r.id} editable={canEdit} onChange={rounds.reload} /></section> : <section className={`${card} p-5 text-sm text-slate-500`}>You can view this flow, but only HR and recruiters can change the interview rounds.</section>}
      <section className={`${card} p-5`}>
        <h2 className="font-semibold text-sm">What a candidate goes through</h2><p className="text-xs text-slate-500 mb-4">{FLOW_NOTE}</p>
        {stages.loading && !stages.data ? <Spinner /> : <FlowStepper items={steps.map((s) => ({ key: s.key, title: s.name, state: 'upcoming', badge: s.kind === 'round' ? `${s.round!.durationMin} min · ${s.round!.type === 'hr' ? 'HR' : L(s.round!.type)}` : s.kind === 'decision' ? 'After the last round' : undefined, tone: 'bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300' }))} />}
      </section>
    </div>
  );
};

const JobDetail: React.FC<{ id: string }> = ({ id }) => {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/recruitment/requisitions/${id}`), [id]);
  const [tab, setTab] = useState('candidates');
  const [q, setQ] = useState<Row | 'new' | null>(null);
  if (loading && !r) return <Spinner />;
  if (error) return <div className="space-y-3"><ErrorState error={error} /><button className={btnGhost} onClick={() => go('jobs')}>Back</button></div>;
  if (!JOB_STATUSES.includes(r!.status)) return <div className="space-y-3"><EmptyState title="This requisition has no job yet" hint="A job opening is created once every approval is complete." action={<button className={btnPrimary} onClick={() => go(`recruitment/${id}`)}>View requisition</button>} /></div>;
  const act = async (path: string, ok: string) => { try { await api(`/recruitment/requisitions/${id}/${path}`, 'POST', {}); toast(ok); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const archive = async () => { if (await confirm({ title: 'Archive job', message: 'Archive this job? It leaves the career page and no longer takes applications.', danger: true, confirmLabel: 'Archive' })) act('close', 'Job archived'); };
  const closed = r!.status === 'closed';
  const delQ = async (qq: Row) => { if (await confirm({ title: 'Remove question', message: `Remove "${qq.text}"? Answers already given are kept.`, danger: true, confirmLabel: 'Remove' })) { try { await api(`/recruitment/requisitions/${id}/questions/${qq.id}`, 'DELETE'); reload(); } catch (x) { toast(fail(x), 'error'); } } };
  return (
    <div className="space-y-5">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go('jobs')}><ArrowLeft className="w-4 h-4" />Job Openings</button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold tracking-tight">{r!.title}</h1><JobChip status={r!.status} /></div>
          <p className="text-sm text-slate-500 mt-0.5">{r!.jobCode} · {r!.department || '—'} · {r!.location || 'No location'} · {L(r!.workMode)} · {r!.vacancies} position{r!.vacancies === 1 ? '' : 's'} ({r!.filled} filled) · from <button className="text-brand-600 hover:underline cursor-pointer" onClick={() => go(`recruitment/${id}`)}>{r!.reqId}</button></p></div>
        {r!.canManage && !closed && <div className="flex flex-wrap gap-2">
          {r!.status === 'approved' && <button className={btnPrimary} onClick={() => act('publish', 'Job is open and live on the career page')}><Play className="w-4 h-4" />Publish</button>}
          {r!.status === 'published' && <button className={btnGhost} onClick={() => act('hold', 'Job is on hold and off the career page')}><Pause className="w-4 h-4" />Put on hold</button>}
          {r!.status === 'on_hold' && <button className={btnPrimary} onClick={() => act('resume', 'Job is open again')}><Play className="w-4 h-4" />Resume</button>}
          <button className={btnGhost} onClick={archive}><Archive className="w-4 h-4" />Archive</button>
        </div>}
      </div>
      {r!.status === 'approved' && <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 text-sm text-sky-800 dark:text-sky-300"><b>Draft.</b> This job is not on the career page yet. Check the hiring flow and application form, then publish.</div>}
      <div className={card}>
        <div className="px-4 pt-2"><Tabs tabs={[{ key: 'candidates', label: 'Candidates', count: r!.applications }, { key: 'flow', label: 'Hiring flow' }, { key: 'form', label: 'Application form' }, ...(can('offerManage') ? [{ key: 'offers', label: 'Offers' }] : []), { key: 'details', label: 'Details' }]} value={tab} onChange={setTab} /></div>
        <div className="p-5">
          {tab === 'candidates' && <JobCandidates reqId={id} />}
          {tab === 'flow' && <JobFlow r={r!} canEdit={r!.canManage && !closed} />}
          {tab === 'form' && (
            <div className="space-y-6">
              <div>
                <div className="flex items-center justify-between mb-3"><h2 className="font-semibold text-sm">Screening questions</h2>{r!.canManage && !closed && <button className={btnGhost} onClick={() => setQ('new')}><Plus className="w-4 h-4" />Add question</button>}</div>
                {!r!.questions.length ? <p className="text-sm text-slate-500">No screening questions for this role.</p> : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">{r!.questions.map((x: Row) => (
                    <li key={x.id} className="py-2 flex flex-wrap items-center gap-2 text-sm"><span className="flex-1 min-w-48">{x.text}</span><Chip s={x.type} tone="bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300" />{x.required && <Chip s="mandatory" tone="bg-sky-50 text-sky-700" />}{x.knockout && <Chip s={`knockout: ${x.knockoutAnswers.join('/')}`} tone="bg-rose-50 text-rose-700" />}
                      {r!.canManage && !closed && <><button className={btnGhost} onClick={() => setQ(x)}>Edit</button><button className="text-rose-600 cursor-pointer" aria-label="Remove question" onClick={() => delQ(x)}><Trash2 className="w-4 h-4" /></button></>}</li>))}</ul>)}
              </div>
              {r!.canManage && !closed && <div><h2 className="font-semibold text-sm mb-1">Additional application fields</h2><p className="text-xs text-slate-500 mb-3">Name, email, phone, location, resume, education and experience are always on the form.</p><FormFields r={r!} onSaved={reload} /></div>}
            </div>)}
          {tab === 'offers' && <JobOffers r={r!} closed={closed} />}
          {tab === 'details' && (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Item label="Designation" value={r!.designation} /><Item label="Employment type" value={L(r!.employmentType)} /><Item label="Work mode" value={L(r!.workMode)} /><Item label="Location" value={r!.location} />
              <Item label="Experience" value={r!.expMin != null || r!.expMax != null ? `${r!.expMin ?? 0}–${r!.expMax ?? '+'} yrs` : ''} /><Item label="Salary budget" value={r!.salaryMin != null || r!.salaryMax != null ? `₹${(r!.salaryMin ?? 0).toLocaleString('en-IN')} – ₹${(r!.salaryMax ?? 0).toLocaleString('en-IN')}` : ''} />
              <Item label="Reporting manager" value={r!.reportingManager} /><Item label="Priority" value={L(r!.priority)} />
              <Item label="Target joining" value={r!.targetJoiningDate ? fmtDate(r!.targetJoiningDate) : ''} /><Item label="Published" value={r!.publishedAt ? fmtDate(r!.publishedAt) : ''} /><Item label="Hiring reason" value={`${L(r!.hiringReason)}${r!.replacing ? ` (${r!.replacing})` : ''}`} /><Item label="Skills" value={r!.skills.join(', ')} />
              <div className="sm:col-span-2 lg:col-span-4"><Item label="Description" value={<span className="whitespace-pre-line font-normal">{r!.description}</span>} /></div>
              <div className="sm:col-span-2 lg:col-span-4"><Item label="Qualifications" value={r!.qualifications} /></div>
            </div>)}
        </div>
      </div>
      {q && <QuestionForm reqId={id} q={q === 'new' ? undefined : q} onClose={() => setQ(null)} onSaved={() => { setQ(null); reload(); }} />}
    </div>
  );
};

// ---------- one candidate's application ----------
const ROUND_BADGE: Record<string, [string, string]> = {
  scheduled: ['Scheduled', 'bg-sky-50 text-sky-700'], pending: ['Waiting for candidate to pick a time', 'bg-amber-50 text-amber-700'], rescheduled: ['Reschedule requested', 'bg-violet-50 text-violet-700'],
  feedback_pending: ['Feedback pending', 'bg-orange-50 text-orange-700'], completed: ['Completed', 'bg-emerald-50 text-emerald-700'],
};

export const ApplicationPage: React.FC<{ id: string }> = ({ id }) => {
  const toast = useToast();
  const { can } = useAuth();
  const { data: a, error, loading, reload } = useAsync(() => api<Row>(`/recruitment/applications/${id}`), [id]);
  const stages = useAsync(() => api<Row>('/recruitment/stages'), []);
  const rounds = useAsync(() => (a && can('interviewManage') ? api<Row>(`/interviews/rounds${qs({ requisitionId: a.requisitionId })}`) : Promise.resolve({ items: [] })), [a?.requisitionId]);
  const interviews = useAsync(() => api<Row>(`/interviews/schedules${qs({ applicationId: id })}`).catch(() => ({ items: [] })), [id]);
  const offers = useAsync(() => (can('offerManage') ? api<Row>(`/offers${qs({ applicationId: id })}`) : Promise.resolve({ items: [] })), [id]);
  const [tab, setTab] = useState('overview');
  const [move, setMove] = useState(false);
  const [sched, setSched] = useState(false);
  const [openSched, setOpenSched] = useState('');
  const [offerFor, setOfferFor] = useState(false);
  const [openOffer, setOpenOffer] = useState('');
  const [dnote, setDnote] = useState('');
  const refresh = () => { reload(); interviews.reload(); offers.reload(); };
  if (loading && !a) return <Spinner />;
  if (error) return <div className="space-y-3"><ErrorState error={error} /><button className={btnGhost} onClick={() => go('candidates')}>Back</button></div>;
  const list: Row[] = stages.data?.items || [];
  const stageRow = list.find((s) => s.name === a!.stage);
  const rejected = stageRow?.kind === 'rejected', hired = stageRow?.kind === 'hired';
  const steps = flowSteps(list, rounds.data?.items || []);
  // where the candidate stands in the flow; a rejected candidate is shown where they were when they were rejected
  const lastOpen = rejected ? [...a!.history].reverse().find((h: Row) => h.to === a!.stage)?.from : a!.stage;
  const scheds: Row[] = interviews.data?.items || [];
  const latest = (rid: string) => scheds.filter((s) => s.roundId === rid && s.status !== 'cancelled').sort((x, y) => +new Date(y.start || 0) - +new Date(x.start || 0))[0];
  const atInterview = !!lastOpen && isInterview({ name: lastOpen });
  const curIdx = steps.findIndex((s) => (s.kind === 'round' || s.kind === 'decision' ? atInterview : s.name === lastOpen));
  const roundSteps = steps.filter((s) => s.kind === 'round');
  const decision = a!.selection?.decision;
  const roundDone = (s: Step) => latest(s.round!.id)?.status === 'completed';
  const activeRound = roundSteps.find((s) => !roundDone(s) && !(curIdx > steps.indexOf(s) && !latest(s.round!.id)));
  const allRoundsDone = !activeRound;
  const offer = (offers.data?.items || [])[0];
  const decide = async (d: string) => {
    try { await api(`/interviews/applications/${id}/decision`, 'POST', { decision: d, note: dnote }); toast('Decision recorded'); setDnote(''); refresh(); }
    catch (x) { toast(x instanceof ApiError && x.fields ? (Object.values(x.fields)[0] as string) : fail(x), 'error'); }
  };
  const complete = async (sid: string) => { try { await api(`/interviews/schedules/${sid}/complete`, 'POST', {}); toast('Round marked completed'); refresh(); } catch (x) { toast(fail(x), 'error'); } };
  const items: FlowItem[] = [...steps.map((s, i): FlowItem => {
    const here = i === curIdx;
    if (s.kind === 'stage') {
      const done = hired || curIdx > i;
      return { key: s.key, title: s.name, state: s.stage!.kind === 'hired' ? (hired ? 'done' : 'upcoming') : done ? 'done' : here && !rejected ? 'current' : 'upcoming', badge: here && !rejected && !hired ? 'Current stage' : undefined, tone: 'bg-brand-50 text-brand-700' };
    }
    if (s.kind === 'round') {
      const sc = latest(s.round!.id);
      const [label, tone] = sc ? ROUND_BADGE[sc.status] || [L(sc.status), ''] : curIdx > i ? ['Skipped', 'bg-slate-100 text-slate-500'] : activeRound === s ? ['Pending for scheduling', 'bg-amber-50 text-amber-700'] : ['Not started', 'bg-slate-100 text-slate-500'];
      const state = sc?.status === 'completed' || (!sc && curIdx > i) ? 'done' : activeRound === s && !rejected && !hired ? 'current' : 'upcoming';
      return { key: s.key, title: s.name, state, badge: sc?.status === 'scheduled' && sc.start ? `Scheduled · ${fmtDateTime(sc.start)}` : label, tone,
        detail: sc ? <><div>{s.round!.durationMin} min · {L(sc.platform)}{sc.interviewers?.length ? ` · Panel: ${sc.interviewers.map((p: Row) => p.name).join(', ')}` : ''}</div></> : <div>{s.round!.durationMin} min · {L(s.round!.platform)}</div>,
        actions: can('interviewManage') && !rejected && !hired ? <>
          {!sc && activeRound === s && <button className={btnPrimary} onClick={() => setSched(true)}>Schedule interview</button>}
          {sc && <button className={btnGhost} onClick={() => setOpenSched(sc.id)}>{sc.status === 'completed' ? 'View feedback' : 'Open'}</button>}
          {sc && ['scheduled', 'feedback_pending'].includes(sc.status) && <button className={btnGhost} onClick={() => complete(sc.id)}>Mark as completed</button>}
        </> : sc ? <button className={btnGhost} onClick={() => setOpenSched(sc.id)}>Open</button> : undefined };
    }
    if (s.kind === 'decision') {
      const state = decision === 'select' ? 'done' : decision === 'reject' ? 'bad' : allRoundsDone && !rejected && !hired && curIdx >= 0 ? 'current' : 'upcoming';
      return { key: s.key, title: s.name, state, badge: decision ? L(decision === 'select' ? 'selected' : decision === 'hold' ? 'on_hold' : 'rejected') : allRoundsDone ? 'Waiting for a decision' : 'After the last round', tone: decision === 'select' ? 'bg-emerald-50 text-emerald-700' : decision === 'reject' ? 'bg-rose-50 text-rose-700' : decision === 'hold' ? 'bg-orange-50 text-orange-700' : 'bg-slate-100 text-slate-500',
        detail: a!.selection?.note ? <div>“{a!.selection.note}”</div> : undefined,
        actions: can('interviewManage') && !rejected && !hired && decision !== 'select' && allRoundsDone ? <div className="flex flex-wrap items-center gap-2"><input aria-label="Decision note" className={`${inputCls} w-56`} placeholder="Note (required to reject)" value={dnote} onChange={(e) => setDnote(e.target.value)} /><button className={btnPrimary} onClick={() => decide('select')}>Select</button><button className={btnGhost} onClick={() => decide('hold')}>Hold</button><button className={btnDanger} onClick={() => decide('reject')}>Reject</button></div> : undefined };
    }
    // offer
    const live = offer && !['declined', 'expired', 'withdrawn'].includes(offer.status);
    return { key: s.key, title: s.name, state: offer?.status === 'accepted' || hired || curIdx > i ? 'done' : decision === 'select' && !rejected && !hired ? 'current' : here && !rejected ? 'current' : 'upcoming',
      badge: offer ? L(offer.status) : decision === 'select' ? 'Pending' : 'After selection', tone: offer?.status === 'accepted' ? 'bg-emerald-50 text-emerald-700' : offer ? 'bg-brand-50 text-brand-700' : 'bg-amber-50 text-amber-700',
      detail: offer ? <div>Version {offer.version} · ₹{(offer.totalPay || 0).toLocaleString('en-IN')} a year</div> : undefined,
      actions: can('offerManage') ? <>{offer && <button className={btnGhost} onClick={() => setOpenOffer(offer.id)}>Open offer</button>}{decision === 'select' && !live && !rejected && !hired && <button className={btnPrimary} onClick={() => setOfferFor(true)}>Prepare offer</button>}</> : undefined };
  })];
  const download = (d: Row) => { location.href = `/api/recruitment/documents/${d.id}`; };
  return (
    <div className="space-y-5">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go(`jobs/${a!.requisitionId}`)}><ArrowLeft className="w-4 h-4" />{a!.job || 'Job'}</button>
      <section className={`${card} p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0"><Avatar name={a!.name || '?'} size={56} />
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold tracking-tight">{a!.name}</h1><Chip s={a!.stage} tone={rejected ? 'bg-rose-50 text-rose-700' : hired ? 'bg-emerald-50 text-emerald-700' : undefined} /></div>
              <p className="text-sm text-slate-500">{a!.job} · <button className="text-brand-600 hover:underline cursor-pointer" onClick={() => go(`jobs/${a!.requisitionId}`)}>{a!.reqId?.replace(/^REQ/, 'JOB')}</button></p></div></div>
          {a!.canManage && <button className={btnPrimary} onClick={() => setMove(true)}>Move stage</button>}
        </div>
        <div className="mt-4 flex flex-wrap gap-x-8 gap-y-2 text-sm text-slate-600 dark:text-slate-300"><span>{a!.phone || 'No phone'}</span><span>{a!.email}</span><span>{a!.location || 'No location'}</span><span>Applied {fmtDate(a!.appliedAt)}</span><span>{L(a!.source)}</span></div>
      </section>
      {a!.knockoutFailed && <div className="flex gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><div><b>Flagged: failed a knockout question.</b> The application is kept for your review.<ul className="list-disc ml-4">{a!.knockoutReasons.map((x: string) => <li key={x}>{x}</li>)}</ul></div></div>}
      {!!a!.possibleDuplicates.length && <div className="flex gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 text-sm"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><div><b>Possible duplicate profile:</b> {a!.possibleDuplicates.map((d: Row) => `${d.name} (${d.email})`).join('; ')}</div></div>}
      {rejected && <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300 text-sm"><b>Rejected.</b> {a!.rejectionReason || ''}</div>}
      <div className={card}>
        <div className="px-4 pt-2"><Tabs tabs={[{ key: 'overview', label: 'Hiring flow' }, { key: 'details', label: 'Application' }, { key: 'activity', label: 'Activity' }]} value={tab} onChange={setTab} /></div>
        <div className="p-5">
          {tab === 'overview' && (rounds.loading || stages.loading ? <Spinner /> : <FlowStepper items={items} />)}
          {tab === 'details' && (
            <div className="space-y-4 text-sm">
              <div className="grid gap-3 sm:grid-cols-3"><Item label="Email" value={a!.email} /><Item label="Phone" value={a!.phone} /><Item label="Location" value={a!.location} /><Item label="Portfolio" value={a!.portfolioUrl} /></div>
              {!!a!.documents.length && <div className="flex flex-wrap gap-2">{a!.documents.map((d: Row) => <button key={d.id} className={btnGhost} onClick={() => download(d)}><Download className="w-4 h-4" />{d.name}{d.replaced ? ' (replaced)' : ''}</button>)}</div>}
              {!!a!.education.length && <Item label="Education" value={a!.education.map((e: Row) => [e.degree, e.institution, e.year].filter(Boolean).join(', ')).join(' | ')} />}
              {!!a!.experience.length && <Item label="Experience" value={a!.experience.map((e: Row) => [e.title, e.company, [e.from, e.to].filter(Boolean).join('–')].filter(Boolean).join(', ')).join(' | ')} />}
              {!!a!.answers.length && <div><div className="text-xs text-slate-500 mb-1">Screening answers</div><ul className="space-y-1">{a!.answers.map((x: Row, i: number) => <li key={i}>{x.question}: <b>{x.answer}</b>{x.knockout && !x.passed && <span className="text-rose-600"> ✕ failed</span>}</li>)}</ul></div>}
              {!!Object.keys(a!.additional || {}).length && <Item label="Additional" value={Object.entries(a!.additional).map(([k, val]) => `${L(k)}: ${val}`).join(' · ')} />}
            </div>)}
          {tab === 'activity' && (
            <div className="space-y-4 text-sm">
              <div><div className="text-xs text-slate-500 mb-1">Stage history</div><ul className="space-y-1">{a!.history.map((h: Row, i: number) => <li key={i}>{h.from ? `${h.from} → ` : ''}<b>{h.to}</b> <span className="text-xs text-slate-500">{h.by || 'System'} · {fmtDateTime(h.at)}{h.note ? ` · ${h.note}` : ''}</span></li>)}</ul></div>
              <div><div className="text-xs text-slate-500 mb-1">Emails sent to the candidate</div>{!a!.communications.length ? <p className="text-slate-500">None yet.</p> : <ul className="space-y-1">{a!.communications.map((c: Row, i: number) => <li key={i}>{c.subject} <span className="text-xs text-slate-500">{fmtDateTime(c.at)} · {L(c.delivery)}</span></li>)}</ul>}</div>
              {!!a!.previousApplications.length && <div><div className="text-xs text-slate-500 mb-1">Other applications by this candidate</div><ul>{a!.previousApplications.map((p: Row) => <li key={p.id}><button className="text-brand-600 hover:underline cursor-pointer" onClick={() => go(`application/${p.id}`)}>{p.reqId} {p.job}</button> · <Chip s={p.stage} /></li>)}</ul></div>}
            </div>)}
        </div>
      </div>
      {move && <MoveStage id={id} a={a!} stages={list} onClose={() => setMove(false)} onMoved={() => { setMove(false); refresh(); }} />}
      {sched && <ScheduleForm app={a!} onClose={() => setSched(false)} onSaved={() => { setSched(false); refresh(); }} />}
      {openSched && <ScheduleModal id={openSched} onClose={() => setOpenSched('')} onChanged={refresh} />}
      {offerFor && <OfferForm app={a!} onClose={() => setOfferFor(false)} onSaved={(oid) => { setOfferFor(false); refresh(); setOpenOffer(oid); }} />}
      {openOffer && <OfferModal id={openOffer} onClose={() => setOpenOffer('')} onChanged={refresh} />}
    </div>
  );
};

const MoveStage: React.FC<{ id: string; a: Row; stages: Row[]; onClose: () => void; onMoved: () => void }> = ({ id, a, stages, onClose, onMoved }) => {
  const toast = useToast();
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api<Row>(`/recruitment/applications/${id}/stage`, 'POST', { stage: to, note, notifyCandidate: notify }); toast(r.delivery === 'not_configured' ? 'Moved. Email is not configured, so the candidate was not emailed.' : 'Stage updated'); onMoved(); }
    catch (x) { toast(x instanceof ApiError && x.fields ? (Object.values(x.fields)[0] as string) : fail(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Move ${a.name}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Move to stage" required><select className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Select…</option>{stages.filter((s) => s.name !== a.stage).map((s) => <option key={s.name}>{s.name}</option>)}</select></Field>
        <Field label={stages.find((s) => s.name === to)?.kind === 'rejected' ? 'Reason for rejection (required)' : 'Note (optional)'}><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Email the candidate about this change</label>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!to || busy}>Move</button></div>
      </form>
    </Modal>
  );
};
