import React from 'react';
import { Bell } from 'lucide-react';
import { api, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, card, ErrorState, PageHeader, Spinner, useAsync } from '../components/ui';
import { go } from '../components/Layout';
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
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" subtitle="Workforce overview" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Kpi label="Total Employees" value={d.total} />
        <Kpi label="Active" value={active} hint={d.total ? `${Math.round((active / d.total) * 1000) / 10}% of workforce` : undefined} tone="text-teal-700 dark:text-teal-400" />
        <Kpi label="On Probation / Notice" value={(d.byStatus.probation || 0) + (d.byStatus.notice_period || 0)} tone="text-amber-700 dark:text-amber-400" />
        <Kpi label="Pending Approvals" value={pending} hint={pending === 0 ? 'Nothing waiting' : 'Awaiting approval'} tone="text-amber-700 dark:text-amber-400" />
      </div>
      <div className="grid lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5">
          <Panel title="Employees by Department">
            <ul className="space-y-3">{d.byDepartment.map((x: any) => (
              <li key={x.name} className="text-sm"><div className="flex justify-between text-slate-700 dark:text-slate-200"><span>{x.name}</span><span className="tabular-nums">{x.count}</span></div>
                <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 mt-1"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(x.count / max) * 100}%` }} /></div></li>
            ))}</ul>
          </Panel>
        </div>
        <div className="lg:col-span-7">
          <Panel title="Recent Employees">
            <ul className="space-y-3">{d.recentEmployees.map((e: any) => (
              <li key={e.id}><a href={`#/employees/${e.employeeId}`} className="flex items-center gap-3 hover:opacity-80">
                <Avatar name={e.name} src={e.profilePicture} /><div className="text-sm"><div className="font-medium text-slate-800 dark:text-slate-100">{e.name} <span className="text-xs text-slate-400 tabular-nums">{e.employeeId}</span></div><div className="text-xs text-slate-500">{e.department || '—'} · Joined {fmtDate(e.dateOfJoining)}</div></div>
              </a></li>
            ))}</ul>
          </Panel>
        </div>
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        {d.recentActivity.length > 0 && (
          <Panel title="Recent Activity">
            <ul className="space-y-2">{d.recentActivity.map((a: any) => (
              <li key={a.id} className="text-sm text-slate-700 dark:text-slate-200"><span className="font-medium">{a.action}</span>{a.employee && <span className="text-slate-400"> · {a.employee}</span>}<div className="text-xs text-slate-500">{a.user} · {fmtDateTime(a.at)}</div></li>
            ))}</ul>
          </Panel>
        )}
        <Notifs items={d.notifications} />
      </div>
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

const EmployeeDashboard: React.FC<{ d: any }> = ({ d }) => {
  const actions = [['Apply Leave', 'apply-leave'], ['View Attendance', 'my-attendance'], ['Regularize Attendance', 'regularization']];
  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${d.name}`} subtitle={d.employeeId ? `Employee ID ${d.employeeId}` : undefined} />
      <div className="flex flex-wrap gap-2">
        {actions.map(([label, path]) => (
          <button key={path} onClick={() => go(path)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">{label}</button>
        ))}
      </div>
      <TodayPunch />
      <EmployeeSummary />
      <div className="grid md:grid-cols-2 gap-4">
        <Notifs items={d.notifications} />
      </div>
    </div>
  );
};
