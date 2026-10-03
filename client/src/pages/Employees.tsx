import React, { useEffect, useState } from 'react';
import { Download, Plus, Search, Upload } from 'lucide-react';
import { api, fmtDate, qs, STATUS_LABEL } from '../api';
import { useAuth } from '../context/AuthContext';
import { Avatar, btnGhost, btnPrimary, card, EmptyState, ErrorState, inputCls, PageHeader, Pagination, Spinner, StatusBadge, useAsync } from '../components/ui';
import { go } from '../components/Layout';

export const useMasters = () => {
  const load = (k: string) => api<{ id: string; name: string; active: boolean; parentId?: string }[]>(`/masters/${k}`);
  return useAsync(async () => {
    const [department, subDepartment, designation, jobLevel, location, businessUnit, employeeType] = await Promise.all(['department', 'subDepartment', 'designation', 'jobLevel', 'location', 'businessUnit', 'employeeType'].map(load));
    const calendar = (await api<{ id: string; name: string; active: boolean }[]>('/holiday-calendars'));
    return { department, subDepartment, designation, jobLevel, location, businessUnit, employeeType, calendar };
  }, []);
};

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
    <select aria-label={label} className={`${inputCls} w-auto`} value={f[key]} onChange={(e) => { setF({ ...f, [key]: e.target.value }); setPage(1); }}>
      <option value="">{label}</option>{opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const m = masters.data;
  return (
    <div className="space-y-4">
      <PageHeader title="Employees" subtitle="Current employees. Use the status filter to include former staff." actions={<>
        {can('employeeExport') && ['csv', 'xlsx'].map((fmt) => <a key={fmt} className={btnGhost} href={`/api/employees/export${qs({ q: dq, ...f, format: fmt })}`} download><Download className="w-4 h-4" />{fmt === 'csv' ? 'CSV' : 'Excel'}</a>)}
        {isAdmin && <button className={btnGhost} onClick={() => go('employees/import')}><Upload className="w-4 h-4" />Import</button>}
        {isAdmin && <button className={btnPrimary} onClick={() => go('employees/new')}><Plus className="w-4 h-4" />Add Employee</button>}
      </>} />
      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-56">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className={`${inputCls} pl-9`} placeholder={isAdmin ? 'Search ID, name, email, mobile, department, designation, location or manager' : 'Search ID, name, email, department, designation, location or manager'} aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {sel('departmentId', 'All departments', (m?.department || []).map((x) => ({ value: x.id, label: x.name })))}
        {sel('designationId', 'All designations', (m?.designation || []).map((x) => ({ value: x.id, label: x.name })))}
        {sel('locationId', 'All locations', (m?.location || []).map((x) => ({ value: x.id, label: x.name })))}
        {isAdmin && sel('managerId', 'All managers', (people.data || []).map((x) => ({ value: x.id, label: x.label })))}
        {sel('status', 'Current employees', [...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label })), { value: 'all', label: 'All, including former' }])}
      </div>
      <div className={`${card} overflow-hidden`}>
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
                      <td className="px-4 py-2.5"><a href={`#/employees/${e.employeeId}`} onClick={(ev) => ev.stopPropagation()} className="text-indigo-600 dark:text-indigo-400 hover:underline text-xs">View</a></td>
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
  );
};
