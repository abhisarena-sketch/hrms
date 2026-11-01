import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Mail, KeyRound, FileText, Link2, PlugZap, Unlink, Upload, Bell, CalendarCheck, CalendarClock, CalendarPlus, CalendarRange, ClipboardList, Scale, SlidersHorizontal, Lock, Repeat, Briefcase, Building2, CalendarDays, ChevronDown, ChevronRight, Clock, Cog, FileBarChart, Grid3x3, IdCard, LayoutDashboard, LogOut, MapPin, Menu,
  Moon, Network, BarChart3, GitBranch, Pin, PinOff, ScrollText, Search, Settings, ShieldAlert, ShieldCheck, Sun, Tags, UserCog, UserRound, Users, Wallet, Layers, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api, ROLE_LABEL } from '../api';
import { Avatar } from './ui';

export const go = (path: string) => { location.hash = '#/' + path.replace(/^\//, ''); };

interface Item { path: string; label: string; icon: React.ElementType; roles?: string[]; perm?: string }
interface Group { label: string; icon?: React.ElementType; items: Item[]; roles?: string[] }

const ADMIN = ['super_admin', 'hr_admin'];
const NAV: (Item | Group)[] = [
  { path: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { label: 'Employee Core', icon: Users, roles: ['super_admin', 'hr_admin', 'manager'], items: [
    { path: 'employees', label: 'Employees', icon: Users },
  ] },
  { label: 'Recruitment', icon: Briefcase, roles: ['super_admin', 'hr_admin', 'manager', 'hiring_manager', 'recruiter'], items: [
    { path: 'recruitment', label: 'Requisitions', icon: Briefcase, perm: 'recruitmentView' },
    { path: 'pipeline', label: 'Pipeline', icon: Layers, perm: 'recruitmentCandidates' },
    { path: 'candidates', label: 'Candidates', icon: Users, perm: 'recruitmentCandidates' },
    { path: 'interviews', label: 'Interviews', icon: CalendarCheck, perm: 'interviewManage' },
    { path: 'offers', label: 'Offers', icon: FileText, perm: 'offerManage' },
    { path: 'onboarding', label: 'Onboarding', icon: ClipboardList, perm: 'onboardingView' },
  ] },
  { path: 'my-interviews', label: 'My Interviews', icon: CalendarCheck },
  { path: 'onboarding-tasks', label: 'Onboarding Tasks', icon: ClipboardList },
  { label: 'Attendance', icon: Clock, items: [
    { path: 'attendance-dashboard', label: 'Attendance Dashboard', icon: Clock, roles: ['super_admin', 'hr_admin', 'manager'] },
    { path: 'my-attendance', label: 'My Attendance', icon: Clock },
    { path: 'regularization', label: 'Regularization', icon: Clock },
    { path: 'shift-calendar', label: 'Shift Calendar', icon: CalendarClock },
    { path: 'shift-assignment', label: 'Shift Assignment', icon: Repeat, perm: 'shiftManagement' },
  ] },
  { label: 'Leave', icon: CalendarDays, items: [
    { path: 'apply-leave', label: 'Apply Leave', icon: CalendarPlus },
    { path: 'my-requests', label: 'My Requests', icon: ClipboardList },
    { path: 'leave-approvals', label: 'Approvals', icon: CalendarCheck, roles: ['super_admin', 'hr_admin', 'manager'] },
    { path: 'leave-calendar', label: 'Leave Calendar', icon: CalendarRange },
    { path: 'holiday-calendar', label: 'Holiday Calendar', icon: CalendarDays },
    { path: 'leave-balance', label: 'Leave Balance', icon: Scale },
    { path: 'leave-manage', label: 'Manage Balances', icon: SlidersHorizontal, perm: 'leaveManage' },
  ] },
  { label: 'Compensation', icon: Wallet, roles: ['super_admin'], items: [
    { path: 'ctc-assignment', label: 'CTC Assignment', icon: Users, perm: 'ctcAssign' },
    { path: 'calculation-preview', label: 'Calculation Preview', icon: Grid3x3, perm: 'ctcCalculate' },
  ] },
  { path: 'separation', label: 'Separation', icon: LogOut },
  { path: 'my-ctc', label: 'My CTC', icon: Wallet },
  { path: 'my-fnf', label: 'My FnF', icon: LogOut, roles: ['employee'] },
  { label: 'Payroll', icon: Wallet, roles: ['super_admin'], items: [
    { path: 'payroll', label: 'Payroll Dashboard', icon: Grid3x3, perm: 'payrollView' },
    { path: 'payroll-periods', label: 'Payroll Periods', icon: CalendarRange, perm: 'payrollView' },
    { path: 'payroll-process', label: 'Process Payroll', icon: Cog, perm: 'payrollView' },
    { path: 'payroll-inputs', label: 'Payroll Inputs', icon: Upload, perm: 'payrollView' },
    { path: 'payroll-control', label: 'Payroll Control', icon: ShieldCheck, perm: 'payrollControl' },
    { path: 'year-end', label: 'Year-End Closure', icon: CalendarRange, perm: 'yearEnd' },
    { path: 'employee-tax', label: 'Employee Tax Information', icon: Users, perm: 'employeeTax' },
    { path: 'fnf', label: 'Full & Final Settlement', icon: LogOut, perm: 'fnfManage' },
    { path: 'payroll-history', label: 'Payroll History', icon: ScrollText, perm: 'payrollView' },
    { path: 'payroll-reports', label: 'Payroll Reports', icon: FileBarChart, perm: 'payrollView' },
  ] },
  { label: 'Reports', icon: FileBarChart, roles: ['super_admin', 'hr_admin', 'manager'], items: [
    { path: 'reports-dashboard', label: 'Reports Dashboard', icon: FileBarChart },
    { path: 'muster-roll', label: 'Muster Roll', icon: Grid3x3 },
    { path: 'scheduled-reports', label: 'Scheduled Reports', icon: CalendarClock, perm: 'reportSchedule' },
  ] },
  { label: 'Administration', icon: Settings, roles: ['super_admin', 'hr_admin', 'manager'], items: [
    { path: 'day-records', label: 'Day Records', icon: CalendarDays, roles: ['super_admin'] },
    { path: 'audit-logs', label: 'Audit Logs', icon: ScrollText, roles: ADMIN },
    { path: 'system-settings', label: 'System Settings', icon: Settings, roles: ADMIN },
  ] },
];
// Every setup screen, grouped. They live behind System Settings so the menu on the left stays short; the routes and permissions are unchanged.
export const SETTINGS: { label: string; icon: React.ElementType; hint: string; items: Item[] }[] = [
  { label: 'Organization', icon: Network, hint: 'Structure, users and approvals', items: [
    { path: 'departments', label: 'Departments', icon: Building2, perm: 'departments' },
    { path: 'sub-departments', label: 'Sub-departments', icon: Building2, perm: 'departments' },
    { path: 'designations', label: 'Designations', icon: Briefcase, perm: 'designations' },
    { path: 'job-levels', label: 'Job Levels', icon: BarChart3, perm: 'jobLevels' },
    { path: 'business-units', label: 'Business Units', icon: Layers, perm: 'businessUnits' },
    { path: 'locations', label: 'Locations', icon: MapPin, perm: 'locations' },
    { path: 'employee-types', label: 'Employee Types', icon: Tags, perm: 'employeeTypes' },
    { path: 'hierarchy', label: 'Reporting Hierarchy', icon: Network, perm: 'orgStructure' },
    { path: 'org-settings', label: 'Organization Settings', icon: Building2, roles: ADMIN },
    { path: 'users', label: 'Users', icon: UserCog, roles: ['super_admin'] },
    { path: 'approval-workflows', label: 'Approval Workflows', icon: GitBranch, perm: 'approvalWorkflows' },
  ] },
  { label: 'Attendance & Shifts', icon: Clock, hint: 'Rules, shifts and locks', items: [
    { path: 'attendance-config', label: 'Attendance Configuration', icon: Cog, perm: 'attendanceConfig' },
    { path: 'shifts', label: 'Shifts', icon: Clock, perm: 'shiftManagement' },
    { path: 'attendance-lock', label: 'Attendance Lock', icon: Lock, perm: 'attendanceLock' },
  ] },
  { label: 'Integrations', icon: PlugZap, hint: 'Attendance devices, imports and sync logs', items: [
    { path: 'website-feed', label: 'Website Job Feed', icon: Briefcase, perm: 'hiringConfig' },
    { path: 'integrations', label: 'Integrations', icon: PlugZap, perm: 'attendanceIntegration' },
    { path: 'integration-logs', label: 'Integration Logs', icon: ScrollText, perm: 'attendanceIntegration' },
    { path: 'employee-mapping', label: 'Employee Mapping', icon: Link2, perm: 'attendanceIntegration' },
    { path: 'unmapped-records', label: 'Unmapped Records', icon: Unlink, perm: 'attendanceIntegration' },
    { path: 'import-attendance', label: 'Import Attendance', icon: Upload, perm: 'attendanceIntegration' },
  ] },
  { label: 'Leave', icon: CalendarDays, hint: 'Leave types and policies', items: [
    { path: 'leave-config', label: 'Leave Configuration', icon: Cog, perm: 'leaveConfig' },
    { path: 'leave-policies', label: 'Leave Policies', icon: ScrollText, perm: 'leavePolicy' },
  ] },
  { label: 'Compensation & Payroll', icon: Wallet, hint: 'CTC, wages and statutory rules', items: [
    { path: 'ctc-components', label: 'CTC Components', icon: Layers, perm: 'ctcConfig' },
    { path: 'minimum-wage', label: 'Minimum Wage', icon: Scale, perm: 'ctcConfig' },
    { path: 'formula-builder', label: 'Formula Builder', icon: Cog, perm: 'ctcConfig' },
    { path: 'payroll-config', label: 'Payroll Configuration', icon: Cog, perm: 'payrollConfig' },
    { path: 'statutory-config', label: 'Statutory Configuration', icon: Scale, perm: 'statutoryConfig' },
  ] },
  { label: 'Email & Notifications', icon: Mail, hint: 'Outgoing mail server', items: [
    { path: 'email-settings', label: 'Email Settings', icon: Mail, roles: ['super_admin'], perm: 'systemSettings' },
  ] },
  { label: 'Security & Access', icon: ShieldCheck, hint: 'Passwords, sessions and lockout', items: [
    { path: 'security-settings', label: 'Password & Sign-in Rules', icon: KeyRound, roles: ['super_admin'], perm: 'systemSettings' },
  ] },
  { label: 'Recruitment & Onboarding', icon: Briefcase, hint: 'Forms, pipelines and templates', items: [
    { path: 'hiring-config', label: 'Hiring Configuration', icon: SlidersHorizontal, perm: 'hiringConfig' },
    { path: 'onboarding-setup', label: 'Onboarding Setup', icon: SlidersHorizontal, perm: 'onboardingManage' },
  ] },
];
const SETTINGS_PATHS = SETTINGS.flatMap((g) => g.items.map((i) => i.path));
export const settingsSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Shown above any setup screen: back to the area it belongs to (its tiles), and to System Settings
export const SettingsBack: React.FC<{ route: string }> = ({ route }) => {
  const g = SETTINGS.find((x) => x.items.some((i) => i.path === route));
  if (!g) return null;
  return (
    <nav aria-label="Settings" className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <a href={`#/system-settings/${settingsSlug(g.label)}`} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"><ArrowLeft className="w-4 h-4" />Back to {g.label}</a>
      <a href="#/system-settings" className="text-slate-500 hover:underline">All settings</a>
    </nav>
  );
};
const isGroup = (x: Item | Group): x is Group => 'items' in x;

// Desktop: a 64px icon rail that expands on hover, or stays open when pinned. Mobile: the drawer, as before.
export const Sidebar: React.FC<{ route: string; open: boolean; onClose: () => void; pinned: boolean; onTogglePin: () => void }> = ({ route, open, onClose, pinned, onTogglePin }) => {
  const { role, me, can } = useAuth();
  const allowed = (r?: string[], perm?: string) => (!r || r.includes(role)) && (!perm || can(perm));
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [hover, setHover] = useState(false);
  const expanded = pinned || hover;
  // Labels are visible in the mobile drawer always, and on desktop only when expanded.
  const label = expanded ? '' : 'lg:hidden';
  const link = (it: Item, nested = false) => (
    <a key={it.path} href={`#/${it.path}`} onClick={onClose} aria-current={route === it.path || (it.path === 'system-settings' && SETTINGS_PATHS.includes(route)) ? 'page' : undefined} title={it.label}
      className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${nested ? 'pl-9' : ''} ${route === it.path || (it.path === 'system-settings' && SETTINGS_PATHS.includes(route)) ? 'bg-brand-600 text-white font-medium' : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'}`}>
      {!nested && <it.icon className="w-4 h-4 shrink-0" />}<span className={label}>{it.label}</span>
    </a>
  );
  return (
    <>
      {open && <div onClick={onClose} className="fixed inset-0 bg-slate-900/50 z-40 lg:hidden" />}
      <aside onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
        className={`fixed top-0 bottom-0 left-0 z-40 w-64 bg-slate-50 dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-[width,transform] duration-200 lg:translate-x-0 ${expanded ? 'lg:w-64' : 'lg:w-16'} ${!pinned && hover ? 'lg:shadow-xl' : ''} ${open ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            {me?.org.logo ? <img src={me.org.logo} alt="" className="w-8 h-8 rounded-lg object-contain shrink-0" /> : <div className="w-8 h-8 rounded-lg bg-brand-600 flex items-center justify-center font-bold text-white text-sm shrink-0">{me?.org.code?.[0] || 'R'}</div>}
            <div className={`min-w-0 ${label}`}>
              <div className="font-semibold text-slate-900 dark:text-white text-sm truncate">{me?.org.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">HRMS · {me?.org.code}</div>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-slate-400 lg:hidden" aria-label="Close menu"><X className="w-5 h-5" /></button>
        </div>
        <nav className="flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-1" aria-label="Main">
          {NAV.map((n) => {
            if (!isGroup(n)) return allowed(n.roles, n.perm) ? link(n) : null;
            const items = n.items.filter((i) => allowed(i.roles, i.perm));
            if (!allowed(n.roles) || !items.length) return null;
            const isOpen = !collapsed[n.label];
            return (
              <div key={n.label}>
                <button onClick={() => setCollapsed((c) => ({ ...c, [n.label]: isOpen }))} aria-expanded={isOpen} title={n.label}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                  {n.icon && <n.icon className="w-4 h-4 shrink-0" />}<span className={`flex-1 text-left ${label}`}>{n.label}</span>
                  <span className={label}>{isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}</span>
                </button>
                {isOpen && <div className={`space-y-0.5 mt-0.5 ${label}`}>{items.map((i) => link(i, true))}</div>}
              </div>
            );
          })}
        </nav>
        <div className="hidden lg:block p-3 border-t border-slate-200 dark:border-slate-800">
          <button onClick={onTogglePin} aria-pressed={pinned} title={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
            {pinned ? <PinOff className="w-4 h-4 shrink-0" /> : <Pin className="w-4 h-4 shrink-0" />}<span className={label}>{pinned ? 'Unpin sidebar' : 'Pin sidebar'}</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export const ModeBanner: React.FC = () => {
  const { me, setMode } = useAuth();
  if (me?.user.role !== 'super_admin' || me.user.mode !== 'employee') return null;
  return (
    <div className="bg-amber-500 text-slate-950 px-4 py-2 text-sm flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-2"><ShieldAlert className="w-4 h-4" /><span>You are in <strong>Employee Mode</strong>. You see exactly what a regular employee sees.</span></span>
      <button onClick={() => setMode('admin')} className="flex items-center gap-1.5 px-3 py-1 bg-slate-950 hover:bg-slate-800 text-white rounded text-xs font-semibold cursor-pointer">
        <ArrowLeft className="w-3.5 h-3.5" />Return to Admin Mode
      </button>
    </div>
  );
};

export const Navbar: React.FC<{ onMenu: () => void; pinned: boolean }> = ({ onMenu, pinned }) => {
  const { me, role, logout, setMode } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [menu, setMenu] = useState(false);
  const [q, setQ] = useState('');
  const [unread, setUnread] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const canSearch = role !== 'employee';
  const u = me!.user;

  useEffect(() => { api<{ read: boolean }[]>('/notifications').then((n) => setUnread(n.filter((x) => !x.read).length)).catch(() => {}); }, [u.mode]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setMenu(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  const item = 'w-full flex items-center gap-2 px-3 py-2 text-sm text-left text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer';
  const nav = (p: string) => { setMenu(false); go(p); };
  return (
    <header className={`h-16 shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3 px-4 transition-[padding] duration-200 ${pinned ? 'lg:pl-72' : 'lg:pl-24'}`}>
      <button onClick={onMenu} className="p-2 -ml-2 text-slate-500 lg:hidden" aria-label="Open menu"><Menu className="w-5 h-5" /></button>
      {canSearch && (
        <form className="relative flex-1 max-w-md" onSubmit={(e) => { e.preventDefault(); go('employees' + (q ? `?q=${encodeURIComponent(q)}` : '')); setQ(''); }} role="search">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search employees by ID, name or email" aria-label="Search employees"
            className="w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-brand-500" />
        </form>
      )}
      <div className="flex-1" />
      <button onClick={toggleTheme} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}>
        {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
      </button>
      <a href="#/notifications" className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
        <Bell className="w-4 h-4" />{unread > 0 && <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] flex items-center justify-center">{unread}</span>}
      </a>
      <div className="relative" ref={ref}>
        <button onClick={() => setMenu(!menu)} className="flex items-center gap-2 p-1 pr-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer" aria-haspopup="menu" aria-expanded={menu}>
          <Avatar name={u.name} src={u.avatar} size={32} />
          <span className="hidden sm:block text-left leading-tight">
            <span className="block text-sm font-medium text-slate-900 dark:text-white">{u.name}</span>
            <span className="block text-[11px] text-slate-500 dark:text-slate-400">{ROLE_LABEL[u.role]}{u.role === 'super_admin' && ` · ${u.mode === 'admin' ? 'Admin' : 'Employee'} Mode`}</span>
          </span>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
        </button>
        {menu && (
          <div role="menu" className="absolute right-0 mt-2 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg py-1 z-50">
            <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
              <div className="text-sm font-medium text-slate-900 dark:text-white truncate">{u.name}</div>
              <div className="text-xs text-slate-500 truncate">{u.email}</div>
            </div>
            {u.role === 'super_admin' && (
              <>
                <button role="menuitem" className={item} onClick={() => { setMenu(false); setMode('admin'); }}><ShieldAlert className="w-4 h-4" />Admin Mode{u.mode === 'admin' && <span className="ml-auto text-xs text-emerald-600">Active</span>}</button>
                <button role="menuitem" className={item} onClick={() => { setMenu(false); setMode('employee'); }}><UserRound className="w-4 h-4" />Employee Mode{u.mode === 'employee' && <span className="ml-auto text-xs text-emerald-600">Active</span>}</button>
              </>
            )}
            <button role="menuitem" className={item} onClick={() => nav(u.employeeCode ? `employees/${u.employeeCode}` : 'dashboard')}><IdCard className="w-4 h-4" />My Profile</button>
            {u.role === 'super_admin' && u.mode === 'admin' && <button role="menuitem" className={item} onClick={() => nav('org-settings')}><Building2 className="w-4 h-4" />Organization Settings</button>}
            <button role="menuitem" className={`${item} border-t border-slate-100 dark:border-slate-800`} onClick={logout}><LogOut className="w-4 h-4" />Logout</button>
          </div>
        )}
      </div>
    </header>
  );
};
