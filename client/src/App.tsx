import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ComingSoon, ErrorState, Spinner, UiProvider } from './components/ui';
import { ModeBanner, Navbar, Sidebar } from './components/Layout';
import { ForgotPage, LoginPage, ResetPage } from './pages/AuthPages';
import { Dashboard } from './pages/Dashboards';
import { EmployeeList } from './pages/Employees';
import { EmployeeForm } from './pages/EmployeeForm';
import { EmployeeProfile } from './pages/EmployeeProfile';
import { AuditLogs, MasterPage, NotificationsPage, OrgSettings, UsersPage } from './pages/Admin';

const useHash = () => {
  const read = () => location.hash.replace(/^#\/?/, '');
  const [h, setH] = useState(read);
  useEffect(() => { const f = () => setH(read()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  return h;
};

const MASTERS: Record<string, [string, string, string]> = {
  departments: ['department', 'Departments', 'Department'], designations: ['designation', 'Designations', 'Designation'], locations: ['location', 'Locations', 'Location'],
  'business-units': ['businessUnit', 'Business Units', 'Business Unit'], 'employee-types': ['employeeType', 'Employee Types', 'Employee Type'],
};
const SOON: Record<string, string> = {
  'attendance-dashboard': 'Attendance Dashboard', 'my-attendance': 'My Attendance', regularization: 'Regularization', integrations: 'Attendance Integrations',
  'leave-dashboard': 'Leave Dashboard', 'apply-leave': 'Apply Leave', 'leave-balance': 'Leave Balance', 'my-requests': 'My Requests', payroll: 'Payroll',
  'reports-dashboard': 'Reports Dashboard', 'muster-roll': 'Muster Roll', 'system-settings': 'System Settings',
};
// Routes the server will refuse for a given effective role; mirrored here only to avoid dead-end screens
const ADMIN_ONLY = ['departments', 'designations', 'locations', 'business-units', 'employee-types', 'org-settings', 'audit-logs', 'employees/new', 'integrations', 'system-settings'];
const NO_EMPLOYEE = ['employees', 'attendance-dashboard', 'leave-dashboard', 'reports-dashboard', 'muster-roll'];

const Shell: React.FC = () => {
  const { me, role } = useAuth();
  const hash = useHash();
  const [menu, setMenu] = useState(false);
  const [path, query = ''] = hash.split('?');
  const seg = path.split('/').filter(Boolean);
  const key = seg[0] || 'dashboard';
  const route = seg[0] === 'employees' ? 'employees' : key;

  let page: React.ReactNode;
  const denied = (['super_admin', 'hr_admin'].includes(role) ? [] : ADMIN_ONLY).includes(path.replace(/\/$/, '') || key) || (role === 'employee' && NO_EMPLOYEE.includes(path.replace(/\/$/, ''))) || (role !== 'super_admin' && key === 'users');
  if (denied) page = <ErrorState error="You do not have access to this page." />;
  else if (key === 'dashboard') page = <Dashboard />;
  else if (key === 'employees' && seg[1] === 'new') page = <EmployeeForm />;
  else if (key === 'employees' && seg[1] && seg[2] === 'edit') page = <EmployeeForm key={seg[1]} code={seg[1]} />;
  else if (key === 'employees' && seg[1]) page = <EmployeeProfile key={seg[1]} code={seg[1]} />;
  else if (key === 'employees') page = <EmployeeList initialQ={new URLSearchParams(query).get('q') || ''} />;
  else if (MASTERS[key]) page = <MasterPage key={key} kind={MASTERS[key][0]} title={MASTERS[key][1]} singular={MASTERS[key][2]} />;
  else if (key === 'users') page = <UsersPage />;
  else if (key === 'org-settings') page = <OrgSettings />;
  else if (key === 'audit-logs') page = <AuditLogs />;
  else if (key === 'notifications') page = <NotificationsPage />;
  else if (SOON[key]) page = <ComingSoon title={SOON[key]} />;
  else page = <Dashboard />;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <ModeBanner />
      <Sidebar route={route} open={menu} onClose={() => setMenu(false)} />
      <Navbar onMenu={() => setMenu(true)} />
      <main className="lg:pl-64 flex-1"><div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto" key={`${me!.user.mode}`}>{page}</div></main>
    </div>
  );
};

const Gate: React.FC = () => {
  const { me, loading } = useAuth();
  const hash = useHash();
  if (loading) return <div className="min-h-screen bg-slate-50 dark:bg-slate-950"><Spinner /></div>;
  if (!me) {
    const [path, query = ''] = hash.split('?');
    if (path === 'forgot') return <ForgotPage />;
    if (path === 'reset') return <ResetPage token={new URLSearchParams(query).get('token') || ''} />;
    return <LoginPage />;
  }
  return <Shell />;
};

export default function App() {
  return (
    <ThemeProvider>
      <UiProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </UiProvider>
    </ThemeProvider>
  );
}
