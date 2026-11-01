import React, { useState } from 'react';
import { CheckCircle2, Download, FileText, Upload } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSize, readFile } from '../api';
import { btnGhost, btnPrimary, card, Field, inputCls, Modal, Spinner, useAsync } from '../components/ui';

// The New Hire Onboarding Hub inside the candidate portal. It appears only after the candidate has accepted and signed an offer (the server refuses everything before that).
type Row = Record<string, any>;
const B = '/careers/me/onboarding';
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const TONE: Record<string, string> = { pending: 'bg-slate-100 text-slate-600', submitted: 'bg-sky-50 text-sky-700', under_review: 'bg-amber-50 text-amber-700', verified: 'bg-emerald-50 text-emerald-700', needs_correction: 'bg-orange-50 text-orange-700', rejected: 'bg-rose-50 text-rose-700',
  not_started: 'bg-slate-100 text-slate-600', in_review: 'bg-sky-50 text-sky-700', action_required: 'bg-orange-50 text-orange-700' };
const Chip: React.FC<{ s: string }> = ({ s }) => <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${TONE[s] || 'bg-brand-50 text-brand-700'}`}>{L(s)}</span>;

// ---------- one field of a configured form ----------
const FieldInput: React.FC<{ f: Row; value: any; error?: string; disabled: boolean; onChange: (v: any) => void; upload?: Row; onUpload: (file: File) => void }> = ({ f, value, error, disabled, onChange, upload, onUpload }) => {
  const label = `${f.label}${f.sensitive ? ' 🔒' : ''}`;
  if (f.type === 'checkbox') return <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" disabled={disabled} checked={!!value} onChange={(e) => onChange(e.target.checked)} />{f.label}{f.required && <span className="text-rose-500">*</span>}</label>;
  if (f.type === 'file') return (
    <Field label={f.label} required={f.required} error={error} hint={f.help}>
      <div className="space-y-1">{upload?.current && <div className="text-xs text-slate-600">{upload.current.name} · {fmtSize(upload.current.size)} · <span className="capitalize">{L(upload.status)}</span></div>}
        {upload?.upload && !upload.upload.allowed ? <p className="text-xs text-slate-500">{upload.upload.reason || 'Uploads are not available for this document.'}</p>
          : <input type="file" accept={(upload?.upload?.formats || ['pdf', 'docx', 'png', 'jpg', 'webp']).map((x: string) => `.${x}`).join(',')} disabled={disabled && !upload?.editable} className={inputCls} onChange={(e) => e.target.files?.[0] && onUpload(e.target.files[0])} />}</div>
    </Field>);
  if (f.type === 'repeat') {
    const rows: Row[] = Array.isArray(value) ? value : [];
    return (
      <div className="sm:col-span-2 space-y-2"><div className="flex items-center justify-between"><span className="text-xs font-medium">{f.label}{f.required && <span className="text-rose-500"> *</span>}</span>{!disabled && <button type="button" className={btnGhost} onClick={() => onChange([...rows, {}])}>Add</button>}</div>
        {error && <p className="text-xs text-rose-600">{error}</p>}
        {rows.map((r, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
            {f.fields.map((c: Row) => c.type === 'checkbox'
              ? <label key={c.key} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={disabled} checked={!!r[c.key]} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, [c.key]: e.target.checked } : x)))} />{c.label}</label>
              : <input key={c.key} aria-label={c.label} placeholder={c.label} type={c.type === 'date' ? 'date' : c.type === 'number' ? 'number' : 'text'} disabled={disabled} className={inputCls} value={r[c.key] ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, [c.key]: e.target.value } : x)))} />)}
            {!disabled && <button type="button" className="text-xs text-rose-600 cursor-pointer justify-self-end" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button>}
          </div>))}
      </div>);
  }
  return (
    <Field label={label} required={f.required} error={error} hint={f.help} className={f.type === 'textarea' ? 'sm:col-span-2' : ''} group={f.type === 'radio' || f.type === 'multiselect'}>
      {f.type === 'textarea' ? <textarea className={inputCls} rows={3} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />
        : f.type === 'select' ? <select className={inputCls} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value)}><option value="">Select…</option>{f.options.map((o: string) => <option key={o}>{o}</option>)}</select>
        : f.type === 'radio' ? <div className="flex flex-wrap gap-4">{f.options.map((o: string) => <label key={o} className="flex items-center gap-1.5 text-sm"><input type="radio" disabled={disabled} checked={value === o} onChange={() => onChange(o)} />{o}</label>)}</div>
        : f.type === 'multiselect' ? <div className="flex flex-wrap gap-4">{f.options.map((o: string) => <label key={o} className="flex items-center gap-1.5 text-sm"><input type="checkbox" disabled={disabled} checked={(value || []).includes(o)} onChange={(e) => onChange(e.target.checked ? [...(value || []), o] : (value || []).filter((x: string) => x !== o))} />{o}</label>)}</div>
        : <input className={inputCls} disabled={disabled} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : 'text'} value={value ?? ''} autoComplete="off" onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
};

const FormModal: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const form = useAsync(() => api<Row>(`${B}/forms/${id}`), [id]);
  const [vals, setVals] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (form.loading && !form.data) return <Modal title="Form" onClose={onClose}><Spinner /></Modal>;
  const d = form.data!;
  const v = vals ?? d.values ?? {};
  const locked = !d.editable;
  const set = (k: string, val: unknown) => { setVals({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const run = async (path: 'save' | 'submit') => {
    setBusy(true); setMsg(''); setErrors({});
    try { await api(`${B}/forms/${id}${path === 'submit' ? '/submit' : ''}`, path === 'submit' ? 'POST' : 'PUT', { data: v }); setMsg(path === 'submit' ? '' : 'Progress saved. You can come back to finish later.'); onChanged(); if (path === 'submit') onClose(); else form.reload(); setVals(null); }
    catch (x) { if (x instanceof ApiError && x.fields) { setErrors(x.fields); setMsg('Please fix the highlighted fields.'); } else setMsg(fail(x)); } finally { setBusy(false); }
  };
  const upload = async (slot: Row, file: File) => { try { await api(`${B}/documents/${slot.id}`, 'POST', { file: await readFile(file) }); form.reload(); onChanged(); } catch (x) { setMsg(fail(x)); } };
  return (
    <Modal title={d.name} onClose={onClose} size="lg">
      <div className="space-y-4">
        {d.remarks && <div className="p-3 rounded-lg bg-orange-50 dark:bg-orange-500/10 text-orange-800 dark:text-orange-300 text-sm"><b>HR asked for a change:</b> {d.remarks}</div>}
        {locked && <p className="text-sm text-slate-500">This form has been submitted ({L(d.status)}). HR will contact you if anything needs changing.</p>}
        {d.sections.map((s: Row, i: number) => (
          <section key={i} className="space-y-2"><h3 className="text-sm font-semibold">{s.title}</h3>
            <div className="grid gap-3 sm:grid-cols-2">{s.fields.map((f: Row) => <FieldInput key={f.key} f={f} value={v[f.key]} error={errors[f.key] || Object.entries(errors).find(([k, e]) => e && k.startsWith(`${f.key}.`))?.[1]} disabled={locked} onChange={(val) => set(f.key, val)} upload={d.uploads[f.key]} onUpload={(file) => upload(d.uploads[f.key], file)} />)}</div></section>))}
        {msg && <p className={`text-sm ${Object.keys(errors).length ? 'text-rose-600' : 'text-emerald-700'}`} role="status">{msg}</p>}
        {!locked && <div className="flex gap-2"><button className={btnGhost} disabled={busy} onClick={() => run('save')}>Save progress</button><button className={btnPrimary} disabled={busy} onClick={() => run('submit')}>Submit form</button></div>}
      </div>
    </Modal>
  );
};

const DocRow: React.FC<{ d: Row; onChanged: () => void }> = ({ d, onChanged }) => {
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const up = d.upload; // what HR currently allows for this document; the server enforces it again
  const pick = async (f?: File, append = false) => { if (!f) return; setErr(''); try { await api(`${B}/documents/${d.id}`, 'POST', { file: await readFile(f), append }); onChanged(); } catch (x) { setErr(fail(x)); } };
  const accept = (up?.formats || ['pdf', 'docx', 'png', 'jpg', 'webp']).map((x: string) => `.${x}`).join(',');
  return (
    <li className="py-3 space-y-1">
      <div className="flex flex-wrap items-center gap-2"><span className="flex-1 min-w-40 text-sm font-medium">{d.label}{d.required ? <span className="text-rose-500"> *</span> : null} <span className="text-xs font-normal text-slate-500">{d.required ? 'Mandatory' : 'Optional'}</span></span><Chip s={d.status} />
        {d.editable && (!up || up.allowed) && (<>
          {(!d.version || !up || up.replace) && <label className={`${btnGhost} cursor-pointer`}><Upload className="w-4 h-4" />{d.version ? 'Replace' : 'Upload'}<input type="file" className="sr-only" accept={accept} onChange={(e) => pick(e.target.files?.[0])} /></label>}
          {d.version > 0 && up?.multiple && <label className={`${btnGhost} cursor-pointer`}><Upload className="w-4 h-4" />Add another file<input type="file" className="sr-only" accept={accept} onChange={(e) => pick(e.target.files?.[0], true)} /></label>}</>)}</div>
      {up && !up.allowed && d.editable && <p className="text-xs text-slate-500">{up.reason}</p>}
      {up && up.allowed && d.editable && <p className="text-xs text-slate-500">{up.formats.map((x: string) => x.toUpperCase()).join(', ')} · up to {up.maxMb} MB{up.multiple ? ' · several files allowed' : ''}{d.version > 0 && !up.replace && !up.multiple ? ' · cannot be replaced' : ''}</p>}
      {d.remarks && <p className="text-sm text-orange-700 dark:text-orange-300">HR: {d.remarks}</p>}
      {d.files?.length > 1 && <ul className="text-xs text-slate-600 pl-3">{d.files.map((f: Row) => <li key={f.version}>{f.name} · {fmtSize(f.size)} · <a className="text-brand-600 underline" href={`/api/careers/me/onboarding/documents/${d.id}/download?version=${f.version}`}>Download</a></li>)}</ul>}
      {d.current && <p className="text-xs text-slate-500">{d.current.name} · {fmtSize(d.current.size)} · uploaded {fmtDateTime(d.current.uploadedAt)} · version {d.version}{' '}
        <a className="text-brand-600 underline" href={`/api/careers/me/onboarding/documents/${d.id}/download`}>Download</a>{d.history.length > 1 && <> · <button className="underline cursor-pointer" onClick={() => setOpen(!open)}>History</button></>}</p>}
      {open && <ul className="text-xs text-slate-500 pl-3">{d.history.map((h: Row) => <li key={h.version}>v{h.version} · {fmtDateTime(h.uploadedAt)} · {L(h.status)}{h.remarks ? ` — ${h.remarks}` : ''}</li>)}</ul>}
      {err && <p className="text-xs text-rose-600" role="alert">{err}</p>}
    </li>
  );
};

const PolicyRow: React.FC<{ p: Row; onChanged: () => void }> = ({ p, onChanged }) => {
  const [open, setOpen] = useState(false);
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const ack = async () => { try { await api(`${B}/policies/${p.id}/acknowledge`, 'POST', { agree: true }); setOpen(false); onChanged(); } catch (x) { setErr(fail(x)); } };
  return (
    <li className="py-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2"><span className="flex-1 min-w-40 text-sm font-medium">{p.name} <span className="text-xs font-normal text-slate-500">v{p.version}</span></span>
        {p.acknowledged ? <span className="text-xs text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />Acknowledged {fmtDate(p.acknowledgedAt)}</span> : <button className={btnPrimary} onClick={() => setOpen(!open)}>Read and acknowledge</button>}
        {p.hasFile && <a className={btnGhost} href={`/api/careers/me/onboarding/policies/${p.id}/file`}><Download className="w-4 h-4" />Download</a>}</div>
      {p.description && <p className="text-xs text-slate-500">{p.description}</p>}
      {open && <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">{p.body && <p className="text-sm whitespace-pre-line max-h-48 overflow-auto">{p.body}</p>}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read and I accept this policy ({p.name}, version {p.version}).</label>
        {err && <p className="text-xs text-rose-600">{err}</p>}<button className={btnPrimary} disabled={!agree} onClick={ack}>Acknowledge</button></div>}
    </li>
  );
};

export const OnboardingHub: React.FC = () => {
  const h = useAsync(() => api<Row>(B).catch((x) => { if (x instanceof ApiError && x.status === 403) return null; throw x; }), []);
  const [form, setForm] = useState('');
  if (h.loading && h.data === undefined) return null;
  if (!h.data) return null; // no signed offer yet: nothing to show
  const d = h.data;
  const Bar: React.FC<{ label: string; p: Row }> = ({ label, p }) => <div className="text-xs"><div className="flex justify-between"><span>{label}</span><span>{p.done}/{p.total}</span></div><div className="h-1.5 rounded bg-slate-200 dark:bg-slate-800"><div className="h-1.5 rounded bg-brand-600" style={{ width: `${p.total ? (p.done / p.total) * 100 : 100}%` }} /></div></div>;
  return (
    <section className="space-y-4" aria-label="New hire onboarding">
      <div className={`${card} p-5 space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Welcome aboard! 🎉</h2><p className="text-sm text-slate-500">Your onboarding for <b>{d.offer.job}</b></p></div>
          <div className="text-right text-sm"><div className="font-medium">Joining {fmtDate(d.joiningDate)}</div><div className="text-xs text-slate-500">{d.daysToJoin > 0 ? `${d.daysToJoin} days to go` : d.daysToJoin === 0 ? 'Today!' : ''}</div></div></div>
        <div className="grid gap-3 sm:grid-cols-4 text-sm">
          <div><div className="text-xs text-slate-500">Offer</div><div className="font-medium text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-4 h-4" />Accepted {fmtDate(d.offer.acceptedAt)}</div><div className="text-xs text-slate-500">Signed {fmtDateTime(d.offer.signedAt)}</div></div>
          <div><div className="text-xs text-slate-500">HR verification</div><Chip s={d.verification} /></div>
          <div><div className="text-xs text-slate-500">Pending</div><div className="text-xs">{d.pending.forms} forms · {d.pending.documents} documents · {d.pending.policies} policies{d.pending.corrections ? ` · ${d.pending.corrections} to fix` : ''}</div></div>
          <div><div className="text-xs text-slate-500">Overall</div><div className="font-semibold">{d.progress.percent}% complete</div></div></div>
        <div className="grid gap-3 sm:grid-cols-3"><Bar label="Forms" p={d.progress.forms} /><Bar label="Documents" p={d.progress.documents} /><Bar label="Policies" p={d.progress.policies} /></div>
      </div>

      {d.firstDay && (
        <div className={`${card} p-5 space-y-2 text-sm`}><h3 className="font-semibold">Your first day</h3>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">{([['Report at', d.firstDay.reportingTime], ['Work mode', d.firstDay.workMode], ['Dress code', d.firstDay.dressCode], ['Office', d.firstDay.officeAddress]] as [string, string][]).map(([k, v]) => v ? <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd>{v}</dd></div> : null)}</dl>
          {d.firstDay.mapUrl && <a className="text-brand-600 underline" href={d.firstDay.mapUrl} target="_blank" rel="noreferrer">Open location map</a>}
          {!!d.firstDay.schedule.length && <div><div className="text-xs text-slate-500">Day-1 schedule</div><ul>{d.firstDay.schedule.map((s: Row, i: number) => <li key={i}><b>{s.time}</b> {s.activity}</li>)}</ul></div>}
          <div className="grid gap-2 sm:grid-cols-3">{([['HR contact', d.firstDay.hrContact], ['Onboarding buddy', d.firstDay.buddy], ['Reporting manager', d.firstDay.reportingManager]] as [string, Row][]).map(([k, p]) => p?.name ? <div key={k}><div className="text-xs text-slate-500">{k}</div><div>{p.name}</div><div className="text-xs text-slate-500">{[p.email, p.phone].filter(Boolean).join(' · ')}</div></div> : null)}</div>
          {d.firstDay.notes && <p className="whitespace-pre-line text-slate-600 dark:text-slate-400">{d.firstDay.notes}</p>}</div>)}

      <div className={`${card} p-5`}><h3 className="font-semibold text-sm mb-2">Forms</h3>
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">{d.forms.map((f: Row) => (
          <li key={f.id} className="py-2.5 flex flex-wrap items-center gap-2"><FileText className="w-4 h-4 text-slate-400" /><span className="flex-1 min-w-40 text-sm font-medium">{f.name}</span>{f.remarks && <span className="text-xs text-orange-700 w-full sm:w-auto">HR: {f.remarks}</span>}<Chip s={f.status} />
            <button className={btnGhost} onClick={() => setForm(f.id)}>{f.editable ? (f.savedAt ? 'Continue' : 'Start') : 'View'}</button></li>))}</ul></div>
      <div className={`${card} p-5`}><h3 className="font-semibold text-sm">Documents</h3><p className="text-xs text-slate-500 mb-1">PDF, Word or image, up to 5 MB each. You can replace a file until HR verifies it.</p>
        {d.uploads?.enabled === false && <p className="text-sm rounded-lg bg-amber-50 text-amber-800 px-3 py-2 mb-2" role="status">{d.uploads.message}</p>}
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">{d.documents.map((x: Row) => <DocRow key={x.id} d={x} onChanged={h.reload} />)}</ul></div>
      {!!d.policies.length && <div className={`${card} p-5`}><h3 className="font-semibold text-sm">Policies</h3><ul className="divide-y divide-slate-100 dark:divide-slate-800">{d.policies.map((p: Row) => <PolicyRow key={p.id} p={p} onChanged={h.reload} />)}</ul></div>}
      {form && <FormModal id={form} onClose={() => setForm('')} onChanged={h.reload} />}
    </section>
  );
};
