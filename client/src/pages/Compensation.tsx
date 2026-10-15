// HR Admin → Compensation: CTC Components (+ PF configuration), Minimum Wage, Formula Builder, Calculation Preview.
// Every value, rate and formula on these screens is configuration entered by HR/Admin; the server validates and calculates.
import React, { useRef, useState } from 'react';
import { Calculator, Pencil, Plus, Power, CheckCircle2 } from 'lucide-react';
import { api, ApiError, fmtDate, qs } from '../api';
import {
  btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, FilterSelect, IconBtn, inputCls, Modal, PageHeader, Pagination, Pill, RowActions, SearchBox, Spinner, STATUS_OPTS, Th, useAsync, useConfirm, useDebounced, useToast,
} from '../components/ui';
import { Check, failMsg, Tabs } from './Rules';
import { Row } from './Shifts';

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
const TYPES = { earning: 'Earning', deduction: 'Deduction', employer_contribution: 'Employer Contribution', benefit: 'Benefit', reimbursement: 'Reimbursement', employer_cost: 'Employer Cost', informational: 'Informational' };
const CALCS = { fixed: 'Fixed Amount', percentage: 'Percentage', formula: 'Formula', manual: 'Manual', statutory: 'Statutory' };
const FREQS = { monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-Yearly', annual: 'Annual', one_time: 'One-Time', manual: 'Manual' };
const CATEGORIES = { '': 'None', fixed: 'Fixed pay', variable: 'Variable pay', bonus: 'Bonus', incentive: 'Incentive' };
const ROUNDING = { nearest: 'Nearest', up: 'Up', down: 'Down', none: 'No rounding' };
const PERIODS = { monthly: 'Monthly', daily: 'Daily', hourly: 'Hourly' };
const ENFORCE = { warning: 'Warning', block: 'Block', auto_adjust: 'Auto Adjust' };
const FUNCS = ['MIN', 'MAX', 'ROUND', 'FLOOR', 'CEIL', 'ABS'];
const OPERATORS = ['+', '-', '*', '/', '%', '>', '<', '>=', '<=', '=', 'AND', 'OR', '(', ')'];
const PF_VARS = ['PF_EMPLOYEE_RATE', 'PF_EMPLOYER_RATE', 'PF_WAGE_CEILING', 'PF_MAX_CONTRIBUTION'];
const money = (n?: number) => (n == null ? '—' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
const Sel: React.FC<{ value: string; onChange: (v: string) => void; options: Record<string, string> }> = ({ value, onChange, options }) => (
  <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value)}>{Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
);
const num = (v: any) => (v === '' || v == null ? '' : v);
const today = () => new Date().toISOString().slice(0, 10);

// ---------- formula builder (shared by the component form and the standalone page) ----------
const FormulaEditor: React.FC<{ value: string; onChange: (v: string) => void; code?: string; components: Row[]; error?: string }> = ({ value, onChange, code, components, error }) => {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [num1, setNum1] = useState('');
  const [res, setRes] = useState<Row | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const insert = (s: string) => {
    const el = ta.current, a = el?.selectionStart ?? value.length, b = el?.selectionEnd ?? value.length;
    const pre = value.slice(0, a), sp = pre && !/[\s(]$/.test(pre) && !['(', ')'].includes(s) ? ' ' : '';
    const text = pre + sp + s + (/^[A-Z]+\($/.test(s) ? '' : '') + value.slice(b);
    onChange(text); setRes(null);
    requestAnimationFrame(() => { el?.focus(); const p = (pre + sp + s).length; el?.setSelectionRange(p, p); });
  };
  const check = async () => {
    setBusy(true);
    try { setRes(await api('/compensation/formula/validate', 'POST', { code, formula: value, values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')) })); }
    catch (x) { setRes({ valid: false, errors: [failMsg(x)] }); } finally { setBusy(false); }
  };
  const chip = 'px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono hover:bg-brand-50 dark:hover:bg-slate-800 cursor-pointer';
  return (
    <div className="space-y-2">
      <textarea ref={ta} rows={3} className={`${inputCls} font-mono`} spellCheck={false} placeholder="e.g. MIN(BASIC * 0.4, 20000)" value={value} onChange={(e) => { onChange(e.target.value); setRes(null); }} aria-label="Formula" />
      {error && <p className="text-xs text-rose-600" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-1.5 items-center">
        <select className={`${inputCls} !w-auto`} aria-label="Insert component" value="" onChange={(e) => e.target.value && insert(e.target.value)}>
          <option value="">+ Component…</option>
          {components.filter((c) => c.code !== code).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
          <optgroup label="PF configuration">{PF_VARS.map((v) => <option key={v} value={v}>{v}</option>)}</optgroup>
        </select>
        <input className={`${inputCls} !w-24`} inputMode="decimal" placeholder="Number" aria-label="Number to insert" value={num1} onChange={(e) => setNum1(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (num1) { insert(num1); setNum1(''); } } }} />
        <button type="button" className={btnGhost} disabled={!/^\d*\.?\d+$/.test(num1)} onClick={() => { insert(num1); setNum1(''); }}>Add number</button>
      </div>
      <div className="flex flex-wrap gap-1" aria-label="Operators">{OPERATORS.map((o) => <button key={o} type="button" className={chip} onClick={() => insert(o)}>{o}</button>)}</div>
      <div className="flex flex-wrap gap-1" aria-label="Functions">{FUNCS.map((f) => <button key={f} type="button" className={chip} onClick={() => insert(`${f}(`)}>{f}( )</button>)}</div>
      <div className="flex items-center gap-2 pt-1">
        <button type="button" className={btnGhost} disabled={busy || !value.trim()} onClick={check}><CheckCircle2 className="w-4 h-4" />Validate &amp; preview</button>
        {res?.valid && <span className="text-sm text-emerald-600">Valid{res.preview !== undefined && <> · result <b>{money(res.preview)}</b></>}</span>}
      </div>
      {res && !res.valid && <p className="text-sm text-rose-600" role="alert">{res.errors.join('. ')}</p>}
      {(res?.references?.length > 0) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
          {res.references.map((r: string) => <Field key={r} label={`Sample value: ${r}`}><input className={inputCls} inputMode="decimal" value={values[r] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [r]: e.target.value }))} /></Field>)}
        </div>)}
    </div>
  );
};

export const FormulaBuilderPage: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [formula, setFormula] = useState('');
  return (
    <div className="space-y-4">
      <PageHeader title="Formula Builder" subtitle="Try out a formula against your components before using it. Components are referenced by code; nothing here is saved." />
      <div className={`${card} p-4`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : <FormulaEditor value={formula} onChange={setFormula} components={data || []} />}
      </div>
      <div className={`${card} p-4 text-sm text-slate-600 dark:text-slate-300 space-y-1`}>
        <p><b>Operators:</b> + − * / % &gt; &lt; &gt;= &lt;= = AND OR ( ) — comparisons give 1 (true) or 0 (false).</p>
        <p><b>Functions:</b> MIN, MAX, ROUND(value, decimals), FLOOR, CEIL, ABS.</p>
        <p>To use a formula, choose “Formula” as the calculation type when you add or edit a component.</p>
      </div>
    </div>
  );
};

// ---------- components ----------
const BLANK: Row = { name: '', code: '', description: '', type: 'earning', category: '', calculationType: 'fixed', amount: '', percentage: '', percentOf: '', formula: '', pfSide: 'employee', frequency: 'monthly', annualPeriods: '', includeInCtc: true, basicWage: false,
  effectiveFrom: today(), effectiveTo: '', status: 'active', displayOrder: '0', roundingRule: 'nearest', decimalPrecision: '2', minValue: '', maxValue: '', minPercent: '', maxPercent: '' };

const ComponentForm: React.FC<{ item?: Row; all: Row[]; onClose: () => void; onSaved: () => void }> = ({ item, all, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>(item ? { ...BLANK, ...Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v ?? ''])), pfSide: item.statutory?.side || 'employee', description: item.description || '' } : BLANK);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const others = all.filter((c) => c.code !== item?.code);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    const body = { ...f, statutory: f.calculationType === 'statutory' ? { kind: 'pf', side: f.pfSide } : undefined };
    try { await (item ? api(`/compensation/ctc-components/${item.id}`, 'PUT', body) : api('/compensation/ctc-components', 'POST', body)); toast(item ? 'Component updated' : 'Component created'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const ct = f.calculationType;
  const input = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} /></Field>
  );
  return (
    <Modal title={item ? `Edit ${item.code}` : 'New CTC component'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {input('name', 'Name', { maxLength: 80 })}
          <Field label="Code" required error={errors.code} hint="Capital letters, digits, _ . Formulas use the code and it cannot be changed later."><input className={`${inputCls} font-mono`} maxLength={30} disabled={!!item} value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase())} /></Field>
          <Field label="Type" required error={errors.type}><Sel value={f.type} onChange={(v) => set('type', v)} options={TYPES} /></Field>
          <Field label="Pay category" hint="Optional: used for the variable pay / bonus / incentive totals"><Sel value={f.category} onChange={(v) => set('category', v)} options={CATEGORIES} /></Field>
          <Field label="Calculation type" required error={errors.calculationType}><Sel value={ct} onChange={(v) => set('calculationType', v)} options={CALCS} /></Field>
          <Field label="Frequency" required error={errors.frequency} hint="How often the amount is paid"><Sel value={f.frequency} onChange={(v) => set('frequency', v)} options={FREQS} /></Field>
        </div>
        <Field label="Description" error={errors.description}><input className={inputCls} maxLength={300} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>

        {ct === 'fixed' && input('amount', 'Amount (per payment)', { type: 'number', min: 0, step: 'any' }, 'Can be overridden when calculating')}
        {ct === 'percentage' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {input('percentage', 'Percentage', { type: 'number', min: 0, step: 'any' })}
            <Field label="Percentage of" required error={errors.percentOf}><select className={inputCls} value={f.percentOf} onChange={(e) => set('percentOf', e.target.value)}><option value="">Choose a component</option>{others.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>
          </div>)}
        {ct === 'formula' && <Field label="Formula" required error={undefined} group><FormulaEditor value={f.formula} onChange={(v) => set('formula', v)} code={f.code} components={all} error={errors.formula} /></Field>}
        {ct === 'statutory' && (
          <Field label="Statutory contribution" error={errors.statutory} hint="Rate, ceiling and wage components come from the PF Configuration tab"><Sel value={f.pfSide} onChange={(v) => set('pfSide', v)} options={{ employee: 'PF — employee share', employer: 'PF — employer share' }} /></Field>)}
        {ct === 'manual' && <p className="text-xs text-slate-500">The amount is entered each time a calculation is run.</p>}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {input('effectiveFrom', 'Effective from', { type: 'date' })}
          {input('effectiveTo', 'Effective to', { type: 'date' })}
          {input('displayOrder', 'Display order', { type: 'number' })}
          <Field label="Status"><Sel value={f.status} onChange={(v) => set('status', v)} options={{ active: 'Active', inactive: 'Inactive' }} /></Field>
          <Field label="Rounding"><Sel value={f.roundingRule} onChange={(v) => set('roundingRule', v)} options={ROUNDING} /></Field>
          {input('decimalPrecision', 'Decimal places', { type: 'number', min: 0, max: 6 })}
          {input('annualPeriods', 'Payments per year', { type: 'number', min: 1 }, 'Optional override of the frequency')}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {input('minValue', 'Minimum value', { type: 'number', step: 'any' })}
          {input('maxValue', 'Maximum value', { type: 'number', step: 'any' })}
          {input('minPercent', 'Minimum %', { type: 'number', step: 'any' })}
          {input('maxPercent', 'Maximum %', { type: 'number', step: 'any' })}
        </div>
        {(f.minPercent !== '' || f.maxPercent !== '') && ct !== 'percentage' && (
          <Field label="Percent limits are of" required error={errors.percentOf}><select className={inputCls} value={f.percentOf} onChange={(e) => set('percentOf', e.target.value)}><option value="">Choose a component</option>{others.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}</select></Field>)}
        <div className="flex flex-wrap gap-4">
          <Check label="Counts towards CTC" checked={f.includeInCtc} onChange={(b) => set('includeInCtc', b)} />
          <Check label="Counts as Basic (minimum-wage check)" checked={f.basicWage} onChange={(b) => set('basicWage', b)} />
        </div>
        {errors.status && <p className="text-sm text-rose-600" role="alert">{errors.status}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{item ? 'Save changes' : 'Create component'}</button></div>
      </form>
    </Modal>
  );
};

const calcText = (c: Row) => (c.calculationType === 'fixed' ? money(c.amount) : c.calculationType === 'percentage' ? `${c.percentage}% of ${c.percentOf}` : c.calculationType === 'formula' ? c.formula : c.calculationType === 'statutory' ? `PF (${c.statutory?.side})` : 'Entered at calculation');

const ComponentList: React.FC = () => {
  const toast = useToast(), confirm = useConfirm();
  const [q, setQ] = useState(''), [status, setStatus] = useState(''), [type, setType] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/compensation/ctc-components' + qs({ q: dq, status, type })), [dq, status, type]);
  const all = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const toggle = async (c: Row) => {
    if (c.status === 'active' && !(await confirm({ title: 'Deactivate component', message: `"${c.name}" will no longer be part of new calculations.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api(`/compensation/ctc-components/${c.id}`, 'PUT', { ...c, status: c.status === 'active' ? 'inactive' : 'active' }); reload(); all.reload(); } catch (x) { toast(failMsg(x), 'error'); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <SearchBox value={q} onChange={setQ} label="Search components" />
        <FilterSelect label="All types" value={type} onChange={setType} options={opts(TYPES)} />
        <FilterSelect label="All statuses" value={status} onChange={setStatus} options={STATUS_OPTS} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add Component</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.length ? <EmptyState title="No components" hint="Add the components your salary structure is made of: earnings, deductions, bonuses and so on." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Order', 'Code', 'Name', 'Type', 'Calculation', 'Frequency', 'Effective', 'Updated by', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5">{c.displayOrder}</td>
                <td className="px-4 py-2.5 font-mono text-xs font-semibold">{c.code}</td>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white">{c.name}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{(TYPES as Row)[c.type]}</td>
                <td className="px-4 py-2.5"><span className="text-slate-500">{(CALCS as Row)[c.calculationType]}</span>: <span className="font-mono text-xs">{calcText(c)}</span></td>
                <td className="px-4 py-2.5 whitespace-nowrap">{(FREQS as Row)[c.frequency]}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{fmtDate(c.effectiveFrom)}{c.effectiveTo ? ` – ${fmtDate(c.effectiveTo)}` : ''}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{c.updatedByName || '—'}</td>
                <td className="px-4 py-2.5"><Pill on={c.status === 'active'} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label={`Edit ${c.name}`} onClick={() => setEdit(c)}><Pencil className="w-4 h-4" /></IconBtn><IconBtn label={c.status === 'active' ? `Deactivate ${c.name}` : `Activate ${c.name}`} onClick={() => toggle(c)} danger={c.status === 'active'}><Power className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      {edit && <ComponentForm item={edit === 'new' ? undefined : edit} all={all.data || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); all.reload(); }} />}
    </div>
  );
};

// ---------- PF configuration ----------
const PfForm: React.FC<{ item?: Row; comps: Row[]; onClose: () => void; onSaved: () => void }> = ({ item, comps, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>(item ? Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v ?? ''])) : { name: '', employeeRate: '', employerRate: '', wageCeiling: '', maxContribution: '', epsRate: '', epsWageCeiling: '', adminChargeRate: '', adminChargeMin: '', edliRate: '', edliWageCeiling: '', edliAdminRate: '', applicableComponents: [], employeeCategory: '', state: '', effectiveFrom: today(), effectiveTo: '', status: 'active' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await (item ? api(`/compensation/pf-configs/${item.id}`, 'PUT', f) : api('/compensation/pf-configs', 'POST', f)); toast('PF configuration saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} /></Field>;
  return (
    <Modal title={item ? 'Edit PF configuration' : 'New PF configuration'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {inp('employeeRate', 'Employee PF rate (%)', { type: 'number', step: 'any', min: 0 })}
          {inp('employerRate', 'Employer PF rate (%)', { type: 'number', step: 'any', min: 0 })}
          {inp('wageCeiling', 'Wage ceiling', { type: 'number', min: 0 }, 'Blank = no ceiling')}
          {inp('maxContribution', 'Maximum contribution', { type: 'number', min: 0 }, 'Blank = no cap')}
          {inp('epsRate', 'EPS share (%)', { type: 'number', step: 'any', min: 0 }, 'Part of the employer contribution that goes to EPS. Blank = no EPS split')}
          {inp('epsWageCeiling', 'EPS wage ceiling', { type: 'number', min: 0 }, 'Blank = the PF wage ceiling')}
          {inp('adminChargeRate', 'EPF admin charge (%)', { type: 'number', step: 'any', min: 0 }, 'Employer-paid, on the PF wage. Blank = not charged')}
          {inp('adminChargeMin', 'Admin charge minimum', { type: 'number', min: 0 }, 'Monthly minimum for the establishment')}
          {inp('edliRate', 'EDLI contribution (%)', { type: 'number', step: 'any', min: 0 }, 'Employer-paid. Blank = not charged')}
          {inp('edliWageCeiling', 'EDLI wage ceiling', { type: 'number', min: 0 }, 'Blank = the EPS / PF wage ceiling')}
          {inp('edliAdminRate', 'EDLI admin charge (%)', { type: 'number', step: 'any', min: 0 }, 'Employer-paid. Blank = not charged')}
          {inp('state', 'State', {}, 'Blank = all states')}
          {inp('employeeCategory', 'Employee category', {}, 'Blank = all')}
          {inp('effectiveFrom', 'Effective from', { type: 'date' })}
          {inp('effectiveTo', 'Effective to', { type: 'date' })}
          <Field label="Status"><Sel value={f.status} onChange={(v) => set('status', v)} options={{ active: 'Active', inactive: 'Inactive' }} /></Field>
        </div>
        <Field label="Applicable salary components (the PF wage)" required error={errors.applicableComponents} group>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{comps.map((c) => <Check key={c.code} label={`${c.code}`} checked={f.applicableComponents.includes(c.code)} onChange={(b) => set('applicableComponents', b ? [...f.applicableComponents, c.code] : f.applicableComponents.filter((x: string) => x !== c.code))} />)}</div>
        </Field>
        <p className="text-xs text-slate-500">Contribution = rate × the applicable components (up to the ceiling), limited to the maximum. Add “Statutory” components to use it, or use PF_EMPLOYEE_RATE, PF_EMPLOYER_RATE, PF_WAGE_CEILING and PF_MAX_CONTRIBUTION in formulas.</p>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
};
export const PfList: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Row[]>('/compensation/pf-configs'), []);
  const comps = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex"><button className={`${btnPrimary} ml-auto`} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add PF Configuration</button></div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.length ? <EmptyState title="No PF configuration" hint="Add the rates, ceiling and wage components PF is calculated on." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['Scope', 'Employee %', 'Employer %', 'EPS %', 'Ceiling', 'Max contribution', 'PF wage', 'Effective', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5">{[p.state || 'All states', p.employeeCategory || 'all categories'].join(' / ')}</td>
                <td className="px-4 py-2.5">{p.employeeRate}</td><td className="px-4 py-2.5">{p.employerRate}</td><td className="px-4 py-2.5">{p.epsRate ?? '—'}</td>
                <td className="px-4 py-2.5">{p.wageCeiling != null ? money(p.wageCeiling) : '—'}</td><td className="px-4 py-2.5">{p.maxContribution != null ? money(p.maxContribution) : '—'}</td>
                <td className="px-4 py-2.5 font-mono text-xs">{p.applicableComponents.join(', ')}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{fmtDate(p.effectiveFrom)}{p.effectiveTo ? ` – ${fmtDate(p.effectiveTo)}` : ''}</td>
                <td className="px-4 py-2.5"><Pill on={p.status === 'active'} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label="Edit PF configuration" onClick={() => setEdit(p)}><Pencil className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      {edit && <PfForm item={edit === 'new' ? undefined : edit} comps={comps.data || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};

export const CtcComponentsPage: React.FC = () => {
  const [tab, setTab] = useState('Components');
  return (
    <div className="space-y-4">
      <PageHeader title="CTC Components" subtitle="Define the parts of a salary structure, how each is calculated and how often it is paid." />
      <Tabs tabs={['Components', 'PF Configuration']} value={tab} onChange={setTab} />
      {tab === 'Components' ? <ComponentList /> : <PfList />}
    </div>
  );
};

// ---------- minimum wage ----------
const RuleForm: React.FC<{ item?: Row; comps: Row[]; onClose: () => void; onSaved: () => void }> = ({ item, comps, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>(item ? Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v ?? ''])) : { state: '', zone: '', employmentCategory: '', skillCategory: '', jobCategory: '', minimumWage: '', wagePeriod: 'monthly', daysPerMonth: '26', hoursPerDay: '8', minimumBasic: '', minimumGross: '', applicableComponents: [], effectiveFrom: today(), effectiveTo: '', status: 'active', enforcement: 'warning' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try { await (item ? api(`/compensation/wage-rules/${item.id}`, 'PUT', f) : api('/compensation/wage-rules', 'POST', f)); toast('Minimum wage rule saved'); onSaved(); }
    catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); else toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} value={f[k]} onChange={(e) => set(k, e.target.value)} {...props} /></Field>;
  return (
    <Modal title={item ? 'Edit minimum wage rule' : 'New minimum wage rule'} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4" noValidate>
        <p className="text-xs text-slate-500">Leave State, Zone or a category blank for a rule that applies to any. The most specific rule in effect on the date is used.</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {inp('state', 'State')}{inp('zone', 'Location / Zone')}{inp('employmentCategory', 'Employment category')}
          {inp('skillCategory', 'Skill category')}{inp('jobCategory', 'Job category')}
          <span />
          {inp('minimumWage', 'Minimum wage', { type: 'number', min: 0, step: 'any' })}
          <Field label="Wage period"><Sel value={f.wagePeriod} onChange={(v) => set('wagePeriod', v)} options={PERIODS} /></Field>
          <Field label="Enforcement"><Sel value={f.enforcement} onChange={(v) => set('enforcement', v)} options={ENFORCE} /></Field>
          {inp('daysPerMonth', 'Days per month', { type: 'number' }, 'For daily / hourly periods')}
          {inp('hoursPerDay', 'Hours per day', { type: 'number' })}
          <span />
          {inp('minimumBasic', 'Minimum basic (monthly)', { type: 'number', min: 0 }, 'Optional')}
          {inp('minimumGross', 'Minimum gross (monthly)', { type: 'number', min: 0 }, 'Optional')}
          <span />
          {inp('effectiveFrom', 'Effective from', { type: 'date' })}{inp('effectiveTo', 'Effective to', { type: 'date' })}
          <Field label="Status"><Sel value={f.status} onChange={(v) => set('status', v)} options={{ active: 'Active', inactive: 'Inactive' }} /></Field>
        </div>
        <Field label="Components counted as wage" error={errors.applicableComponents} hint="None selected = all earnings" group>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{comps.map((c) => <Check key={c.code} label={c.code} checked={f.applicableComponents.includes(c.code)} onChange={(b) => set('applicableComponents', b ? [...f.applicableComponents, c.code] : f.applicableComponents.filter((x: string) => x !== c.code))} />)}</div>
        </Field>
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>Save</button></div>
      </form>
    </Modal>
  );
};

export const MinimumWagePage: React.FC = () => {
  const [q, setQ] = useState(''), [state, setState] = useState(''), [status, setStatus] = useState(''), [page, setPage] = useState(1);
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useAsync(() => api<Row>('/compensation/wage-rules' + qs({ q: dq, state, status, page, limit: 25 })), [dq, state, status, page]);
  const comps = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  return (
    <div className="space-y-4">
      <PageHeader title="Minimum Wage" subtitle="Minimum-wage rules by state, zone and category. A rule never changes calculations for dates before it takes effect." />
      <div className="flex flex-wrap gap-2 items-center">
        <SearchBox value={q} onChange={(v) => { setQ(v); setPage(1); }} label="Search zone or category" />
        <FilterSelect label="All states" value={state} onChange={(v) => { setState(v); setPage(1); }} options={(data?.states || []).map((s: string) => ({ value: s, label: s }))} />
        <FilterSelect label="All statuses" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={STATUS_OPTS} />
        <button className={`${btnPrimary} ml-auto`} onClick={() => setEdit('new')}><Plus className="w-4 h-4" />Add Rule</button>
      </div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No minimum wage rules" hint="Add a rule, or load the published state data with: npm run import:wages -- <organization> <state>" /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={['State', 'Zone', 'Employment', 'Skill', 'Job', 'Minimum wage', 'Enforcement', 'Effective', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className="px-4 py-2.5">{r.state || 'Any'}</td><td className="px-4 py-2.5">{r.zone || 'Any'}</td><td className="px-4 py-2.5">{r.employmentCategory || 'Any'}</td><td className="px-4 py-2.5">{r.skillCategory || 'Any'}</td><td className="px-4 py-2.5">{r.jobCategory || 'Any'}</td>
                <td className="px-4 py-2.5 whitespace-nowrap font-medium">{money(r.minimumWage)} <span className="text-slate-500 font-normal">/ {r.wagePeriod}</span></td>
                <td className="px-4 py-2.5">{(ENFORCE as Row)[r.enforcement]}</td>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{fmtDate(r.effectiveFrom)}{r.effectiveTo ? ` – ${fmtDate(r.effectiveTo)}` : ''}</td>
                <td className="px-4 py-2.5"><Pill on={r.status === 'active'} yes="Active" no="Inactive" /></td>
                <td className="px-4 py-2.5"><RowActions><IconBtn label="Edit rule" onClick={() => setEdit(r)}><Pencil className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>)}
        {data && data.pages > 1 && <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} />}
      </div>
      {edit && <RuleForm item={edit === 'new' ? undefined : edit} comps={comps.data || []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};

// ---------- calculation preview ----------
const STATUS_CLS: Record<string, string> = { Compliant: 'text-emerald-600', Warning: 'text-amber-600', 'Below Minimum Wage': 'text-rose-600', 'No Rule Found': 'text-slate-500' };
const SUMMARY_LABEL: Record<string, string> = { earnings: 'Earnings', deductions: 'Deductions', employerContributions: 'Employer contributions', benefits: 'Benefits', reimbursements: 'Reimbursements', employerCost: 'Employer cost', variablePay: 'Variable pay', bonuses: 'Bonuses', incentives: 'Incentives' };

export const CtcResult: React.FC<{ res: Row }> = ({ res }) => {
  const mw = res.minimumWage;
  return (<>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[['Monthly CTC', res.summary.monthlyCtc], ['Annual CTC', res.summary.annualCtc], ['Monthly earnings', res.summary.earnings.monthly], ['Monthly deductions', res.summary.deductions.monthly]].map(([l, v]) => (
            <div key={l as string} className={`${card} p-4`}><div className="text-xs text-slate-500">{l}</div><div className="text-xl font-semibold text-slate-900 dark:text-white">{money(v as number)}</div></div>))}
        </div>
        <div className={`${card} overflow-hidden`}><div className="overflow-x-auto"><table className="w-full text-sm">
          <Th cols={['Code', 'Component', 'Type', 'Frequency', 'Amount', 'Annual', 'Monthly', 'Notes']} />
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{res.components.map((c: Row) => (
            <tr key={c.code}><td className="px-4 py-2 font-mono text-xs">{c.code}</td><td className="px-4 py-2">{c.name}</td><td className="px-4 py-2 whitespace-nowrap">{(TYPES as Row)[c.type]}</td><td className="px-4 py-2 whitespace-nowrap">{(FREQS as Row)[c.frequency]}</td>
              <td className="px-4 py-2">{money(c.amount)}</td><td className="px-4 py-2">{money(c.annual)}</td><td className="px-4 py-2">{money(c.monthly)}</td><td className="px-4 py-2 text-xs text-amber-600">{c.notes.join('; ')}</td></tr>))}</tbody>
        </table></div></div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className={`${card} p-4`}>
            <h3 className="text-sm font-semibold mb-2">Totals</h3>
            <table className="w-full text-sm"><thead><tr className="text-xs text-slate-500 text-left"><th className="py-1 font-medium"></th><th className="font-medium">Monthly</th><th className="font-medium">Annual</th></tr></thead>
              <tbody>{Object.entries(SUMMARY_LABEL).map(([k, l]) => <tr key={k}><td className="py-1">{l}</td><td>{money(res.summary[k].monthly)}</td><td>{money(res.summary[k].annual)}</td></tr>)}</tbody></table>
            <p className="text-xs text-slate-400 mt-2">Calculated in this order: {res.order.join(' → ')}</p>
          </div>
          {mw && <div className={`${card} p-4`}>
            <h3 className="text-sm font-semibold mb-2">Minimum wage check</h3>
            <p className={`text-lg font-semibold ${STATUS_CLS[mw.status]}`}>{mw.status}</p>
            {mw.rule ? (<dl className="text-sm grid grid-cols-2 gap-y-1 mt-2">
              <dt className="text-slate-500">Applicable minimum wage</dt><dd>{money(mw.applicableMinimumWage)} / {mw.wagePeriod}</dd>
              <dt className="text-slate-500">Calculated wage</dt><dd>{money(mw.calculatedWage)} / {mw.wagePeriod}</dd>
              <dt className="text-slate-500">Difference</dt><dd className={mw.difference < 0 ? 'text-rose-600' : ''}>{money(mw.difference)}</dd>
              <dt className="text-slate-500">Rule applied</dt><dd>{[mw.rule.state, mw.rule.zone, mw.rule.employmentCategory, mw.rule.skillCategory, mw.rule.jobCategory].filter(Boolean).join(' / ') || 'All'} (from {fmtDate(mw.rule.effectiveFrom)})</dd>
              <dt className="text-slate-500">Enforcement</dt><dd>{(ENFORCE as Row)[mw.enforcement]}{mw.blocked ? ' — blocked' : ''}</dd>
              {mw.checks.filter((c: Row) => c.check !== 'wage').map((c: Row) => <React.Fragment key={c.check}><dt className="text-slate-500 capitalize">Minimum {c.check} (monthly)</dt><dd className={c.ok ? '' : 'text-rose-600'}>{money(c.actual)} vs {money(c.required)}</dd></React.Fragment>)}
              {mw.adjustment && <><dt className="text-slate-500">Auto adjusted</dt><dd>{mw.adjustment.component} +{money(mw.adjustment.amount)}</dd></>}
            </dl>) : <p className="text-sm text-slate-500 mt-1">Enter a state (and categories) to look up the rule that applies.</p>}
            {mw.note && <p className="text-xs text-slate-400 mt-2">{mw.note}</p>}
          </div>}
        </div>
  </>);
};

export const CalculationPreviewPage: React.FC = () => {
  const toast = useToast();
  const comps = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [ctx, setCtx] = useState<Row>({ asOf: today(), state: '', zone: '', employeeCategory: '', employmentCategory: '', skillCategory: '', jobCategory: '' });
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editable = (comps.data || []).filter((c) => c.status === 'active' && ['manual', 'fixed'].includes(c.calculationType));
  const run = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { setRes(await api('/compensation/ctc-calculate', 'POST', { ...ctx, inputs })); } catch (x) { setRes(null); setError(failMsg(x)); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const txt = (k: string, label: string, type = 'text') => <Field label={label}><input type={type} className={inputCls} value={ctx[k]} onChange={(e) => setCtx((c) => ({ ...c, [k]: e.target.value }))} /></Field>;
  return (
    <div className="space-y-4">
      <PageHeader title="Calculation Preview" subtitle="See the salary structure your configuration produces for a date and a set of values. Nothing is saved." />
      <form onSubmit={run} className={`${card} p-4 space-y-4`}>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {txt('asOf', 'Calculate as of', 'date')}{txt('state', 'State')}{txt('zone', 'Location / Zone')}{txt('employeeCategory', 'Employee category (PF)')}
          {txt('employmentCategory', 'Employment category')}{txt('skillCategory', 'Skill category')}{txt('jobCategory', 'Job category')}
        </div>
        {editable.length > 0 && (
          <div><div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Amounts for this calculation <span className="font-normal text-slate-400">(manual components; blank fixed components use their configured amount)</span></div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{editable.map((c) => <Field key={c.code} label={`${c.code} — ${c.name}`}><input type="number" step="any" className={inputCls} placeholder={c.calculationType === 'fixed' ? money(c.amount) : ''} value={inputs[c.code] ?? ''} onChange={(e) => setInputs((v) => ({ ...v, [c.code]: e.target.value }))} /></Field>)}</div></div>)}
        <button className={btnPrimary} disabled={busy}><Calculator className="w-4 h-4" />Calculate</button>
      </form>
      {error && <ErrorState error={error} />}
      {res && <CtcResult res={res} />}
    </div>
  );
};

// ---------- assignment (Super Admin) ----------
export const CtcAssignmentPage: React.FC = () => {
  const toast = useToast(), confirm = useConfirm();
  const people = useAsync(() => api<{ id: string; label: string }[]>('/employees/options'), []);
  const comps = useAsync(() => api<Row[]>('/compensation/ctc-components'), []);
  const [emp, setEmp] = useState('');
  const hist = useAsync(() => (emp ? api<Row>(`/compensation/assignments/employee/${emp}`) : Promise.resolve(null)), [emp]);
  const [ctx, setCtx] = useState<Row>({ effectiveFrom: today(), state: '', zone: '', employeeCategory: '', employmentCategory: '', skillCategory: '', jobCategory: '' });
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [res, setRes] = useState<Row | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Row | null>(null);
  const editable = (comps.data || []).filter((c) => c.status === 'active' && ['manual', 'fixed'].includes(c.calculationType));
  const body = () => ({ ...ctx, state: ctx.state || hist.data?.employee.state || '', asOf: ctx.effectiveFrom, employeeId: emp, inputs });
  const preview = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { setRes(await api('/compensation/ctc-calculate', 'POST', body())); } catch (x) { setRes(null); setError(failMsg(x)); } finally { setBusy(false); }
  };
  const assign = async () => {
    const low = ['Below Minimum Wage', 'Warning'].includes(res?.minimumWage?.status);
    if (low && !(await confirm({ title: 'Below minimum wage', message: 'This structure is below the applicable minimum wage. Assign it anyway?', confirmLabel: 'Assign', danger: true }))) return;
    setBusy(true);
    try { await api('/compensation/assignments', 'POST', body()); toast('Salary structure assigned'); setRes(null); hist.reload(); } catch (x) { setError(failMsg(x)); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const txt = (k: string, label: string, type = 'text') => <Field label={label}><input type={type} className={inputCls} value={ctx[k]} onChange={(e) => { setCtx((c) => ({ ...c, [k]: e.target.value })); setRes(null); }} /></Field>;
  return (
    <div className="space-y-4">
      <PageHeader title="CTC Assignment" subtitle="Assign a salary structure to an employee. The result is saved as calculated; later changes to components do not alter it." />
      <div className={`${card} p-4`}>
        <Field label="Employee"><select className={inputCls} value={emp} onChange={(e) => { setEmp(e.target.value); setRes(null); setError(''); }}><option value="">Choose an employee</option>{(people.data || []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
      </div>
      {emp && hist.data && (<>
        <div className={`${card} overflow-hidden`}>
          <div className="px-4 py-2.5 text-sm font-semibold border-b border-slate-200 dark:border-slate-800">Assignments for {hist.data.employee.name}</div>
          {!hist.data.assignments.length ? <EmptyState title="No salary structure assigned yet" /> : (
            <table className="w-full text-sm"><Th cols={['Effective from', 'Monthly CTC', 'Annual CTC', 'Assigned by', '']} /><tbody className="divide-y divide-slate-100 dark:divide-slate-800">{hist.data.assignments.map((a: Row) => (
              <tr key={a.id}><td className="px-4 py-2">{fmtDate(a.effectiveFrom)}</td><td className="px-4 py-2">{money(a.snapshot.summary.monthlyCtc)}</td><td className="px-4 py-2">{money(a.snapshot.summary.annualCtc)}</td><td className="px-4 py-2 text-slate-500">{a.assignedByName}</td>
                <td className="px-4 py-2 text-right"><button className={btnGhost} onClick={() => setOpen(open?.id === a.id ? null : a)}>{open?.id === a.id ? 'Hide' : 'View'}</button></td></tr>))}</tbody></table>)}
        </div>
        {open && <CtcResult res={open.snapshot} />}
        <form onSubmit={preview} className={`${card} p-4 space-y-4`}>
          <h3 className="text-sm font-semibold">New assignment</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {txt('effectiveFrom', 'Effective from', 'date')}
            <Field label="State" hint="Defaults to the state on the employee record"><input className={inputCls} placeholder={hist.data.employee.state} value={ctx.state} onChange={(e) => { setCtx((c) => ({ ...c, state: e.target.value })); setRes(null); }} /></Field>
            {txt('zone', 'Location / Zone')}{txt('employeeCategory', 'Employee category (PF)')}{txt('employmentCategory', 'Employment category')}{txt('skillCategory', 'Skill category')}{txt('jobCategory', 'Job category')}
          </div>
          {editable.length > 0 && (<div className="grid grid-cols-2 sm:grid-cols-4 gap-3">{editable.map((c) => <Field key={c.code} label={`${c.code} — ${c.name}`}><input type="number" step="any" className={inputCls} placeholder={c.calculationType === 'fixed' ? money(c.amount) : 'Amount'} value={inputs[c.code] ?? ''} onChange={(e) => { setInputs((v) => ({ ...v, [c.code]: e.target.value })); setRes(null); }} /></Field>)}</div>)}
          <div className="flex gap-2"><button className={btnGhost} disabled={busy}><Calculator className="w-4 h-4" />Calculate preview</button>{res && <button type="button" className={btnPrimary} disabled={busy} onClick={assign}>Assign this structure</button>}</div>
        </form>
        {error && <ErrorState error={error} />}
        {res && <CtcResult res={res} />}
      </>)}
    </div>
  );
};

// ---------- My CTC (every role, own record only) ----------
export const MyCtcPage: React.FC = () => {
  const { data, loading, error, reload } = useAsync(() => api<Row>('/compensation/my-ctc'), []);
  return (
    <div className="space-y-4">
      <PageHeader title="My CTC" subtitle="Your salary structure as assigned by your organization." />
      {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.current ? <div className={card}><EmptyState title="No salary structure assigned yet" hint="It will appear here once it has been assigned." /></div> : (<>
        <p className="text-sm text-slate-500">Effective from {fmtDate(data.current.effectiveFrom)}</p>
        <CtcResult res={data.current.snapshot} />
        {data.history.length > 1 && <p className="text-xs text-slate-400">Earlier structures from: {data.history.slice(1).map((h: Row) => fmtDate(h.effectiveFrom)).join(', ')}</p>}
      </>)}
    </div>
  );
};
