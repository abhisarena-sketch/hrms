import React, { useState } from 'react';
import { AlertTriangle, ArrowLeft, Download, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, isoDate, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import { RoundsSection, ScheduleForm, ScheduleModal, Chip as IChip } from './Interviews';
import { OfferForm, OfferModal } from './Offers';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Pagination, SearchBox, Spinner, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';

type Row = Record<string, any>;
const go = (path: string) => { location.hash = `#/${path}`; };
const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
const TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600', pending_approval: 'bg-amber-50 text-amber-700', approved: 'bg-sky-50 text-sky-700', rejected: 'bg-rose-50 text-rose-700', published: 'bg-emerald-50 text-emerald-700', closed: 'bg-slate-100 text-slate-500',
  pending: 'bg-amber-50 text-amber-700',
};
const Chip: React.FC<{ s: string; tone?: string }> = ({ s, tone }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${tone || TONE[s] || 'bg-brand-50 text-brand-700'}`}>{L(s)}</span>;
const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium break-words">{value || '—'}</div></div>;
const useOptions = () => useAsync(() => api<Row>('/recruitment/options'), []);
const Opts: React.FC<{ list?: { value: string; label: string }[]; blank?: string }> = ({ list = [], blank = 'Select…' }) => <><option value="">{blank}</option>{list.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</>;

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

export const RequisitionsPage: React.FC<{ id?: string }> = ({ id }) => {
  const { can } = useAuth();
  const [f, setF] = useState({ status: '', q: '' });
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(false);
  const dq = useDebounced(f.q);
  const pending = useAsync(() => api<Row>('/recruitment/approvals/pending'), [id]);
  const list = useAsync(() => api<Row>('/recruitment/requisitions' + qs({ status: f.status, q: dq, page })), [f.status, dq, page]);
  if (id) return <RequisitionDetail key={id} id={id} />;
  return (
    <div className="space-y-4">
      <PageHeader title="Job Requisitions" subtitle="Raise, approve and publish openings" actions={can('requisitionCreate') ? <button className={btnPrimary} onClick={() => setForm(true)}><Plus className="w-4 h-4" />New requisition</button> : undefined} />
      {!!pending.data?.items.length && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-sm">
          <b>Waiting for your approval:</b>{' '}{pending.data.items.map((p: Row) => <button key={p.id} className="underline mr-3 cursor-pointer" onClick={() => go(`recruitment/${p.requisitionId}`)}>{p.reqId} {p.title} ({p.stage})</button>)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <SearchBox label="Search requisitions" value={f.q} onChange={(q) => { setF({ ...f, q }); setPage(1); }} />
        <FilterSelect label="All statuses" value={f.status} onChange={(status) => { setF({ ...f, status }); setPage(1); }} options={['draft', 'pending_approval', 'approved', 'rejected', 'published', 'closed'].map((s) => ({ value: s, label: L(s) }))} />
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No requisitions" /> : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm"><Th cols={['ID', 'Title', 'Department', 'Vacancies', 'Priority', 'Status', 'Applications']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
              <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`recruitment/${r.id}`)}>
                <td className="px-4 py-2.5 whitespace-nowrap">{r.reqId}</td><td className="px-4 py-2.5 font-medium">{r.title}</td><td className="px-4 py-2.5">{r.department}</td><td className="px-4 py-2.5">{r.vacancies}</td>
                <td className="px-4 py-2.5">{L(r.priority)}</td><td className="px-4 py-2.5"><Chip s={r.status} /></td><td className="px-4 py-2.5">{r.applications}</td></tr>))}</tbody></table>
          <Pagination page={list.data!.page} pages={list.data!.pages} total={list.data!.total} onPage={setPage} />
        </div>
      )}
      {form && <RequisitionForm onClose={() => setForm(false)} onSaved={(rid) => { setForm(false); go(`recruitment/${rid}`); }} />}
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

// Everyone who applied to this job; opening a row gives the same review / move / interview / offer modal as the pipeline.
const JobCandidates: React.FC<{ reqId: string }> = ({ reqId }) => {
  const [open, setOpen] = useState('');
  const apps = useAsync(() => api<Row>(`/recruitment/applications${qs({ requisitionId: reqId, limit: 200 })}`), [reqId]);
  const stages = useAsync(() => api<Row>('/recruitment/stages'), []);
  const items: Row[] = apps.data?.items || [];
  return (
    <section className={`${card} p-5`}>
      <div className="flex items-center justify-between mb-3"><h2 className="font-semibold text-sm">Candidates{apps.data ? ` (${apps.data.total})` : ''}</h2>{items.length > 0 && <button className={btnGhost} onClick={() => go(`pipeline?req=${reqId}`)}>Open pipeline</button>}</div>
      {apps.loading && !apps.data ? <Spinner /> : apps.error ? <ErrorState error={apps.error} onRetry={apps.reload} /> : !items.length ? <p className="text-sm text-slate-500">No applications for this job yet.</p> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">{items.map((a) => (
          <li key={a.id} className="py-2 flex flex-wrap items-center gap-2 text-sm">
            <span className="flex-1 min-w-48 font-medium">{a.name} <span className="font-normal text-xs text-slate-500">{a.email}</span></span>
            {a.knockoutFailed && <span className="text-rose-600" title="Failed a knockout question">⚑</span>}
            <Chip s={a.stage} /><span className="text-xs text-slate-500">{fmtDate(a.appliedAt)}</span>
            <button className={btnGhost} onClick={() => setOpen(a.id)}>Open</button>
          </li>))}</ul>)}
      {open && <ApplicationModal id={open} stages={(stages.data?.items || []).map((s: Row) => ({ name: s.name, kind: s.kind }))} onClose={() => setOpen('')} onChanged={apps.reload} />}
    </section>
  );
};

const RequisitionDetail: React.FC<{ id: string }> = ({ id }) => {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { data: r, error, loading, reload } = useAsync(() => api<Row>(`/recruitment/requisitions/${id}`), [id]);
  const [edit, setEdit] = useState(false);
  const [q, setQ] = useState<Row | 'new' | null>(null);
  const [comment, setComment] = useState('');
  if (loading && !r) return <Spinner />;
  if (error) return <div className="space-y-3"><ErrorState error={error} /><button className={btnGhost} onClick={() => go('recruitment')}>Back</button></div>;
  const act = async (path: string, body?: unknown, ok?: string) => { try { await api(`/recruitment/requisitions/${id}/${path}`, 'POST', body ?? {}); if (ok) toast(ok); setComment(''); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const approve = async (a: Row, verdict: 'approve' | 'reject') => {
    if (verdict === 'reject' && !comment.trim()) return toast('Add a comment explaining the rejection', 'error');
    await act(`approvals/${a.id}/${verdict}`, { comments: comment }, verdict === 'approve' ? 'Approved' : 'Rejected');
  };
  const delQ = async (qq: Row) => { if (await confirm({ title: 'Remove question', message: `Remove "${qq.text}"? Answers already given are kept.`, danger: true, confirmLabel: 'Remove' })) { try { await api(`/recruitment/requisitions/${id}/questions/${qq.id}`, 'DELETE'); reload(); } catch (x) { toast(fail(x), 'error'); } } };
  const closed = r!.status === 'closed';
  return (
    <div className="space-y-5">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go('recruitment')}><ArrowLeft className="w-4 h-4" />Requisitions</button>
      <PageHeader title={`${r!.reqId} · ${r!.title}`} subtitle={`${r!.department || ''} · ${r!.vacancies} vacanc${r!.vacancies === 1 ? 'y' : 'ies'}`} actions={<>
        <Chip s={r!.status} />
        {r!.canEdit && <button className={btnGhost} onClick={() => setEdit(true)}>Edit</button>}
        {r!.canEdit && <button className={btnPrimary} onClick={() => act('submit', {}, 'Submitted for approval')}>Submit for approval</button>}
        {r!.canManage && r!.status === 'approved' && <button className={btnPrimary} onClick={() => act('publish', {}, 'Job published to the career page')}>Publish</button>}
        {r!.canManage && r!.status === 'published' && <button className={btnGhost} onClick={() => act('unpublish', {}, 'Job taken off the career page')}>Unpublish</button>}
        {r!.canManage && ['approved', 'published'].includes(r!.status) && <button className={btnGhost} onClick={async () => { if (await confirm({ title: 'Close job', message: 'Close this job? It will leave the career page.', confirmLabel: 'Close job' })) act('close', {}, 'Job closed'); }}>Close</button>}
        {r!.applications > 0 && <button className={btnGhost} onClick={() => go(`pipeline?req=${id}`)}>Pipeline ({r!.applications})</button>}
      </>} />
      <div className={`${card} p-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4`}>
        <Item label="Designation" value={r!.designation} /><Item label="Employment type" value={L(r!.employmentType)} /><Item label="Work mode" value={L(r!.workMode)} /><Item label="Location" value={r!.location} />
        <Item label="Experience" value={r!.expMin != null || r!.expMax != null ? `${r!.expMin ?? 0}–${r!.expMax ?? '+'} yrs` : ''} /><Item label="Salary budget" value={r!.salaryMin != null || r!.salaryMax != null ? `₹${(r!.salaryMin ?? 0).toLocaleString('en-IN')} – ₹${(r!.salaryMax ?? 0).toLocaleString('en-IN')}` : ''} />
        <Item label="Hiring reason" value={`${L(r!.hiringReason)}${r!.replacing ? ` (${r!.replacing})` : ''}`} /><Item label="Reporting manager" value={r!.reportingManager} />
        <Item label="Target joining" value={r!.targetJoiningDate ? fmtDate(r!.targetJoiningDate) : ''} /><Item label="Priority" value={L(r!.priority)} /><Item label="Published" value={r!.publishedAt ? fmtDate(r!.publishedAt) : ''} />
        <div className="sm:col-span-2 lg:col-span-4"><Item label="Description" value={<span className="whitespace-pre-line font-normal">{r!.description}</span>} /></div>
        <Item label="Skills" value={r!.skills.join(', ')} /><div className="sm:col-span-2"><Item label="Qualifications" value={r!.qualifications} /></div>
      </div>

      <section className={`${card} p-5`}>
        <h2 className="font-semibold text-sm mb-3">Approvals</h2>
        {!r!.approvals.length ? <p className="text-sm text-slate-500">Not submitted yet. A job cannot be published until every approval is complete.</p> : (
          <ol className="space-y-3">{r!.approvals.map((a: Row) => (
            <li key={a.id} className="flex flex-wrap items-start gap-3 text-sm">
              <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 text-xs flex items-center justify-center shrink-0">{a.sequence}</span>
              <div className="flex-1 min-w-48"><div className="font-medium">{a.stage} <span className="font-normal text-slate-500">· {a.approver}</span></div>{a.decidedAt && <div className="text-xs text-slate-500">{a.decidedByName} · {fmtDateTime(a.decidedAt)}{a.comments ? ` · “${a.comments}”` : ''}</div>}</div>
              <Chip s={a.status} />
              {a.canDecide && <div className="w-full sm:w-auto flex flex-wrap gap-2"><input aria-label="Comment" placeholder="Comment (required to reject)" className={`${inputCls} w-full sm:w-64`} value={comment} onChange={(e) => setComment(e.target.value)} /><button className={btnPrimary} onClick={() => approve(a, 'approve')}>Approve</button><button className={btnDanger} onClick={() => approve(a, 'reject')}>Reject</button></div>}
            </li>))}</ol>)}
      </section>

      <section className={`${card} p-5`}>
        <div className="flex items-center justify-between mb-3"><h2 className="font-semibold text-sm">Screening questions</h2>{r!.canManage && !closed && <button className={btnGhost} onClick={() => setQ('new')}><Plus className="w-4 h-4" />Add question</button>}</div>
        {!r!.questions.length ? <p className="text-sm text-slate-500">No screening questions for this role.</p> : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">{r!.questions.map((x: Row) => (
            <li key={x.id} className="py-2 flex flex-wrap items-center gap-2 text-sm"><span className="flex-1 min-w-48">{x.text}</span><Chip s={x.type} tone="bg-slate-100 text-slate-600" />{x.required && <Chip s="mandatory" tone="bg-sky-50 text-sky-700" />}{x.knockout && <Chip s={`knockout: ${x.knockoutAnswers.join('/')}`} tone="bg-rose-50 text-rose-700" />}
              {r!.canManage && !closed && <><button className={btnGhost} onClick={() => setQ(x)}>Edit</button><button className="text-rose-600 cursor-pointer" aria-label="Remove question" onClick={() => delQ(x)}><Trash2 className="w-4 h-4" /></button></>}</li>))}</ul>)}
      </section>
      {can('recruitmentCandidates') && <JobCandidates reqId={id} />}
      {can('interviewManage') && !closed && ['approved', 'published'].includes(r!.status) && <RoundsSection reqId={id} />}
      {r!.canManage && !closed && <section className={`${card} p-5`}><h2 className="font-semibold text-sm mb-1">Additional application fields</h2><p className="text-xs text-slate-500 mb-3">Name, email, phone, location, resume, education and experience are always on the form.</p><FormFields r={r!} onSaved={reload} /></section>}

      {edit && <RequisitionForm id={id} initial={r!} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {q && <QuestionForm reqId={id} q={q === 'new' ? undefined : q} onClose={() => setQ(null)} onSaved={() => { setQ(null); reload(); }} />}
    </div>
  );
};

// ---------- applications: pipeline and candidates ----------
const ApplicationModal: React.FC<{ id: string; stages: Row[]; onClose: () => void; onChanged: () => void }> = ({ id, stages, onClose, onChanged }) => {
  const toast = useToast();
  const { data: a, error, loading, reload } = useAsync(() => api<Row>(`/recruitment/applications/${id}`), [id]);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const { can } = useAuth();
  const [sched, setSched] = useState(false);
  const [openSched, setOpenSched] = useState('');
  const [offerFor, setOfferFor] = useState(false);
  const [openOffer, setOpenOffer] = useState('');
  const [dnote, setDnote] = useState('');
  const interviews = useAsync(() => api<Row>(`/interviews/schedules${qs({ applicationId: id })}`).catch(() => ({ items: [] })), [id]);
  const offers = useAsync(() => (can('offerManage') ? api<Row>(`/offers${qs({ applicationId: id })}`) : Promise.resolve({ items: [] })), [id]);
  const decide = async (decision: string) => {
    try { await api(`/interviews/applications/${id}/decision`, 'POST', { decision, note: dnote }); toast('Decision recorded'); setDnote(''); reload(); onChanged(); }
    catch (x) { toast(x instanceof ApiError && x.fields ? Object.values(x.fields)[0] : fail(x), 'error'); }
  };
  const move = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api<Row>(`/recruitment/applications/${id}/stage`, 'POST', { stage: to, note, notifyCandidate: notify }); toast(r.delivery === 'not_configured' ? 'Moved. Email is not configured, so the candidate was not emailed.' : 'Stage updated'); setTo(''); setNote(''); reload(); onChanged(); }
    catch (x) { toast(x instanceof ApiError && x.fields ? Object.values(x.fields)[0] : fail(x), 'error'); } finally { setBusy(false); }
  };
  const download = (d: Row) => { location.href = `/api/recruitment/documents/${d.id}`; };
  return (
    <Modal title={a ? `${a.name} · ${a.job}` : 'Application'} onClose={onClose} size="lg">
      {loading && !a ? <Spinner /> : error ? <ErrorState error={error} /> : (
        <div className="space-y-4 text-sm">
          {a!.knockoutFailed && <div className="flex gap-2 p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><div><b>Flagged: failed a knockout question.</b> The application is kept for your review.<ul className="list-disc ml-4">{a!.knockoutReasons.map((x: string) => <li key={x}>{x}</li>)}</ul></div></div>}
          {!!a!.possibleDuplicates.length && <div className="flex gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /><div><b>Possible duplicate profile:</b> {a!.possibleDuplicates.map((d: Row) => `${d.name} (${d.email})`).join('; ')}</div></div>}
          <div className="grid gap-3 sm:grid-cols-3"><Item label="Email" value={a!.email} /><Item label="Phone" value={a!.phone} /><Item label="Location" value={a!.location} /><Item label="Stage" value={<Chip s={a!.stage} />} /><Item label="Source" value={L(a!.source)} /><Item label="Applied" value={fmtDateTime(a!.appliedAt)} /><Item label="Portfolio" value={a!.portfolioUrl} /></div>
          {!!a!.documents.length && <div className="flex flex-wrap gap-2">{a!.documents.map((d: Row) => <button key={d.id} className={btnGhost} onClick={() => download(d)}><Download className="w-4 h-4" />{d.name}{d.replaced ? ' (replaced)' : ''}</button>)}</div>}
          {!!a!.education.length && <Item label="Education" value={a!.education.map((e: Row) => [e.degree, e.institution, e.year].filter(Boolean).join(', ')).join(' | ')} />}
          {!!a!.experience.length && <Item label="Experience" value={a!.experience.map((e: Row) => [e.title, e.company, [e.from, e.to].filter(Boolean).join('–')].filter(Boolean).join(', ')).join(' | ')} />}
          {!!a!.answers.length && <div><div className="text-xs text-slate-500 mb-1">Screening answers</div><ul className="space-y-1">{a!.answers.map((x: Row, i: number) => <li key={i}>{x.question}: <b>{x.answer}</b>{x.knockout && !x.passed && <span className="text-rose-600"> ✕ failed</span>}</li>)}</ul></div>}
          {!!Object.keys(a!.additional || {}).length && <Item label="Additional" value={Object.entries(a!.additional).map(([k, val]) => `${L(k)}: ${val}`).join(' · ')} />}
          {a!.canManage && (
            <form onSubmit={move} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="grid gap-2 sm:grid-cols-3">
                <select aria-label="Move to stage" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Move to…</option>{stages.filter((s) => s.name !== a!.stage).map((s) => <option key={s.name}>{s.name}</option>)}</select>
                <input aria-label="Note" className={`${inputCls} sm:col-span-2`} placeholder={stages.find((s) => s.name === to)?.kind === 'rejected' ? 'Reason for rejection (required)' : 'Note (optional)'} value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
              <div className="flex items-center justify-between"><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Email the candidate about this change</label><button className={btnPrimary} disabled={!to || busy}>Move</button></div>
            </form>)}
          {can('interviewManage') && (
            <div className="space-y-2">
              <div className="flex items-center justify-between"><div className="text-xs text-slate-500">Interviews</div><button className={btnGhost} onClick={() => setSched(true)}><Plus className="w-4 h-4" />Schedule interview</button></div>
              {!interviews.data?.items.length ? <p className="text-slate-500">No interviews yet.</p> : <ul className="space-y-1">{interviews.data.items.map((s: Row) => <li key={s.id} className="flex items-center justify-between gap-2"><span>{s.round} <span className="text-xs text-slate-500">{s.start ? fmtDateTime(s.start) : 'no time yet'}</span></span><span className="flex items-center gap-2"><IChip s={s.status} /><button className={btnGhost} onClick={() => setOpenSched(s.id)}>Open</button></span></li>)}</ul>}
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs text-slate-500">Selection decision{a!.selection?.decision ? ` · current: ${L(a!.selection.decision)}` : ''}</div>
                <input aria-label="Decision note" className={inputCls} placeholder="Note (required to reject)" value={dnote} onChange={(e) => setDnote(e.target.value)} />
                <div className="flex flex-wrap gap-2"><button className={btnPrimary} onClick={() => decide('select')}>Select</button><button className={btnGhost} onClick={() => decide('hold')}>Hold</button><button className={btnDanger} onClick={() => decide('reject')}>Reject</button></div>
              </div>
            </div>)}
          {can('offerManage') && (a!.selection?.decision === 'select' || !!offers.data?.items.length) && (
            <div className="space-y-2"><div className="flex items-center justify-between"><div className="text-xs text-slate-500">Offers</div>{a!.selection?.decision === 'select' && !offers.data?.items.some((x: Row) => !['accepted', 'declined', 'expired', 'withdrawn'].includes(x.status)) && <button className={btnPrimary} onClick={() => setOfferFor(true)}>Prepare offer</button>}</div>
              <ul className="space-y-1">{(offers.data?.items || []).map((x: Row) => <li key={x.id} className="flex items-center justify-between gap-2">v{x.version} · ₹{(x.totalPay || 0).toLocaleString('en-IN')}<span className="flex items-center gap-2"><IChip s={x.status} /><button className={btnGhost} onClick={() => setOpenOffer(x.id)}>Open</button></span></li>)}</ul></div>)}
          <div><div className="text-xs text-slate-500 mb-1">Stage history</div><ul className="space-y-1">{a!.history.map((h: Row, i: number) => <li key={i}>{h.from ? `${h.from} → ` : ''}<b>{h.to}</b> <span className="text-xs text-slate-500">{h.by || 'System'} · {fmtDateTime(h.at)}{h.note ? ` · ${h.note}` : ''}</span></li>)}</ul></div>
          <div><div className="text-xs text-slate-500 mb-1">Emails sent to the candidate</div>{!a!.communications.length ? <p className="text-slate-500">None yet.</p> : <ul className="space-y-1">{a!.communications.map((c: Row, i: number) => <li key={i}>{c.subject} <span className="text-xs text-slate-500">{fmtDateTime(c.at)} · {L(c.delivery)}</span></li>)}</ul>}</div>
          {!!a!.previousApplications.length && <div><div className="text-xs text-slate-500 mb-1">Other applications by this candidate</div><ul>{a!.previousApplications.map((p: Row) => <li key={p.id}>{p.reqId} {p.job} · <Chip s={p.stage} /></li>)}</ul></div>}
        </div>)}
      {sched && a && <ScheduleForm app={a} onClose={() => setSched(false)} onSaved={() => { setSched(false); interviews.reload(); reload(); onChanged(); }} />}
      {openSched && <ScheduleModal id={openSched} onClose={() => setOpenSched('')} onChanged={() => { interviews.reload(); reload(); onChanged(); }} />}
      {offerFor && a && <OfferForm app={a} onClose={() => setOfferFor(false)} onSaved={(oid) => { setOfferFor(false); offers.reload(); setOpenOffer(oid); }} />}
      {openOffer && <OfferModal id={openOffer} onClose={() => setOpenOffer('')} onChanged={() => { offers.reload(); reload(); onChanged(); }} />}
    </Modal>
  );
};

const Card: React.FC<{ a: Row; onOpen: () => void }> = ({ a, onOpen }) => (
  <button onClick={onOpen} className="w-full text-left p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-brand-400 cursor-pointer">
    <div className="text-sm font-medium truncate">{a.name}</div><div className="text-xs text-slate-500 truncate">{a.job}</div>
    <div className="flex items-center justify-between mt-1 text-[11px] text-slate-400"><span>{fmtDate(a.stageChangedAt)}</span><span className="flex gap-1">{a.knockoutFailed && <span className="text-rose-600" title="Failed a knockout question">⚑</span>}{a.duplicate && <span className="text-amber-600" title="Possible duplicate">⧉</span>}</span></div>
  </button>
);

export const PipelinePage: React.FC<{ initialReq?: string }> = ({ initialReq = '' }) => {
  const [req, setReq] = useState(initialReq);
  const [open, setOpen] = useState('');
  const reqs = useAsync(() => api<Row>('/recruitment/requisitions?limit=100'), []);
  const board = useAsync(() => api<Row>('/recruitment/pipeline' + qs({ requisitionId: req })), [req]);
  const stages = (board.data?.columns || []).map((c: Row) => ({ name: c.stage, kind: c.kind }));
  return (
    <div className="space-y-4">
      <PageHeader title="Candidate Pipeline" subtitle="Open a card to review, move or reject a candidate" actions={<FilterSelect label="All jobs" value={req} onChange={setReq} options={(reqs.data?.items || []).filter((r: Row) => r.applications).map((r: Row) => ({ value: r.id, label: `${r.reqId} ${r.title}` }))} />} />
      {board.loading && !board.data ? <Spinner /> : board.error ? <ErrorState error={board.error} onRetry={board.reload} /> : (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {board.data!.columns.map((c: Row) => (
            <div key={c.stage} className="w-64 shrink-0 rounded-xl bg-slate-100 dark:bg-slate-800/50 p-2">
              <div className="flex items-center justify-between px-1 mb-2"><span className="text-sm font-semibold">{c.stage}</span><span className="text-xs text-slate-500">{c.total}</span></div>
              <div className="space-y-2">{c.items.map((a: Row) => <Card key={a.id} a={a} onOpen={() => setOpen(a.id)} />)}{c.total > c.items.length && <p className="text-xs text-slate-500 px-1">+{c.total - c.items.length} more — search under Candidates</p>}</div>
            </div>))}
        </div>)}
      {open && <ApplicationModal id={open} stages={stages} onClose={() => setOpen('')} onChanged={board.reload} />}
    </div>
  );
};

export const CandidatesPage: React.FC = () => {
  const [f, setF] = useState({ q: '', duplicates: '' });
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState('');
  const dq = useDebounced(f.q);
  const list = useAsync(() => api<Row>('/recruitment/candidates' + qs({ q: dq, duplicates: f.duplicates, page })), [dq, f.duplicates, page]);
  const stages = useAsync(() => api<Row>('/recruitment/stages'), []);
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
      {open && <CandidateModal id={open} stages={stages.data?.items || []} onClose={() => setOpen('')} />}
    </div>
  );
};

const CandidateModal: React.FC<{ id: string; stages: Row[]; onClose: () => void }> = ({ id, stages, onClose }) => {
  const c = useAsync(() => api<Row>(`/recruitment/candidates/${id}`), [id]);
  const [app, setApp] = useState('');
  return (
    <Modal title={c.data?.name || 'Candidate'} onClose={onClose} size="lg">
      {c.loading && !c.data ? <Spinner /> : c.error ? <ErrorState error={c.error} /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3"><Item label="Email" value={c.data!.email} /><Item label="Phone" value={c.data!.phone} /><Item label="Location" value={c.data!.location} /><Item label="Source" value={L(c.data!.source)} /><Item label="Created" value={fmtDate(c.data!.createdAt)} /><Item label="Updated" value={fmtDate(c.data!.updatedAt)} /></div>
          {!!c.data!.possibleDuplicates.length && <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300"><b>Possible duplicates:</b> {c.data!.possibleDuplicates.map((d: Row) => `${d.name} (${d.email}, ${d.phone})`).join('; ')}</div>}
          <div><div className="text-xs text-slate-500 mb-1">Application history</div><ul className="divide-y divide-slate-100 dark:divide-slate-800">{c.data!.applications.map((a: Row) => <li key={a.id} className="py-2 flex items-center justify-between gap-2"><span>{a.reqId} · {a.job} <span className="text-xs text-slate-500">{fmtDate(a.appliedAt)}</span></span><span className="flex items-center gap-2"><Chip s={a.stage} /><button className={btnGhost} onClick={() => setApp(a.id)}>Open</button></span></li>)}</ul></div>
        </div>)}
      {app && <ApplicationModal id={app} stages={stages} onClose={() => setApp('')} onChanged={c.reload} />}
    </Modal>
  );
};
