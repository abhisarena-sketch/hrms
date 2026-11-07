import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Briefcase, CheckCircle2, Eye, EyeOff, Lock, Mail, MailCheck, MapPin, Moon, Plus, Sun, Trash2, User } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, fmtSize, qs, readFile } from '../api';
import { useTheme } from '../context/ThemeContext';
import { useTenant } from '../context/TenantContext';
import { OnboardingHub } from './OnboardingHub';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, inputCls, Pagination, Spinner, useAsync } from '../components/ui';

// The public career site, served under /careers on the organization's own host. Plain paths (not the staff app's #/ routes) so links in emails stay short.
type Row = Record<string, any>;
const go = (path: string) => { history.pushState(null, '', path); window.dispatchEvent(new Event('careers-nav')); window.scrollTo(0, 0); };
const usePath = () => {
  const [p, setP] = useState(location.pathname + location.search);
  useEffect(() => { const f = () => setP(location.pathname + location.search); window.addEventListener('popstate', f); window.addEventListener('careers-nav', f); return () => { window.removeEventListener('popstate', f); window.removeEventListener('careers-nav', f); }; }, []);
  return p;
};
const signInUrl = () => `/careers/signin?next=${encodeURIComponent(location.pathname + location.search)}`;
const L = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const fail = (x: unknown) => (x instanceof ApiError ? x.message : 'Something went wrong');

const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { theme, toggleTheme } = useTheme();
  const t = useTenant();
  const path = usePath();
  const me = useAsync(() => api<Row>('/careers/me').catch(() => null), [path.split('?')[0]]);
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center gap-3">
          <button onClick={() => go('/careers')} className="flex items-center gap-2 cursor-pointer">
            <span className="w-8 h-8 rounded-lg bg-brand-600 text-white font-bold flex items-center justify-center">{t?.code?.[0] || 'R'}</span>
            <span className="font-semibold text-sm sm:text-base">{t?.name} <span className="text-slate-400 font-normal">Careers</span></span>
          </button>
          <div className="ml-auto flex items-center gap-1">
            {me.data ? <button className={btnGhost} onClick={() => go('/careers/portal')}>My applications</button> : !me.loading && !path.startsWith('/careers/signin') && <button className={btnGhost} onClick={() => go(signInUrl())}>Sign in</button>}
            <button onClick={toggleTheme} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label="Toggle theme">{theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}</button>
          </div>
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
};

// ---------- job list ----------
const JobList: React.FC = () => {
  const [f, setF] = useState({ q: '', departmentId: '', locationId: '', workMode: '', employmentType: '' });
  const [page, setPage] = useState(1);
  const [dq, setDq] = useState('');
  useEffect(() => { const t = setTimeout(() => { setDq(f.q); setPage(1); }, 300); return () => clearTimeout(t); }, [f.q]);
  const filters = useAsync(() => api<Row>('/careers/filters'), []);
  const jobs = useAsync(() => api<Row>('/careers/jobs' + qs({ ...f, q: dq, page })), [dq, f.departmentId, f.locationId, f.workMode, f.employmentType, page]);
  const sel = (k: keyof typeof f, label: string, opts: { value: string; label: string }[]) => (
    <select aria-label={label} className={inputCls} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setPage(1); }}><option value="">{label}</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  );
  const fd = filters.data;
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-semibold tracking-tight">Join our team</h1><p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Browse our open positions and apply in minutes.</p></div>
      <div className={`${card} p-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5`}>
        <input aria-label="Search jobs" className={`${inputCls} lg:col-span-1`} placeholder="Search title or keyword" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        {sel('departmentId', 'All departments', fd?.departments || [])}
        {sel('locationId', 'All locations', fd?.locations || [])}
        {sel('workMode', 'Any work mode', (fd?.workModes || []).map((v: string) => ({ value: v, label: L(v) })))}
        {sel('employmentType', 'Any job type', (fd?.employmentTypes || []).map((v: string) => ({ value: v, label: L(v) })))}
      </div>
      {jobs.loading && !jobs.data ? <Spinner /> : jobs.error ? <ErrorState error={jobs.error} onRetry={jobs.reload} /> : !jobs.data!.items.length ? <EmptyState title="No open positions match" hint="Try clearing a filter." /> : (
        <div className={card}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {jobs.data!.items.map((j: Row) => (
              <li key={j.id}><button className="w-full text-left p-4 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`/careers/jobs/${j.id}`)}>
                <div className="font-medium text-slate-900 dark:text-white">{j.title}</div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {j.department && <span className="inline-flex items-center gap-1"><Briefcase className="w-3.5 h-3.5" />{j.department}</span>}
                  {j.location && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{j.location}</span>}
                  <span>{L(j.workMode)}</span><span>{L(j.employmentType)}</span><span>Posted {fmtDate(j.publishedAt)}</span>
                </div>
              </button></li>
            ))}
          </ul>
          <Pagination page={jobs.data!.page} pages={jobs.data!.pages} total={jobs.data!.total} onPage={setPage} />
        </div>
      )}
    </div>
  );
};

// ---------- sign up / sign in ----------
// One login for the whole journey: apply, accept the offer, complete onboarding. The emailed link signs in too (and confirms a new address).
const AUTH_VIDEO = 'https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260809_012548_ef22562c-c0ae-4816-ad9d-f8922af4e6a7.mp4';
const STEPS = ['Apply to open roles', 'Accept your offer online', 'Complete onboarding'];
const iconInput = 'w-full pl-10 pr-3 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-brand-500 focus:ring-4 focus:ring-brand-500/15';

const EmailGate: React.FC<{ jobId?: string; title: string }> = ({ jobId, title }) => {
  const t = useTenant();
  const [mode, setMode] = useState<'in' | 'up' | 'link'>('in');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [show, setShow] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; sent?: boolean; errors?: Row; error?: string }>({});
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const to = (m: typeof mode) => { setMode(m); setState({}); };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setState({ busy: true });
    try {
      if (mode === 'in') { await api('/careers/login', 'POST', { email: f.email, password: f.password }); const n = new URLSearchParams(location.search).get('next'); location.assign(n && /^\/careers(\/|$)/.test(n) ? n : location.pathname + location.search); return; }
      await api(mode === 'up' ? '/careers/signup' : '/careers/access', 'POST', { ...f, jobId }); setState({ sent: true });
    } catch (x) { setState(x instanceof ApiError && x.fields ? { errors: x.fields } : { error: fail(x) }); }
  };
  const err = state.errors || {};
  const field = (label: string, key: keyof typeof f, Icon: React.ElementType, o: { type?: string; auto: string; hint?: string }) => (
    <Field label={label} error={err[key]} hint={o.hint}>
      <span className="relative block">
        <Icon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input type={key === 'password' && show ? 'text' : o.type || 'text'} className={`${iconInput} ${key === 'password' ? 'pr-11' : ''}`} value={f[key]} onChange={set(key)} autoComplete={o.auto} required />
        {key === 'password' && <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer">{show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>}
      </span>
    </Field>
  );
  return (
    <div className={`${card} overflow-hidden grid lg:grid-cols-5 careers-rise max-w-4xl mx-auto w-full`}>
      <style>{`@keyframes careers-rise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}.careers-rise{animation:careers-rise .5s cubic-bezier(.22,1,.36,1) both}@media (prefers-reduced-motion:reduce){.careers-rise{animation:none}}`}</style>
      {/* brand panel: looping video over a gradient, so it still looks right if the video cannot load */}
      <aside className="lg:col-span-2 relative min-h-[11rem] lg:min-h-[32rem] text-white overflow-hidden bg-gradient-to-br from-brand-700 via-brand-900 to-slate-950">
        <video className="absolute inset-0 w-full h-full object-cover opacity-70 motion-reduce:hidden" src={AUTH_VIDEO} autoPlay muted loop playsInline preload="metadata" aria-hidden="true" />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-slate-950/20" />
        <div className="relative h-full p-6 lg:p-8 flex flex-col justify-between gap-6">
          <div className="flex items-center gap-2.5"><span className="w-9 h-9 rounded-xl bg-white/15 backdrop-blur ring-1 ring-white/25 font-bold flex items-center justify-center">{t?.code?.[0] || 'R'}</span><span className="text-sm font-medium text-white/90">{t?.name}</span></div>
          <div>
            <h2 className="text-2xl lg:text-3xl font-semibold tracking-tight leading-tight">One login.<br />From first look to first day.</h2>
            <ul className="mt-5 space-y-2.5 hidden sm:block">{STEPS.map((x, i) => <li key={x} className="flex items-center gap-3 text-sm text-white/85"><span className="w-6 h-6 shrink-0 rounded-full bg-white/15 ring-1 ring-white/25 text-xs flex items-center justify-center">{i + 1}</span>{x}</li>)}</ul>
          </div>
        </div>
      </aside>
      <div className="lg:col-span-3 p-6 sm:p-8 lg:p-10 flex flex-col justify-center">
        {state.sent ? (
          <div className="text-center max-w-sm mx-auto py-6">
            <span className="mx-auto w-12 h-12 rounded-full bg-emerald-50 dark:bg-emerald-500/10 flex items-center justify-center"><MailCheck className="w-6 h-6 text-emerald-600" /></span>
            <h2 className="mt-4 text-lg font-semibold">Check your email</h2>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">If <b className="text-slate-700 dark:text-slate-200">{f.email}</b> can be used, a secure link is on its way{mode === 'up' ? ' to confirm your address' : ''}. It works once and expires in 24 hours.</p>
            <button className={`${btnGhost} mt-4`} onClick={() => setState({})}>Use a different email</button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4 w-full max-w-md mx-auto" noValidate>
            <div><h2 className="text-xl font-semibold tracking-tight">{mode === 'up' ? 'Create your account' : mode === 'link' ? 'Get a secure link' : 'Welcome back'}</h2><p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{mode === 'link' ? 'We will email a one-time link that signs you in. Use it to reset a forgotten password.' : title}</p></div>
            {mode !== 'link' && <div role="tablist" className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/70">{([['in', 'Sign in'], ['up', 'Create account']] as const).map(([m, l]) => <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => to(m)} className={`py-2 rounded-lg text-sm font-medium cursor-pointer transition ${mode === m ? 'bg-white dark:bg-slate-900 shadow-sm text-slate-900 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-200'}`}>{l}</button>)}</div>}
            {mode === 'up' && field('Full name', 'name', User, { auto: 'name' })}
            {field('Email address', 'email', Mail, { type: 'email', auto: 'email' })}
            {mode !== 'link' && field('Password', 'password', Lock, { auto: mode === 'up' ? 'new-password' : 'current-password', hint: mode === 'up' ? 'At least 9 characters with upper and lower case letters and a symbol.' : undefined })}
            {state.error && <p className="text-sm text-rose-600 dark:text-rose-400 rounded-lg bg-rose-50 dark:bg-rose-500/10 px-3 py-2" role="alert">{state.error}</p>}
            <button className={`${btnPrimary} w-full justify-center py-3 rounded-xl`} disabled={state.busy}>{state.busy ? 'Please wait…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Email me a secure link'}<ArrowRight className="w-4 h-4" /></button>
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              {mode === 'in' && <>Forgot your password? <button type="button" className="text-brand-600 dark:text-brand-400 font-medium cursor-pointer hover:underline" onClick={() => to('link')}>Email me a link</button></>}
              {mode === 'up' && 'We will email you a link to confirm your address.'}
              {mode === 'link' && <button type="button" className="text-brand-600 dark:text-brand-400 font-medium cursor-pointer hover:underline" onClick={() => to('in')}>Back to sign in</button>}
            </p>
          </form>
        )}
      </div>
    </div>
  );
};

const SetPassword: React.FC = () => {
  const [pw, setPw] = useState(''), [s, setS] = useState<{ ok?: boolean; error?: string }>({});
  const save = async (e: React.FormEvent) => { e.preventDefault(); try { await api('/careers/me/password', 'PUT', { password: pw }); setPw(''); setS({ ok: true }); } catch (x) { setS({ error: x instanceof ApiError && x.fields?.password ? x.fields.password : fail(x) }); } };
  return (
    <form onSubmit={save} className={`${card} p-4 flex flex-wrap items-end gap-2`}>
      <Field label="Set or change password" error={s.error}><input type="password" className={inputCls} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
      <button className={btnGhost}>Save password</button>{s.ok && <span className="text-xs text-emerald-600">Saved</span>}
    </form>
  );
};

// ---------- job + application ----------
const blankEdu = { degree: '', institution: '', year: '' }, blankExp = { company: '', title: '', from: '', to: '', summary: '' };
const Repeater: React.FC<{ label: string; rows: Row[]; blank: Row; onChange: (r: Row[]) => void; fields: { k: string; label: string; type?: string; wide?: boolean }[] }> = ({ label, rows, blank, onChange, fields }) => (
  <div className="space-y-2">
    <div className="flex items-center justify-between"><span className="text-xs font-medium text-slate-700 dark:text-slate-300">{label}</span><button type="button" className={btnGhost} onClick={() => onChange([...rows, { ...blank }])}><Plus className="w-4 h-4" />Add</button></div>
    {rows.map((r, i) => (
      <div key={i} className="grid gap-2 sm:grid-cols-6 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
        {fields.map((f) => <input key={f.k} aria-label={f.label} placeholder={f.label} type={f.type || 'text'} className={`${inputCls} ${f.wide ? 'sm:col-span-6' : 'sm:col-span-2'}`} value={r[f.k] ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, [f.k]: e.target.value } : x)))} />)}
        <button type="button" className="text-xs text-rose-600 inline-flex items-center gap-1 cursor-pointer sm:col-span-6 justify-self-end" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="w-3.5 h-3.5" />Remove</button>
      </div>
    ))}
  </div>
);
const EDU = [{ k: 'degree', label: 'Degree' }, { k: 'institution', label: 'Institution' }, { k: 'year', label: 'Year', type: 'number' }];
const EXP = [{ k: 'company', label: 'Company' }, { k: 'title', label: 'Job title' }, { k: 'from', label: 'From (YYYY-MM)' }, { k: 'to', label: 'To (YYYY-MM)' }, { k: 'summary', label: 'What you did', wide: true }];

// The department's published application form: a field shows only when its condition (if any) holds, mirroring the server
const formShown = (f: Row, a: Row) => {
  const s = f.showIf; if (!s?.field) return true;
  const x = a[s.field]; const filled = Array.isArray(x) ? x.length > 0 : x === true || (x !== '' && x != null && x !== false);
  if (s.op === 'filled') return filled;
  const eq = Array.isArray(x) ? x.map(String).includes(String(s.value)) : String(x ?? '') === String(s.value);
  return s.op === 'ne' ? !eq : eq;
};
const FormFieldInput: React.FC<{ f: Row; value: any; onChange: (v: any) => void }> = ({ f, value, onChange }) => {
  if (f.type === 'textarea') return <textarea className={inputCls} rows={3} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  if (f.type === 'select') return <select className={inputCls} value={value || ''} onChange={(e) => onChange(e.target.value)}><option value="">Select…</option>{f.options.map((o: string) => <option key={o}>{o}</option>)}</select>;
  if (f.type === 'radio') return <div className="flex flex-wrap gap-4">{f.options.map((o: string) => <label key={o} className="text-sm flex items-center gap-1"><input type="radio" name={f.key} checked={value === o} onChange={() => onChange(o)} />{o}</label>)}</div>;
  if (f.type === 'checkbox') return <label className="text-sm flex items-center gap-2"><input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />Yes</label>;
  if (f.type === 'multiselect') return <div className="flex flex-wrap gap-4">{f.options.map((o: string) => <label key={o} className="text-sm flex items-center gap-1"><input type="checkbox" checked={(value || []).includes(o)} onChange={(e) => onChange(e.target.checked ? [...(value || []), o] : (value || []).filter((x: string) => x !== o))} />{o}</label>)}</div>;
  if (f.type === 'file') return <input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg,.webp" className={inputCls} onChange={async (e) => { const file = e.target.files?.[0]; if (file) onChange(await readFile(file)); }} />;
  return <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} className={inputCls} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
};

const ApplyForm: React.FC<{ job: Row; email: string }> = ({ job, email }) => {
  const [v, setV] = useState<Row>({ name: '', phone: '', location: '', portfolioUrl: '', coverNote: '', education: [{ ...blankEdu }], experience: [], answers: {}, additional: {}, formAnswers: {} });
  const [file, setFile] = useState<{ name: string; data: string; size: number } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (k: string, val: unknown) => { setV({ ...v, [k]: val }); setErrors({ ...errors, [k]: '' }); };
  const pick = async (f?: File) => { if (!f) return; try { const r = await readFile(f); setFile({ ...r, size: f.size }); setErrors({ ...errors, resume: '' }); } catch (x) { setErrors({ ...errors, resume: fail(x) }); } };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const r = await api<Row>(`/careers/jobs/${job.id}/apply`, 'POST', { ...v, resume: file ? { name: file.name, data: file.data } : undefined });
      go(`/careers/portal/${r.id}?submitted=1`);
    } catch (x) { if (x instanceof ApiError && x.fields) { setErrors(x.fields); setMsg('Please fix the highlighted fields.'); } else setMsg(fail(x)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className={`${card} p-5 space-y-4`}>
      <div><h2 className="font-semibold">Apply for this job</h2><p className="text-xs text-slate-500 dark:text-slate-400">Signed in as {email}</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name" required error={errors.name}><input className={inputCls} value={v.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" /></Field>
        <Field label="Phone number" required error={errors.phone}><input type="tel" className={inputCls} value={v.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="tel" /></Field>
        <Field label="Current location" required error={errors.location}><input className={inputCls} value={v.location} onChange={(e) => set('location', e.target.value)} /></Field>
        <Field label="Portfolio link" error={errors.portfolioUrl}><input className={inputCls} placeholder="https://" value={v.portfolioUrl} onChange={(e) => set('portfolioUrl', e.target.value)} /></Field>
      </div>
      <Field label="Resume (PDF, Word or image, up to 5 MB)" error={errors.resume} hint={file ? `${file.name} · ${fmtSize(file.size)}` : 'Required unless you add a portfolio link'}><input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" className={inputCls} onChange={(e) => pick(e.target.files?.[0])} /></Field>
      <Repeater label="Education" rows={v.education} blank={blankEdu} onChange={(r) => set('education', r)} fields={EDU} />
      <Repeater label="Work experience" rows={v.experience} blank={blankExp} onChange={(r) => set('experience', r)} fields={EXP} />
      {job.questions.length > 0 && <div className="space-y-3 pt-1"><h3 className="text-sm font-semibold">Screening questions</h3>
        {job.questions.map((q: Row) => (
          <Field key={q.id} label={q.text} required={q.required} error={errors[`q_${q.id}`]}>
            {q.type === 'text' ? <textarea className={inputCls} rows={2} maxLength={2000} value={v.answers[q.id] || ''} onChange={(e) => set('answers', { ...v.answers, [q.id]: e.target.value })} />
              : <select className={inputCls} value={v.answers[q.id] || ''} onChange={(e) => set('answers', { ...v.answers, [q.id]: e.target.value })}><option value="">Select…</option>{q.options.map((o: string) => <option key={o}>{o}</option>)}</select>}
          </Field>
        ))}</div>}
      {job.additionalFields.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
        {job.additionalFields.map((f: Row) => (
          <Field key={f.key} label={f.label} required={f.required} error={errors[`f_${f.key}`]}>
            {f.type === 'select' ? <select className={inputCls} value={v.additional[f.key] || ''} onChange={(e) => set('additional', { ...v.additional, [f.key]: e.target.value })}><option value="">Select…</option>{f.options.map((o: string) => <option key={o}>{o}</option>)}</select>
              : f.type === 'textarea' ? <textarea className={inputCls} rows={2} value={v.additional[f.key] || ''} onChange={(e) => set('additional', { ...v.additional, [f.key]: e.target.value })} />
              : <input type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} className={inputCls} value={v.additional[f.key] || ''} onChange={(e) => set('additional', { ...v.additional, [f.key]: e.target.value })} />}
          </Field>))}
      </div>}
      {job.applicationForm && <div className="space-y-3 pt-1"><h3 className="text-sm font-semibold">More about you</h3>
        <div className="grid gap-3 sm:grid-cols-2">{job.applicationForm.fields.filter((f: Row) => formShown(f, v.formAnswers)).map((f: Row) => (
          <Field key={f.key} label={f.label} required={f.required} hint={f.help} error={errors[`f_${f.key}`]}><FormFieldInput f={f} value={v.formAnswers[f.key]} onChange={(val) => set('formAnswers', { ...v.formAnswers, [f.key]: val })} /></Field>))}</div></div>}
      <Field label="Anything else you'd like us to know?"><textarea className={inputCls} rows={3} maxLength={2000} value={v.coverNote} onChange={(e) => set('coverNote', e.target.value)} /></Field>
      {msg && <p className="text-sm text-rose-600" role="alert">{msg}</p>}
      <button className={btnPrimary} disabled={busy}>{busy ? 'Submitting…' : 'Submit application'}</button>
    </form>
  );
};

const JobPage: React.FC<{ id: string; apply: boolean }> = ({ id, apply }) => {
  const job = useAsync(() => api<Row>(`/careers/jobs/${id}`), [id]);
  const me = useAsync(() => api<Row>('/careers/me').catch(() => null), []);
  const [open, setOpen] = useState(apply);
  if (job.loading || me.loading) return <Spinner />;
  if (job.error) return <div className="space-y-3"><ErrorState error={job.error} /><button className={btnGhost} onClick={() => go('/careers')}>Back to all jobs</button></div>;
  const j = job.data!;
  const applied = me.data?.applications?.find((a: Row) => a.job === j.title);
  return (
    <div className="space-y-5">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go('/careers')}><ArrowLeft className="w-4 h-4" />All jobs</button>
      <div className={`${card} p-5 space-y-4`}>
        <div><h1 className="text-2xl font-semibold tracking-tight">{j.title}</h1>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 text-sm text-slate-500 dark:text-slate-400">{[j.department, j.location, L(j.workMode), L(j.employmentType), j.expMin != null || j.expMax != null ? `${j.expMin ?? 0}${j.expMax != null ? `–${j.expMax}` : '+'} yrs experience` : ''].filter(Boolean).map((x) => <span key={x}>{x}</span>)}</div></div>
        <section><h2 className="text-sm font-semibold mb-1">About the role</h2><p className="text-sm whitespace-pre-line text-slate-700 dark:text-slate-300">{j.description}</p></section>
        {j.qualifications && <section><h2 className="text-sm font-semibold mb-1">Qualifications</h2><p className="text-sm whitespace-pre-line text-slate-700 dark:text-slate-300">{j.qualifications}</p></section>}
        {j.skills.length > 0 && <section><h2 className="text-sm font-semibold mb-1.5">Skills</h2><div className="flex flex-wrap gap-1.5">{j.skills.map((s: string) => <span key={s} className="px-2 py-0.5 rounded-full text-xs bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">{s}</span>)}</div></section>}
      </div>
      {applied ? <div className={`${card} p-5 text-sm`}>You applied on {fmtDate(applied.appliedAt)}. <button className="text-brand-600 underline cursor-pointer" onClick={() => go(`/careers/portal/${applied.id}`)}>Track your application</button></div>
        : !me.data ? <div className="flex"><button className={btnPrimary} onClick={() => go(signInUrl())}>Sign in to apply</button></div>
        : open ? <ApplyForm job={j} email={me.data.email} />
        : <div className="flex"><button className={btnPrimary} onClick={() => setOpen(true)}>Apply</button></div>}
    </div>
  );
};

// ---------- opened from the emailed link ----------
const redeemed = new Map<string, Promise<Row>>(); // a link works once, so React's double-mount must share one request
const Access: React.FC<{ token: string }> = ({ token }) => {
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    if (!redeemed.has(token)) redeemed.set(token, api<Row>('/careers/access/verify', 'POST', { token }));
    redeemed.get(token)!.then((r) => { if (live) { history.replaceState(null, '', '/careers'); go(r.jobId ? `/careers/jobs/${r.jobId}` : '/careers/portal'); } }, (x) => live && setErr(fail(x)));
    return () => { live = false; };
  }, [token]);
  return err ? <div className="space-y-4"><ErrorState error={err} /><EmailGate title="That link has expired or was already used. Sign in, or get a new one." /></div> : <Spinner label="Signing you in…" />;
};

// ---------- sign in page (the header's Sign in and a job's Sign in to apply land here, then return to where they were) ----------
const SignIn: React.FC<{ next: string }> = ({ next }) => {
  const me = useAsync(() => api<Row>('/careers/me').catch(() => null), []);
  useEffect(() => { if (me.data) go(/^\/careers(\/|$)/.test(next) ? next : '/careers/portal'); }, [me.data]);
  if (me.loading || me.data) return <Spinner />;
  return <EmailGate title="Sign in or create an account to apply, accept offers and complete onboarding." />;
};

// ---------- the candidate's own portal ----------
const Portal: React.FC<{ id?: string; submitted: boolean }> = ({ id, submitted }) => {
  const me = useAsync(() => api<Row>('/careers/me').catch((x) => { if (x instanceof ApiError && x.status === 401) return null; throw x; }), [id]);
  if (me.loading) return <Spinner />;
  if (me.error) return <ErrorState error={me.error} onRetry={me.reload} />;
  if (!me.data) return <div className="space-y-3"><h1 className="text-xl font-semibold">My applications</h1><EmailGate title="Track your applications, accept offers and complete onboarding." /></div>;
  const out = async () => { await api('/careers/access/logout', 'POST').catch(() => {}); go('/careers'); };
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3"><div><h1 className="text-xl font-semibold">My applications</h1><p className="text-xs text-slate-500 dark:text-slate-400">{me.data.email}</p></div><button className={btnGhost} onClick={out}>Sign out</button></div>
      {submitted && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 text-sm">Thanks! Your application was submitted. We emailed you a confirmation.</div>}
      {!id && <OnboardingHub />}
      {!id && <SetPassword />}
      {!id && <PortalExtras />}
      {id ? <ApplicationView id={id} /> : !me.data.applications.length ? <EmptyState title="No applications yet" action={<button className={btnPrimary} onClick={() => go('/careers')}>Browse jobs</button>} /> : (
        <div className={card}><ul className="divide-y divide-slate-100 dark:divide-slate-800">{me.data.applications.map((a: Row) => (
          <li key={a.id}><button className="w-full text-left p-4 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer" onClick={() => go(`/careers/portal/${a.id}`)}>
            <span><span className="block font-medium">{a.job}</span><span className="text-xs text-slate-500">Applied {fmtDate(a.appliedAt)}</span></span><StageChip s={a.stage} /></button></li>))}</ul></div>
      )}
    </div>
  );
};
const StageChip: React.FC<{ s: string }> = ({ s }) => <span className={`px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${s === 'Rejected' ? 'bg-rose-50 text-rose-700' : s === 'Hired' || s === 'Offered' ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-50 text-brand-700'}`}>{s}</span>;

const ApplicationView: React.FC<{ id: string }> = ({ id }) => {
  const a = useAsync(() => api<Row>(`/careers/me/applications/${id}`), [id]);
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  if (a.loading && !a.data) return <Spinner />;
  if (a.error) return <ErrorState error={a.error} onRetry={a.reload} />;
  const d = a.data!;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg('');
    try { await api(`/careers/me/applications/${id}`, 'PUT', { name: edit!.name, phone: edit!.phone, location: edit!.location, portfolioUrl: edit!.portfolioUrl, education: edit!.education, experience: edit!.experience, resume: edit!.resume }); setEdit(null); setErrors({}); a.reload(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else setMsg(fail(x)); }
  };
  return (
    <div className="space-y-4">
      <button className="text-sm text-brand-600 inline-flex items-center gap-1 cursor-pointer" onClick={() => go('/careers/portal')}><ArrowLeft className="w-4 h-4" />All applications</button>
      <div className={`${card} p-5`}>
        <div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">{d.job}</h2><p className="text-xs text-slate-500">{[d.department, d.location].filter(Boolean).join(' · ')} · Applied {fmtDate(d.appliedAt)}</p></div><StageChip s={d.stage} /></div>
        <ol className="mt-4 space-y-2 border-l-2 border-slate-200 dark:border-slate-700 pl-4">{d.timeline.map((t: Row, i: number) => <li key={i} className="text-sm"><span className="font-medium">{t.stage}</span> <span className="text-xs text-slate-500">{fmtDateTime(t.at)}</span></li>)}</ol>
      </div>
      <div className={`${card} p-5 space-y-3`}>
        <div className="flex items-center justify-between"><h3 className="font-semibold text-sm">Your details</h3>{d.editable && !edit && <button className={btnGhost} onClick={() => setEdit({ name: d.profile.name, phone: d.profile.phone, location: d.profile.location, portfolioUrl: d.portfolioUrl || '', education: d.education.map((x: Row) => ({ ...x })), experience: d.experience.map((x: Row) => ({ ...x })) })}>Edit</button>}</div>
        {!edit ? (
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
            {([['Name', d.profile.name], ['Email', d.profile.email], ['Phone', d.profile.phone], ['Location', d.profile.location], ['Portfolio', d.portfolioUrl], ['Resume', d.resume ? `${d.resume.name} (${fmtSize(d.resume.size)})` : '—']] as [string, string][]).map(([k, val]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="break-words">{val || '—'}</dd></div>)}
            {d.education.length > 0 && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Education</dt>{d.education.map((e: Row, i: number) => <dd key={i}>{[e.degree, e.institution, e.year].filter(Boolean).join(', ')}</dd>)}</div>}
            {d.experience.length > 0 && <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Experience</dt>{d.experience.map((e: Row, i: number) => <dd key={i}>{[e.title, e.company, [e.from, e.to].filter(Boolean).join(' – ')].filter(Boolean).join(', ')}</dd>)}</div>}
          </dl>
        ) : (
          <form onSubmit={save} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Full name" error={errors.name}><input className={inputCls} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
              <Field label="Phone" error={errors.phone}><input className={inputCls} value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
              <Field label="Location" error={errors.location}><input className={inputCls} value={edit.location} onChange={(e) => setEdit({ ...edit, location: e.target.value })} /></Field>
              <Field label="Portfolio link" error={errors.portfolioUrl}><input className={inputCls} value={edit.portfolioUrl} onChange={(e) => setEdit({ ...edit, portfolioUrl: e.target.value })} /></Field>
            </div>
            <Field label="Replace resume" error={errors.resume}><input type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" className={inputCls} onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { setEdit({ ...edit, resume: await readFile(f) }); } catch (x) { setErrors({ resume: fail(x) }); } }} /></Field>
            <Repeater label="Education" rows={edit.education} blank={blankEdu} onChange={(r) => setEdit({ ...edit, education: r })} fields={EDU} />
            <Repeater label="Work experience" rows={edit.experience} blank={blankExp} onChange={(r) => setEdit({ ...edit, experience: r })} fields={EXP} />
            {msg && <p className="text-sm text-rose-600" role="alert">{msg}</p>}
            <div className="flex gap-2"><button className={btnPrimary}>Save changes</button><button type="button" className={btnGhost} onClick={() => { setEdit(null); setErrors({}); }}>Cancel</button></div>
          </form>
        )}
        {!d.editable && <p className="text-xs text-slate-500">This application is closed, so it can no longer be edited.</p>}
      </div>
      <div className={`${card} p-5`}>
        <h3 className="font-semibold text-sm mb-2">Messages</h3>
        {!d.messages.length ? <p className="text-sm text-slate-500">No messages yet.</p> : <ul className="space-y-3">{[...d.messages].reverse().map((m: Row, i: number) => <li key={i} className="text-sm"><div className="font-medium">{m.subject} <span className="text-xs font-normal text-slate-500">{fmtDateTime(m.at)}</span></div><p className="whitespace-pre-line text-slate-600 dark:text-slate-400 mt-0.5">{m.body}</p></li>)}</ul>}
      </div>
    </div>
  );
};


// ---------- interviews and offers in the candidate portal ----------
const when = (d?: string) => (d ? new Date(d).toLocaleString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const InterviewCard: React.FC<{ iv: Row; onChanged: () => void }> = ({ iv, onChanged }) => {
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'' | 'reschedule' | 'withdraw'>('');
  const [msg, setMsg] = useState('');
  const act = async (path: string, body: unknown) => { setMsg(''); try { await api(`/careers/me/interviews/${iv.id}/${path}`, 'POST', body); setMode(''); setReason(''); onChanged(); } catch (x) { setMsg(fail(x)); } };
  const open = ['pending', 'rescheduled'].includes(iv.status);
  return (
    <div className={`${card} p-4 space-y-3`}>
      <div className="flex items-start justify-between gap-3"><div><div className="font-medium">{iv.round} interview · {iv.job}</div><div className="text-xs text-slate-500">{iv.durationMin} minutes{iv.interviewers.length ? ` · with ${iv.interviewers.join(', ')}` : ''}</div></div><StageChip s={L(iv.status)} /></div>
      {iv.start && iv.status !== 'cancelled' && <div className="text-sm"><b>{when(iv.start)}</b>{iv.meetingLink && <> · {/^https?:/.test(iv.meetingLink) ? <a className="text-brand-600 underline" href={iv.meetingLink} target="_blank" rel="noreferrer">Join meeting</a> : iv.meetingLink}</>}</div>}
      {iv.instructions && <p className="text-sm text-slate-600 dark:text-slate-400 whitespace-pre-line">{iv.instructions}</p>}
      {open && (iv.rescheduleRequested ? <p className="text-sm text-slate-500">You asked to reschedule. We will send you new times.</p> : !iv.slots.length ? <p className="text-sm text-slate-500">No times are available right now. We will be in touch.</p> : (
        <div className="space-y-2"><div className="text-xs font-medium">Choose a time</div>
          <div className="flex flex-wrap gap-2">{iv.slots.map((s: Row) => <button key={s.start} onClick={() => act('select', { start: s.start })} aria-pressed={+new Date(iv.preferredSlot) === +new Date(s.start)} className={`px-3 py-2 rounded-lg border text-sm cursor-pointer ${+new Date(iv.preferredSlot) === +new Date(s.start) ? 'bg-brand-600 text-white border-brand-600' : 'border-slate-300 dark:border-slate-700'}`}>{when(s.start)}</button>)}</div>
          <button className={btnPrimary} disabled={!iv.preferredSlot} onClick={() => act('confirm', {})}>Confirm this time</button></div>))}
      {['pending', 'scheduled', 'rescheduled'].includes(iv.status) && (mode ? (
        <div className="space-y-2"><Field label={mode === 'reschedule' ? 'Why do you need a different time?' : 'Reason (optional)'}><textarea className={inputCls} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <div className="flex gap-2"><button className={btnPrimary} onClick={() => act(mode, { reason })}>{mode === 'reschedule' ? 'Request new time' : 'Withdraw from interview'}</button><button className={btnGhost} onClick={() => setMode('')}>Back</button></div></div>
      ) : <div className="flex gap-2">{iv.status !== 'rescheduled' && <button className={btnGhost} onClick={() => setMode('reschedule')}>Request reschedule</button>}<button className={btnGhost} onClick={() => setMode('withdraw')}>Withdraw</button></div>)}
      {msg && <p className="text-sm text-rose-600" role="alert">{msg}</p>}
    </div>
  );
};

const SignaturePad: React.FC<{ onChange: (png: string) => void }> = ({ onChange }) => {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const drawing = React.useRef(false);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [(e.clientX - r.left) * (ref.current!.width / r.width), (e.clientY - r.top) * (ref.current!.height / r.height)]; };
  return (
    <div>
      <canvas ref={ref} width={500} height={160} aria-label="Draw your signature here" className="w-full border border-slate-300 dark:border-slate-700 rounded-lg bg-white touch-none"
        onPointerDown={(e) => { drawing.current = true; const c = ref.current!.getContext('2d')!; c.lineWidth = 2.5; c.lineCap = 'round'; c.strokeStyle = '#111'; const [x, y] = pos(e); c.beginPath(); c.moveTo(x, y); ref.current!.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (!drawing.current) return; const c = ref.current!.getContext('2d')!; const [x, y] = pos(e); c.lineTo(x, y); c.stroke(); }}
        onPointerUp={() => { drawing.current = false; onChange(ref.current!.toDataURL('image/png')); }} />
      <button type="button" className="text-xs text-brand-600 mt-1 cursor-pointer" onClick={() => { ref.current!.getContext('2d')!.clearRect(0, 0, 500, 160); onChange(''); }}>Clear</button>
    </div>
  );
};

const OfferCard: React.FC<{ id: string }> = ({ id }) => {
  const o = useAsync(() => api<Row>(`/careers/me/offers/${id}`), [id]); // opening it marks the offer as viewed
  const [mode, setMode] = useState<'' | 'accept' | 'decline' | 'ask'>('');
  const [f, setF] = useState<Row>({ method: 'typed', typedName: '', image: '', agree: false, reason: '', kind: 'clarification', message: '', proposedJoiningDate: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  if (o.loading && !o.data) return <Spinner />;
  if (o.error) return <ErrorState error={o.error} onRetry={o.reload} />;
  const d = o.data!;
  const send = async (path: string, body: Row) => {
    setMsg(''); setErrors({});
    try { await api(`/careers/me/offers/${id}/${path}`, 'POST', { version: d.version, ...body }); setMode(''); o.reload(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else setMsg(fail(x)); }
  };
  const inr = (n?: number) => `₹${(n || 0).toLocaleString('en-IN')}`;
  return (
    <div className={`${card} p-5 space-y-4`}>
      <div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">Offer: {d.details.jobTitle}</h3><p className="text-xs text-slate-500">Version {d.version}{d.expiresAt && d.canAct ? ` · reply by ${fmtDate(d.expiresAt)}` : ''}</p></div><StageChip s={L(d.status)} /></div>
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
        {([['Designation', d.details.designation], ['Department', d.details.department], ['Location', d.details.location], ['Employment type', L(d.details.employmentType)], ['Reporting to', d.details.reportingManager], ['Joining date', fmtDate(d.details.joiningDate)],
          ['Fixed pay (per year)', inr(d.details.fixedPay)], ['Variable pay (per year)', inr(d.details.variablePay)], ['Total (per year)', inr(d.totalPay)], ['Benefits', (d.details.benefits || []).join(', ')], ...d.details.terms.map((t: Row) => [t.label, t.value])] as [string, string][]).map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd>{v || '—'}</dd></div>)}
      </dl>
      <a className={btnGhost} href={`/api/careers/me/offers/${id}/letter`}>Download offer letter (PDF)</a>
      {!!d.requests.length && <div className="text-sm"><div className="text-xs text-slate-500 mb-1">Your requests</div><ul className="space-y-1">{d.requests.map((r: Row, i: number) => <li key={i}>{L(r.kind)}: {r.message}{r.proposedJoiningDate ? ` (${fmtDate(r.proposedJoiningDate)})` : ''} <span className="text-xs text-slate-500">{fmtDateTime(r.at)}</span></li>)}</ul><p className="text-xs text-slate-500 mt-1">A request is not an acceptance. The offer stays open until you accept or decline it.</p></div>}
      {d.signature && <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-sm text-emerald-800 dark:text-emerald-300">You accepted this offer on {fmtDateTime(d.signature.acceptedAt)} (signed {d.signature.method === 'typed' ? `as “${d.signature.name}”` : 'by hand'}). Welcome aboard!</div>}
      {d.status === 'declined' && <p className="text-sm text-slate-500">You declined this offer.</p>}
      {d.status === 'expired' && <p className="text-sm text-slate-500">This offer has expired. Please contact us if you are still interested.</p>}
      {d.status === 'withdrawn' && <p className="text-sm text-slate-500">This offer was withdrawn.</p>}
      {d.canAct && (mode === '' ? (
        <div className="flex flex-wrap gap-2"><button className={btnPrimary} onClick={() => setMode('accept')}>Accept offer</button><button className={btnGhost} onClick={() => setMode('ask')}>Ask a question / negotiate</button><button className={btnGhost} onClick={() => setMode('decline')}>Decline</button></div>
      ) : mode === 'accept' ? (
        <div className="space-y-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
          <div className="flex gap-4 text-sm"><label className="flex items-center gap-1.5"><input type="radio" checked={f.method === 'typed'} onChange={() => setF({ ...f, method: 'typed' })} />Type my name</label><label className="flex items-center gap-1.5"><input type="radio" checked={f.method === 'drawn'} onChange={() => setF({ ...f, method: 'drawn' })} />Draw my signature</label></div>
          {f.method === 'typed' ? <Field label="Type your full name to sign" error={errors.typedName}><input className={`${inputCls} italic`} value={f.typedName} onChange={(e) => setF({ ...f, typedName: e.target.value })} /></Field> : <Field label="Sign in the box" error={errors.image} group><SignaturePad onChange={(png) => setF({ ...f, image: png })} /></Field>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.agree} onChange={(e) => setF({ ...f, agree: e.target.checked })} />I accept this offer (version {d.version}) on the terms above and agree that my signature is legally binding.</label>
          {errors.agree && <p className="text-xs text-rose-600">{errors.agree}</p>}
          <div className="flex gap-2"><button className={btnPrimary} onClick={() => send('accept', { method: f.method, typedName: f.typedName, image: f.image, agree: f.agree })}>Sign and accept</button><button className={btnGhost} onClick={() => setMode('')}>Back</button></div>
        </div>
      ) : mode === 'decline' ? (
        <div className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800"><Field label="Reason (optional)"><textarea className={inputCls} rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
          <div className="flex gap-2"><button className={btnPrimary} onClick={() => send('decline', { reason: f.reason })}>Decline offer</button><button className={btnGhost} onClick={() => setMode('')}>Back</button></div></div>
      ) : (
        <div className="space-y-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
          <Field label="What would you like to do?" error={errors.kind}><select className={inputCls} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="clarification">Ask a question</option><option value="negotiation">Negotiate terms</option><option value="joining_date">Request a different joining date</option></select></Field>
          {f.kind === 'joining_date' && <Field label="Preferred joining date" error={errors.proposedJoiningDate}><input type="date" className={inputCls} value={f.proposedJoiningDate} onChange={(e) => setF({ ...f, proposedJoiningDate: e.target.value })} /></Field>}
          <Field label="Message" error={errors.message}><textarea className={inputCls} rows={3} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></Field>
          <div className="flex gap-2"><button className={btnPrimary} onClick={() => send('negotiate', { kind: f.kind, message: f.message, proposedJoiningDate: f.proposedJoiningDate || undefined })}>Send</button><button className={btnGhost} onClick={() => setMode('')}>Back</button></div></div>
      ))}
      {msg && <p className="text-sm text-rose-600" role="alert">{msg}</p>}
    </div>
  );
};

const PortalExtras: React.FC = () => {
  const iv = useAsync(() => api<Row>('/careers/me/interviews'), []);
  const of = useAsync(() => api<Row>('/careers/me/offers'), []);
  return (
    <>
      {!!iv.data?.items.length && <section className="space-y-3"><h2 className="font-semibold">Interviews</h2>{iv.data.items.map((x: Row) => <InterviewCard key={x.id} iv={x} onChanged={iv.reload} />)}</section>}
      {!!of.data?.items.length && <section className="space-y-3"><h2 className="font-semibold">Offers</h2>{of.data.items.map((x: Row) => <OfferCard key={x.id} id={x.id} />)}</section>}
    </>
  );
};

export const CareersApp: React.FC = () => {
  const p = usePath();
  const [path, query = ''] = p.split('?');
  const sp = new URLSearchParams(query);
  const seg = path.split('/').filter(Boolean).slice(1); // after "careers"
  let page: React.ReactNode;
  if (seg[0] === 'access') page = <Access token={sp.get('token') || ''} />;
  else if (seg[0] === 'jobs' && seg[1]) page = <JobPage key={seg[1]} id={seg[1]} apply={sp.has('apply')} />;
  else if (seg[0] === 'signin') page = <SignIn next={sp.get('next') || ''} />;
  else if (seg[0] === 'portal') page = <Portal id={seg[1]} submitted={sp.has('submitted')} />;
  else page = <JobList />;
  return <Layout>{page}</Layout>;
};
