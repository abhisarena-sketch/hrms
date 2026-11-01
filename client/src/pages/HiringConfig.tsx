import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDateTime } from '../api';
import { btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Modal, PageHeader, Spinner, useAsync, useToast } from '../components/ui';

type Row = Record<string, any>;
const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
const fieldErr = (x: unknown) => (x instanceof ApiError && x.fields ? Object.values(x.fields).join('. ') : fail(x));
const Tabs: React.FC<{ tabs: string[]; value: string; onChange: (t: string) => void }> = ({ tabs, value, onChange }) => (
  <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">{tabs.map((t) => <button key={t} onClick={() => onChange(t)} className={`px-3 py-2 text-sm cursor-pointer border-b-2 -mb-px ${value === t ? 'border-brand-600 text-brand-700 font-medium' : 'border-transparent text-slate-500'}`}>{t}</button>)}</div>);
const Switch: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }> = ({ label, checked, onChange, disabled }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>);
const Chip: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${s === 'published' ? 'bg-emerald-50 text-emerald-700' : s === 'inactive' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'}`}>{L(s)}</span>;

// ---------- document upload policy ----------
const FORMATS = ['pdf', 'png', 'jpg', 'webp', 'docx'];
const DocumentUploads: React.FC = () => {
  const toast = useToast();
  const settings = useAsync(() => api<Row>('/hiring-config/settings'), []);
  const cats = useAsync(() => api<Row>('/hiring-config/document-categories'), []);
  const [adding, setAdding] = useState('');
  const setMaster = async (on: boolean) => { try { await api('/hiring-config/settings', 'PUT', { candidateDocumentUpload: on }); toast(on ? 'Candidates can upload documents again' : 'Candidate uploads are switched off. Existing documents are kept.'); settings.reload(); } catch (x) { toast(fail(x), 'error'); } };
  const save = async (c: Row, patch: Row) => { try { await api(`/hiring-config/document-categories/${c.id}`, 'PUT', { ...c, ...patch }); cats.reload(); } catch (x) { toast(fieldErr(x), 'error'); } };
  const add = async () => { try { await api('/hiring-config/document-categories', 'POST', { label: adding }); setAdding(''); cats.reload(); } catch (x) { toast(fieldErr(x), 'error'); } };
  if (settings.loading || cats.loading) return <Spinner />;
  if (settings.error || cats.error) return <ErrorState error={(settings.error || cats.error)!} />;
  const on = settings.data!.candidateDocumentUpload;
  return (
    <div className="space-y-4">
      <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
        <div><div className="font-medium">Candidate document upload</div><p className="text-xs text-slate-500">Master switch for the candidate portal. When off, candidates cannot upload or replace anything; documents already uploaded stay on file and visible to HR.</p></div>
        <button className={on ? btnDanger : btnPrimary} onClick={() => setMaster(!on)}>{on ? 'Disable uploads' : 'Enable uploads'}</button>
      </div>
      <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500">{['Document', 'Upload', 'Mandatory', 'Formats', 'Max MB', 'Several files', 'Replacement'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{cats.data!.items.map((c: Row) => (
          <tr key={c.id}><td className="px-3 py-2 font-medium">{c.label}{c.custom && <span className="text-xs text-slate-500"> (custom)</span>}</td>
            <td className="px-3 py-2"><input aria-label={`Upload ${c.label}`} type="checkbox" checked={c.uploadEnabled} onChange={(e) => save(c, { uploadEnabled: e.target.checked })} /></td>
            <td className="px-3 py-2"><input aria-label={`Mandatory ${c.label}`} type="checkbox" checked={c.mandatory} onChange={(e) => save(c, { mandatory: e.target.checked })} /></td>
            <td className="px-3 py-2"><div className="flex flex-wrap gap-2">{FORMATS.map((f) => <label key={f} className="text-xs flex items-center gap-1"><input type="checkbox" checked={c.formats.includes(f)} onChange={(e) => save(c, { formats: e.target.checked ? [...c.formats, f] : c.formats.filter((x: string) => x !== f) })} />{f.toUpperCase()}</label>)}</div></td>
            <td className="px-3 py-2"><input aria-label={`Max size ${c.label}`} type="number" step="0.1" min="0.1" max="5" className={`${inputCls} w-20`} defaultValue={c.maxSizeMb} onBlur={(e) => +e.target.value !== c.maxSizeMb && save(c, { maxSizeMb: +e.target.value })} /></td>
            <td className="px-3 py-2"><input aria-label={`Several files ${c.label}`} type="checkbox" checked={c.multiple} onChange={(e) => save(c, { multiple: e.target.checked })} /></td>
            <td className="px-3 py-2"><input aria-label={`Replacement ${c.label}`} type="checkbox" checked={c.replacement} onChange={(e) => save(c, { replacement: e.target.checked })} /></td></tr>))}</tbody></table></div>
      <div className="flex gap-2 max-w-md"><input aria-label="New document category" placeholder="Add a custom document type" className={inputCls} value={adding} onChange={(e) => setAdding(e.target.value)} /><button className={btnGhost} disabled={adding.trim().length < 2} onClick={add}><Plus className="w-4 h-4" />Add</button></div>
      <p className="text-xs text-slate-500">The platform limit is 5 MB per file. These rules are enforced by the server, not only hidden in the portal.</p>
    </div>
  );
};

// ---------- template editors ----------
const KIND_TITLE: Record<string, string> = { application_form: 'Job application forms', screening_set: 'Screening & knockout questions', evaluation_criteria: 'Interview evaluation criteria', email: 'Email templates', pipeline: 'Hiring pipelines' };
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'radio', 'checkbox', 'multiselect', 'file'];
const csv = (v: any) => (Array.isArray(v) ? v.join(', ') : v || '');
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
const move = <T,>(a: T[], i: number, d: number) => { const b = [...a]; const j = i + d; if (j < 0 || j >= b.length) return b; [b[i], b[j]] = [b[j], b[i]]; return b; };

const FormBuilder: React.FC<{ fields: Row[]; onChange: (f: Row[]) => void }> = ({ fields, onChange }) => {
  const set = (i: number, patch: Row) => onChange(fields.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const keyOf = (f: Row) => f.key || (f.label || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return (
    <div className="space-y-3">{fields.map((f, i) => (
      <div key={i} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex flex-wrap gap-2 items-center">
          <input aria-label="Field label" placeholder="Label" className={`${inputCls} flex-1 min-w-40`} value={f.label || ''} onChange={(e) => set(i, { label: e.target.value })} />
          <select aria-label="Field type" className={`${inputCls} w-40`} value={f.type} onChange={(e) => set(i, { type: e.target.value })}>{FIELD_TYPES.map((t) => <option key={t} value={t}>{L(t)}</option>)}</select>
          <Switch label="Required" checked={!!f.required} onChange={(v) => set(i, { required: v })} />
          <button aria-label="Move up" className="cursor-pointer" onClick={() => onChange(move(fields, i, -1))}><ArrowUp className="w-4 h-4" /></button><button aria-label="Move down" className="cursor-pointer" onClick={() => onChange(move(fields, i, 1))}><ArrowDown className="w-4 h-4" /></button>
          <button aria-label="Remove field" className="text-rose-600 cursor-pointer" onClick={() => onChange(fields.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>
        <div className="grid gap-2 sm:grid-cols-2">
          <input aria-label="Help text" placeholder="Help text" className={inputCls} value={f.help || ''} onChange={(e) => set(i, { help: e.target.value })} />
          {['select', 'radio', 'multiselect'].includes(f.type) && <input aria-label="Options" placeholder="Options, comma separated" className={inputCls} value={csv(f.options)} onChange={(e) => set(i, { options: list(e.target.value) })} />}
          {['number', 'date'].includes(f.type) && <><input aria-label="Minimum" placeholder="Minimum" className={inputCls} value={f.rules?.min ?? ''} onChange={(e) => set(i, { rules: { ...f.rules, min: e.target.value } })} /><input aria-label="Maximum" placeholder="Maximum" className={inputCls} value={f.rules?.max ?? ''} onChange={(e) => set(i, { rules: { ...f.rules, max: e.target.value } })} /></>}
          {['text', 'textarea'].includes(f.type) && <><input aria-label="Maximum length" placeholder="Maximum length" className={inputCls} value={f.rules?.maxLength ?? ''} onChange={(e) => set(i, { rules: { ...f.rules, maxLength: e.target.value } })} /><input aria-label="Pattern" placeholder="Pattern (regular expression)" className={inputCls} value={f.rules?.pattern ?? ''} onChange={(e) => set(i, { rules: { ...f.rules, pattern: e.target.value } })} /></>}
        </div>
        <div className="flex flex-wrap gap-2 items-center text-xs"><span className="text-slate-500">Show only when</span>
          <select aria-label="Depends on" className={`${inputCls} w-44`} value={f.showIf?.field || ''} onChange={(e) => set(i, { showIf: e.target.value ? { field: e.target.value, op: f.showIf?.op || 'eq', value: f.showIf?.value ?? '' } : undefined })}><option value="">Always shown</option>{fields.filter((x, j) => j !== i && x.label).map((x) => <option key={keyOf(x)} value={keyOf(x)}>{x.label}</option>)}</select>
          {f.showIf?.field && <><select aria-label="Condition" className={`${inputCls} w-32`} value={f.showIf.op} onChange={(e) => set(i, { showIf: { ...f.showIf, op: e.target.value } })}><option value="eq">is</option><option value="ne">is not</option><option value="filled">is filled</option></select>
            {f.showIf.op !== 'filled' && <input aria-label="Condition value" className={`${inputCls} w-40`} value={f.showIf.value ?? ''} onChange={(e) => set(i, { showIf: { ...f.showIf, value: e.target.value } })} />}</>}</div>
      </div>))}
      <button className={btnGhost} onClick={() => onChange([...fields, { label: '', type: 'text', required: false }])}><Plus className="w-4 h-4" />Add field</button>
    </div>);
};

const Rows: React.FC<{ rows: Row[]; onChange: (r: Row[]) => void; blank: Row; render: (r: Row, set: (p: Row) => void) => React.ReactNode; add: string }> = ({ rows, onChange, blank, render, add }) => (
  <div className="space-y-2">{rows.map((r, i) => (
    <div key={i} className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 items-center">{render(r, (p) => onChange(rows.map((x, j) => (j === i ? { ...x, ...p } : x))))}
      <button aria-label="Move up" className="cursor-pointer" onClick={() => onChange(move(rows, i, -1))}><ArrowUp className="w-4 h-4" /></button><button aria-label="Move down" className="cursor-pointer" onClick={() => onChange(move(rows, i, 1))}><ArrowDown className="w-4 h-4" /></button>
      <button aria-label="Remove" className="text-rose-600 cursor-pointer" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>))}
    <button className={btnGhost} onClick={() => onChange([...rows, { ...blank }])}><Plus className="w-4 h-4" />{add}</button></div>);

const ROLES = ['hr_admin', 'super_admin', 'hiring_manager', 'recruiter', 'manager'];
const defaults = (kind: string): Row => ({
  application_form: { fields: [{ label: '', type: 'text', required: false }] },
  screening_set: { questions: [{ text: '', type: 'yes_no', required: true, knockout: false, knockoutAnswers: [] }] },
  evaluation_criteria: { scaleMax: 4, criteria: [{ label: '', description: '' }] },
  email: { subject: '', body: '' },
  pipeline: { stages: [{ name: 'New', kind: 'open', allowedNext: [], rounds: [] }, { name: 'Hired', kind: 'hired' }, { name: 'Rejected', kind: 'rejected' }] },
}[kind] as Row);

const TemplateEditor: React.FC<{ kind: string; t?: Row; opts: Row; onClose: () => void; onSaved: () => void }> = ({ kind, t, opts, onClose, onSaved }) => {
  const toast = useToast();
  const [name, setName] = useState(t?.name || '');
  const [subtype, setSubtype] = useState(t?.subtype || 'application_confirmation');
  const [depts, setDepts] = useState<string[]>((t?.departmentIds || []).map(String));
  const [c, setC] = useState<Row>(t?.content ? JSON.parse(JSON.stringify(t.content)) : defaults(kind));
  const [msg, setMsg] = useState('');
  const [preview, setPreview] = useState<Row | null>(null);
  const body = { kind, subtype: kind === 'email' ? subtype : undefined, name, departmentIds: depts, content: c };
  const save = async (): Promise<Row | null> => {
    try { const r = t ? await api<Row>(`/hiring-config/templates/${t.id}`, 'PUT', body) : await api<Row>('/hiring-config/templates', 'POST', body); toast('Saved as a draft'); setMsg(''); onSaved(); return r; }
    catch (x) { setMsg(fieldErr(x)); return null; }
  };
  const publish = async () => {
    const r = await save(); if (!r) return;
    try { await api(`/hiring-config/templates/${r.id}/publish`, 'POST'); toast('Published'); onSaved(); onClose(); } catch (x) { setMsg(fieldErr(x)); }
  };
  const runPreview = async () => { if (!t) { setMsg('Save the template first'); return; } try { setPreview(await api<Row>(`/hiring-config/templates/${t.id}/preview`, 'POST', {})); } catch (x) { setMsg(fieldErr(x)); } };
  return (
    <Modal title={t ? `Edit: ${t.name}` : `New: ${KIND_TITLE[kind]}`} onClose={onClose} size="lg">
      <div className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          {['application_form', 'pipeline', 'screening_set'].includes(kind) && <Field label="Departments" hint="Leave empty for all. Hold Ctrl/Cmd to pick several"><select multiple className={`${inputCls} h-20`} value={depts} onChange={(e) => setDepts(Array.from(e.target.selectedOptions).map((o) => o.value))}>{(opts.departments || []).map((d: Row) => <option key={d.value} value={d.value}>{d.label}</option>)}</select></Field>}
          {kind === 'email' && <Field label="Used for"><select className={inputCls} value={subtype} disabled={!!t?.publishedVersion} onChange={(e) => setSubtype(e.target.value)}>{(opts.emailTypes || []).map((x: string) => <option key={x} value={x}>{L(x)}</option>)}</select></Field>}
        </div>
        {kind === 'application_form' && <FormBuilder fields={c.fields} onChange={(fields) => setC({ ...c, fields })} />}
        {kind === 'screening_set' && <Rows rows={c.questions} onChange={(questions) => setC({ ...c, questions })} blank={{ text: '', type: 'yes_no', required: true }} add="Add question" render={(q, set) => (<>
          <input aria-label="Question" placeholder="Question" className={`${inputCls} flex-1 min-w-48`} value={q.text} onChange={(e) => set({ text: e.target.value })} />
          <select aria-label="Answer type" className={`${inputCls} w-32`} value={q.type} onChange={(e) => set({ type: e.target.value })}><option value="yes_no">Yes / No</option><option value="dropdown">Dropdown</option><option value="text">Text</option></select>
          {q.type === 'dropdown' && <input aria-label="Choices" placeholder="Choices, comma separated" className={`${inputCls} w-48`} value={csv(q.options)} onChange={(e) => set({ options: list(e.target.value) })} />}
          <Switch label="Required" checked={!!q.required} onChange={(v) => set({ required: v })} /><Switch label="Knockout" checked={!!q.knockout} onChange={(v) => set({ knockout: v })} />
          {q.knockout && <input aria-label="Passing answers" placeholder="Passing answers, comma separated" className={`${inputCls} w-48`} value={csv(q.knockoutAnswers)} onChange={(e) => set({ knockoutAnswers: list(e.target.value) })} />}</>)} />}
        {kind === 'evaluation_criteria' && <><Field label="Rating scale"><select className={`${inputCls} w-32`} value={c.scaleMax} onChange={(e) => setC({ ...c, scaleMax: +e.target.value })}>{[4, 5, 10].map((n) => <option key={n} value={n}>1 to {n}</option>)}</select></Field>
          <Rows rows={c.criteria} onChange={(criteria) => setC({ ...c, criteria })} blank={{ label: '', description: '' }} add="Add criterion" render={(r, set) => (<><input aria-label="Criterion" placeholder="Criterion" className={`${inputCls} w-56`} value={r.label} onChange={(e) => set({ label: e.target.value })} /><input aria-label="Description" placeholder="What good looks like" className={`${inputCls} flex-1 min-w-48`} value={r.description || ''} onChange={(e) => set({ description: e.target.value })} /></>)} /></>}
        {kind === 'email' && <>
          <Field label="Subject" required><input className={inputCls} value={c.subject} onChange={(e) => setC({ ...c, subject: e.target.value })} /></Field>
          <Field label="Message" required hint="Separate paragraphs with a blank line"><textarea className={inputCls} rows={8} value={c.body} onChange={(e) => setC({ ...c, body: e.target.value })} /></Field>
          <p className="text-xs text-slate-500">Placeholders: {(opts.placeholders || []).map((p: string) => `{{${p}}}`).join('  ')}</p></>}
        {kind === 'pipeline' && <Rows rows={c.stages} onChange={(stages) => setC({ ...c, stages })} blank={{ name: '', kind: 'open', allowedNext: [], rounds: [] }} add="Add stage" render={(s, set) => (<>
          <input aria-label="Stage name" placeholder="Stage" className={`${inputCls} w-40`} value={s.name} onChange={(e) => set({ name: e.target.value })} />
          <select aria-label="Stage outcome" className={`${inputCls} w-36`} value={s.kind || 'open'} onChange={(e) => set({ kind: e.target.value })}><option value="open">In progress</option><option value="hired">Selected (hired)</option><option value="rejected">Rejected</option></select>
          <input aria-label="Allowed next stages" placeholder="Can move to (comma separated)" className={`${inputCls} w-56`} value={csv(s.allowedNext)} onChange={(e) => set({ allowedNext: list(e.target.value) })} />
          <input aria-label="Interview rounds" placeholder="Rounds: name:type:roles (; between rounds)" className={`${inputCls} w-72`} value={(s.rounds || []).map((r: Row) => `${r.name}:${r.type}:${(r.roles || []).join('+')}`).join('; ')}
            onChange={(e) => set({ rounds: e.target.value.split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const [n, t2, rl] = x.split(':'); return { name: (n || '').trim(), type: (t2 || 'hr').trim(), roles: (rl || '').split('+').map((y) => y.trim()).filter(Boolean) }; }) })} />
          <Switch label="Feedback required to move on" checked={!!s.mandatoryFeedback} onChange={(v) => set({ mandatoryFeedback: v })} /></>)} />}
        {kind === 'pipeline' && <p className="text-xs text-slate-500">Round types: technical, hr, managerial, custom. Roles: {ROLES.join(', ')}. Rejection is always allowed from any stage.</p>}
        {msg && <p className="text-sm text-rose-600" role="alert">{msg}</p>}
        {preview && <pre className="text-xs bg-slate-50 dark:bg-slate-800 rounded-lg p-3 whitespace-pre-wrap">{preview.subject ? `${preview.subject}\n\n${preview.body}` : JSON.stringify(preview, null, 2)}</pre>}
        <div className="flex flex-wrap justify-end gap-2"><button className={btnGhost} onClick={onClose}>Close</button>{kind === 'email' && <button className={btnGhost} onClick={runPreview}>Preview</button>}<button className={btnGhost} onClick={async () => { await save(); }}>Save draft</button><button className={btnPrimary} onClick={publish}>Save &amp; publish</button></div>
      </div>
    </Modal>);
};

const ApplyModal: React.FC<{ t: Row; onClose: () => void }> = ({ t, onClose }) => {
  const toast = useToast();
  const jobs = useAsync(() => api<Row>('/recruitment/requisitions?limit=100'), []);
  const [id, setId] = useState('');
  const go = async () => { try { const r = await api<Row>(`/hiring-config/templates/${t.id}/apply`, 'POST', { requisitionId: id }); toast(`Applied (${r.applied})`); onClose(); } catch (x) { toast(fieldErr(x), 'error'); } };
  return (
    <Modal title={`Apply "${t.name}" to a job`} onClose={onClose}><div className="space-y-3">
      <Field label="Job"><select className={inputCls} value={id} onChange={(e) => setId(e.target.value)}><option value="">Select…</option>{(jobs.data?.items || []).map((j: Row) => <option key={j.id} value={j.id}>{j.reqId} · {j.title}</option>)}</select></Field>
      <div className="flex justify-end gap-2"><button className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={!id} onClick={go}>Apply</button></div></div></Modal>);
};

const Templates: React.FC<{ kind: string; opts: Row }> = ({ kind, opts }) => {
  const toast = useToast();
  const list2 = useAsync(() => api<Row>(`/hiring-config/templates?kind=${kind}`), [kind]);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const [apply, setApply] = useState<Row | null>(null);
  const [versions, setVersions] = useState<Row | null>(null);
  const open = async (id: string) => { try { setEdit(await api<Row>(`/hiring-config/templates/${id}`)); } catch (x) { toast(fail(x), 'error'); } };
  const act = async (id: string, what: string, ok: string) => { try { await api(`/hiring-config/templates/${id}/${what}`, 'POST', {}); toast(ok); list2.reload(); } catch (x) { toast(fieldErr(x), 'error'); } };
  const showVersions = async (id: string) => { try { setVersions(await api<Row>(`/hiring-config/templates/${id}`)); } catch (x) { toast(fail(x), 'error'); } };
  return (
    <div className="space-y-3">
      <div className="flex justify-between items-center"><p className="text-sm text-slate-500">{kind === 'pipeline' ? 'A department uses its own pipeline; others keep the standard board.' : kind === 'application_form' ? 'The published version is shown to candidates. Earlier submissions keep the version they used.' : kind === 'email' ? 'One published template per kind of email; without one the built-in message is sent.' : 'Edits stay private until you publish.'}</p><button className={btnPrimary} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />New</button></div>
      {list2.loading ? <Spinner /> : list2.error ? <ErrorState error={list2.error} /> : !list2.data!.items.length ? <EmptyState title="Nothing here yet" hint="Create the first one." /> : (
        <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800`}>{list2.data!.items.map((t: Row) => (
          <li key={t.id} className="p-3 flex flex-wrap items-center gap-2"><span className="flex-1 min-w-48"><b>{t.name}</b> {t.subtype && <span className="text-xs text-slate-500">· {L(t.subtype)}</span>} <span className="text-xs text-slate-500">· v{t.publishedVersion || 0}{t.dirty ? ' · unpublished edits' : ''}</span></span><Chip s={t.status} />
            <button className={btnGhost} onClick={() => open(t.id)}>Edit</button><button className={btnGhost} onClick={() => showVersions(t.id)}>Versions</button>
            {['screening_set', 'pipeline'].includes(kind) && t.publishedVersion > 0 && <button className={btnGhost} onClick={() => setApply(t)}>Apply to…</button>}
            {t.status === 'inactive' ? <button className={btnGhost} onClick={() => act(t.id, 'activate', 'Reactivated')}>Reactivate</button> : <button className={btnGhost} onClick={() => act(t.id, 'deactivate', 'Deactivated')}>Deactivate</button>}
            {(t.status === 'draft' || t.dirty) && <button className={btnPrimary} onClick={() => act(t.id, 'publish', 'Published')}>Publish</button>}</li>))}</ul>)}
      {edit && <TemplateEditor kind={kind} t={edit === 'new' ? undefined : edit} opts={opts} onClose={() => setEdit(null)} onSaved={list2.reload} />}
      {apply && <ApplyModal t={apply} onClose={() => setApply(null)} />}
      {versions && <Modal title={`${versions.name}: versions`} onClose={() => setVersions(null)}>{!versions.versions.length ? <p className="text-sm text-slate-500">Not published yet.</p> : <ul className="text-sm divide-y divide-slate-100 dark:divide-slate-800">{versions.versions.map((v: Row) => <li key={v.version} className="py-2">v{v.version} · {fmtDateTime(v.at)} · {v.byName}</li>)}</ul>}</Modal>}
    </div>);
};

// ---------- day 1 settings ----------
const Day1: React.FC<{ opts: Row }> = ({ opts }) => {
  const toast = useToast();
  const s = useAsync(() => api<Row>('/hiring-config/settings'), []);
  const [v, setV] = useState<Row | null>(null);
  const cur = v || s.data;
  const save = async () => { try { await api('/hiring-config/settings', 'PUT', { allowEarlyJoining: cur!.allowEarlyJoining, ctcMapping: cur!.ctcMapping }); toast('Saved'); setV(null); s.reload(); } catch (x) { toast(fieldErr(x), 'error'); } };
  if (!cur) return <Spinner />;
  const pick = (k: string, label: string) => <Field label={label}><select className={inputCls} value={cur.ctcMapping[k]} onChange={(e) => setV({ ...cur, ctcMapping: { ...cur.ctcMapping, [k]: e.target.value } })}><option value="">Not mapped</option>{(opts.ctcComponents || []).map((c: Row) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></Field>;
  return (
    <div className="space-y-4 max-w-xl">
      <Switch label="Allow authorised early joining (before the scheduled date)" checked={cur.allowEarlyJoining} onChange={(b) => setV({ ...cur, allowEarlyJoining: b })} />
      <div className={`${card} p-4 space-y-3`}><div className="font-medium text-sm">Offer pay to CTC components</div><p className="text-xs text-slate-500">When someone joins, the offer's fixed and variable pay are handed to the salary structure service through these components. Only a Super Admin can assign the structure.</p>
        {pick('fixedComponent', 'Fixed pay goes to')}{pick('variableComponent', 'Variable pay goes to')}</div>
      <button className={btnPrimary} onClick={save}>Save</button>
    </div>);
};

const History: React.FC = () => {
  const h = useAsync(() => api<Row>('/hiring-config/history?limit=100'), []);
  if (h.loading) return <Spinner />;
  if (h.error) return <ErrorState error={h.error} />;
  return !h.data!.items.length ? <EmptyState title="No changes yet" /> : <ul className={`${card} divide-y divide-slate-100 dark:divide-slate-800 text-sm`}>{h.data!.items.map((x: Row) => <li key={x._id} className="p-3"><b>{x.action}</b>{x.refName ? ` · ${x.refName}` : ''} <span className="text-xs text-slate-500">· {x.area} · {x.byName} · {fmtDateTime(x.at)}</span></li>)}</ul>;
};

export const HiringConfigPage: React.FC = () => {
  const tabs = ['Document uploads', 'Application forms', 'Screening', 'Pipelines', 'Evaluation criteria', 'Emails', 'Day-1 settings', 'History'];
  const [tab, setTab] = useState(tabs[0]);
  const opts = useAsync(() => api<Row>('/hiring-config/options'), []);
  return (
    <div className="space-y-4">
      <PageHeader title="Hiring Configuration" subtitle="Forms, pipelines, templates and document rules, editable without code. Onboarding forms, policies, task checklists and offer letters are managed in Onboarding Setup and Offers." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'Document uploads' && <DocumentUploads />}
      {tab === 'Application forms' && opts.data && <Templates kind="application_form" opts={opts.data} />}
      {tab === 'Screening' && opts.data && <Templates kind="screening_set" opts={opts.data} />}
      {tab === 'Pipelines' && opts.data && <Templates kind="pipeline" opts={opts.data} />}
      {tab === 'Evaluation criteria' && opts.data && <Templates kind="evaluation_criteria" opts={opts.data} />}
      {tab === 'Emails' && opts.data && <Templates kind="email" opts={opts.data} />}
      {tab === 'Day-1 settings' && opts.data && <Day1 opts={opts.data} />}
      {tab === 'History' && <History />}
    </div>);
};
