import React, { useEffect, useState } from 'react';
import { CalendarDays, Download, Plus, Search, Upload, User, Users, UsersRound } from 'lucide-react';
import { api, fmtDate, qs, STATUS_LABEL } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, btnGhost, btnPrimary, card, EmptyState, ErrorState, inputCls, Pagination, Spinner, StatusBadge, useAsync } from '../components/ui';
import { go } from '../components/Layout';

export const useMasters = () => {
  const load = (k: string) => api<{ id: string; name: string; active: boolean; parentId?: string; department?: string }[]>(`/masters/${k}`);
  return useAsync(async () => {
    const [department, subDepartment, designation, jobLevel, location, businessUnit, employeeType] = await Promise.all(['department', 'subDepartment', 'designation', 'jobLevel', 'location', 'businessUnit', 'employeeType'].map(load));
    const calendar = (await api<{ id: string; name: string; active: boolean }[]>('/holiday-calendars'));
    // the same title can exist in several departments: show which one
    const titles = designation.map((d) => (designation.filter((x) => x.name === d.name).length > 1 && d.department ? { ...d, name: `${d.name} (${d.department})` } : d));
    return { department, subDepartment, designation: titles, jobLevel, location, businessUnit, employeeType, calendar };
  }, []);
};

const STATS = [
  { key: 'total', label: 'Total Employees', Icon: Users, tone: 'bg-brand-100 text-brand-600 dark:bg-brand-500/20 dark:text-brand-300' },
  { key: 'active', label: 'Active', Icon: User, tone: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300' },
  { key: 'onLeave', label: 'On Leave', Icon: CalendarDays, tone: 'bg-rose-100 text-rose-500 dark:bg-rose-500/20 dark:text-rose-300' },
  { key: 'exited', label: 'Exited Employees', Icon: UsersRound, tone: 'bg-slate-100 text-slate-500 dark:bg-slate-700/50 dark:text-slate-300' },
] as const;
const TABS: [string, string][] = [['', 'All Employees'], ['active', 'Active'], ['onleave', 'On Leave'], ['exited', 'Exited Employees']];

export const EmployeeList: React.FC<{ initialQ?: string }> = ({ initialQ = '' }) => {
  const { isAdmin, can } = useAuth();
  const [q, setQ] = useState(initialQ);
  const [dq, setDq] = useState(initialQ);
  const [f, setF] = useState({ departmentId: '', designationId: '', locationId: '', managerId: '', status: '' });
  const [page, setPage] = useState(1);
  const masters = useMasters();
  const people = useAsync(() => (isAdmin ? api<{ id: string; label: string }[]>('/employees/options') : Promise.resolve([])), [isAdmin]);

  useEffect(() => { setQ(initialQ); }, [initialQ]);
  useEffect(() => { const t = setTimeout(() => { setDq(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);

  const { data, loading, error, reload } = useAsync(() => api<any>('/employees' + qs({ q: dq, ...f, page, limit: 10 })), [dq, f, page]);
  const sel = (key: keyof typeof f, label: string, opts: { value: string; label: string }[]) => (
    <select aria-label={label} className={inputCls} value={f[key]} onChange={(e) => { setF({ ...f, [key]: e.target.value }); setPage(1); }}>
      <option value="">{label}</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const m = masters.data;
  const stats = useAsync(() => api<{ total: number; active: number; onLeave: number; exited: number }>('/employees/stats'), []);
  const pickTab = (status: string) => { setF({ ...f, status }); setPage(1); };
  return (
    <div className="space-y-5 -mt-2">
      <div className="rounded-2xl bg-gradient-to-br from-brand-50 via-white to-brand-100/60 dark:from-brand-500/10 dark:via-slate-900 dark:to-brand-500/5 border border-brand-100 dark:border-slate-800 p-5 sm:p-6 space-y-5">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white tracking-tight">Employees</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">Current employees. Use the status filter to include former staff.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {STATS.map(({ key, label, Icon, tone }) => (
            <button key={key} onClick={() => pickTab(key === 'total' ? '' : key === 'onLeave' ? 'onleave' : key === 'exited' ? 'exited' : 'active')} className={`${card} shadow-sm p-4 flex items-center gap-4 text-left hover:shadow-md transition-shadow cursor-pointer`}>
              <span className={`w-12 h-12 rounded-full flex items-center justify-center shrink-0 ${tone}`}><Icon className="w-6 h-6" /></span>
              <span><span className="block text-sm text-slate-600 dark:text-slate-400">{label}</span><span className="block text-2xl font-bold text-slate-900 dark:text-white">{stats.data ? stats.data[key] : '–'}</span></span>
            </button>
          ))}
        </div>
      </div>
      <div className={`${card} shadow-sm p-4 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex gap-6" role="tablist">
            {TABS.map(([value, label]) => (
              <button key={value} role="tab" aria-selected={f.status === value} onClick={() => pickTab(value)} className={`pb-3 -mb-px text-sm font-medium border-b-2 cursor-pointer ${f.status === value ? 'border-brand-600 text-brand-700 dark:text-brand-300' : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}>{label}</button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 pb-3">
            {can('employeeExport') && ['csv', 'xlsx'].map((fmt) => <a key={fmt} className={btnGhost} href={`/api/employees/export${qs({ q: dq, ...f, format: fmt })}`} download><Download className="w-4 h-4" />{fmt === 'csv' ? 'CSV' : 'Excel'}</a>)}
            {isAdmin && <button className={btnGhost} onClick={() => go('employees/import')}><Upload className="w-4 h-4" />Import</button>}
            {isAdmin && <button className={btnPrimary} onClick={() => go('employees/new')}><Plus className="w-4 h-4" />Add Employee</button>}
          </div>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className={`${inputCls} pl-9`} placeholder={isAdmin ? 'Search by ID, name, email, mobile, department, designation, location or manager' : 'Search by ID, name, email, department, designation, location or manager'} aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {sel('departmentId', 'All departments', (m?.department || []).map((x) => ({ value: x.id, label: x.name })))}
          {sel('designationId', 'All designations', (m?.designation || []).map((x) => ({ value: x.id, label: x.name })))}
          {sel('locationId', 'All locations', (m?.location || []).map((x) => ({ value: x.id, label: x.name })))}
          {isAdmin && sel('managerId', 'All managers', (people.data || []).map((x) => ({ value: x.id, label: x.label })))}
          {sel('status', 'Current employees', [...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })), { value: 'onleave', label: 'On leave today' }, { value: 'exited', label: 'Exited employees' }, { value: 'all', label: 'All, including former' }])}
        </div>
      <div className="overflow-hidden">
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : data.items.length === 0 ? (
          <EmptyState title="No employees found" hint="Try a different search or clear the filters." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400 text-left">
                  <tr>{['Employee', 'Employee ID', 'Official Email', 'Department', 'Designation', 'Location', 'Manager', 'Joined', 'Status', ''].map((h) => <th key={h} className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}</tr>
                </thead>
                <tbody className={`divide-y divide-slate-100 dark:divide-slate-800 ${loading ? 'opacity-60' : ''}`}>
                  {data.items.map((e: any) => (
                    <tr key={e.id} onClick={() => go(`employees/${e.employeeId}`)} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer text-slate-700 dark:text-slate-200">
                      <td className="px-4 py-2.5"><div className="flex items-center gap-2.5"><Avatar name={e.fullName} src={e.profilePicture} /><span className="font-medium whitespace-nowrap">{e.fullName}</span></div></td>
                      <td className="px-4 py-2.5 font-mono text-xs">{e.employeeId}</td>
                      <td className="px-4 py-2.5">{e.officialEmail}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{e.department || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{e.designation || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{e.location || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{e.manager || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(e.dateOfJoining)}</td>
                      <td className="px-4 py-2.5"><StatusBadge status={e.employmentStatus} /></td>
                      <td className="px-4 py-2.5"><a href={`#/employees/${e.employeeId}`} onClick={(ev) => ev.stopPropagation()} className="text-brand-600 dark:text-brand-400 hover:underline text-xs">View</a></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />
          </>
        )}
      </div>
      </div>
    </div>
  );
};
