import React from 'react';
import { Bell, CalendarDays, Clock, FileText, Users, Wallet } from 'lucide-react';
import { api, fmtDate, fmtDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, card, ComingSoon, ErrorState, PageHeader, Spinner, useAsync } from '../components/ui';
import { go } from '../components/Layout';

const Stat: React.FC<{ label: string; value?: React.ReactNode; icon: React.ElementType }> = ({ label, value, icon: Icon }) => (
  <div className={`${card} p-4`}>
    <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-xs font-medium"><span>{label}</span><Icon className="w-4 h-4" /></div>
    <div className="mt-2 text-2xl font-semibold text-slate-900 dark:text-white">{value ?? <span className="text-sm font-normal text-slate-400">Coming Soon</span>}</div>
  </div>
);

const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className={`${card} p-4`}><h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">{title}</h2>{children}</section>
);

const Notifs: React.FC<{ items: any[] }> = ({ items }) => (
  <Panel title="Notifications">
    {items.length === 0 ? <p className="text-sm text-slate-500">You're all caught up.</p> : (
      <ul className="space-y-3">{items.map((n) => (
        <li key={n._id} className="flex gap-2 text-sm"><Bell className={`w-4 h-4 mt-0.5 shrink-0 ${n.read ? 'text-slate-300' : 'text-indigo-500'}`} /><div><div className="font-medium text-slate-800 dark:text-slate-100">{n.title}</div><div className="text-xs text-slate-500">{n.message} · {fmtDateTime(n.at)}</div></div></li>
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

const AdminDashboard: React.FC<{ d: any }> = ({ d }) => {
  const max = Math.max(1, ...d.byDepartment.map((x: any) => x.count));
  return (
    <div className="space-y-6">
      <PageHeader title="Dashboard" subtitle="Workforce overview" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Total Employees" value={d.total} icon={Users} />
        <Stat label="Present Today" icon={Clock} />
        <Stat label="Absent Today" icon={Clock} />
        <Stat label="On Leave" icon={CalendarDays} />
        <Stat label="Pending Approvals" icon={FileText} />
        <Stat label="Payroll Status" icon={Wallet} />
        <Stat label="Active" value={d.byStatus.active || 0} icon={Users} />
        <Stat label="On Probation / Notice" value={(d.byStatus.probation || 0) + (d.byStatus.notice_period || 0)} icon={Users} />
      </div>
      <div className="grid lg:grid-cols-2 gap-4">
        <Panel title="Attendance Overview"><ComingSoon compact title="Attendance module" /></Panel>
        <Panel title="Leave Overview"><ComingSoon compact title="Leave module" /></Panel>
        <Panel title="Employees by Department">
          <ul className="space-y-2">{d.byDepartment.map((x: any) => (
            <li key={x.name} className="text-sm"><div className="flex justify-between text-slate-700 dark:text-slate-200"><span>{x.name}</span><span>{x.count}</span></div>
              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 mt-1"><div className="h-full rounded-full bg-indigo-500" style={{ width: `${(x.count / max) * 100}%` }} /></div></li>
          ))}</ul>
        </Panel>
        <Panel title="Recent Employees">
          <ul className="space-y-3">{d.recentEmployees.map((e: any) => (
            <li key={e.id}><a href={`#/employees/${e.employeeId}`} className="flex items-center gap-3 hover:opacity-80">
              <Avatar name={e.name} src={e.profilePicture} /><div className="text-sm"><div className="font-medium text-slate-800 dark:text-slate-100">{e.name} <span className="text-xs text-slate-400">{e.employeeId}</span></div><div className="text-xs text-slate-500">{e.department || '—'} · Joined {fmtDate(e.dateOfJoining)}</div></div>
            </a></li>
          ))}</ul>
        </Panel>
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

const EmployeeDashboard: React.FC<{ d: any }> = ({ d }) => {
  const actions = [['Apply Leave', 'apply-leave'], ['View Attendance', 'my-attendance'], ['Regularize Attendance', 'regularization'], ['View Payslip', 'payroll']];
  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${d.name}`} subtitle={d.employeeId ? `Employee ID ${d.employeeId}` : undefined} />
      <div className="flex flex-wrap gap-2">
        {actions.map(([label, path]) => (
          <button key={path} onClick={() => go(path)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">{label}{!['my-attendance', 'regularization'].includes(path) && <span className="text-[10px] text-slate-400"> soon</span>}</button>
        ))}
      </div>
      <div className="grid md:grid-cols-2 gap-4">
        <Panel title="Today's Attendance"><ComingSoon compact title="Attendance" /></Panel>
        <Panel title="Leave Balance"><ComingSoon compact title="Leave" /></Panel>
        <Panel title="Upcoming Holidays"><ComingSoon compact title="Holiday calendar" /></Panel>
        <Panel title="Pending Requests"><ComingSoon compact title="Requests" /></Panel>
        <Notifs items={d.notifications} />
      </div>
    </div>
  );
};
