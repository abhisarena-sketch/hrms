import React, { useState } from 'react';
import { ArrowLeft, Briefcase, CheckCircle2, Clock, Plus, Users } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, isoDate, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useDebounced, useToast,
} from '../components/ui';
import { Bar, Chip, fail, go, Item, JOB_STATUSES, JobChip, L, Opts, Row, Tabs, Tile, useOptions } from './recruitUi';

// ---------- requisitions ----------
const blank = { title: '', departmentId: '', designationId: '', vacancies: '1', employmentType: 'full_time', workMode: 'onsite', locationId: '', description: '', skills: '', qualifications: '', expMin: '', expMax: '', salaryMin: '', salaryMax: '', hiringReason: 'new_role', replacing: '', reportingManagerId: '', targetJoiningDate: '', priority: 'medium' };

const RequisitionForm: React.FC<{ initial?: Row; id?: string; onClose: () => void; onSaved: (id: string) => void }> = ({ initial, id, onClose, onSaved }) => {
  const toast = useToast();
  const opts = useOptions();
  const [v, setV] = useState<Row>(initial ? { ...blank, ...initial, skills: (initial.skills || []).join(', '), targetJoiningDate: isoDate(initial.targetJoiningDate), departmentId: initial.departmentId || '', designationId: initial.designationId || '', locationId: initial.locationId || '', reportingManagerId: initial.reportingManagerId || '' } : blank);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, val: string) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const o = opts.data;
  const inp = (k: string, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}, required = false) => <Field label={label} error={errors[k]} required={required}><input className={inputCls} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)} {...p} /></Field>;
  const sel = (k: string, label: string, children: React.ReactNode, required = false) => <Field label={label} error={errors[k]} required={required}><select className={inputCls} value={v[k] ?? ''} onChange={(e) => set(k, e.target.value)}>{children}</select></Field>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api<Row>(`/recruitment/requisitions${id ? '/' + id : ''}`, id ? 'PUT' : 'POST', v); toast(id ? 'Requisition updated' : 'Requisition created'); onSaved(r.id); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Modal title={id ? 'Edit requisition' : 'New requisition'} onClose={onClose} size="lg">
      {!o ? <Spinner /> : (
        <form onSubmit={submit} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            {inp('title', 'Job title', {}, true)}
            {sel('departmentId', 'Department', <Opts list={o.departments} />, true)}
            {sel('designationId', 'Designation', <Opts list={o.designations} blank="None" />)}
            {inp('vacancies', 'Number of vacancies', { type: 'number', min: 1 }, true)}
            {sel('employmentType', 'Employment type', o.employmentTypes.map((t: string) => <option key={t} value={t}>{L(t)}</option>), true)}
            {sel('workMode', 'Work mode', o.workModes.map((t: string) => <option key={t} value={t}>{L(t)}</option>), true)}
            {sel('locationId', 'Location', <Opts list={o.locations} blank="None" />)}
            {sel('reportingManagerId', 'Reporting manager', <Opts list={o.employees} blank="None" />)}
            {inp('expMin', 'Experience from (years)', { type: 'number', min: 0, step: 0.5 })}
            {inp('expMax', 'Experience to (years)', { type: 'number', min: 0, step: 0.5 })}
            {inp('salaryMin', 'Salary budget from (₹ / year)', { type: 'number', min: 0 })}
            {inp('salaryMax', 'Salary budget to (₹ / year)', { type: 'number', min: 0 })}
            {sel('hiringReason', 'Hiring reason', <><option value="new_role">New Role</option><option value="replacement">Replacement</option></>, true)}
            {v.hiringReason === 'replacement' ? inp('replacing', 'Replacing (name / employee ID)') : <div />}
            {inp('targetJoiningDate', 'Target joining date', { type: 'date' })}
            {sel('priority', 'Priority', o.priorities.map((t: string) => <option key={t} value={t}>{L(t)}</option>))}
          </div>
          <Field label="Job description" required error={errors.description}><textarea className={inputCls} rows={5} value={v.description} onChange={(e) => set('description', e.target.value)} /></Field>
          <Field label="Required skills" hint="Comma separated" error={errors.skills}><input className={inputCls} value={v.skills} onChange={(e) => set('skills', e.target.value)} /></Field>
          <Field label="Qualifications" error={errors.qualifications}><textarea className={inputCls} rows={2} value={v.qualifications} onChange={(e) => set('qualifications', e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{id ? 'Save' : 'Create draft'}</button></div>
        </form>
      )}
    </Modal>
  );
};

const REQ_TABS = [{ key: '', label: 'All' }, { key: 'draft', label: 'Draft' }, { key: 'pending_approval', label: 'Pending approval' }, { key: 'jobs', label: 'Approved' }, { key: 'rejected', label: 'Rejected' }];

export const RequisitionsPage: React.FC<{ id?: string }> = ({ id }) => {
  const { can } = useAuth();
  const [f, setF] = useState({ tab: '', q: '' });
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(false);
  const dq = useDebounced(f.q);
  const pending = useAsync(() => api<Row>('/recruitment/approvals/pending'), [id]);
  const sum = useAsync(() => api<Row>('/recruitment/requisitions-summary'), [id]);
  const list = useAsync(() => api<Row>('/recruitment/requisitions' + qs({ ...(f.tab === 'jobs' ? { jobs: 'true' } : { status: f.tab }), q: dq, page })), [f.tab, dq, page]);
  if (id) return <RequisitionDetail key={id} id={id} />;
  const st: Row = sum.data?.status || {};
  const approved = JOB_STATUSES.reduce((t, k) => t + (st[k] || 0), 0);
  const counts: Record<string, number> = { '': Object.values(st).reduce((t: number, n) => t + (n as number), 0), draft: st.draft || 0, pending_approval: st.pending_approval || 0, jobs: approved, rejected: st.rejected || 0 };
  return (
    <div className="space-y-5">
      <PageHeader title="Requisitions" subtitle="Raise a hiring request. Once every approver signs off, a job opening is created for it automatically." actions={can('requisitionCreate') ? <button className={btnPrimary} onClick={() => setForm(true)}><Plus className="w-4 h-4" />Raise requisition</button> : undefined} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Total requisitions" value={counts['']} icon={<Briefcase className="w-5 h-5" />} tone="bg-brand-50 text-brand-600 dark:bg-brand-500/10" />
        <Tile label="Awaiting approval" value={counts.pending_approval} icon={<Clock className="w-5 h-5" />} tone="bg-amber-50 text-amber-600 dark:bg-amber-500/10" />
        <Tile label="Jobs created" value={approved} hint="approved requisitions" icon={<CheckCircle2 className="w-5 h-5" />} tone="bg-emerald-50 text-emerald-600 dark:bg-emerald-500/10" />
        <Tile label="Positions" value={sum.data?.positions ?? 0} hint={`${sum.data?.filled ?? 0} filled`} icon={<Users className="w-5 h-5" />} tone="bg-violet-50 text-violet-600 dark:bg-violet-500/10" />
      </div>
      {!!pending.data?.items.length && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-sm">
          <b>Waiting for your approval:</b>{' '}{pending.data.items.map((p: Row) => <button key={p.id} className="underline mr-3 cursor-pointer" onClick={() => go(`recruitment/${p.requisitionId}`)}>{p.reqId} {p.title} ({p.stage})</button>)}
        </div>
      )}
      <div className={card}>
        <div className="px-4 pt-2 flex flex-wrap items-center justify-between gap-2">
          <Tabs tabs={REQ_TABS.map((t) => ({ ...t, count: sum.data ? counts[t.key] : undefined }))} value={f.tab} onChange={(tab) => { setF({ ...f, tab }); setPage(1); }} />
          <SearchBox label="Search requisitions" value={f.q} onChange={(q) => { setF({ ...f, q }); setPage(1); }} />
        </div>
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No requisitions" hint="Raise one to start hiring." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm"><Th cols={['Requisition', 'Positions', 'Priority', 'Approvals', 'Status', 'Job opening', 'Raised']} />
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
                <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`recruitment/${r.id}`)}>
                  <td className="px-4 py-3"><div className="font-medium">{r.title}</div><div className="text-xs text-slate-500">{r.reqId} · {r.department || '—'}</div></td>
                  <td className="px-4 py-3">{r.vacancies}</td>
                  <td className="px-4 py-3">{L(r.priority)}</td>
                  <td className="px-4 py-3">{r.approvalsTotal ? <div className="space-y-1"><Bar done={r.approvalsDone} total={r.approvalsTotal} /><div className="text-xs text-slate-500">{r.approvalsDone} of {r.approvalsTotal} approved</div></div> : <span className="text-xs text-slate-400">Not submitted</span>}</td>
                  <td className="px-4 py-3"><Chip s={JOB_STATUSES.includes(r.status) ? 'approved' : r.status} /></td>
                  <td className="px-4 py-3">{JOB_STATUSES.includes(r.status) ? <button className="text-brand-600 hover:underline cursor-pointer text-left" onClick={(e) => { e.stopPropagation(); go(`jobs/${r.id}`); }}>{r.jobCode} <JobChip status={r.status} /></button> : <span className="text-xs text-slate-400">After approval</span>}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-slate-500">{fmtDate(r.createdAt)}</td></tr>))}</tbody></table>
            <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
          </div>
        )}
      </div>
      {form && <RequisitionForm onClose={() => setForm(false)} onSaved={(rid) => { setForm(false); go(`recruitment/${rid}`); }} />}
    </div>
  );
};

const RequisitionDetail: React.FC<{ id: string }> = ({ id }) => {
  const toast = useToast();
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/recruitment/requisitions/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  const [comment, setComment] = useState('');
  if (loading && !r) return <Spinner />;
  if (error) return <div className="space-y-3"><ErrorState error={error} /><button className={btnGhost} onClick={() => go('recruitment')}>Back</button></div>;
  const act = async (path: string, body?: unknown, ok?: string) => { try { await api(`/recruitment/requisitions/${id}/${path}`, 'POST', body ?? {}); if (ok) toast(ok); setComment(''); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const approve = async (a: Row, verdict: 'approve' | 'reject') => {
    if (verdict === 'reject' && !comment.trim()) return toast('Add a comment explaining the rejection', 'error');
    await act(`approvals/${a.id}/${verdict}`, { comments: comment }, verdict === 'approve' ? 'Approved' : 'Rejected');
  };
  const isJob = JOB_STATUSES.includes(r!.status);
  return (
    <div className="space-y-5">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go('recruitment')}><ArrowLeft className="w-4 h-4" />Requisitions</button>
      <PageHeader title={r!.title} subtitle={`${r!.reqId} · ${r!.department || ''} · ${r!.vacancies} vacanc${r!.vacancies === 1 ? 'y' : 'ies'}`} actions={<>
        <Chip s={isJob ? 'approved' : r!.status} />
        {r!.canEdit && <button className={btnGhost} onClick={() => setEdit(true)}>Edit</button>}
        {r!.canEdit && <button className={btnPrimary} onClick={() => act('submit', {}, 'Submitted for approval')}>Submit for approval</button>}
      </>} />
      {isJob && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30">
          <div className="text-sm"><b className="text-emerald-800 dark:text-emerald-300">Approved. Job {r!.jobCode} was created.</b><div className="text-emerald-700 dark:text-emerald-400">Set up the hiring flow, publish it to the career page and track candidates from the job.</div></div>
          <button className={btnPrimary} onClick={() => go(`jobs/${id}`)}>Open job <JobChip status={r!.status} /></button>
        </div>)}
      <div className="grid gap-5 lg:grid-cols-3">
        <section className={`${card} p-5 lg:col-span-2 grid gap-4 sm:grid-cols-2 content-start`}>
          <Item label="Designation" value={r!.designation} /><Item label="Employment type" value={L(r!.employmentType)} /><Item label="Work mode" value={L(r!.workMode)} /><Item label="Location" value={r!.location} />
          <Item label="Experience" value={r!.expMin != null || r!.expMax != null ? `${r!.expMin ?? 0}–${r!.expMax ?? '+'} yrs` : ''} /><Item label="Salary budget" value={r!.salaryMin != null || r!.salaryMax != null ? `₹${(r!.salaryMin ?? 0).toLocaleString('en-IN')} – ₹${(r!.salaryMax ?? 0).toLocaleString('en-IN')}` : ''} />
          <Item label="Hiring reason" value={`${L(r!.hiringReason)}${r!.replacing ? ` (${r!.replacing})` : ''}`} /><Item label="Reporting manager" value={r!.reportingManager} />
          <Item label="Target joining" value={r!.targetJoiningDate ? fmtDate(r!.targetJoiningDate) : ''} /><Item label="Priority" value={L(r!.priority)} />
          <div className="sm:col-span-2"><Item label="Description" value={<span className="whitespace-pre-line font-normal">{r!.description}</span>} /></div>
          <Item label="Skills" value={r!.skills.join(', ')} /><Item label="Qualifications" value={r!.qualifications} />
        </section>
        <section className={`${card} p-5 content-start`}>
          <h2 className="font-semibold text-sm mb-4">Approvals</h2>
          {!r!.approvals.length ? <p className="text-sm text-slate-500">Not submitted yet. Submit the requisition and it goes to each approver in turn.</p> : (
            <ol className="space-y-4">{r!.approvals.map((a: Row) => (
              <li key={a.id} className="flex gap-3 text-sm">
                <span className={`w-6 h-6 rounded-full text-xs flex items-center justify-center shrink-0 ${a.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : a.status === 'rejected' ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 dark:bg-slate-800 text-slate-500'}`}>{a.status === 'approved' ? '✓' : a.status === 'rejected' ? '✕' : a.sequence}</span>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="flex items-center justify-between gap-2"><span className="font-medium">{a.stage}</span><Chip s={a.status} /></div>
                  <div className="text-xs text-slate-500">{a.approver}</div>
                  {a.decidedAt && <div className="text-xs text-slate-500">{a.decidedByName} · {fmtDateTime(a.decidedAt)}{a.comments ? ` · “${a.comments}”` : ''}</div>}
                  {a.canDecide && <div className="space-y-2 pt-1"><input aria-label="Comment" placeholder="Comment (required to reject)" className={inputCls} value={comment} onChange={(e) => setComment(e.target.value)} /><div className="flex gap-2"><button className={btnPrimary} onClick={() => approve(a, 'approve')}>Approve</button><button className={btnDanger} onClick={() => approve(a, 'reject')}>Reject</button></div></div>}
                </div>
              </li>))}</ol>)}
        </section>
      </div>
      {edit && <RequisitionForm id={id} initial={r!} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
    </div>
  );
};

// ---------- pipeline and candidate database ----------
const Card: React.FC<{ a: Row; onOpen: () => void }> = ({ a, onOpen }) => (
  <button onClick={onOpen} className="w-full text-left p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-brand-400 cursor-pointer">
    <div className="text-sm font-medium truncate">{a.name}</div><div className="text-xs text-slate-500 truncate">{a.job}</div>
    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400"><span>{fmtDate(a.stageChangedAt)}</span><span className="flex gap-1">{a.knockoutFailed && <span className="text-rose-600" title="Failed a knockout question">⚑</span>}{a.duplicate && <span className="text-amber-600" title="Possible duplicate">⧉</span>}</span></div>
  </button>
);

export const PipelinePage: React.FC<{ initialReq?: string }> = ({ initialReq = '' }) => {
  const [req, setReq] = useState(initialReq);
  const reqs = useAsync(() => api<Row>('/recruitment/requisitions?jobs=true&limit=100'), []);
  const board = useAsync(() => api<Row>('/recruitment/pipeline' + qs({ requisitionId: req })), [req]);
  return (
    <div className="space-y-4">
      <PageHeader title="Candidate Pipeline" subtitle="Open a card to review, move or reject a candidate" actions={<FilterSelect label="All jobs" value={req} onChange={setReq} options={(reqs.data?.items || []).filter((r: Row) => r.applications).map((r: Row) => ({ value: r.id, label: `${r.jobCode} ${r.title}` }))} />} />
      {board.loading && !board.data ? <Spinner /> : board.error ? <ErrorState error={board.error} onRetry={board.reload} /> : (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {board.data!.columns.map((c: Row) => (
            <div key={c.stage} className="w-64 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800/50 p-2">
              <div className="flex items-center justify-between px-1 mb-2"><span className="text-sm font-semibold">{c.stage}</span><span className="text-xs text-slate-500">{c.total}</span></div>
              <div className="space-y-2">{c.items.map((a: Row) => <Card key={a.id} a={a} onOpen={() => go(`application/${a.id}`)} />)}{c.total > c.items.length && <p className="text-xs text-slate-500 px-1">+{c.total - c.items.length} more — search under Candidates</p>}</div>
            </div>))}
        </div>)}
    </div>
  );
};

export const CandidatesPage: React.FC = () => {
  const [f, setF] = useState({ q: '', duplicates: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const dq = useDebounced(f.q);
  const list = useAsync(() => api<Row>('/recruitment/candidates' + qs({ q: dq, duplicates: f.duplicates, page })), [dq, f.duplicates, page]);
  return (
    <div className="space-y-4">
      <PageHeader title="Candidate Database" subtitle="Every person who has applied, with their application history" />
      <div className="flex flex-wrap gap-2">
        <SearchBox label="Search candidates" value={f.q} onChange={(q) => { setF({ ...f, q }); setPage(1); }} />
        <FilterSelect label="All candidates" value={f.duplicates} onChange={(duplicates) => { setF({ ...f, duplicates }); setPage(1); }} options={[{ value: 'true', label: 'Possible duplicates only' }]} />
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No candidates" /> : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm"><Th cols={['Name', 'Email', 'Phone', 'Location', 'Source', 'Applications', 'Updated']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((c: Row) => (
              <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => setOpen(c.id)}>
                <td className="px-4 py-2.5 font-medium">{c.name} {c.duplicate && <span title="Possible duplicate" className="text-amber-600">⧉</span>}</td><td className="px-4 py-2.5">{c.email}</td><td className="px-4 py-2.5 whitespace-nowrap">{c.phone}</td>
                <td className="px-4 py-2.5">{c.location}</td><td className="px-4 py-2.5">{L(c.source)}</td><td className="px-4 py-2.5">{c.applications}</td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(c.updatedAt)}</td></tr>))}</tbody></table>
          <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
        </div>)}
      {open && <CandidateModal id={open} onClose={() => setOpen('')} />}
    </div>
  );
};

const CandidateModal: React.FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const c = useAsync(() => api<Row>(`/recruitment/candidates/${id}`), [id]);
  return (
    <Modal title={c.data?.name || 'Candidate'} onClose={onClose} size="lg">
      {c.loading && !c.data ? <Spinner /> : c.error ? <ErrorState error={c.error} /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3"><Item label="Email" value={c.data!.email} /><Item label="Phone" value={c.data!.phone} /><Item label="Location" value={c.data!.location} /><Item label="Source" value={L(c.data!.source)} /><Item label="Created" value={fmtDate(c.data!.createdAt)} /><Item label="Updated" value={fmtDate(c.data!.updatedAt)} /></div>
          {!!c.data!.possibleDuplicates.length && <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300"><b>Possible duplicates:</b> {c.data!.possibleDuplicates.map((d: Row) => `${d.name} (${d.email}, ${d.phone})`).join('; ')}</div>}
          <div><div className="text-xs text-slate-500 mb-1">Application history</div><ul className="divide-y divide-slate-100 dark:divide-slate-800">{c.data!.applications.map((a: Row) => <li key={a.id} className="py-2 flex items-center justify-between gap-2"><span>{a.reqId} · {a.job} <span className="text-xs text-slate-500">{fmtDate(a.appliedAt)}</span></span><span className="flex items-center gap-2"><Chip s={a.stage} /><button className={btnGhost} onClick={() => go(`application/${a.id}`)}>Open</button></span></li>)}</ul></div>
        </div>)}
    </Modal>
  );
};
