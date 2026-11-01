import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, isoDate, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Spinner, Th, useAsync, useConfirm, useToast,
} from '../components/ui';
import { Chip, fail, Item, L } from './Interviews';

type Row = Record<string, any>;
const inr = (n?: number) => (n == null ? '—' : `₹${n.toLocaleString('en-IN')}`);

// ---------- build or revise an offer ----------
export const OfferForm: React.FC<{ app?: Row; offer?: Row; onClose: () => void; onSaved: (id: string) => void }> = ({ app, offer, onClose, onSaved }) => {
  const toast = useToast();
  const templates = useAsync(() => api<Row>('/offers/templates'), []);
  const d = offer?.details;
  const [v, setV] = useState<Row>({ templateId: '', joiningDate: d ? isoDate(d.joiningDate) : '', fixedPay: d?.fixedPay ?? '', variablePay: d?.variablePay ?? 0, benefits: (d?.benefits || []).join('\n'), validityDays: offer?.validityDays ?? '', terms: Object.fromEntries((d?.terms || []).map((t: Row) => [t.key, t.value])) });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const tpl = templates.data?.items.find((t: Row) => t._id === v.templateId);
  const pick = (id: string) => { const t = templates.data?.items.find((x: Row) => x._id === id); setV({ ...v, templateId: id, benefits: (t?.defaultBenefits || []).join('\n'), validityDays: t?.validityDays ?? '', terms: Object.fromEntries((t?.terms || []).map((x: Row) => [x.key, x.default])) }); };
  const set = (k: string, val: unknown) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const terms: Row[] = offer ? d.terms : tpl?.terms || [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const body = { ...v, benefits: String(v.benefits).split('\n'), validityDays: v.validityDays || undefined };
      const r = await api<Row>(offer ? `/offers/${offer.id}` : '/offers', offer ? 'PUT' : 'POST', offer ? body : { ...body, applicationId: app!.id });
      toast(offer ? 'Offer revised. It needs approval again.' : 'Offer drafted'); onSaved(r.id);
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={offer ? `Revise offer · ${offer.candidate}` : `New offer · ${app?.name}`} onClose={onClose} size="lg">
      {templates.loading ? <Spinner /> : (
        <form onSubmit={save} className="space-y-3">
          {!offer && <Field label="Offer template" required error={errors.templateId}><select className={inputCls} value={v.templateId} onChange={(e) => pick(e.target.value)}><option value="">Select…</option>{templates.data!.items.filter((t: Row) => t.active).map((t: Row) => <option key={t._id} value={t._id}>{t.name}</option>)}</select></Field>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Joining date" required error={errors.joiningDate}><input type="date" className={inputCls} value={v.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} /></Field>
            <Field label="Offer valid for (days)" error={errors.validityDays}><input type="number" className={inputCls} value={v.validityDays} onChange={(e) => set('validityDays', e.target.value)} /></Field>
            <Field label="Fixed pay (₹ per year)" required error={errors.fixedPay}><input type="number" className={inputCls} value={v.fixedPay} onChange={(e) => set('fixedPay', e.target.value)} /></Field>
            <Field label="Variable pay (₹ per year)" error={errors.variablePay}><input type="number" className={inputCls} value={v.variablePay} onChange={(e) => set('variablePay', e.target.value)} /></Field>
          </div>
          <Field label="Benefits" hint="One per line"><textarea className={inputCls} rows={3} value={v.benefits} onChange={(e) => set('benefits', e.target.value)} /></Field>
          {terms.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{terms.map((t) => <Field key={t.key} label={t.label}><input className={inputCls} value={v.terms[t.key] ?? ''} onChange={(e) => set('terms', { ...v.terms, [t.key]: e.target.value })} /></Field>)}</div>}
          <p className="text-xs text-slate-500">Total pay is checked against the requisition budget. An offer above it needs Finance and Leadership approval before it can be sent.</p>
          <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>{offer ? 'Save revision' : 'Create draft'}</button></div>
        </form>)}
    </Modal>
  );
};

// ---------- one offer ----------
export const OfferModal: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const o = useAsync(() => api<Row>(`/offers/${id}`), [id]);
  const mineP = useAsync(() => api<Row>('/offers/approvals/pending'), [id]);
  const [edit, setEdit] = useState(false);
  const [preview, setPreview] = useState<Row | null>(null);
  const [comment, setComment] = useState('');
  const reload = () => { o.reload(); mineP.reload(); onChanged(); };
  const act = async (path: string, body: unknown, ok: string) => { try { await api(`/offers/${id}/${path}`, 'POST', body ?? {}); toast(ok); setComment(''); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const d = o.data;
  const manage = can('offerManage');
  const pending = d?.approvals.filter((a: Row) => a.version === d.version && a.status === 'pending')[0];
  return (
    <Modal title={d ? `Offer · ${d.candidate}` : 'Offer'} onClose={onClose} size="lg">
      {o.loading && !d ? <Spinner /> : o.error ? <ErrorState error={o.error} /> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-center gap-2"><Chip s={d!.status} /><span className="text-xs text-slate-500">Version {d!.version}</span>
            {d!.exceedsBudget && <Chip s="over budget" tone="bg-rose-50 text-rose-700" />}{d!.expiresAt && <span className="text-xs text-slate-500">Valid until {fmtDate(d!.expiresAt)}</span>}</div>
          {d!.exceedsBudget && <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-800 dark:text-rose-300">Total {inr(d!.totalPay)} is above the requisition budget ({inr(d!.budget.min)} – {inr(d!.budget.max)}). Finance and Leadership must approve before this can be sent.</div>}
          <div className="grid gap-3 sm:grid-cols-3"><Item label="Role" value={`${d!.details.jobTitle} (${d!.details.designation})`} /><Item label="Department" value={d!.details.department} /><Item label="Location" value={d!.details.location} />
            <Item label="Employment type" value={L(d!.details.employmentType)} /><Item label="Reporting manager" value={d!.details.reportingManager} /><Item label="Joining date" value={fmtDate(d!.details.joiningDate)} />
            <Item label="Fixed pay" value={inr(d!.details.fixedPay)} /><Item label="Variable pay" value={inr(d!.details.variablePay)} /><Item label="Total / year" value={inr(d!.totalPay)} />
            <div className="sm:col-span-3"><Item label="Benefits" value={d!.details.benefits.join(', ')} /></div>{d!.details.terms.map((t: Row) => <Item key={t.key} label={t.label} value={t.value} />)}</div>
          <div className="flex flex-wrap gap-2">
            <button className={btnGhost} onClick={async () => setPreview(await api<Row>(`/offers/${id}/preview`))}>Preview letter</button>
            <a className={btnGhost} href={`/api/offers/${id}/letter`}><Download className="w-4 h-4" />Download PDF</a>
            {manage && ['draft', 'pending_approval', 'approved', 'sent', 'viewed', 'negotiation_requested'].includes(d!.status) && <button className={btnGhost} onClick={() => setEdit(true)}>Revise terms</button>}
            {manage && d!.status === 'draft' && <button className={btnPrimary} onClick={() => act('submit', {}, 'Submitted for approval')}>Submit for approval</button>}
            {can('offerSend') && d!.status === 'approved' && <button className={btnPrimary} onClick={async () => { if (await confirm({ title: 'Send offer', message: `Send this offer to ${d!.candidate}? They will be emailed a secure link.`, confirmLabel: 'Send offer' })) act('send', {}, 'Offer sent to the candidate'); }}>Send to candidate</button>}
            {manage && ['draft', 'pending_approval', 'approved', 'sent', 'viewed', 'negotiation_requested'].includes(d!.status) && <button className={btnDanger} onClick={async () => { if (await confirm({ title: 'Withdraw offer', message: 'Withdraw this offer?', danger: true, confirmLabel: 'Withdraw' })) act('withdraw', {}, 'Offer withdrawn'); }}>Withdraw</button>}
          </div>
          {d!.status === 'pending_approval' && pending && mineP.data?.items.some((x: Row) => x.id === pending.id) && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 items-center"><span className="text-xs font-medium">Waiting on {pending?.stage}</span>
              <input aria-label="Comment" placeholder="Comment (required to reject)" className={`${inputCls} flex-1 min-w-40`} value={comment} onChange={(e) => setComment(e.target.value)} />
              <button className={btnPrimary} onClick={() => pending && act(`approvals/${pending.id}/approve`, { comments: comment }, 'Approved')}>Approve</button>
              <button className={btnDanger} onClick={() => pending && (comment.trim() ? act(`approvals/${pending.id}/reject`, { comments: comment }, 'Rejected') : toast('Add a comment explaining the rejection', 'error'))}>Reject</button></div>)}
          <div><h3 className="font-semibold mb-1">Approvals</h3>{!d!.approvals.length ? <p className="text-slate-500">Not submitted yet.</p> : <ul className="space-y-1">{d!.approvals.map((a: Row) => <li key={a.id}>v{a.version} · {a.stage} <Chip s={a.status} /> {a.decidedByName && <span className="text-xs text-slate-500">{a.decidedByName} · {fmtDateTime(a.decidedAt)}{a.comments ? ` · “${a.comments}”` : ''}</span>}</li>)}</ul>}</div>
          {!!d!.requests.length && <div><h3 className="font-semibold mb-1">Candidate requests</h3><ul className="space-y-1">{d!.requests.map((r: Row, i: number) => <li key={i}><Chip s={r.kind} tone="bg-violet-50 text-violet-700" /> {r.message}{r.proposedJoiningDate ? ` · wants to join ${fmtDate(r.proposedJoiningDate)}` : ''} <span className="text-xs text-slate-500">v{r.version} · {fmtDateTime(r.at)}{r.resolved ? ' · addressed in a later version' : ''}</span></li>)}</ul></div>}
          {d!.signature && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300">Accepted and signed ({d!.signature.method}) by <b>{d!.signature.candidateName}</b> &lt;{d!.signature.email}&gt; on {fmtDateTime(d!.signature.acceptedAt)} · version {d!.signature.version}</div>}
          {d!.declineReason && <p>Declined: “{d!.declineReason}”</p>}
          <div><h3 className="font-semibold mb-1">History</h3><ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-400">{d!.history.map((h: Row, i: number) => <li key={i}>{fmtDateTime(h.at)} · v{h.version} · {h.by} · {L(h.action)}{h.detail ? ` — ${h.detail}` : ''}{h.snapshot?.previous ? ` (was ${inr(h.snapshot.previous.fixedPay)} fixed, joining ${fmtDate(h.snapshot.previous.joiningDate)})` : ''}</li>)}</ul></div>
        </div>)}
      {edit && d && <OfferForm offer={d} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); reload(); }} />}
      {preview && <Modal title={preview.subject} onClose={() => setPreview(null)}><div className="text-sm whitespace-pre-line">{preview.body}</div><p className="text-xs text-slate-500 mt-3">This is how the letter reads. The PDF adds the pay table, benefits and terms.</p></Modal>}
    </Modal>
  );
};

const TemplateForm: React.FC<{ t?: Row; onClose: () => void; onSaved: () => void }> = ({ t, onClose, onSaved }) => {
  const toast = useToast();
  const [v, setV] = useState<Row>(t ? { ...t, defaultBenefits: t.defaultBenefits.join('\n'), terms: t.terms.map((x: Row) => `${x.label}=${x.default || ''}`).join('\n') } : { name: '', subject: 'Offer of employment: {{jobTitle}}', body: 'Dear {{candidateName}},\n\nWe are pleased to offer you the position of {{designation}} in {{department}} at {{location}}, reporting to {{reportingManager}}. Your joining date is {{joiningDate}} and your total annual pay is {{totalPay}}.\n\nPlease accept by {{validUntil}}.\n\nYours sincerely,\n{{organization}}', defaultBenefits: '', terms: '', validityDays: 7, active: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const terms = String(v.terms).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [label, ...rest] = l.split('='); return { label: label.trim(), default: rest.join('=').trim() }; });
    try { await api(t ? `/offers/templates/${t._id}` : '/offers/templates', t ? 'PUT' : 'POST', { ...v, defaultBenefits: String(v.defaultBenefits).split('\n'), terms }); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <Modal title={t ? 'Edit template' : 'New offer template'} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Name" required error={errors.name}><input className={inputCls} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
          <Field label="Valid for (days)" error={errors.validityDays}><input type="number" className={inputCls} value={v.validityDays} onChange={(e) => setV({ ...v, validityDays: e.target.value })} /></Field></div>
        <Field label="Email / letter subject"><input className={inputCls} value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} /></Field>
        <Field label="Letter text" required error={errors.body} hint="Placeholders: {{candidateName}} {{jobTitle}} {{designation}} {{department}} {{location}} {{employmentType}} {{reportingManager}} {{joiningDate}} {{fixedPay}} {{variablePay}} {{totalPay}} {{benefits}} {{validUntil}} {{organization}}, plus any term key"><textarea className={`${inputCls} font-mono`} rows={10} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Default benefits" hint="One per line"><textarea className={inputCls} rows={3} value={v.defaultBenefits} onChange={(e) => setV({ ...v, defaultBenefits: e.target.value })} /></Field>
          <Field label="Other terms" hint="One per line as Label=default value" error={errors.terms}><textarea className={inputCls} rows={3} value={v.terms} onChange={(e) => setV({ ...v, terms: e.target.value })} /></Field></div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />Active</label>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save template</button></div>
      </form>
    </Modal>
  );
};

export const OffersPage: React.FC = () => {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState('');
  const [tab, setTab] = useState<'offers' | 'templates'>('offers');
  const [tpl, setTpl] = useState<Row | 'new' | null>(null);
  const list = useAsync(() => api<Row>('/offers' + qs({ status })), [status]);
  const pend = useAsync(() => api<Row>('/offers/approvals/pending'), []);
  const templates = useAsync(() => api<Row>('/offers/templates'), []);
  return (
    <div className="space-y-4">
      <PageHeader title="Offers" subtitle="Prepare, approve and send offers" actions={<><button className={tab === 'offers' ? btnPrimary : btnGhost} onClick={() => setTab('offers')}>Offers</button><button className={tab === 'templates' ? btnPrimary : btnGhost} onClick={() => setTab('templates')}>Templates</button></>} />
      {!!pend.data?.items.length && <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-sm"><b>Waiting for your approval:</b> {pend.data.items.map((p: Row) => <button key={p.id} className="underline mr-3 cursor-pointer" onClick={() => setOpen(p.offerId)}>{p.candidate} · {p.jobTitle} ({p.stage}{p.reason === 'over_budget' ? ', over budget' : ''})</button>)}</div>}
      {tab === 'offers' ? (<>
        <FilterSelect label="All statuses" value={status} onChange={setStatus} options={['draft', 'pending_approval', 'approved', 'sent', 'viewed', 'negotiation_requested', 'accepted', 'declined', 'expired', 'withdrawn'].map((s) => ({ value: s, label: L(s) }))} />
        {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No offers yet" hint="Select a candidate in the pipeline, then choose Prepare offer." /> : (
          <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['Candidate', 'Role', 'Total / year', 'Version', 'Status', 'Updated']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((x: Row) => (
              <tr key={x.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => setOpen(x.id)}>
                <td className="px-4 py-2.5 font-medium">{x.candidate}</td><td className="px-4 py-2.5">{x.jobTitle}</td><td className="px-4 py-2.5 whitespace-nowrap">{inr(x.totalPay)} {x.exceedsBudget && <span className="text-rose-600" title="Over budget">⚑</span>}</td>
                <td className="px-4 py-2.5">{x.version}</td><td className="px-4 py-2.5"><Chip s={x.status} /></td><td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(x.updatedAt)}</td></tr>))}</tbody></table></div>)}
      </>) : (<>
        <div className="flex justify-end"><button className={btnPrimary} onClick={() => setTpl('new')}>New template</button></div>
        <div className={card}><ul className="divide-y divide-slate-100 dark:divide-slate-800">{(templates.data?.items || []).map((t: Row) => <li key={t._id} className="p-3 flex items-center gap-3 text-sm"><span className="flex-1 font-medium">{t.name}</span>{!t.active && <Chip s="inactive" />}<button className={btnGhost} onClick={() => setTpl(t)}>Edit</button></li>)}</ul></div>
      </>)}
      {open && <OfferModal id={open} onClose={() => setOpen('')} onChanged={() => { list.reload(); pend.reload(); }} />}
      {tpl && <TemplateForm t={tpl === 'new' ? undefined : tpl} onClose={() => setTpl(null)} onSaved={() => { setTpl(null); templates.reload(); }} />}
    </div>
  );
};
