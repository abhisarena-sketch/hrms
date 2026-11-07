import React, { useState } from 'react';
import { Download, Eye, Plus, Trash2, UserPlus } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSize, isoDate, qs, readFile } from '../api';
import { useAuth } from '../context/AuthContext';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Spinner, Th, useAsync, useConfirm, useToast } from '../components/ui';

type Row = Record<string, any>;
const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
const TONE: Record<string, string> = { pending: 'bg-slate-100 text-slate-600', submitted: 'bg-sky-50 text-sky-700', under_review: 'bg-amber-50 text-amber-700', verified: 'bg-emerald-50 text-emerald-700', needs_correction: 'bg-orange-50 text-orange-700',
  rejected: 'bg-rose-50 text-rose-700', not_started: 'bg-slate-100 text-slate-600', in_progress: 'bg-sky-50 text-sky-700', action_required: 'bg-orange-50 text-orange-700', ready: 'bg-emerald-50 text-emerald-700', completed: 'bg-emerald-50 text-emerald-700', in_review: 'bg-sky-50 text-sky-700' };
const Chip: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${TONE[s] || 'bg-brand-50 text-brand-700'}`}>{L(s)}</span>;
const Tile: React.FC<{ label: string; n: number; tone?: string }> = ({ label, n, tone }) => <div className={`${card} p-3`}><div className={`text-2xl font-semibold ${tone || ''}`}>{n}</div><div className="text-xs text-slate-500">{label}</div></div>;
const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => <div><div className="text-xs text-slate-500">{label}</div><div className="text-sm font-medium break-words">{value || '—'}</div></div>;
const Tabs: React.FC<{ tabs: string[]; value: string; onChange: (t: string) => void }> = ({ tabs, value, onChange }) => <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">{tabs.map((t) => <button key={t} onClick={() => onChange(t)} className={`px-3 py-2 text-sm cursor-pointer border-b-2 -mb-px ${t === value ? 'border-brand-600 text-brand-700 font-medium' : 'border-transparent text-slate-500'}`}>{t}</button>)}</div>;

// ---------- one joiner ----------
const ReviewButtons: React.FC<{ item: Row; path: string; onDone: () => void }> = ({ item, path, onDone }) => {
  const toast = useToast();
  const [remarks, setRemarks] = useState('');
  const go = async (action: string) => { try { await api(path, 'POST', { action, remarks }); toast(action === 'verified' ? 'Verified' : action === 'under_review' ? 'Marked under review' : 'The candidate has been asked to fix this'); setRemarks(''); onDone(); } catch (x) { toast(fail(x), 'error'); } };
  if (item.status === 'pending') return null;
  return (
    <div className="flex flex-wrap gap-2 items-center mt-2">
      <input aria-label="Remarks" placeholder="Remarks (required to request a correction or reject)" className={`${inputCls} flex-1 min-w-48`} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      <button className={btnGhost} onClick={() => go('under_review')}>Under review</button><button className={btnPrimary} onClick={() => go('verified')}>Verify</button>
      <button className={btnGhost} onClick={() => go('needs_correction')}>Needs correction</button><button className={btnDanger} onClick={() => go('rejected')}>Reject</button>
    </div>
  );
};

const GuideEditor: React.FC<{ c: Row; onSaved: () => void }> = ({ c, onSaved }) => {
  const toast = useToast();
  const g = c.guide || {};
  const [v, setV] = useState<Row>({ reportingTime: '', officeAddress: '', mapUrl: '', workMode: '', dressCode: '', notes: '', schedule: [], hrContact: {}, buddy: {}, reportingManager: {}, published: false, ...g });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const person = (k: string, label: string) => (
    <fieldset className="grid gap-2 sm:grid-cols-3"><legend className="text-xs font-medium mb-1">{label}</legend>
      {['name', 'email', 'phone'].map((f) => <input key={f} aria-label={`${label} ${f}`} placeholder={L(f)} className={inputCls} value={v[k]?.[f] || ''} onChange={(e) => setV({ ...v, [k]: { ...v[k], [f]: e.target.value } })} />)}</fieldset>);
  const save = async (publish: boolean) => {
    try { await api(`/onboarding/cases/${c.id}/guide`, 'PUT', { ...v, published: publish, wasPublished: !!g.published }); toast(publish ? 'Guide published to the candidate' : 'Draft saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Reporting time"><input className={inputCls} value={v.reportingTime || ''} onChange={(e) => setV({ ...v, reportingTime: e.target.value })} /></Field>
        <Field label="Work mode"><input className={inputCls} value={v.workMode || ''} onChange={(e) => setV({ ...v, workMode: e.target.value })} /></Field>
        <Field label="Office address" className="sm:col-span-2"><textarea className={inputCls} rows={2} value={v.officeAddress || ''} onChange={(e) => setV({ ...v, officeAddress: e.target.value })} /></Field>
        <Field label="Location map link" error={errors.mapUrl}><input className={inputCls} placeholder="https://" value={v.mapUrl || ''} onChange={(e) => setV({ ...v, mapUrl: e.target.value })} /></Field>
        <Field label="Dress code"><input className={inputCls} value={v.dressCode || ''} onChange={(e) => setV({ ...v, dressCode: e.target.value })} /></Field>
      </div>
      <div className="space-y-2"><div className="flex items-center justify-between"><span className="text-xs font-medium">Day-1 schedule</span><button className={btnGhost} onClick={() => setV({ ...v, schedule: [...v.schedule, { time: '', activity: '' }] })}><Plus className="w-4 h-4" />Add</button></div>
        {v.schedule.map((s: Row, i: number) => <div key={i} className="flex gap-2"><input aria-label="Time" placeholder="Time" className={`${inputCls} w-28`} value={s.time} onChange={(e) => setV({ ...v, schedule: v.schedule.map((x: Row, j: number) => (j === i ? { ...x, time: e.target.value } : x)) })} /><input aria-label="Activity" placeholder="Activity" className={inputCls} value={s.activity} onChange={(e) => setV({ ...v, schedule: v.schedule.map((x: Row, j: number) => (j === i ? { ...x, activity: e.target.value } : x)) })} />
          <button aria-label="Remove" className="text-rose-600 cursor-pointer" onClick={() => setV({ ...v, schedule: v.schedule.filter((_: Row, j: number) => j !== i) })}><Trash2 className="w-4 h-4" /></button></div>)}</div>
      {person('hrContact', 'HR point of contact')}{person('buddy', 'Onboarding buddy')}{person('reportingManager', 'Reporting manager')}
      <Field label="Other notes"><textarea className={inputCls} rows={2} value={v.notes || ''} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
      <div className="flex gap-2"><button className={btnGhost} onClick={() => save(false)}>{g.published ? 'Unpublish and save' : 'Save draft'}</button><button className={btnPrimary} onClick={() => save(true)}>{g.published ? 'Save and keep published' : 'Publish to candidate'}</button></div>
      <p className="text-xs text-slate-500">{g.published ? 'The candidate can see this guide now.' : 'Hidden from the candidate until you publish it.'}</p>
    </div>
  );
};

// ---------- Day 1: Mark as Joined ----------
const JoinPanel: React.FC<{ c: Row; onDone: () => void }> = ({ c, onDone }) => {
  const { can } = useAuth();
  const toast = useToast();
  const [v, setV] = useState<Row>({ officialEmail: c.email || '', actualJoiningDate: isoDate(c.joiningDate), earlyJoining: false, earlyReason: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [pendingNow, setPendingNow] = useState<Row[] | null>(null);
  const st = useAsync(() => api<Row>(`/conversion/cases/${c.id}` + qs({ actualJoiningDate: v.actualJoiningDate, earlyJoining: v.earlyJoining ? 'true' : '' })), [c.id, v.actualJoiningDate, v.earlyJoining, c.ready]);
  const conv = st.data?.conversion;
  const pending: Row[] = pendingNow || st.data?.pending || [];
  const join = async () => {
    setBusy(true); setErrors({});
    try { await api(`/conversion/cases/${c.id}/join`, 'POST', v); toast('Marked as joined. The employee record has been created.'); setPendingNow(null); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); st.reload(); }
    finally { setBusy(false); }
  };
  const assignCtc = async () => { try { await api(`/conversion/cases/${c.id}/assign-ctc`, 'POST', {}); toast('Salary structure assigned'); onDone(); st.reload(); } catch (x) { toast(fail(x), 'error'); } };
  if (conv?.status === 'completed') return (
    <div className="p-3 rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 text-sm space-y-1">
      <div className="font-medium">Joined as {conv.employeeCode} <Chip s="completed" /></div>
      <div className="text-xs text-slate-600 dark:text-slate-300">Joining date {fmtDate(conv.actualJoiningDate)}{conv.earlyJoining ? ' (early joining)' : ''}{conv.requisition ? ` · Job: ${conv.requisition.filled} filled, ${conv.requisition.remaining} open${conv.requisition.status === 'closed' ? ' · job closed' : ''}` : ''}</div>
      <div className="text-xs">Salary structure: <b>{L(conv.ctc?.status || 'not started')}</b>{conv.ctc?.message ? ` — ${conv.ctc.message}` : ''}{conv.ctc?.status && conv.ctc.status !== 'assigned' && can('ctcAssign') && <button className={`${btnGhost} ml-2`} onClick={assignCtc}>Assign salary structure</button>}</div>
    </div>);
  return (
    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3 text-sm">
      <div className="flex items-center justify-between gap-2"><b>Day 1: Mark as Joined</b>{conv?.status === 'failed' && <Chip s="rejected" />}</div>
      {conv?.status === 'failed' && <p className="text-xs text-rose-700">The last attempt stopped at "{conv.failures?.at(-1)?.step}": {conv.failures?.at(-1)?.message}. Nothing was lost; submit again to continue.</p>}
      {pending.length > 0 ? <div><p className="text-xs font-medium text-orange-700 mb-1">Pending before this person can join:</p><ul className="text-xs list-disc pl-5 space-y-0.5">{pending.map((p, i) => <li key={i}>{p.label}{p.detail ? ` (${p.detail})` : ''}</li>)}</ul></div> : <p className="text-xs text-emerald-700">Everything required is complete.</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Official e-mail" required error={errors.officialEmail}><input type="email" className={inputCls} value={v.officialEmail} onChange={(e) => setV({ ...v, officialEmail: e.target.value })} /></Field>
        <Field label="Actual joining date" error={errors.actualJoiningDate}><input type="date" className={inputCls} value={v.actualJoiningDate} onChange={(e) => setV({ ...v, actualJoiningDate: e.target.value })} /></Field>
      </div>
      {(st.data?.allowEarlyJoining || v.earlyJoining) && <div className="space-y-2"><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={v.earlyJoining} onChange={(e) => setV({ ...v, earlyJoining: e.target.checked })} />Authorise early joining (before the scheduled date)</label>
        {v.earlyJoining && <Field label="Reason" error={errors.earlyReason}><input className={inputCls} value={v.earlyReason} onChange={(e) => setV({ ...v, earlyReason: e.target.value })} /></Field>}</div>}
      <button className={btnPrimary} disabled={busy} onClick={join}>{busy ? 'Working…' : conv?.status === 'failed' ? 'Retry Mark as Joined' : 'Mark as Joined'}</button>
    </div>);
};

const CaseModal: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const { can } = useAuth();
  const toast = useToast();
  const c = useAsync(() => api<Row>(`/onboarding/cases/${id}`), [id]);
  const forms = useAsync(() => (can('onboardingManage') ? api<Row>('/onboarding/forms') : Promise.resolve({ items: [] })), [id]);
  const [tab, setTab] = useState('Forms');
  const [revealed, setRevealed] = useState<Record<string, Row>>({});
  const [assign, setAssign] = useState('');
  const [date, setDate] = useState('');
  const reload = () => { c.reload(); onChanged(); };
  const d = c.data;
  const manage = can('onboardingManage') && d && !d.redacted;
  const reveal = async (f: Row) => { try { const r = await api<Row>(`/onboarding/cases/${id}/submissions/${f.id}/reveal`); setRevealed({ ...revealed, [f.id]: r.values }); toast('Shown once and recorded in the audit log'); } catch (x) { toast(fail(x), 'error'); } };
  const act = async (path: string, method: string, body?: unknown, ok?: string) => { try { await api(path, method, body); if (ok) toast(ok); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const tabs = ['Forms', 'Documents', 'Policies', 'Tasks', ...(manage ? ['First-day guide'] : [])];
  return (
    <Modal title={d ? `${d.candidate} · ${d.job}` : 'Joiner'} onClose={onClose} size="lg">
      {c.loading && !d ? <Spinner /> : c.error ? <ErrorState error={c.error} /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-4"><Item label="Joining" value={fmtDate(d!.joiningDate)} /><Item label="Department" value={d!.department} /><Item label="Location" value={d!.location} /><Item label="Status" value={<Chip s={d!.status} />} />
            <Item label="Candidate progress" value={`${d!.percent}%`} /><Item label="Joining readiness" value={`${d!.readyPercent}%${d!.ready ? ' · ready' : ''}`} /><Item label="HR verification" value={<Chip s={d!.verification} />} />{d!.email && <Item label="Email" value={d!.email} />}</div>
          {manage && <div className="flex flex-wrap gap-2 items-end"><Field label="Change joining date"><input type="date" className={inputCls} value={date || isoDate(d!.joiningDate)} onChange={(e) => setDate(e.target.value)} /></Field><button className={btnGhost} disabled={!date} onClick={() => act(`/onboarding/cases/${id}`, 'PUT', { joiningDate: date }, 'Joining date updated; open tasks moved')}>Update</button>
            <Field label="Assign another form"><select className={inputCls} value={assign} onChange={(e) => setAssign(e.target.value)}><option value="">Select…</option>{(forms.data?.items || []).filter((f: Row) => f.active).map((f: Row) => <option key={f._id} value={f._id}>{f.name}</option>)}</select></Field>
            <button className={btnGhost} disabled={!assign} onClick={() => { act(`/onboarding/cases/${id}/forms`, 'POST', { formIds: [assign] }, 'Form assigned'); setAssign(''); }}>Assign</button></div>}
          {can('onboardingConvert') && !d!.redacted && <JoinPanel c={d!} onDone={reload} />}
          {d!.redacted && <p className="text-xs text-slate-500">You can see progress and statuses. Form answers and documents are visible to HR only.</p>}
          <Tabs tabs={tabs} value={tab} onChange={setTab} />
          {tab === 'Forms' && <div className="space-y-3">{d!.forms.map((f: Row) => (
            <div key={f.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2"><b>{f.name}</b><Chip s={f.status} /></div>{f.remarks && <p className="text-xs text-orange-700">“{f.remarks}”</p>}
              {f.values && f.status !== 'pending' && (<>
                <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2 mt-2 text-xs">{f.sections.flatMap((s: Row) => s.fields).filter((x: Row) => x.type !== 'file').map((x: Row) => {
                  const raw = revealed[f.id]?.[x.key] ?? f.values[x.key];
                  const val = Array.isArray(raw) ? raw.map((r) => (typeof r === 'object' ? Object.values(r).filter((v) => v !== '' && v != null).join(' / ') : r)).join(' | ') : typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : raw;
                  return val === undefined || val === '' || val === null ? null : <div key={x.key}><dt className="text-slate-500">{x.label}{x.sensitive ? ' 🔒' : ''}</dt><dd>{String(val)}</dd></div>; })}</dl>
                {f.sensitiveKeys.length > 0 && can('onboardingSensitive') && !revealed[f.id] && <button className={`${btnGhost} mt-2`} onClick={() => reveal(f)}><Eye className="w-4 h-4" />Show full Aadhaar / PAN / bank details (audited)</button>}</>)}
              {manage && <ReviewButtons item={f} path={`/onboarding/cases/${id}/submissions/${f.id}/review`} onDone={reload} />}
            </div>))}</div>}
          {tab === 'Documents' && <div className="space-y-3">{d!.documents.map((x: Row) => (
            <div key={x.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2"><b>{x.label}{x.required && <span className="text-rose-500"> *</span>}</b><Chip s={x.status} /></div>
              {x.remarks && <p className="text-xs text-orange-700">“{x.remarks}”</p>}
              {x.versions?.map((v: Row) => <div key={v.version} className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-1">v{v.version} · {v.name} · {fmtSize(v.size)} · {fmtDateTime(v.uploadedAt)} · <Chip s={v.status} />{v.remarks ? ` “${v.remarks}”` : ''}
                {manage && <a className="text-brand-600 underline inline-flex items-center gap-1" href={`/api/onboarding/cases/${id}/documents/${x.id}/download?version=${v.version}`}><Download className="w-3.5 h-3.5" />Download</a>}</div>)}
              {manage && <ReviewButtons item={x} path={`/onboarding/cases/${id}/documents/${x.id}/review`} onDone={reload} />}
            </div>))}
            {manage && !!d!.verificationLog?.length && <div><div className="text-xs text-slate-500 mb-1">Verification log</div><ul className="text-xs space-y-0.5">{d!.verificationLog.map((l: Row, i: number) => <li key={i}>{fmtDateTime(l.at)} · {l.byName} · {l.itemName} · {L(l.action)}{l.remarks ? ` — ${l.remarks}` : ''}</li>)}</ul></div>}</div>}
          {tab === 'Policies' && <div className="space-y-2">{!d!.policies.length ? <p className="text-slate-500">No policies apply.</p> : d!.policies.map((p: Row) => <div key={p.id} className="flex items-center justify-between gap-2"><span>{p.name} <span className="text-xs text-slate-500">v{p.version}</span></span>{p.acknowledged ? <span className="text-xs text-emerald-700">Acknowledged {fmtDateTime(p.acknowledgedAt)}</span> : <Chip s="pending" />}</div>)}
            {manage && !!d!.acknowledgements?.length && <div className="pt-2"><div className="text-xs text-slate-500 mb-1">Acknowledgement record</div><ul className="text-xs space-y-0.5">{d!.acknowledgements.map((a: Row, i: number) => <li key={i}>{a.policy} v{a.version} · {a.name} &lt;{a.email}&gt; · {fmtDateTime(a.acknowledgedAt)}</li>)}</ul></div>}</div>}
          {tab === 'Tasks' && <ul className="divide-y divide-slate-100 dark:divide-slate-800">{d!.tasks.map((t: Row) => (
            <li key={t.id} className="py-2 flex flex-wrap items-center gap-2"><span className="flex-1 min-w-48"><b>{t.title}</b> <span className="text-xs text-slate-500">{t.ownerType === 'other' ? t.ownerLabel : L(t.ownerType)}{t.assignees.length ? ` · ${t.assignees.join(', ')}` : ''}</span>
              {t.dependsOn.length > 0 && <span className="block text-xs text-slate-500">After: {t.dependsOn.join(', ')}</span>}</span>
              <span className={`text-xs ${t.overdue ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>Due {fmtDate(t.dueDate)}</span><Chip s={t.status === 'completed' ? 'completed' : t.blocked ? 'blocked' : 'pending'} />
              {manage && t.status === 'pending' && !t.blocked && <button className={btnGhost} onClick={() => act(`/onboarding/tasks/${t.id}/complete`, 'POST', {}, 'Task completed')}>Complete</button>}
              {manage && t.status === 'completed' && <button className={btnGhost} onClick={() => act(`/onboarding/tasks/${t.id}/reopen`, 'POST', {}, 'Task reopened')}>Reopen</button>}</li>))}</ul>}
          {tab === 'First-day guide' && manage && <GuideEditor c={d!} onSaved={reload} />}
        </div>)}
    </Modal>
  );
};

// ---------- dashboard ----------
export const OnboardingDashboardPage: React.FC = () => {
  const [f, setF] = useState({ departmentId: '', locationId: '', status: '', from: '', to: '' });
  const [open, setOpen] = useState('');
  const opts = useAsync(() => api<Row>('/onboarding/options'), []);
  const list = useAsync(() => api<Row>('/onboarding/dashboard' + qs(f)), [f.departmentId, f.locationId, f.status, f.from, f.to]);
  const s = list.data?.summary;
  return (
    <div className="space-y-4">
      <PageHeader icon={<UserPlus className="w-7 h-7" />} title="Onboarding" subtitle="New joiners from offer acceptance to day one" />
      {s && <div className="grid gap-3 grid-cols-2 sm:grid-cols-4 lg:grid-cols-8"><Tile label="Joiners" n={s.total} /><Tile label="Joining in 30 days" n={s.upcoming} /><Tile label="Ready to join" n={s.ready} tone="text-emerald-600" /><Tile label="Pending forms" n={s.pendingForms} /><Tile label="Pending documents" n={s.pendingDocuments} />
        <Tile label="Need correction" n={s.needsCorrection} tone={s.needsCorrection ? 'text-orange-600' : ''} /><Tile label="Policies pending" n={s.pendingPolicies} /><Tile label="Incomplete tasks" n={s.incompleteTasks} /></div>}
      <div className="flex flex-wrap gap-2 items-end">
        <FilterSelect label="All departments" value={f.departmentId} onChange={(departmentId) => setF({ ...f, departmentId })} options={opts.data?.departments || []} />
        <FilterSelect label="All locations" value={f.locationId} onChange={(locationId) => setF({ ...f, locationId })} options={opts.data?.locations || []} />
        <FilterSelect label="Any status" value={f.status} onChange={(status) => setF({ ...f, status })} options={['not_started', 'in_progress', 'action_required', 'ready'].map((v) => ({ value: v, label: L(v) }))} />
        <label className="text-xs">Joining from <input type="date" className={`${inputCls} w-auto`} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="text-xs">to <input type="date" className={`${inputCls} w-auto`} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No joiners yet" hint="They appear here as soon as a candidate accepts and signs an offer." /> : (
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['Joiner', 'Department', 'Joining', 'Progress', 'Forms', 'Docs', 'Fix', 'Policies', 'Tasks', 'Readiness', 'Status']} />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((r: Row) => (
            <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => setOpen(r.id)}>
              <td className="px-4 py-2.5"><div className="font-medium">{r.candidate}</div><div className="text-xs text-slate-500">{r.job}</div></td><td className="px-4 py-2.5">{r.department}<div className="text-xs text-slate-500">{r.location}</div></td>
              <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(r.joiningDate)}<div className="text-xs text-slate-500">{r.daysToJoin >= 0 ? `in ${r.daysToJoin}d` : `${-r.daysToJoin}d ago`}</div></td><td className="px-4 py-2.5">{r.percent}%</td>
              <td className="px-4 py-2.5">{r.pendingForms || '—'}</td><td className="px-4 py-2.5">{r.pendingDocuments || '—'}</td><td className={`px-4 py-2.5 ${r.needsCorrection ? 'text-orange-600 font-medium' : ''}`}>{r.needsCorrection || '—'}</td><td className="px-4 py-2.5">{r.pendingPolicies || '—'}</td>
              <td className={`px-4 py-2.5 ${r.overdueTasks ? 'text-rose-600 font-medium' : ''}`}>{r.openTasks || '—'}</td><td className="px-4 py-2.5">{r.readyPercent}%</td><td className="px-4 py-2.5"><Chip s={r.status} /></td></tr>))}</tbody></table></div>)}
      {open && <CaseModal id={open} onClose={() => setOpen('')} onChanged={list.reload} />}
    </div>
  );
};

// ---------- my onboarding tasks (IT, facilities, managers...) ----------
export const OnboardingTasksPage: React.FC = () => {
  const toast = useToast();
  const list = useAsync(() => api<Row>('/onboarding/my-tasks'), []);
  const done = async (t: Row) => { try { await api(`/onboarding/tasks/${t.id}/complete`, 'POST', {}); toast('Task completed'); list.reload(); } catch (x) { toast(fail(x), 'error'); } };
  return (
    <div className="space-y-4">
      <PageHeader title="Onboarding Tasks" subtitle="Work assigned to you for new joiners" />
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="Nothing assigned to you" /> : (
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['Task', 'New joiner', 'Joining', 'Due', 'Status', '']} />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((t: Row) => (
            <tr key={t.id}><td className="px-4 py-2.5 font-medium">{t.title}</td><td className="px-4 py-2.5">{t.candidate}<div className="text-xs text-slate-500">{t.job}</div></td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(t.joiningDate)}</td>
              <td className={`px-4 py-2.5 whitespace-nowrap ${t.overdue ? 'text-rose-600 font-medium' : ''}`}>{fmtDate(t.dueDate)}</td><td className="px-4 py-2.5"><Chip s={t.status === 'completed' ? 'completed' : t.blocked ? 'blocked' : 'pending'} /></td>
              <td className="px-4 py-2.5 text-right">{t.status === 'pending' && !t.blocked && <button className={btnPrimary} onClick={() => done(t)}>Mark done</button>}</td></tr>))}</tbody></table></div>)}
    </div>
  );
};

// ---------- setup: forms, policies, task templates ----------
const BLANK_FIELD = { label: '', type: 'text', required: false, options: '', sensitive: '' };
const FormBuilder: React.FC<{ form?: Row; onClose: () => void; onSaved: () => void }> = ({ form, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState<Row>(form ? { ...form, sections: form.sections.map((s: Row) => ({ ...s, fields: s.fields.map((f: Row) => ({ ...f, options: (f.options || []).join('\n'), cols: f.fields ? f.fields.map((c: Row) => c.label).join(', ') : '' })) })) } : { name: '', description: '', kind: 'form', autoAssign: true, active: true, sections: [{ title: '', fields: [{ ...BLANK_FIELD }] }] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setField = (si: number, fi: number, patch: Row) => setV({ ...v, sections: v.sections.map((s: Row, i: number) => (i !== si ? s : { ...s, fields: s.fields.map((f: Row, j: number) => (j === fi ? { ...f, ...patch } : f)) })) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const sections = v.sections.map((s: Row) => ({ title: s.title, fields: s.fields.filter((f: Row) => f.label.trim()).map((f: Row) => ({ ...f, type: v.kind === 'documents' ? 'file' : f.type, options: String(f.options || '').split('\n').map((o) => o.trim()).filter(Boolean),
      fields: f.type === 'repeat' ? String(f.cols || '').split(',').map((c) => c.trim()).filter(Boolean).map((label) => ({ label, type: 'text' })) : undefined })) }));
    try { await api(form ? `/onboarding/forms/${form._id}` : '/onboarding/forms', form ? 'PUT' : 'POST', { ...v, sections }); toast('Form saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={form ? 'Edit form' : 'New onboarding form'} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Name" required error={errors.name}><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Kind"><select className={inputCls} value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}><option value="form">Form</option><option value="documents">Document checklist</option></select></Field></div>
        <Field label="Description"><input className={inputCls} value={v.description || ''} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        <div className="flex gap-4 text-sm"><label className="flex items-center gap-1.5"><input type="checkbox" checked={v.autoAssign} onChange={(e) => setV({ ...v, autoAssign: e.target.checked })} />Give to every new joiner</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />Active</label></div>
        {errors.sections && <p className="text-sm text-rose-600">{errors.sections}</p>}
        {v.sections.map((s: Row, si: number) => (
          <div key={si} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
            <input aria-label="Section title" placeholder="Section title" className={inputCls} value={s.title} onChange={(e) => setV({ ...v, sections: v.sections.map((x: Row, i: number) => (i === si ? { ...x, title: e.target.value } : x)) })} />
            {s.fields.map((f: Row, fi: number) => (
              <div key={fi} className="grid gap-2 sm:grid-cols-12 items-start">
                <input aria-label="Field label" placeholder="Label" className={`${inputCls} sm:col-span-4`} value={f.label} onChange={(e) => setField(si, fi, { label: e.target.value, key: undefined })} />
                {v.kind === 'form' ? <select aria-label="Field type" className={`${inputCls} sm:col-span-2`} value={f.type} onChange={(e) => setField(si, fi, { type: e.target.value })}>{['text', 'textarea', 'number', 'date', 'email', 'phone', 'select', 'radio', 'checkbox', 'multiselect', 'file', 'repeat'].map((t) => <option key={t}>{t}</option>)}</select> : <span className="sm:col-span-2 text-xs self-center text-slate-500">File upload</span>}
                {['select', 'radio', 'multiselect'].includes(f.type) ? <textarea aria-label="Options" placeholder="One option per line" rows={2} className={`${inputCls} sm:col-span-3`} value={f.options} onChange={(e) => setField(si, fi, { options: e.target.value })} />
                  : f.type === 'repeat' ? <input aria-label="Columns" placeholder="Columns, comma separated" className={`${inputCls} sm:col-span-3`} value={f.cols} onChange={(e) => setField(si, fi, { cols: e.target.value })} />
                  : f.type === 'text' && v.kind === 'form' ? <select aria-label="Sensitive" className={`${inputCls} sm:col-span-3`} value={f.sensitive || ''} onChange={(e) => setField(si, fi, { sensitive: e.target.value })}><option value="">Normal field</option>{['aadhaar', 'pan', 'bank', 'uan'].map((t) => <option key={t} value={t}>Encrypted: {t}</option>)}</select> : <span className="sm:col-span-3" />}
                <label className="sm:col-span-2 flex items-center gap-1.5 text-sm"><input type="checkbox" checked={!!f.required} onChange={(e) => setField(si, fi, { required: e.target.checked })} />Required</label>
                <button type="button" aria-label="Remove field" className="sm:col-span-1 text-rose-600 cursor-pointer" onClick={() => setV({ ...v, sections: v.sections.map((x: Row, i: number) => (i === si ? { ...x, fields: x.fields.filter((_: Row, j: number) => j !== fi) } : x)) })}><Trash2 className="w-4 h-4" /></button>
              </div>))}
            <button type="button" className={btnGhost} onClick={() => setV({ ...v, sections: v.sections.map((x: Row, i: number) => (i === si ? { ...x, fields: [...x.fields, { ...BLANK_FIELD }] } : x)) })}><Plus className="w-4 h-4" />Add field</button>
          </div>))}
        <div className="flex justify-between"><button type="button" className={btnGhost} onClick={() => setV({ ...v, sections: [...v.sections, { title: '', fields: [{ ...BLANK_FIELD }] }] })}><Plus className="w-4 h-4" />Add section</button>
          <div className="flex gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save form</button></div></div>
        <p className="text-xs text-slate-500">Changes apply to joiners assigned this form from now on. Joiners who already have it keep the version they were given.</p>
      </form>
    </Modal>
  );
};

const PolicyForm: React.FC<{ policy?: Row; onClose: () => void; onSaved: () => void }> = ({ policy, onClose, onSaved }) => {
  const toast = useToast();
  const opts = useAsync(() => api<Row>('/onboarding/options'), []);
  const [v, setV] = useState<Row>(policy ? { name: policy.name, description: policy.description || '', body: policy.body || '', departmentIds: policy.departmentIds || [] } : { name: '', description: '', body: '', departmentIds: [] });
  const [file, setFile] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(policy ? `/onboarding/policies/${policy.id}/revise` : '/onboarding/policies', 'POST', { ...v, file }); toast(policy ? `Version ${policy.version + 1} published` : 'Policy published'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={policy ? `Revise ${policy.name}` : 'New policy'} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Name" required error={errors.name}><input className={inputCls} disabled={!!policy} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <Field label="Summary"><input className={inputCls} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
        <Field label="Document (PDF or Word)" error={errors.file}><input type="file" accept=".pdf,.docx" className={inputCls} onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { setFile(await readFile(f)); } catch (x) { setErrors({ file: fail(x) }); } }} /></Field>
        <Field label="Or the policy text"><textarea className={inputCls} rows={4} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} /></Field>
        <Field label="Applies to" hint="Leave empty for everyone. Hold Ctrl/Cmd to pick several departments." error={errors.departmentIds}><select multiple className={`${inputCls} h-24`} value={v.departmentIds} onChange={(e) => setV({ ...v, departmentIds: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{(opts.data?.departments || []).map((d: Row) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></Field>
        {policy && <p className="text-xs text-slate-500">Publishing a new version asks every joiner to acknowledge it again. Earlier acknowledgements stay on record.</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Publish</button></div>
      </form>
    </Modal>
  );
};

const TemplateForm: React.FC<{ t?: Row; all: Row[]; onClose: () => void; onSaved: () => void }> = ({ t, all, onClose, onSaved }) => {
  const toast = useToast();
  const opts = useAsync(() => api<Row>('/onboarding/options'), []);
  const [v, setV] = useState<Row>(t ? { ...t } : { name: '', description: '', ownerType: 'it', ownerLabel: '', dueOffsetDays: -3, assigneeUserIds: [], dependsOn: [], active: true, mandatory: true, assignedRoles: [], departmentIds: [], locationIds: [], workModes: [] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const multi = (k: string, label: string, options: { value: string; label: string }[], hint: string) => <Field label={label} hint={hint} error={errors[k]}><select multiple className={`${inputCls} h-20`} value={v[k] || []} onChange={(e) => setV({ ...v, [k]: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(t ? `/onboarding/task-templates/${t._id}` : '/onboarding/task-templates', t ? 'PUT' : 'POST', v); toast('Task template saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={t ? 'Edit task template' : 'New task template'} onClose={onClose}>
      <form onSubmit={save} className="space-y-3">
        <Field label="Task" required error={errors.name}><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Owner" error={errors.ownerType}><select className={inputCls} value={v.ownerType} onChange={(e) => setV({ ...v, ownerType: e.target.value })}>{['it', 'facilities', 'reporting_manager', 'hr', 'other'].map((o) => <option key={o} value={o}>{o === 'it' ? 'IT' : L(o)}</option>)}</select></Field>
          {v.ownerType === 'other' && <Field label="Department" error={errors.ownerLabel}><input className={inputCls} value={v.ownerLabel || ''} onChange={(e) => setV({ ...v, ownerLabel: e.target.value })} /></Field>}
          <Field label="Due (days from joining)" hint="Negative = before joining" error={errors.dueOffsetDays}><input type="number" className={inputCls} value={v.dueOffsetDays} onChange={(e) => setV({ ...v, dueOffsetDays: e.target.value })} /></Field></div>
        {v.ownerType !== 'reporting_manager' && v.ownerType !== 'hr' && <Field label="People who work this task" error={errors.assigneeUserIds} hint="Hold Ctrl/Cmd to pick several"><select multiple className={`${inputCls} h-24`} value={v.assigneeUserIds} onChange={(e) => setV({ ...v, assigneeUserIds: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{(opts.data?.users || []).map((u: Row) => <option key={u.value} value={u.value}>{u.label}</option>)}</select></Field>}
        <Field label="Must wait for" error={errors.dependsOn}><select multiple className={`${inputCls} h-24`} value={v.dependsOn} onChange={(e) => setV({ ...v, dependsOn: Array.from(e.target.selectedOptions).map((o) => o.value) })}>{all.filter((x) => x._id !== t?._id).map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></Field>
        <fieldset className="grid gap-3 sm:grid-cols-2 border border-slate-200 dark:border-slate-800 rounded-lg p-3"><legend className="text-xs font-medium px-1">Who it applies to (leave empty for everyone)</legend>
          {multi('departmentIds', 'Departments', (opts.data?.departments || []).map((o: Row) => ({ value: o.value, label: o.label })), 'Hold Ctrl/Cmd to pick several')}
          {multi('locationIds', 'Locations', (opts.data?.locations || []).map((o: Row) => ({ value: o.value, label: o.label })), 'Hold Ctrl/Cmd to pick several')}
          {multi('workModes', 'Work modes', ['onsite', 'hybrid', 'remote'].map((m) => ({ value: m, label: L(m) })), 'Onsite, hybrid or remote')}
          {multi('assignedRoles', 'Also assign to everyone with the role', ['hr_admin', 'super_admin', 'hiring_manager', 'recruiter', 'manager'].map((m) => ({ value: m, label: L(m) })), 'Works the task alongside the people above')}</fieldset>
        <div className="flex flex-wrap gap-4"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.mandatory !== false} onChange={(e) => setV({ ...v, mandatory: e.target.checked })} />Mandatory</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />Active</label></div>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save</button></div>
      </form>
    </Modal>
  );
};

export const OnboardingSetupPage: React.FC = () => {
  const toast = useToast();
  const [tab, setTab] = useState('Forms');
  const forms = useAsync(() => api<Row>('/onboarding/forms'), []);
  const policies = useAsync(() => api<Row>('/onboarding/policies'), []);
  const templates = useAsync(() => api<Row>('/onboarding/task-templates'), []);
  const [form, setForm] = useState<Row | 'new' | null>(null);
  const [pol, setPol] = useState<Row | 'new' | null>(null);
  const [tpl, setTpl] = useState<Row | 'new' | null>(null);
  const toggle = async (p: Row) => { try { await api(`/onboarding/policies/${p.id}`, 'PUT', { active: !p.active }); policies.reload(); } catch (x) { toast(fail(x), 'error'); } };
  return (
    <div className="space-y-4">
      <PageHeader title="Onboarding Setup" subtitle="Forms, policies and department tasks for new joiners" />
      <Tabs tabs={['Forms', 'Policies', 'Task templates']} value={tab} onChange={setTab} />
      {tab === 'Forms' && <><div className="flex justify-end"><button className={btnPrimary} onClick={() => setForm('new')}><Plus className="w-4 h-4" />New form</button></div>
        <div className={card}><ul className="divide-y divide-slate-100 dark:divide-slate-800">{(forms.data?.items || []).map((f: Row) => <li key={f._id} className="p-3 flex flex-wrap items-center gap-2 text-sm"><span className="flex-1 min-w-40"><b>{f.name}</b> <span className="text-xs text-slate-500">{f.kind === 'documents' ? 'Document checklist' : 'Form'} · {f.sections.reduce((n: number, s: Row) => n + s.fields.length, 0)} fields{f.autoAssign ? ' · given to every joiner' : ''}</span></span>{!f.active && <Chip s="inactive" />}<button className={btnGhost} onClick={() => setForm(f)}>Edit</button></li>)}</ul></div></>}
      {tab === 'Policies' && <><div className="flex justify-end"><button className={btnPrimary} onClick={() => setPol('new')}><Plus className="w-4 h-4" />New policy</button></div>
        {!policies.data?.items.length ? <EmptyState title="No policies yet" hint="Upload the handbook, NDA and other policies joiners must acknowledge." /> : <div className={card}><ul className="divide-y divide-slate-100 dark:divide-slate-800">{policies.data.items.map((p: Row) => <li key={p.id} className="p-3 flex flex-wrap items-center gap-2 text-sm"><span className="flex-1 min-w-40"><b>{p.name}</b> <span className="text-xs text-slate-500">v{p.version}{p.departmentIds.length ? ` · ${p.departmentIds.length} department(s)` : ' · everyone'}</span></span>{!p.active && <Chip s="superseded" />}
          {p.hasFile && <a className={btnGhost} href={`/api/onboarding/policies/${p.id}/file`}><Download className="w-4 h-4" /></a>}{p.active && <button className={btnGhost} onClick={() => setPol(p)}>Revise</button>}{p.active && <button className={btnGhost} onClick={() => toggle(p)}>Retire</button>}</li>)}</ul></div>}</>}
      {tab === 'Task templates' && <><div className="flex justify-end"><button className={btnPrimary} onClick={() => setTpl('new')}><Plus className="w-4 h-4" />New task</button></div>
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['Task', 'Owner', 'Due', 'After', 'Status', '']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{(templates.data?.items || []).map((t: Row) => (
          <tr key={t._id}><td className="px-4 py-2.5 font-medium">{t.name}</td><td className="px-4 py-2.5">{t.ownerType === 'other' ? t.ownerLabel : t.ownerType === 'it' ? 'IT' : L(t.ownerType)}</td><td className="px-4 py-2.5">{t.dueOffsetDays < 0 ? `${-t.dueOffsetDays}d before` : t.dueOffsetDays === 0 ? 'On joining day' : `${t.dueOffsetDays}d after`}</td>
            <td className="px-4 py-2.5">{t.dependsOn.join(', ') || '—'}</td><td className="px-4 py-2.5">{t.active ? <Chip s="active" /> : <Chip s="inactive" />}</td><td className="px-4 py-2.5 text-right"><button className={btnGhost} onClick={() => setTpl(t)}>Edit</button></td></tr>))}</tbody></table></div></>}
      {form && <FormBuilder form={form === 'new' ? undefined : form} onClose={() => setForm(null)} onSaved={() => { setForm(null); forms.reload(); }} />}
      {pol && <PolicyForm policy={pol === 'new' ? undefined : pol} onClose={() => setPol(null)} onSaved={() => { setPol(null); policies.reload(); }} />}
      {tpl && <TemplateForm t={tpl === 'new' ? undefined : tpl} all={templates.data?.items || []} onClose={() => setTpl(null)} onSaved={() => { setTpl(null); templates.reload(); }} />}
    </div>
  );
};
