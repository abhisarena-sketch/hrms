import React from 'react';
import { ArrowUpRight, Bell } from 'lucide-react';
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


// Each app is a tile; opening it shows that app's own menu on the left. Wide tiles carry a little context.
const WIDE: Record<string, string> = { 'Employee Core': 'sm:col-span-2', Payroll: 'sm:col-span-2', Recruitment: 'sm:col-span-2' };
const AppTiles: React.FC<{ extra?: Record<string, React.ReactNode> }> = ({ extra = {} }) => {
  const { role, can } = useAuth();
  return (
    <>{visibleApps(role, can).map((a) => (
      <a key={a.label} href={`#/${a.items[0].path}`} className={`${card} group p-5 flex flex-col justify-between gap-4 hover:border-brand-400 hover:shadow-sm transition ${WIDE[a.label] || ''}`}>
        <div className="flex items-start justify-between">
          <span className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-slate-800 text-brand-700 dark:text-brand-300 flex items-center justify-center"><a.icon className="w-5 h-5" /></span>
          <ArrowUpRight className="w-4 h-4 text-slate-300 group-hover:text-brand-600 transition-colors" />
        </div>
        <div className="space-y-2">
          <div><div className="font-semibold text-slate-900 dark:text-white">{a.label}</div>
            <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">{a.items.slice(0, 3).map((i) => i.label).join(' · ')}{a.items.length > 3 ? ` · +${a.items.length - 3}` : ''}</div></div>
          {extra[a.label]}
        </div>
      </a>))}</>
  );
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

// Home: only the app tiles. The workforce overview and notifications live in settings (Dashboard & Notifications).
export const Home: React.FC = () => <div className={BENTO}><AppTiles /></div>;
