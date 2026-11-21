import React from 'react';
import { ArrowRight, Bell, Briefcase, CalendarDays, Users, Wallet } from 'lucide-react';
import { api, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, card, ErrorState, PageHeader, Spinner, useAsync } from '../components/ui';
import { go, visibleApps } from '../components/Layout';
import { TodayPunch } from './Attendance';

const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className={`${card} p-4`}><h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">{title}</h2>{children}</section>
);

const Notifs: React.FC<{ items: any[] }> = ({ items }) => (
  <Panel title="Notifications">
    {items.length === 0 ? <p className="text-sm text-slate-500">You're all caught up.</p> : (
      <ul className="space-y-3">{items.map((n) => (
        <li key={n._id} className="flex gap-2 text-sm"><Bell className={`w-4 h-4 mt-0.5 shrink-0 ${n.read ? 'text-slate-300' : 'text-brand-500'}`} /><div><div className="font-medium text-slate-800 dark:text-slate-100">{n.title}</div><div className="text-xs text-slate-500">{n.message} · {fmtDateTime(n.at)}</div></div></li>
      ))}</ul>
    )}
  </Panel>
);

export const Dashboard: React.FC = () => {
  const { me } = useAuth();
  const { data, error, loading, reload } = useAsync(() => api('/dashboard'), [me?.user.mode, me?.user.effectiveRole]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  return data.kind === 'employee' ? <EmployeeDashboard d={data} /> : <AdminDashboard d={data} />;
};


const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const BENTO = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:auto-rows-[minmax(150px,auto)] grid-flow-dense';

const Kpi: React.FC<{ label: string; value: React.ReactNode; hint?: string; tone?: string }> = ({ label, value, hint, tone = 'text-slate-500 dark:text-slate-400' }) => (
  <div className={`${card} p-5`}>
    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
    <div className="mt-1 text-[28px] leading-9 font-bold tabular-nums text-slate-900 dark:text-white">{value}</div>
    {hint && <div className={`mt-1 text-xs font-medium ${tone}`}>{hint}</div>}
  </div>
);

const AdminDashboard: React.FC<{ d: any }> = ({ d }) => {
  const pendingReq = useAsync(() => api<any>('/leave/requests?status=pending'), []);
  const max = Math.max(1, ...d.byDepartment.map((x: any) => x.count));
  const active = d.byStatus.active || 0;
  const pending = pendingReq.data ? (pendingReq.data.total ?? pendingReq.data.items?.length ?? 0) : '…';
  const { me } = useAuth();
  return (
    <div className={BENTO}>
      <section className={`${card} p-6 sm:col-span-2 flex flex-col justify-between`}>
        <div className="text-xs text-slate-500">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <div><div className="text-2xl font-semibold text-slate-900 dark:text-white">{greeting()}, {me?.user.name.split(' ')[0]}</div><div className="text-sm text-slate-500 mt-1">Here is your workforce at a glance.</div></div>
      </section>
      <Kpi label="Employees" value={d.total} hint={`${active} active`} tone="text-teal-700 dark:text-teal-400" />
      <Kpi label="Pending approvals" value={pending} hint={pending === 0 ? 'Nothing waiting' : 'Need a decision'} tone="text-amber-700 dark:text-amber-400" />
      <div className="sm:col-span-2"><Notifs items={d.notifications} /></div>
      {d.recentActivity.length > 0 && (
        <div className="sm:col-span-2"><Panel title="Recent activity">
          <ul className="space-y-2">{d.recentActivity.slice(0, 5).map((x: any) => (
            <li key={x.id} className="text-sm text-slate-700 dark:text-slate-200"><span className="font-medium">{x.action}</span>{x.employee && <span className="text-slate-400"> · {x.employee}</span>}</li>))}</ul>
        </Panel></div>)}
    </div>
  );
};

const Big: React.FC<{ v: React.ReactNode; hint?: string }> = ({ v, hint }) => (
  <div><div className="text-2xl font-semibold text-slate-900 dark:text-white">{v}</div>{hint && <div className="text-xs text-slate-500 mt-1">{hint}</div>}</div>
);

const nextHoliday = async () => {
  const cals = await api<any[]>('/holiday-calendars?status=active');
  const c = cals.find((x) => x.isDefault) || cals[0];
  if (!c) return null;
  const today = new Date().toISOString().slice(0, 10);
  return (await api<any>(`/holiday-calendars/${c.id}`)).holidays.find((h: any) => h.active !== false && String(h.date).slice(0, 10) >= today) || null;
};

const EmployeeSummary: React.FC = () => {
  const bal = useAsync(() => api<any>('/leave/balances'), []);
  const hol = useAsync(nextHoliday, []);
  const req = useAsync(() => api<any>('/leave/requests?status=pending'), []);
  const available = bal.data ? Math.round(bal.data.items.reduce((n: number, b: any) => n + b.available, 0) * 100) / 100 : '…';
  const pending = req.data ? (req.data.total ?? req.data.items?.length ?? 0) : '…';
  return (
    <div className="grid md:grid-cols-3 gap-4">
      <Panel title="Leave Balance"><Big v={available} hint="Paid leave available" /></Panel>
      <Panel title="Upcoming Holiday"><Big v={hol.loading ? '…' : hol.data ? hol.data.name : 'NA'} hint={hol.data ? fmtDate(hol.data.date) : undefined} /></Panel>
      <Panel title="Pending Requests">{pending === 0 ? <p className="text-sm text-slate-500">No pending requests</p> : <Big v={pending} hint="Awaiting approval" />}</Panel>
    </div>
  );
};

const EmployeeDashboard: React.FC<{ d: any }> = ({ d }) => (
  <div className={BENTO}>
    <section className={`${card} p-6 sm:col-span-2 flex flex-col justify-between`}>
      <div className="text-xs text-slate-500">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <div><div className="text-2xl font-semibold text-slate-900 dark:text-white">{greeting()}, {String(d.name).split(' ')[0]}</div>{d.employeeId && <div className="text-sm text-slate-500 mt-1">Employee ID {d.employeeId}</div>}</div>
    </section>
    <div className="sm:col-span-2"><TodayPunch /></div>
    <div className="sm:col-span-2 lg:col-span-4"><EmployeeSummary /></div>
    <div className="sm:col-span-2"><Notifs items={d.notifications} /></div>
  </div>
);

// ---------- Home: headline numbers and one tile per app ----------
const COPY: Record<string, { text: string; tint: string; ink: string }> = {
  'Employee Core': { text: 'Manage employee records, org structure and workforce data.', tint: 'from-blue-100/80 via-blue-50 to-white dark:from-blue-950/40 dark:via-slate-900 dark:to-slate-900', ink: 'text-blue-300 dark:text-blue-800' },
  Recruitment: { text: 'Requisitions, pipelines, candidates and hiring workflows.', tint: 'from-blue-100/80 via-blue-50 to-white dark:from-blue-950/40 dark:via-slate-900 dark:to-slate-900', ink: 'text-blue-300 dark:text-blue-800' },
  Attendance: { text: 'Track attendance, regularize and view dashboards.', tint: 'from-emerald-100/70 via-emerald-50 to-white dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-emerald-300 dark:text-emerald-800' },
  Leave: { text: 'Apply, approve and manage leave requests.', tint: 'from-rose-100/70 via-rose-50 to-white dark:from-rose-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-rose-300 dark:text-rose-800' },
  Compensation: { text: 'Manage CTC, salary structures and compensation changes.', tint: 'from-amber-100/70 via-amber-50 to-white dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-amber-300 dark:text-amber-800' },
  Reports: { text: 'Access workforce, payroll and statutory reports.', tint: 'from-sky-100/70 via-sky-50 to-white dark:from-sky-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-sky-300 dark:text-sky-800' },
  Payroll: { text: 'Run payroll, manage periods, and ensure statutory compliance.', tint: 'from-blue-100/70 via-blue-50 to-white dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-blue-300 dark:text-blue-800' },
  Administration: { text: 'Manage system settings, day records and audit logs.', tint: 'from-blue-100/70 via-blue-50 to-white dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-blue-300 dark:text-blue-800' },
  'My Space': { text: 'Your interviews, onboarding tasks and action items.', tint: 'from-blue-100/60 via-blue-50 to-white dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900', ink: 'text-blue-300 dark:text-blue-800' },
};
const SPAN: Record<string, string> = { 'Employee Core': 'lg:col-span-6', Recruitment: 'lg:col-span-6', Attendance: 'lg:col-span-3', Leave: 'lg:col-span-3', Compensation: 'lg:col-span-3', Reports: 'lg:col-span-3', Payroll: 'lg:col-span-4', Administration: 'lg:col-span-4', 'My Space': 'lg:col-span-4' };

const SPAN2: Record<string, string> = { Recruitment: 'lg:col-span-7', Attendance: 'lg:col-span-4', Leave: 'lg:col-span-3', Compensation: 'lg:col-span-5', Reports: 'lg:col-span-7', Payroll: 'lg:col-span-4', Administration: 'lg:col-span-4', 'My Space': 'lg:col-span-4' };
const PAYROLL_STATUS: Record<string, [string, string]> = {
  draft: ['Draft', 'slate'], processing: ['Processing', 'amber'], calculated: ['Calculated', 'amber'], under_review: ['Under review', 'amber'], approved: ['Approved', 'sky'],
  finalized: ['Finalized', 'emerald'], locked: ['Locked', 'emerald'], failed: ['Failed', 'rose'],
};
const TONES: Record<string, string> = { slate: 'bg-slate-100 text-slate-700', amber: 'bg-amber-100 text-amber-800', sky: 'bg-sky-100 text-sky-800', emerald: 'bg-emerald-100 text-emerald-800', rose: 'bg-rose-100 text-rose-800', brand: 'bg-white/80 text-slate-700' };
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
// The one number that matters on each tile, and the things that need the person's attention. Both come from the same summary call.
type Metric = { value: string | number; caption: string; tone?: string };
const metricOf = (label: string, s: Record<string, any>, role: string): Metric | null => {
  if (label === 'Employee Core') return s.employees != null ? { value: s.employees, caption: 'active employees' } : null;
  if (label === 'Recruitment') return s.requisitionsOpen != null ? { value: s.requisitionsOpen, caption: s.requisitionsOpen === 1 ? 'open requisition' : 'open requisitions' } : null;
  if (label === 'Leave') return s.leavePending != null ? { value: s.leavePending, caption: role === 'employee' ? 'pending requests' : 'to approve', tone: s.leavePending ? 'amber' : undefined } : null;
  if (label === 'Payroll') { const p = s.payroll; if (!p) return null; const [t, tone] = PAYROLL_STATUS[p.status] || [p.status, 'slate']; return { value: t, caption: monthLabel(p.month), tone }; }
  if (label === 'My Space') return s.myTasks != null ? { value: s.myTasks, caption: s.myTasks === 1 ? 'open task' : 'open tasks', tone: s.myTasks ? 'amber' : undefined } : null;
  return null;
};
const NUM_TONE: Record<string, string> = { amber: 'text-amber-600', emerald: 'text-emerald-600', rose: 'text-rose-600', sky: 'text-sky-600', slate: 'text-slate-500' };
const attention = (s: Record<string, any>, role: string): { text: string; href: string }[] => {
  const out: { text: string; href: string }[] = [];
  if (s.leavePending && role !== 'employee') out.push({ text: `${s.leavePending} leave ${s.leavePending === 1 ? 'request' : 'requests'} to approve`, href: '#/leave-approvals' });
  if (s.requisitionsAwaiting) out.push({ text: `${s.requisitionsAwaiting} ${s.requisitionsAwaiting === 1 ? 'requisition' : 'requisitions'} awaiting approval`, href: '#/recruitment' });
  if (s.myTasks) out.push({ text: `${s.myTasks} onboarding ${s.myTasks === 1 ? 'task' : 'tasks'} assigned to you`, href: '#/onboarding-tasks' });
  if (s.payroll && !['finalized', 'locked', 'draft'].includes(s.payroll.status)) out.push({ text: `Payroll ${monthLabel(s.payroll.month)}: ${(PAYROLL_STATUS[s.payroll.status] || [s.payroll.status])[0].toLowerCase()}`, href: '#/payroll' });
  return out;
};

export const Home: React.FC = () => {
  const { me, role, can } = useAuth();
  const sum = useAsync(() => api<any>('/dashboard/summary'), [me?.user.mode, me?.user.effectiveRole]);
  const ORDER = Object.keys(COPY);
  const apps = visibleApps(role, can).sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label)); // the order of the design, whatever the menu order
  const bespoke = apps.length === 9;
  const first = (me?.user.name || '').split(' ')[0];
  const todo = attention(sum.data || {}, role);
  return (
    <div className="home-paper relative rounded-[28px] px-5 py-8 sm:px-10 sm:py-12 -mt-2 overflow-hidden">
      <div className="relative space-y-10">
        <header className="rise grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
          <div>
            <div className="home-label">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
            <h1 className="font-display mt-4 text-[clamp(2.75rem,7vw,5.5rem)] leading-[0.92] tracking-[-0.03em] text-[var(--ink)]">{greeting()},<br /><em className="text-brand-600 not-italic">{first}.</em></h1>
          </div>
          <p className="max-w-xs text-[15px] leading-relaxed text-[var(--ink-2)] lg:text-right">{role === 'employee' ? "Here's what you can do today." : "Here's what's happening across your workforce today."}</p>
        </header>
        {me?.user.employeeId && <div className="rise" style={{ animationDelay: '80ms' }}><TodayPunch /></div>}
        {todo.length > 0 && (
          <section aria-label="Needs your attention" className="rise" style={{ animationDelay: '120ms' }}>
            <div className="home-label mb-3">Needs your attention</div>
            <ul className="border-t border-[var(--line)]">
              {todo.map((t, i) => (
                <li key={t.text}><a href={t.href} className="group flex items-center gap-4 py-3.5 border-b border-[var(--line)] hover:pl-2 transition-[padding] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]">
                  <span className="font-display text-xl text-brand-600 tabular-nums w-8">{String(i + 1).padStart(2, '0')}</span>
                  <span className="flex-1 text-[15px] text-[var(--ink)]">{t.text}</span>
                  <ArrowRight className="w-4 h-4 text-[var(--ink-3)] -translate-x-2 opacity-0 group-hover:translate-x-0 group-hover:opacity-100 transition-all duration-300" />
                </a></li>))}
            </ul>
          </section>)}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-12">
          {apps.map((a, i) => {
            const c = COPY[a.label] || COPY['My Space'];
            const m = metricOf(a.label, sum.data || {}, role);
            const hero = bespoke && i === 0;
            return (
              <a key={a.label} href={`#/${a.items[0].path}`} style={{ animationDelay: `${160 + i * 60}ms` }}
                className={`rise group relative overflow-hidden rounded-3xl p-6 sm:p-7 flex flex-col justify-between transition-[transform,box-shadow] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:-translate-y-1 ${hero ? 'home-tile-ink min-h-72 lg:row-span-2' : 'home-tile min-h-52'} ${bespoke ? (hero ? 'lg:col-span-5' : SPAN2[a.label]) : apps.length <= 3 ? 'lg:col-span-4' : 'lg:col-span-3'}`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="home-label !text-current opacity-60">{String(i + 1).padStart(2, '0')} — {a.label}</span>
                  <span className="shrink-0 w-10 h-10 rounded-full border border-current/20 flex items-center justify-center group-hover:bg-brand-600 group-hover:border-brand-600 group-hover:text-white transition-colors duration-300"><ArrowRight className="w-4 h-4 -rotate-45 group-hover:rotate-0 transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]" /></span>
                </div>
                <div className="mt-8">
                  {m && <div className="flex items-baseline gap-3"><span className={`font-display tabular-nums leading-none tracking-[-0.03em] ${hero ? 'text-[clamp(4.5rem,9vw,8rem)]' : 'text-6xl'} ${NUM_TONE[m.tone || ''] || ''}`}>{m.value}</span><span className="text-sm opacity-70">{m.caption}</span></div>}
                  <p className={`text-sm leading-relaxed max-w-xs opacity-70 ${m ? 'mt-3' : ''}`}>{c.text}</p>
                  {!m && <a.icon className="w-7 h-7 mt-5 opacity-50" strokeWidth={1.5} />}
                </div>
              </a>);
          })}
        </div>
      </div>
    </div>
  );
};
