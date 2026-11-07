import React, { useState } from 'react';
import { ArrowDown, ArrowUp, CalendarCheck, Plus, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDateTime, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnDanger, btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, inputCls, Modal, PageHeader, Spinner, Th, useAsync, useConfirm, useToast,
} from '../components/ui';

type Row = Record<string, any>;
export const L = (s?: string) => (s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');
export const Chip: React.FC<{ s: string; tone?: string; label?: string }> = ({ s, tone, label }) => {
  const t = tone || ({ scheduled: 'bg-sky-50 text-sky-700', completed: 'bg-emerald-50 text-emerald-700', pending: 'bg-amber-50 text-amber-700', rescheduled: 'bg-violet-50 text-violet-700', cancelled: 'bg-slate-100 text-slate-500', feedback_pending: 'bg-orange-50 text-orange-700',
    draft: 'bg-slate-100 text-slate-600', pending_approval: 'bg-amber-50 text-amber-700', approved: 'bg-sky-50 text-sky-700', sent: 'bg-brand-50 text-brand-700', viewed: 'bg-brand-50 text-brand-700', negotiation_requested: 'bg-violet-50 text-violet-700',
    accepted: 'bg-emerald-50 text-emerald-700', declined: 'bg-rose-50 text-rose-700', expired: 'bg-slate-100 text-slate-500', withdrawn: 'bg-slate-100 text-slate-500', rejected: 'bg-rose-50 text-rose-700' } as Record<string, string>)[s] || 'bg-brand-50 text-brand-700';
  return <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${t}`}>{label ?? L(s)}</span>;
};
export const Item: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => <div><div className="text-xs text-slate-500 dark:text-slate-400">{label}</div><div className="text-sm font-medium break-words">{value || '—'}</div></div>;
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

// ---------- interview rounds for a job (shown on the requisition) ----------
const RoundForm: React.FC<{ reqId: string; round?: Row; onClose: () => void; onSaved: () => void }> = ({ reqId, round, onClose, onSaved }) => {
  const toast = useToast();
  const opts = useAsync(() => api<Row>('/interviews/options'), []);
  const [v, setV] = useState<Row>(round ? { ...round } : { name: '', type: 'technical', durationMin: 45, platform: 'google_meet', instructions: '', defaultInterviewerIds: [], scaleMax: 4, criteria: [] });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const criteria: Row[] = v.criteria.length ? v.criteria : [{ label: 'Role knowledge / technical skills' }, { label: 'Communication' }, { label: 'Problem solving' }, { label: 'Culture and team fit' }];
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(round ? `/interviews/rounds/${round.id}` : '/interviews/rounds', round ? 'PUT' : 'POST', { ...v, requisitionId: reqId, criteria }); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  const set = (k: string, val: unknown) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  return (
    <Modal title={round ? 'Edit interview round' : 'Add interview round'} onClose={onClose} size="lg">
      <form onSubmit={save} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Round name" required error={errors.name}><input className={inputCls} value={v.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Type" error={errors.type}><select className={inputCls} value={v.type} onChange={(e) => set('type', e.target.value)}>{['technical', 'hr', 'managerial', 'custom'].map((t) => <option key={t} value={t}>{t === 'hr' ? 'HR' : L(t)}</option>)}</select></Field>
          <Field label="Duration (minutes)" error={errors.durationMin}><input type="number" className={inputCls} value={v.durationMin} onChange={(e) => set('durationMin', e.target.value)} /></Field>
          <Field label="Meeting platform" error={errors.platform}><select className={inputCls} value={v.platform} onChange={(e) => set('platform', e.target.value)}>{['google_meet', 'teams', 'other_link', 'in_person'].map((t) => <option key={t} value={t}>{L(t)}</option>)}</select></Field>
        </div>
        <Field label="Default panel" hint="Hold Ctrl/Cmd to pick several" error={errors.interviewerIds}>
          <select multiple className={`${inputCls} h-28`} value={v.defaultInterviewerIds} onChange={(e) => set('defaultInterviewerIds', Array.from(e.target.selectedOptions).map((o) => o.value))}>{(opts.data?.users || []).map((u: Row) => <option key={u.value} value={u.value}>{u.label}</option>)}</select>
        </Field>
        <Field label="Instructions for candidate and panel"><textarea className={inputCls} rows={2} value={v.instructions || ''} onChange={(e) => set('instructions', e.target.value)} /></Field>
        <div className="space-y-2">
          <div className="flex items-center justify-between"><span className="text-xs font-medium">Scorecard criteria</span>
            <label className="text-xs flex items-center gap-1.5">Rating scale 1–<select className="px-1 py-0.5 border rounded dark:bg-slate-800" value={v.scaleMax} onChange={(e) => set('scaleMax', +e.target.value)}>{[4, 5, 10].map((n) => <option key={n}>{n}</option>)}</select></label></div>
          {errors.criteria && <p className="text-xs text-rose-600">{errors.criteria}</p>}
          {criteria.map((c, i) => (
            <div key={i} className="flex gap-2"><input aria-label="Criterion" className={inputCls} value={c.label} onChange={(e) => set('criteria', criteria.map((x, j) => (j === i ? { ...x, label: e.target.value, key: undefined } : x)))} />
              <button type="button" aria-label="Remove criterion" className="text-rose-600 cursor-pointer" onClick={() => set('criteria', criteria.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></button></div>))}
          <button type="button" className={btnGhost} onClick={() => set('criteria', [...criteria, { label: '' }])}><Plus className="w-4 h-4" />Add criterion</button>
        </div>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary}>Save round</button></div>
      </form>
    </Modal>
  );
};

export const RoundsSection: React.FC<{ reqId: string; editable?: boolean; onChange?: () => void }> = ({ reqId, editable = true, onChange }) => {
  const toast = useToast();
  const confirm = useConfirm();
  const rounds = useAsync(() => api<Row>(`/interviews/rounds${qs({ requisitionId: reqId })}`), [reqId]);
  const changed = () => { rounds.reload(); onChange?.(); };
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const del = async (r: Row) => { if (await confirm({ title: 'Delete round', message: `Delete "${r.name}"?`, danger: true, confirmLabel: 'Delete' })) try { await api(`/interviews/rounds/${r.id}`, 'DELETE'); changed(); } catch (x) { toast(fail(x), 'error'); } };
  const items: Row[] = rounds.data?.items || [];
  const move = async (i: number, d: number) => {
    const ids = items.map((r) => r.id); [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    try { await api('/interviews/rounds/reorder', 'POST', { requisitionId: reqId, ids }); changed(); } catch (x) { toast(fail(x), 'error'); }
  };
  return (
    <div>
      <div className="flex items-center justify-between mb-3"><div><h2 className="font-semibold text-sm">Interview rounds</h2><p className="text-xs text-slate-500">Add, remove or reorder rounds. Every candidate for this job goes through them in this order.</p></div>{editable && <button className={btnGhost} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add round</button>}</div>
      {rounds.loading && !rounds.data ? <Spinner /> : !items.length ? <p className="text-sm text-slate-500">No rounds yet. Add the rounds candidates will go through.</p> : (
        <ol className="space-y-2">{items.map((r, i) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-sm">
            <span className="w-6 h-6 rounded-full bg-brand-50 dark:bg-brand-500/10 text-brand-700 dark:text-brand-200 text-xs flex items-center justify-center shrink-0">{i + 1}</span>
            <div className="flex-1 min-w-40"><div className="font-medium">{r.name} <Chip s={r.type} label={r.type === 'hr' ? 'HR' : undefined} tone="bg-slate-100 text-slate-600 dark:bg-slate-700/50 dark:text-slate-300" /></div><div className="text-xs text-slate-500">{r.durationMin} min · {L(r.platform)} · {r.criteria.length} scorecard criteria · rated 1–{r.scaleMax}</div></div>
            {editable && <div className="flex items-center gap-1">
              <button className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer" aria-label={`Move ${r.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="w-4 h-4" /></button>
              <button className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 cursor-pointer" aria-label={`Move ${r.name} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown className="w-4 h-4" /></button>
              <button className={btnGhost} onClick={() => setEdit(r)}>Edit</button><button className="p-1.5 text-rose-600 cursor-pointer" aria-label={`Delete ${r.name}`} onClick={() => del(r)}><Trash2 className="w-4 h-4" /></button></div>}
          </li>))}</ol>)}
      {edit && <RoundForm reqId={reqId} round={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); changed(); }} />}
    </div>
  );
};

// ---------- schedule an interview ----------
export const ScheduleForm: React.FC<{ app: Row; onClose: () => void; onSaved: () => void }> = ({ app, onClose, onSaved }) => {
  const toast = useToast();
  const rounds = useAsync(() => api<Row>(`/interviews/rounds${qs({ requisitionId: app.requisitionId })}`), [app.requisitionId]);
  const opts = useAsync(() => api<Row>('/interviews/options'), []);
  const [v, setV] = useState<Row>({ roundId: '', mode: 'slots', start: '', slots: [''], interviewerIds: [], platform: '', meetingLink: '', instructions: '', notes: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const round = rounds.data?.items.find((r: Row) => r.id === v.roundId);
  const set = (k: string, val: unknown) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const pickRound = (id: string) => { const r = rounds.data?.items.find((x: Row) => x.id === id); setV({ ...v, roundId: id, interviewerIds: r?.defaultInterviewerIds || [], platform: r?.platform || '', instructions: r?.instructions || '' }); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api('/interviews/schedules', 'POST', { applicationId: app.id, roundId: v.roundId, interviewerIds: v.interviewerIds, platform: v.platform || undefined, meetingLink: v.meetingLink || undefined, instructions: v.instructions, notes: v.notes,
        ...(v.mode === 'direct' ? { start: v.start ? new Date(v.start).toISOString() : '' } : { slots: v.slots.filter(Boolean).map((s: string) => new Date(s).toISOString()) }) });
      toast(v.mode === 'direct' ? 'Interview scheduled and invitations sent' : 'Candidate invited to choose a time'); onSaved();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); } finally { setBusy(false); }
  };
  const platform = v.platform || round?.platform;
  return (
    <Modal title={`Schedule interview · ${app.name}`} onClose={onClose} size="lg">
      {rounds.loading || opts.loading ? <Spinner /> : !rounds.data?.items.length ? <p className="text-sm">This job has no interview rounds yet. Add them on the requisition first.</p> : (
        <form onSubmit={save} className="space-y-3">
          <Field label="Round" required error={errors.roundId}><select className={inputCls} value={v.roundId} onChange={(e) => pickRound(e.target.value)}><option value="">Select…</option>{rounds.data.items.map((r: Row) => <option key={r.id} value={r.id}>{r.name} ({r.durationMin} min)</option>)}</select></Field>
          <Field label="Interview panel (first person leads)" error={errors.interviewerIds} hint="Hold Ctrl/Cmd to pick several">
            <select multiple className={`${inputCls} h-28`} value={v.interviewerIds} onChange={(e) => set('interviewerIds', Array.from(e.target.selectedOptions).map((o) => o.value))}>{opts.data!.users.map((u: Row) => <option key={u.value} value={u.value}>{u.label}</option>)}</select></Field>
          <div className="flex gap-4 text-sm"><label className="flex items-center gap-1.5"><input type="radio" checked={v.mode === 'slots'} onChange={() => set('mode', 'slots')} />Let the candidate pick from times I offer</label><label className="flex items-center gap-1.5"><input type="radio" checked={v.mode === 'direct'} onChange={() => set('mode', 'direct')} />Book a specific time</label></div>
          {v.mode === 'direct' ? <Field label="Date and time" required error={errors.start}><input type="datetime-local" className={inputCls} min={localInput(new Date())} value={v.start} onChange={(e) => set('start', e.target.value)} /></Field> : (
            <Field label="Times to offer" required error={errors.slots} group><div className="space-y-2">{v.slots.map((s: string, i: number) => <div key={i} className="flex gap-2"><input aria-label="Slot" type="datetime-local" className={inputCls} min={localInput(new Date())} value={s} onChange={(e) => set('slots', v.slots.map((x: string, j: number) => (j === i ? e.target.value : x)))} />{v.slots.length > 1 && <button type="button" aria-label="Remove slot" className="text-rose-600 cursor-pointer" onClick={() => set('slots', v.slots.filter((_: string, j: number) => j !== i))}><Trash2 className="w-4 h-4" /></button>}</div>)}
              <button type="button" className={btnGhost} onClick={() => set('slots', [...v.slots, ''])}><Plus className="w-4 h-4" />Add time</button></div></Field>)}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Platform"><select className={inputCls} value={platform || ''} onChange={(e) => set('platform', e.target.value)}>{['google_meet', 'teams', 'other_link', 'in_person'].map((t) => <option key={t} value={t}>{L(t)}</option>)}</select></Field>
            <Field label={platform === 'in_person' ? 'Venue' : 'Meeting link'} hint={platform === 'google_meet' || platform === 'teams' ? 'Paste a link, or leave blank to generate one if a Google/Microsoft integration is connected' : undefined} error={errors.meetingLink}><input className={inputCls} value={v.meetingLink} onChange={(e) => set('meetingLink', e.target.value)} /></Field>
          </div>
          <Field label="Instructions for the candidate"><textarea className={inputCls} rows={2} value={v.instructions} onChange={(e) => set('instructions', e.target.value)} /></Field>
          <Field label="Internal notes (not shown to the candidate)"><textarea className={inputCls} rows={2} value={v.notes} onChange={(e) => set('notes', e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{v.mode === 'direct' ? 'Schedule and invite' : 'Invite candidate'}</button></div>
        </form>)}
    </Modal>
  );
};

// ---------- a scorecard form (interviewer) ----------
const FeedbackForm: React.FC<{ sid: string; form: Row; onDone: () => void }> = ({ sid, form, onDone }) => {
  const toast = useToast();
  const [v, setV] = useState<Row>({ ratings: {}, strengths: '', weaknesses: '', comments: '', recommendation: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api(`/interviews/schedules/${sid}/feedback`, 'POST', v); toast('Scorecard submitted'); onDone(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(fail(x), 'error'); }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-xs text-slate-500">Your scorecard is private until you submit it. Once submitted it cannot be changed.</p>
      {form.criteria.map((c: Row) => (
        <Field key={c.key} label={c.label} error={errors[`rating_${c.key}`]} group>
          <div className="flex gap-1.5 flex-wrap">{Array.from({ length: form.scaleMax }, (_, i) => i + 1).map((n) => (
            <button type="button" key={n} aria-pressed={v.ratings[c.key] === n} onClick={() => setV({ ...v, ratings: { ...v.ratings, [c.key]: n } })} className={`w-9 h-9 rounded-lg border text-sm cursor-pointer ${v.ratings[c.key] === n ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-300 dark:border-slate-700'}`}>{n}</button>))}</div>
        </Field>))}
      <Field label="Strengths"><textarea className={inputCls} rows={2} value={v.strengths} onChange={(e) => setV({ ...v, strengths: e.target.value })} /></Field>
      <Field label="Weaknesses"><textarea className={inputCls} rows={2} value={v.weaknesses} onChange={(e) => setV({ ...v, weaknesses: e.target.value })} /></Field>
      <Field label="Comments"><textarea className={inputCls} rows={3} value={v.comments} onChange={(e) => setV({ ...v, comments: e.target.value })} /></Field>
      <Field label="Recommendation" required error={errors.recommendation}><select className={inputCls} value={v.recommendation} onChange={(e) => setV({ ...v, recommendation: e.target.value })}><option value="">Select…</option>{['strong_hire', 'hire', 'hold', 'reject'].map((r) => <option key={r} value={r}>{L(r)}</option>)}</select></Field>
      <button className={btnPrimary}>Submit scorecard</button>
    </form>
  );
};

const FeedbackView: React.FC<{ list: Row[]; consolidated: Row }> = ({ list, consolidated }) => (
  <div className="space-y-3 text-sm">
    {consolidated.count > 0 && <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50"><b>Consolidated</b> · {consolidated.count} scorecard(s) · average {consolidated.average}/{consolidated.scaleMax}
      <div className="flex flex-wrap gap-x-4 mt-1 text-xs text-slate-600 dark:text-slate-300">{consolidated.criteria.map((c: Row) => <span key={c.key}>{c.label}: {c.average}</span>)}</div>
      <div className="flex gap-2 mt-1.5">{Object.entries(consolidated.recommendations).map(([k, n]) => <Chip key={k} s={`${L(k)} ×${n}`} tone="bg-brand-50 text-brand-700" />)}</div></div>}
    {list.map((f) => (
      <div key={f.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between"><b>{f.interviewer}</b><Chip s={f.recommendation} tone="bg-brand-50 text-brand-700" /></div>
        <div className="text-xs text-slate-500 mb-1">{fmtDateTime(f.submittedAt)} · average {f.average}/{f.scaleMax}</div>
        <div className="flex flex-wrap gap-x-4 text-xs">{f.ratings.map((r: Row) => <span key={r.key}>{r.label}: <b>{r.rating}</b></span>)}</div>
        {f.strengths && <p className="mt-1"><b>Strengths:</b> {f.strengths}</p>}{f.weaknesses && <p><b>Weaknesses:</b> {f.weaknesses}</p>}{f.comments && <p><b>Comments:</b> {f.comments}</p>}
      </div>))}
    {!list.length && <p className="text-slate-500">No scorecards submitted yet.</p>}
  </div>
);

// ---------- an interview ----------
export const ScheduleModal: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const { can } = useAuth();
  const manage = can('interviewManage');
  const toast = useToast();
  const confirm = useConfirm();
  const s = useAsync(() => api<Row>(`/interviews/schedules/${id}`), [id]);
  const fb = useAsync(() => api<Row>(`/interviews/schedules/${id}/feedback`), [id]);
  const [when, setWhen] = useState('');
  const [slots, setSlots] = useState('');
  const reload = () => { s.reload(); fb.reload(); onChanged(); };
  const act = async (path: string, body: unknown, ok: string) => { try { await api(`/interviews/schedules/${id}/${path}`, 'POST', body); toast(ok); reload(); } catch (x) { toast(fail(x), 'error'); } };
  const d = s.data;
  return (
    <Modal title={d ? `${d.round} · ${d.candidate}` : 'Interview'} onClose={onClose} size="lg">
      {s.loading && !d ? <Spinner /> : s.error ? <ErrorState error={s.error} /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-3 sm:grid-cols-3"><Item label="Job" value={d!.job} /><Item label="Status" value={<Chip s={d!.status} />} /><Item label="When" value={d!.start ? fmtDateTime(d!.start) : 'Not booked yet'} /><Item label="Duration" value={`${d!.durationMin} min`} />
            <Item label="Platform" value={L(d!.platform)} /><Item label="Link / venue" value={d!.meetingLink && /^https?:/.test(d!.meetingLink) ? <a className="text-brand-600 underline" href={d!.meetingLink} target="_blank" rel="noreferrer">{d!.meetingLink}</a> : d!.meetingLink} />
            <div className="sm:col-span-3"><Item label="Panel" value={d!.interviewers.map((i: Row) => `${i.name}${i.feedbackSubmitted ? ' ✓' : ''}`).join(', ')} /></div>
            {d!.instructions && <div className="sm:col-span-3"><Item label="Instructions" value={d!.instructions} /></div>}{d!.notes && <div className="sm:col-span-3"><Item label="Internal notes" value={d!.notes} /></div>}
            {d!.candidateBackground && <div className="sm:col-span-3"><Item label="Candidate background" value={[...(d!.candidateBackground.experience || []).map((e: Row) => `${e.title} at ${e.company}`), ...(d!.candidateBackground.education || []).map((e: Row) => `${e.degree}, ${e.institution}`)].join(' · ')} /></div>}</div>
          {d!.rescheduleRequest && <div className="p-3 rounded-lg bg-violet-50 dark:bg-violet-500/10 text-violet-800 dark:text-violet-300">Candidate asked to reschedule: “{d!.rescheduleRequest.reason}”{d!.rescheduleRequest.preferred ? ` (prefers ${d!.rescheduleRequest.preferred})` : ''}</div>}
          {manage && !['completed', 'cancelled'].includes(d!.status) && (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap gap-2 items-end"><Field label="Book / move to"><input type="datetime-local" className={inputCls} value={when} onChange={(e) => setWhen(e.target.value)} /></Field><button className={btnPrimary} disabled={!when} onClick={() => act('book', { start: new Date(when).toISOString() }, 'Booked; invitations sent')}>Book</button></div>
              {['pending', 'rescheduled'].includes(d!.status) && <div className="flex flex-wrap gap-2 items-end"><Field label="Offer new times"><input type="datetime-local" className={inputCls} value={slots} onChange={(e) => setSlots(e.target.value)} /></Field><button className={btnGhost} disabled={!slots} onClick={() => act('slots', { slots: [new Date(slots).toISOString()] }, 'Candidate invited to pick a time')}>Send to candidate</button></div>}
              <div className="flex gap-2">{['scheduled', 'feedback_pending'].includes(d!.status) && <button className={btnGhost} onClick={() => act('complete', {}, 'Marked completed')}>Mark completed</button>}
                <button className={btnDanger} onClick={async () => { if (await confirm({ title: 'Cancel interview', message: 'Cancel this interview and notify everyone?', danger: true, confirmLabel: 'Cancel interview' })) act('cancel', {}, 'Interview cancelled'); }}>Cancel interview</button></div>
            </div>)}
          <div><h3 className="font-semibold mb-2">Scorecard</h3>
            {fb.loading && !fb.data ? <Spinner /> : fb.error ? <ErrorState error={fb.error} /> : fb.data!.hidden ? (
              ['scheduled', 'feedback_pending', 'completed'].includes(d!.status) && d!.start && new Date(d!.start) <= new Date() ? <FeedbackForm sid={id} form={fb.data!.form} onDone={reload} />
                : <p className="text-slate-500">The scorecard opens when the interview starts. Other panelists’ feedback stays hidden until you submit yours.</p>
            ) : <FeedbackView list={fb.data!.feedback || []} consolidated={fb.data!.consolidated} />}
          </div>
          <div><h3 className="font-semibold mb-1">Activity</h3><ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-400">{d!.activity.map((a: Row, i: number) => <li key={i}>{fmtDateTime(a.at)} · {a.by} · {L(a.action)}{a.detail ? ` — ${a.detail}` : ''}</li>)}</ul></div>
        </div>)}
    </Modal>
  );
};

// ---------- list pages ----------
export const InterviewsPage: React.FC<{ mine?: boolean }> = ({ mine }) => {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState('');
  const list = useAsync(() => api<Row>('/interviews/schedules' + qs({ status, mine: mine ? 'true' : '' })), [status, mine]);
  return (
    <div className="space-y-4">
      <PageHeader icon={<CalendarCheck className="w-7 h-7" />} title={mine ? 'My Interviews' : 'Interviews'} subtitle={mine ? 'Interviews you are on the panel for' : 'Every interview across your jobs'} />
      <FilterSelect label="All statuses" value={status} onChange={setStatus} options={['pending', 'scheduled', 'completed', 'rescheduled', 'cancelled', 'feedback_pending'].map((v) => ({ value: v, label: L(v) }))} />
      {list.loading && !list.data ? <Spinner /> : list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : !list.data!.items.length ? <EmptyState title="No interviews" /> : (
        <div className={`${card} overflow-x-auto`}><table className="w-full text-sm"><Th cols={['When', 'Candidate', 'Job', 'Round', 'Panel', 'Status']} />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{list.data!.items.map((s: Row) => (
            <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => setOpen(s.id)}>
              <td className="px-4 py-2.5 whitespace-nowrap">{s.start ? fmtDateTime(s.start) : '—'}</td><td className="px-4 py-2.5 font-medium">{s.candidate}</td><td className="px-4 py-2.5">{s.job}</td><td className="px-4 py-2.5">{s.round}</td>
              <td className="px-4 py-2.5">{s.interviewers.map((i: Row) => i.name).join(', ')}</td><td className="px-4 py-2.5"><Chip s={s.status} /></td></tr>))}</tbody></table></div>)}
      {open && <ScheduleModal id={open} onClose={() => setOpen('')} onChanged={list.reload} />}
    </div>
  );
};
