import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, ChevronRight, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { api, ApiError, qs } from '../api';
import { useAuth } from '../context/AuthContext';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, SearchBox, Spinner, STATUS_OPTS, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';

type Row = Record<string, any>;
interface FieldDef { key: string; label: string; required?: boolean; type?: 'text' | 'textarea' | 'code' | 'select'; options?: 'employee' | 'department' | 'jobLevel'; hint?: string; max?: number }
interface KindDef {
  title: string; singular: string; perm: string; blurb: string;
  columns: [string, (r: Row) => React.ReactNode][];
  fields: FieldDef[];
  filters?: { key: string; label: string; options: 'department' | 'jobLevel' }[];
}

const dash = (v: unknown) => (v ? String(v) : '—');
const NAME = (label: string): FieldDef => ({ key: 'name', label, required: true, max: 80 });
const CODE: FieldDef = { key: 'code', label: 'Code', required: true, type: 'code', hint: '1-12 letters, digits, - or _', max: 12 };

export const MASTER_KINDS: Record<string, KindDef & { kind: string }> = {
  departments: { kind: 'department', title: 'Departments', singular: 'Department', perm: 'departments', blurb: 'Departments employees belong to',
    columns: [['Name', (r) => r.name], ['Code', (r) => r.code], ['Head', (r) => dash(r.head)]],
    fields: [NAME('Department Name'), CODE, { key: 'headId', label: 'Department Head', type: 'select', options: 'employee' }] },
  'sub-departments': { kind: 'subDepartment', title: 'Sub-departments', singular: 'Sub-department', perm: 'departments', blurb: 'Teams within a department',
    columns: [['Name', (r) => r.name], ['Code', (r) => r.code], ['Department', (r) => dash(r.parent)]],
    fields: [NAME('Sub-department Name'), CODE, { key: 'parentId', label: 'Department', required: true, type: 'select', options: 'department' }],
    filters: [{ key: 'parentId', label: 'All departments', options: 'department' }] },
  designations: { kind: 'designation', title: 'Designations', singular: 'Designation', perm: 'designations', blurb: 'Job titles, linked to a department and job level',
    columns: [['Name', (r) => r.name], ['Code', (r) => r.code], ['Department', (r) => dash(r.department)], ['Job Level', (r) => dash(r.jobLevel)]],
    fields: [NAME('Designation Name'), CODE, { key: 'departmentId', label: 'Department', type: 'select', options: 'department' }, { key: 'jobLevelId', label: 'Job Level / Band', type: 'select', options: 'jobLevel' }],
    filters: [{ key: 'departmentId', label: 'All departments', options: 'department' }, { key: 'jobLevelId', label: 'All levels', options: 'jobLevel' }] },
  'job-levels': { kind: 'jobLevel', title: 'Job Levels / Bands', singular: 'Job Level', perm: 'jobLevels', blurb: 'Seniority bands such as L1 to L5',
    columns: [['Level', (r) => r.name], ['Code', (r) => r.code], ['Description', (r) => dash(r.description)]],
    fields: [NAME('Level Name'), CODE, { key: 'description', label: 'Description', type: 'textarea', max: 300 }] },
  'business-units': { kind: 'businessUnit', title: 'Business Units', singular: 'Business Unit', perm: 'businessUnits', blurb: 'Business units employees are part of',
    columns: [['Name', (r) => r.name], ['Code', (r) => r.code], ['Head', (r) => dash(r.head)]],
    fields: [NAME('Business Unit Name'), CODE, { key: 'headId', label: 'Business Unit Head', type: 'select', options: 'employee' }] },
  locations: { kind: 'location', title: 'Locations', singular: 'Location', perm: 'locations', blurb: 'Offices and work locations',
    columns: [['Name', (r) => r.name], ['Code', (r) => r.code], ['City', (r) => dash(r.city)], ['State', (r) => dash(r.state)], ['Country', (r) => dash(r.country)], ['Pincode', (r) => dash(r.pincode)]],
    fields: [NAME('Location Name'), CODE, { key: 'address', label: 'Address', type: 'textarea', max: 300 }, { key: 'city', label: 'City' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country' }, { key: 'pincode', label: 'Pincode', max: 6 }] },
  'employee-types': { kind: 'employeeType', title: 'Employee Types', singular: 'Employee Type', perm: 'employeeTypes', blurb: 'Permanent, contract, consultant and other engagement types',
    columns: [['Name', (r) => r.name], ['Description', (r) => dash(r.description)]],
    fields: [NAME('Type Name'), { key: 'description', label: 'Description', type: 'textarea', max: 300 }] },
};

const useOptions = (kind: 'employee' | 'department' | 'jobLevel' | undefined) => useAsync(async () => {
  if (!kind) return [];
  if (kind === 'employee') return (await api<{ id: string; label: string }[]>('/employees/options')).map((e) => ({ value: e.id, label: e.label }));
  return (await api<Row[]>(`/masters/${kind}?status=active`)).map((m) => ({ value: m.id, label: m.name }));
}, [kind]);

const Options: React.FC<{ def: FieldDef; value: string; onChange: (v: string) => void; error?: string }> = ({ def, value, onChange, error }) => {
  const opts = useOptions(def.options);
  return (
    <Field label={def.label} error={error} required={def.required}>
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)} disabled={opts.loading}>
        <option value="">{opts.loading ? 'Loading…' : 'Select…'}</option>
        {(opts.data || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {value && !(opts.data || []).some((o) => o.value === value) && !opts.loading && <option value={value}>(inactive – current value)</option>}
      </select>
    </Field>
  );
};

export const MasterPage: React.FC<{ route: string }> = ({ route }) => {
  const def = MASTER_KINDS[route];
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = can(def.perm);
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [f, setF] = useState<Record<string, string>>({ status: '' });
  const [edit, setEdit] = useState<Row | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useAsync(() => api<Row[]>(`/masters/${def.kind}` + qs({ q: dq, ...f })), [def.kind, dq, f]);
  const filterOpts = { department: useOptions(def.filters?.some((x) => x.options === 'department') ? 'department' : undefined), jobLevel: useOptions(def.filters?.some((x) => x.options === 'jobLevel') ? 'jobLevel' : undefined) };
  const filtered = !!(dq || Object.values(f).some(Boolean));

  const open = (r?: Row) => { setErrors({}); setEdit(r ? { ...r, headId: r.headId || '', parentId: r.parentId || '', departmentId: r.departmentId || '', jobLevelId: r.jobLevelId || '' } : { name: '', code: '', country: def.kind === 'location' ? 'India' : '', active: true }); };
  const fail = (x: unknown) => toast(x instanceof ApiError ? x.message : 'Something went wrong', 'error');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const miss: Record<string, string> = {};
    def.fields.forEach((d) => d.required && !String(edit![d.key] ?? '').trim() && (miss[d.key] = 'Required'));
    if (Object.keys(miss).length) return setErrors(miss);
    setBusy(true);
    try {
      const body = Object.fromEntries([...def.fields.map((d) => d.key), 'active'].map((k) => [k, edit![k]]));
      await api(`/masters/${def.kind}${edit!.id ? '/' + edit!.id : ''}`, edit!.id ? 'PUT' : 'POST', body);
      toast(`${def.singular} saved`); setEdit(null); reload();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else fail(x); } finally { setBusy(false); }
  };
  const toggle = async (r: Row) => {
    if (r.active && !(await confirm({ title: `Deactivate ${def.singular.toLowerCase()}`, message: `"${r.name}" will no longer be offered on new employee forms. Existing employees keep it.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/masters/${def.kind}/${r.id}`, 'PUT', { ...Object.fromEntries(def.fields.map((d) => [d.key, r[d.key] ?? ''])), active: !r.active }); toast(`${def.singular} ${r.active ? 'deactivated' : 'activated'}`); reload(); } catch (x) { fail(x); }
  };
  const remove = async (r: Row) => {
    if (!(await confirm({ title: `Delete ${def.singular.toLowerCase()}`, message: `Delete "${r.name}" permanently? This cannot be undone. Records already used by employees cannot be deleted.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api(`/masters/${def.kind}/${r.id}`, 'DELETE'); toast(`${def.singular} deleted`); reload(); } catch (x) { fail(x); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={def.title} subtitle={def.blurb} actions={editable && <button className={btnPrimary} onClick={() => open()}><Plus className="w-4 h-4" />Add {def.singular}</button>} />
      <div className="flex flex-wrap gap-2">
        <SearchBox value={q} onChange={setQ} label={`Search ${def.title.toLowerCase()}`} />
        <FilterSelect label="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={STATUS_OPTS} />
        {def.filters?.map((x) => <FilterSelect key={x.key} label={x.label} value={f[x.key] || ''} onChange={(v) => setF({ ...f, [x.key]: v })} options={filterOpts[x.options].data || []} />)}
      </div>
      <div className={`${card} overflow-hidden`}>
        {loading && !data ? <Spinner /> : error ? <ErrorState error={error} onRetry={reload} /> : !data!.length ? (
          <EmptyState title={filtered ? `No ${def.title.toLowerCase()} match your search` : `No ${def.title.toLowerCase()} yet`} hint={filtered ? 'Try clearing the search or filters.' : editable ? `Add the first ${def.singular.toLowerCase()} to get started.` : undefined} />
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-sm"><Th cols={[...def.columns.map((c) => c[0]), 'Employees', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-200">{data!.map((r) => (
              <tr key={r.id}>
                {def.columns.map(([h, cell], i) => <td key={h} className={`px-4 py-2.5 ${i === 0 ? 'font-medium' : ''}`}>{cell(r)}</td>)}
                <td className="px-4 py-2.5">{r.employeeCount}</td>
                <td className="px-4 py-2.5"><Pill on={r.active} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5">{editable && <RowActions>
                  <IconBtn label={`Edit ${r.name}`} onClick={() => open(r)}><Pencil className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`${r.active ? 'Deactivate' : 'Activate'} ${r.name}`} onClick={() => toggle(r)}><Power className="w-4 h-4" /></IconBtn>
                  <IconBtn label={`Delete ${r.name}`} danger onClick={() => remove(r)}><Trash2 className="w-4 h-4" /></IconBtn>
                </RowActions>}</td>
              </tr>))}</tbody></table></div>
        )}
      </div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} ${def.singular.toLowerCase()}`} onClose={() => setEdit(null)}>
          <form onSubmit={save} className="space-y-4" noValidate>
            <div className="grid sm:grid-cols-2 gap-4">
              {def.fields.map((d) => {
                const wide = d.type === 'textarea' ? 'sm:col-span-2' : '';
                const set = (v: string) => { setEdit({ ...edit, [d.key]: d.type === 'code' ? v.toUpperCase() : v }); setErrors({ ...errors, [d.key]: '' }); };
                if (d.type === 'select') return <Options key={d.key} def={d} value={edit[d.key] || ''} onChange={set} error={errors[d.key]} />;
                return (
                  <Field key={d.key} label={d.label} error={errors[d.key]} hint={d.hint} required={d.required} className={wide}>
                    {d.type === 'textarea' ? <textarea rows={2} className={inputCls} value={edit[d.key] || ''} maxLength={d.max} onChange={(e) => set(e.target.value)} />
                      : <input className={inputCls} value={edit[d.key] || ''} maxLength={d.max} onChange={(e) => set(e.target.value)} autoFocus={d.key === 'name'} />}
                  </Field>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200"><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />Active (inactive items are hidden from new employee forms)</label>
            <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={() => setEdit(null)}>Cancel</button><button className={btnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ---------- reporting hierarchy ----------
interface Node { id: string; code: string; name: string; designation?: string; department?: string; managerId?: string; manager?: string; hrManager?: string; departmentHead?: string; businessUnitHead?: string }

const Chain: React.FC<{ n: Node }> = ({ n }) => {
  const steps: [string, string | undefined][] = [['Employee', n.name], ['Reporting Manager', n.manager], ['Department Head', n.departmentHead], ['Business Unit Head', n.businessUnitHead]];
  return (
    <div>
      <div className="flex flex-wrap items-stretch gap-2">
        {steps.map(([label, name], i) => (
          <React.Fragment key={label}>
            {i > 0 && <ArrowRight className="w-4 h-4 text-slate-400 self-center shrink-0" aria-hidden />}
            <div className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 min-w-32">
              <div className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
              <div className={`text-sm ${name ? 'font-medium text-slate-900 dark:text-white' : 'text-slate-400'}`}>{name || 'Not assigned'}</div>
            </div>
          </React.Fragment>
        ))}
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-3">HR Manager: <span className="text-slate-700 dark:text-slate-200">{n.hrManager || 'Not assigned'}</span></p>
    </div>
  );
};

export const HierarchyPage: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Node[]>('/hierarchy'), []);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const tree = useMemo(() => {
    const kids = new Map<string, Node[]>(), roots: Node[] = [];
    (data || []).forEach((n) => (n.managerId ? kids.set(n.managerId, [...(kids.get(n.managerId) || []), n]) : roots.push(n)));
    return { kids, roots };
  }, [data]);
  useEffect(() => { if (data && !sel && data[0]) setSel(data[0].id); }, [data, sel]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;
  const needle = q.trim().toLowerCase();
  const hits = needle ? (data || []).filter((n) => `${n.name} ${n.code}`.toLowerCase().includes(needle)) : [];
  const selected = (data || []).find((n) => n.id === sel);
  const seen = new Set<string>();
  const render = (n: Node, depth: number): React.ReactNode => {
    if (seen.has(n.id) || depth > 30) return null; // guards against loops in legacy data
    seen.add(n.id);
    const kids = tree.kids.get(n.id) || [], isClosed = closed.has(n.id);
    return (
      <li key={n.id}>
        <div className={`flex items-center gap-1 rounded-lg ${sel === n.id ? 'bg-indigo-50 dark:bg-indigo-500/10' : ''}`}>
          {kids.length ? <button aria-label={isClosed ? 'Expand' : 'Collapse'} className="p-1 text-slate-400 cursor-pointer" onClick={() => setClosed((c) => { const x = new Set(c); isClosed ? x.delete(n.id) : x.add(n.id); return x; })}>{isClosed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}</button> : <span className="w-6" />}
          <button className="flex-1 text-left py-1.5 pr-2 cursor-pointer" onClick={() => setSel(n.id)}>
            <span className="text-sm font-medium text-slate-900 dark:text-white">{n.name}</span>
            <span className="text-xs text-slate-500 dark:text-slate-400"> · {n.code}{n.designation && ` · ${n.designation}`}{kids.length > 0 && ` · ${kids.length} direct report${kids.length === 1 ? '' : 's'}`}</span>
          </button>
        </div>
        {kids.length > 0 && !isClosed && <ul className="ml-4 pl-2 border-l border-slate-200 dark:border-slate-700">{kids.map((k) => render(k, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Reporting Hierarchy" subtitle="Employee → Manager → Department Head → Business Unit Head. Reporting lines cannot loop back on themselves." />
      <SearchBox value={q} onChange={setQ} label="Find an employee" />
      {selected && <section className={`${card} p-4`}><h2 className="text-sm font-semibold text-slate-900 dark:text-white mb-3">Reporting chain: {selected.name}</h2><Chain n={selected} /></section>}
      <section className={`${card} p-3`}>
        {!(data || []).length ? <EmptyState title="No employees yet" /> : needle ? (
          hits.length ? <ul>{hits.map((n) => <li key={n.id}><button className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer" onClick={() => { setSel(n.id); setQ(''); }}><span className="text-sm font-medium text-slate-900 dark:text-white">{n.name}</span><span className="text-xs text-slate-500"> · {n.code} · reports to {n.manager || 'no one'}</span></button></li>)}</ul>
            : <EmptyState title="No matching employees" />
        ) : <ul>{tree.roots.map((n) => render(n, 0))}{(data || []).filter((n) => !seen.has(n.id)).map((n) => render(n, 0))}</ul>}
      </section>
    </div>
  );
};
