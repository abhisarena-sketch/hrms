// Super Admin → Payroll → Statutory Configuration, and Employee Tax Information.
// Every rate, ceiling, slab and tax table on these screens is configuration the Super Admin enters; the server validates, versions and applies it.
import React, { useState } from 'react';
import { History, Pencil, Plus, Power, GitBranch, Trash2 } from 'lucide-react';
import { api, ApiError, fmtDate, fmtDateTime, qs } from '../api';
import { btnGhost, btnPrimary, card, EmptyState, ErrorState, Field, IconBtn, inputCls, Modal, PageHeader, Pill, RowActions, Spinner, Th, useAsync, useToast } from '../components/ui';
import { Check, failMsg, Tabs } from './Rules';
import { PfList } from './Compensation';
import { Row } from './Shifts';
import { KV, ReasonModal, Section, money, td } from './Payroll';

const TABS = ['PF', 'ESI', 'Professional Tax', 'TDS', 'Labour Welfare Fund'];
const TYPE_OF: Record<string, string> = { ESI: 'esi', 'Professional Tax': 'pt', TDS: 'tds', 'Labour Welfare Fund': 'lwf' };
const FREQ: Record<string, string> = { monthly: 'Monthly', quarterly: 'Quarterly', half_yearly: 'Half-yearly', annual: 'Annual' };
const ROUND: Record<string, string> = { nearest: 'Nearest', up: 'Up', down: 'Down', none: 'No rounding' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const INPUT_LABEL: Record<string, string> = { bonus: 'Bonus', incentive: 'Incentive', variable_pay: 'Variable pay', other_earning: 'Other earning', arrears: 'Arrears', manual_adjustment: 'Manual adjustment' };
const today = () => new Date().toISOString().slice(0, 10);
const sel = (v: string, on: (v: string) => void, o: Record<string, string>) => <select className={inputCls} value={v} onChange={(e) => on(e.target.value)}>{Object.entries(o).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
const pct = (v?: number | null) => (v == null ? '—' : `${v}%`);

// rows of {from, to, <value>} edited as a table (PT slabs, tax slabs, surcharge)
const RangeEditor: React.FC<{ rows: Row[]; onChange: (r: Row[]) => void; valueKey: string; valueLabel: string; error?: string }> = ({ rows, onChange, valueKey, valueLabel, error }) => (
  <div className="space-y-1.5">
    {rows.map((r, i) => (
      <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-center">
        <input className={inputCls} type="number" min={0} placeholder="From" aria-label="From" value={r.from ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
        <input className={inputCls} type="number" min={0} placeholder="To (blank = and above)" aria-label="To" value={r.to ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} />
        <input className={inputCls} type="number" min={0} step="any" placeholder={valueLabel} aria-label={valueLabel} value={r[valueKey] ?? ''} onChange={(e) => onChange(rows.map((x, j) => (j === i ? { ...x, [valueKey]: e.target.value } : x)))} />
        <IconBtn label="Remove row" danger onClick={() => onChange(rows.filter((_, j) => j !== i))}><Trash2 className="w-4 h-4" /></IconBtn>
      </div>))}
    <button type="button" className={btnGhost} onClick={() => onChange([...rows, { from: '', to: '', [valueKey]: '' }])}><Plus className="w-4 h-4" />Add row</button>
    {error && <p className="text-xs text-rose-600">{error}</p>}
  </div>
);

const blankFor = (type: string): Row => ({ ruleType: type, name: '', state: '', employeeCategory: '', applicableComponents: [], applicableInputs: [], eligibility: { minWage: '', maxWage: '', genders: [] }, exemption: { wageBelow: '', genders: [], note: '' },
  employeeRate: '', employerRate: '', wageCeiling: '', maxContribution: '', employeeAmount: '', employerAmount: '', roundingRule: 'nearest', decimalPrecision: type === 'esi' ? 0 : 0, frequency: 'monthly', deductionMonths: [], slabs: [{ from: 0, to: '', amount: '' }],
  financialYear: '', regime: '', regimeName: '', standardDeduction: '', rebateLimit: '', rebateAmount: '', cessRate: '', taxSlabs: [{ from: 0, to: '', rate: '' }], surcharge: [], allowDeclarations: false, deductionSections: [], effectiveFrom: today(), effectiveTo: '', status: 'active' });
const fill = (r: Row) => ({ ...blankFor(r.ruleType), ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v ?? ''])), eligibility: { minWage: r.eligibility?.minWage ?? '', maxWage: r.eligibility?.maxWage ?? '', genders: r.eligibility?.genders || [] }, exemption: { wageBelow: r.exemption?.wageBelow ?? '', genders: r.exemption?.genders || [], note: r.exemption?.note || '' } });

const RuleForm: React.FC<{ type: string; item?: Row; mode: 'new' | 'edit' | 'revise'; meta: Row; onClose: () => void; onSaved: () => void }> = ({ type, item, mode, meta, onClose, onSaved }) => {
  const toast = useToast();
  const [f, setF] = useState<Row>(() => (item ? { ...fill(item), ...(mode === 'revise' ? { effectiveFrom: '', effectiveTo: item.effectiveTo || '', reason: '' } : { reason: '' }) } : blankFor(type)));
  const [errors, setErrors] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => { setF((x) => ({ ...x, [k]: v })); setErrors((e) => ({ ...e, [k]: '' })); };
  const sub = (o: string, k: string, v: any) => setF((x) => ({ ...x, [o]: { ...x[o], [k]: v } }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErrors({});
    try {
      if (mode === 'new') await api('/statutory/rules', 'POST', f);
      else if (mode === 'edit') await api(`/statutory/rules/${item!.id}`, 'PUT', f);
      else await api(`/statutory/rules/${item!.id}/revise`, 'POST', f);
      toast(mode === 'revise' ? 'New version created' : 'Rule saved'); onSaved();
    } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); } finally { setBusy(false); }
  };
  const inp = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => <Field label={label} error={errors[k]} hint={hint}><input className={inputCls} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} {...props} /></Field>;
  const toggle = (k: string, v: any) => set(k, f[k].includes(v) ? f[k].filter((x: any) => x !== v) : [...f[k], v]);
  const title = `${mode === 'new' ? 'New' : mode === 'edit' ? 'Edit' : 'Revise'} ${({ esi: 'ESI', pt: 'Professional Tax', tds: 'TDS', lwf: 'Labour Welfare Fund' } as Row)[type]} rule`;
  return (
    <Modal title={title} size="lg" onClose={onClose}>
      <form onSubmit={save} className="space-y-4 max-h-[75vh] overflow-y-auto pr-1" noValidate>
        {mode === 'revise' && <p className="text-sm text-slate-600 dark:text-slate-300">The current version ends the day before the new one starts and stays in force for earlier payroll. Change only what differs.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {inp('name', 'Name')}
          {type !== 'tds' && <>{inp('state', 'State / location', {}, 'Blank = all states')}{inp('employeeCategory', 'Employee category', {}, 'Blank = all')}</>}
          {type === 'tds' && <>{inp('financialYear', 'Financial year', { placeholder: '2026-27' })}{inp('regime', 'Tax regime code', { placeholder: 'new' }, 'Short code, e.g. new or old')}{inp('regimeName', 'Regime name')}</>}
          {inp('effectiveFrom', 'Effective from', { type: 'date' })}{inp('effectiveTo', 'Effective to', { type: 'date' }, 'Blank = open ended')}
          {mode !== 'revise' && <Field label="Status">{sel(f.status, (v) => set('status', v), { active: 'Active', inactive: 'Inactive' })}</Field>}
        </div>
        {(type === 'esi' || type === 'lwf') && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {inp('employeeRate', 'Employee rate (%)', { type: 'number', step: 'any', min: 0 })}{inp('employerRate', 'Employer rate (%)', { type: 'number', step: 'any', min: 0 })}
            {type === 'lwf' && <>{inp('employeeAmount', 'Employee fixed amount', { type: 'number', min: 0 }, 'Used when no rate is set')}{inp('employerAmount', 'Employer fixed amount', { type: 'number', min: 0 })}</>}
            {inp('wageCeiling', 'Wage ceiling', { type: 'number', min: 0 }, 'Contribution wage is limited to this. Blank = none')}{inp('maxContribution', 'Maximum contribution', { type: 'number', min: 0 })}
            <Field label="Rounding">{sel(f.roundingRule, (v) => set('roundingRule', v), ROUND)}</Field>{inp('decimalPrecision', 'Decimal places', { type: 'number', min: 0, max: 4 })}
          </div>)}
        {(type === 'pt' || type === 'lwf') && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Frequency">{sel(f.frequency, (v) => set('frequency', v), FREQ)}</Field>
            {f.frequency !== 'monthly' && <Field label="Deduction months" error={errors.rule} group><div className="flex flex-wrap gap-x-3 gap-y-1">{MONTHS.map((m, i) => <Check key={m} label={m} checked={f.deductionMonths.includes(i + 1)} onChange={() => toggle('deductionMonths', i + 1)} />)}</div></Field>}
          </div>)}
        {type === 'pt' && <Field label="Wage slabs (monthly wage range → amount)" error={errors.rule} group><RangeEditor rows={f.slabs} onChange={(r) => set('slabs', r)} valueKey="amount" valueLabel="Amount" /></Field>}
        {type === 'tds' && (<>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {inp('standardDeduction', 'Standard deduction', { type: 'number', min: 0 })}{inp('rebateLimit', 'Rebate: income up to', { type: 'number', min: 0 })}{inp('rebateAmount', 'Rebate: maximum', { type: 'number', min: 0 })}{inp('cessRate', 'Cess (%)', { type: 'number', step: 'any', min: 0 })}
          </div>
          <Field label="Tax slabs (annual taxable income → rate %)" error={errors.rule} group><RangeEditor rows={f.taxSlabs} onChange={(r) => set('taxSlabs', r)} valueKey="rate" valueLabel="Rate %" /></Field>
          <Field label="Surcharge slabs (optional)" group><RangeEditor rows={f.surcharge} onChange={(r) => set('surcharge', r)} valueKey="rate" valueLabel="Rate %" /></Field>
          <Check label="This regime allows deduction declarations (investments, etc.)" checked={!!f.allowDeclarations} onChange={(b) => set('allowDeclarations', b)} />
          {f.allowDeclarations && <Field label="Allowed sections and limits" group>
            <div className="space-y-1.5">{f.deductionSections.map((s: Row, i: number) => (
              <div key={i} className="grid grid-cols-[1fr_2fr_1fr_auto] gap-2 items-center">
                <input className={inputCls} placeholder="Section" aria-label="Section" value={s.code ?? ''} onChange={(e) => set('deductionSections', f.deductionSections.map((x: Row, j: number) => (j === i ? { ...x, code: e.target.value } : x)))} />
                <input className={inputCls} placeholder="Name" aria-label="Name" value={s.name ?? ''} onChange={(e) => set('deductionSections', f.deductionSections.map((x: Row, j: number) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <input className={inputCls} type="number" min={0} placeholder="Limit" aria-label="Limit" value={s.limit ?? ''} onChange={(e) => set('deductionSections', f.deductionSections.map((x: Row, j: number) => (j === i ? { ...x, limit: e.target.value } : x)))} />
                <IconBtn label="Remove section" danger onClick={() => set('deductionSections', f.deductionSections.filter((_: Row, j: number) => j !== i))}><Trash2 className="w-4 h-4" /></IconBtn></div>))}
              <button type="button" className={btnGhost} onClick={() => set('deductionSections', [...f.deductionSections, { code: '', name: '', limit: '' }])}><Plus className="w-4 h-4" />Add section</button></div></Field>}
        </>)}
        <Field label={type === 'tds' ? 'Components that are taxable (blank = all earnings)' : 'Salary components that make up the statutory wage (blank = all earnings)'} error={errors.applicableComponents} group>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{(meta.components || []).filter((c: Row) => c.type === 'earning').map((c: Row) => <Check key={c.code} label={c.code} checked={f.applicableComponents.includes(c.code)} onChange={() => toggle('applicableComponents', c.code)} />)}</div>
        </Field>
        <Field label={type === 'tds' ? 'Payroll inputs that are taxable (blank = bonus, incentive, variable pay, other earnings, arrears, adjustments)' : 'Payroll inputs that also count towards the wage'} group>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{(meta.inputTypes || []).map((t: string) => <Check key={t} label={INPUT_LABEL[t] || t} checked={f.applicableInputs.includes(t)} onChange={() => toggle('applicableInputs', t)} />)}</div>
        </Field>
        {type !== 'tds' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Field label="Eligible when wage is at least" error={errors['eligibility.minWage']}><input className={inputCls} type="number" min={0} value={f.eligibility.minWage} onChange={(e) => sub('eligibility', 'minWage', e.target.value)} /></Field>
            <Field label="Eligible when wage is at most" error={errors['eligibility.maxWage']} hint="Monthly wage"><input className={inputCls} type="number" min={0} value={f.eligibility.maxWage} onChange={(e) => sub('eligibility', 'maxWage', e.target.value)} /></Field>
            <Field label="Exempt when wage is at most" error={errors['exemption.wageBelow']}><input className={inputCls} type="number" min={0} value={f.exemption.wageBelow} onChange={(e) => sub('exemption', 'wageBelow', e.target.value)} /></Field>
            <Field label="Exemption note"><input className={inputCls} value={f.exemption.note} onChange={(e) => sub('exemption', 'note', e.target.value)} /></Field>
          </div>)}
        {mode !== 'new' && <Field label="Reason" required error={errors.reason}><input className={inputCls} maxLength={300} value={f.reason} onChange={(e) => set('reason', e.target.value)} /></Field>}
        {errors.rule && !['pt', 'lwf', 'tds'].includes(type) && <p className="text-sm text-rose-600">{errors.rule}</p>}
        <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button className={btnPrimary} disabled={busy}>{mode === 'revise' ? 'Create new version' : 'Save'}</button></div>
      </form>
    </Modal>
  );
};

const HistoryModal: React.FC<{ rule: Row; onClose: () => void }> = ({ rule, onClose }) => {
  const { data, error } = useAsync<Row>(() => api(`/statutory/rules/${rule.id}/history`), [rule.id]);
  return (
    <Modal title="Rule history" size="lg" onClose={onClose}>
      {error ? <ErrorState error={error} /> : !data ? <Spinner /> : (
        <div className="space-y-3 max-h-[65vh] overflow-y-auto">{data.versions.map((v: Row) => (
          <div key={v.id} className={`${card} p-3`}>
            <p className="text-sm font-medium">Version {v.version} · {fmtDate(v.effectiveFrom)}{v.effectiveTo ? ` – ${fmtDate(v.effectiveTo)}` : ' onwards'} · <Pill on={v.status === 'active'} yes="Active" no="Inactive" /> {v.used && <span className="text-xs text-slate-500">· used by payroll</span>}</p>
            <ul className="text-xs text-slate-500 mt-1 space-y-0.5">{v.history.map((h: Row, i: number) => <li key={i}>{fmtDateTime(h.at)} · {h.byName} · {h.action}{h.reason ? ` — ${h.reason}` : ''}</li>)}</ul>
          </div>))}</div>)}
    </Modal>
  );
};

const summary = (r: Row): string => {
  if (r.ruleType === 'esi') return `Employee ${pct(r.employeeRate)} · Employer ${pct(r.employerRate)}${r.wageCeiling != null ? ` · ceiling ${money(r.wageCeiling)}` : ''}${r.eligibility?.maxWage != null ? ` · eligible up to ${money(r.eligibility.maxWage)}` : ''}`;
  if (r.ruleType === 'pt') return `${r.slabs.length} slab(s): ${r.slabs.map((s: Row) => `${money(s.from)}${s.to != null ? `–${money(s.to)}` : '+'} = ${money(s.amount)}`).join('; ')} · ${FREQ[r.frequency]}`;
  if (r.ruleType === 'lwf') return `Employee ${r.employeeRate != null ? pct(r.employeeRate) : money(r.employeeAmount)} · Employer ${r.employerRate != null ? pct(r.employerRate) : money(r.employerAmount)} · ${FREQ[r.frequency]}${r.deductionMonths?.length ? ` (${r.deductionMonths.map((m: number) => MONTHS[m - 1]).join(', ')})` : ''}`;
  return `${r.taxSlabs.length} slab(s) · standard deduction ${money(r.standardDeduction)} · rebate ${r.rebateLimit != null ? `up to ${money(r.rebateLimit)}` : '—'} · cess ${pct(r.cessRate)}${r.allowDeclarations ? ' · declarations allowed' : ''}`;
};

const RuleTab: React.FC<{ type: string }> = ({ type }) => {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync<Row>(() => api(`/statutory/rules${qs({ ruleType: type })}`), [type]);
  const meta = useAsync<Row>(() => api('/statutory/meta'), []);
  const [form, setForm] = useState<{ mode: 'new' | 'edit' | 'revise'; item?: Row } | null>(null), [hist, setHist] = useState<Row | null>(null), [flip, setFlip] = useState<Row | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex"><button className={`${btnPrimary} ml-auto`} onClick={() => setForm({ mode: 'new' })} disabled={!meta.data}><Plus className="w-4 h-4" />Add rule</button></div>
      <div className={`${card} overflow-hidden`}>
        {error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : !data?.items.length ? <EmptyState title="No rules configured" hint="Rates, limits and slabs are yours to configure; nothing is built in." /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <Th cols={[type === 'tds' ? 'Year / regime' : 'Scope', 'Rule', 'Effective', 'Version', 'Status', '']} />
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{data.items.map((r: Row) => (
              <tr key={r.id} className="align-top hover:bg-slate-50 dark:hover:bg-slate-800/40">
                <td className={td}>{type === 'tds' ? `${r.financialYear} / ${r.regimeName || r.regime}` : [r.state || 'All states', r.employeeCategory || 'all categories'].join(' / ')}</td>
                <td className={`${td} max-w-md`}><p className="font-medium">{r.name || '—'}</p><p className="text-xs text-slate-500">{summary(r)}</p></td>
                <td className={`${td} whitespace-nowrap text-slate-500`}>{fmtDate(r.effectiveFrom)}{r.effectiveTo ? ` – ${fmtDate(r.effectiveTo)}` : ' onwards'}</td>
                <td className={td}>v{r.version}{r.used && <span className="block text-xs text-slate-500">used by payroll</span>}</td>
                <td className={td}><Pill on={r.status === 'active'} yes="Active" no="Inactive" /></td>
                <td className={td}><RowActions>
                  {!r.used && <IconBtn label="Edit rule" onClick={() => setForm({ mode: 'edit', item: r })}><Pencil className="w-4 h-4" /></IconBtn>}
                  {r.status === 'active' && <IconBtn label="Revise from a date (new version)" onClick={() => setForm({ mode: 'revise', item: r })}><GitBranch className="w-4 h-4" /></IconBtn>}
                  <IconBtn label="History" onClick={() => setHist(r)}><History className="w-4 h-4" /></IconBtn>
                  <IconBtn label={r.status === 'active' ? 'Deactivate' : 'Activate'} danger={r.status === 'active'} onClick={() => setFlip(r)}><Power className="w-4 h-4" /></IconBtn></RowActions></td>
              </tr>))}</tbody>
          </table></div>)}
      </div>
      <p className="text-xs text-slate-500">A rule that payroll has used cannot be edited. Revise it from a date: the old version stays for historical payroll and the new one applies from its effective date. Overlapping active rules with the same applicability are refused.</p>
      {form && meta.data && <RuleForm type={type} mode={form.mode} item={form.item} meta={meta.data} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload(); }} />}
      {hist && <HistoryModal rule={hist} onClose={() => setHist(null)} />}
      {flip && <ReasonModal title={flip.status === 'active' ? 'Deactivate rule' : 'Activate rule'} label="Reason" confirm={flip.status === 'active' ? 'Deactivate' : 'Activate'} danger={flip.status === 'active'} onClose={() => setFlip(null)}
        onSubmit={async (reason) => { await api(`/statutory/rules/${flip.id}/status`, 'POST', { status: flip.status === 'active' ? 'inactive' : 'active', reason }); toast('Rule updated'); reload(); }} />}
    </div>
  );
};

export const StatutoryConfigPage: React.FC = () => {
  const [tab, setTab] = useState('PF');
  return (
    <div className="space-y-4">
      <PageHeader title="Statutory Configuration" subtitle="PF, ESI, Professional Tax, TDS and Labour Welfare Fund rules. Effective-dated and versioned; calculated payrolls pick the rule in force for their period." />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'PF' ? <div className="space-y-2"><p className="text-xs text-slate-500">PF is configured once, with the CTC components, and is used by both the salary structure and payroll. EPS is the part of the employer contribution that goes to the pension scheme.</p><PfList /></div> : <RuleTab key={tab} type={TYPE_OF[tab]} />}
    </div>
  );
};

// ---------------------------------------------------------------- Employee tax information
const fyNow = () => { const d = new Date(), y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String((y + 1) % 100).padStart(2, '0')}`; };
const PAN_STATUS: Record<string, string> = { '': 'Not stated', applied_for: 'Applied for', not_available: 'Not available' };

export const EmployeeTaxPage: React.FC = () => {
  const toast = useToast();
  const emps = useAsync<Row[]>(() => api('/employees/options'), []);
  const [emp, setEmp] = useState(''), [fy, setFy] = useState(fyNow());
  const { data, error, loading, reload } = useAsync<Row>(() => (emp ? api(`/statutory/employees/${emp}/tax${qs({ financialYear: fy })}`) : Promise.resolve(null as any)), [emp, fy]);
  const regimes = useAsync<Row>(() => api(`/statutory/regimes${qs({ financialYear: fy })}`), [fy]);
  const [f, setF] = useState<Row | null>(null), [info, setInfo] = useState<Row | null>(null), [busy, setBusy] = useState(false), [errors, setErrors] = useState<Record<string, string>>({}), [ask, setAsk] = useState<'save' | 'info' | 'adj' | ''>(''), [adj, setAdj] = useState<Row>({ kind: 'income', amount: '' });
  const d = data?.detail;
  const form: Row | null = data ? (f ?? { regime: d?.regime || '', panStatus: d?.panStatus || '', previousEmployment: { income: d?.previousEmployment.income ?? 0, tds: d?.previousEmployment.tds ?? 0, employer: d?.previousEmployment.employer || '' }, otherIncome: d?.otherIncome ?? 0, taxDeductedElsewhere: d?.taxDeductedElsewhere ?? 0, declarations: d?.declarations || [], documents: d?.documents || [], effectiveFrom: d?.effectiveFrom || '', effectiveTo: d?.effectiveTo || '' }) : null;
  const infoForm: Row | null = data ? (info ?? data.statutoryInfo) : null;
  const pick = (v: string) => { setEmp(v); setF(null); setInfo(null); setErrors({}); };
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setErrors({}); try { await fn(); toast(ok); setF(null); setInfo(null); reload(); } catch (x) { if (x instanceof ApiError && x.fields) setErrors(x.fields); toast(failMsg(x), 'error'); throw x; } finally { setBusy(false); } };
  const setP = (k: string, v: any) => setF({ ...form!, [k]: v });
  const setPrev = (k: string, v: any) => setF({ ...form!, previousEmployment: { ...form!.previousEmployment, [k]: v } });
  const err = (k: string) => errors[k];
  return (
    <div className="space-y-4">
      <PageHeader title="Employee Tax Information" subtitle="Tax regime, previous employment, declarations and statutory identifiers. PAN is stored encrypted and is never shown here." />
      <div className="flex flex-wrap gap-2 items-center">
        <select aria-label="Employee" className={`${inputCls} !w-auto min-w-64`} value={emp} onChange={(e) => pick(e.target.value)}><option value="">Choose an employee…</option>{emps.data?.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}</select>
        <input aria-label="Financial year" className={`${inputCls} !w-28`} value={fy} onChange={(e) => { setFy(e.target.value); setF(null); }} placeholder="2026-27" />
      </div>
      {!emp ? <EmptyState title="Choose an employee" /> : error ? <ErrorState error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : data && form && infoForm && (
        <div className="space-y-4">
          <div className={`${card} p-4 space-y-4`}>
            <Section title={`${data.employee.code} — ${data.employee.name} · ${fy}`}><KV rows={[['PAN', data.pan.onFile ? 'On file (encrypted)' : 'Not on file'], ['Regimes configured', data.regimes.length ? data.regimes.join(', ') : 'None for this year'], ['Last estimate', data.estimate ? `${data.estimate.payrollMonth}: tax ${money(data.estimate.estimatedAnnualTax)}, remaining ${money(data.estimate.remainingTax)}` : '—'], ['Current TDS', data.estimate ? money(data.estimate.current) : '—']]} /></Section>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="Tax regime" error={err('regime')}><select className={inputCls} value={form.regime} onChange={(e) => setP('regime', e.target.value)}><option value="">Not set</option>{(regimes.data?.regimes || []).map((r: Row) => <option key={r.regime} value={r.regime}>{r.name}</option>)}</select></Field>
              <Field label="PAN status" hint="When no PAN is on file"><select className={inputCls} value={form.panStatus} onChange={(e) => setP('panStatus', e.target.value)}>{Object.entries(PAN_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="Effective from" error={err('effectiveFrom')}><input className={inputCls} type="date" value={form.effectiveFrom} onChange={(e) => setP('effectiveFrom', e.target.value)} /></Field>
              <Field label="Effective to" error={err('effectiveTo')}><input className={inputCls} type="date" value={form.effectiveTo} onChange={(e) => setP('effectiveTo', e.target.value)} /></Field>
              <Field label="Previous employer" error={err('previousEmployment.employer')}><input className={inputCls} value={form.previousEmployment.employer} onChange={(e) => setPrev('employer', e.target.value)} /></Field>
              <Field label="Previous employment income" error={err('previousEmployment.income')}><input className={inputCls} type="number" min={0} value={form.previousEmployment.income} onChange={(e) => setPrev('income', e.target.value)} /></Field>
              <Field label="Previous TDS" error={err('previousEmployment.tds')}><input className={inputCls} type="number" min={0} value={form.previousEmployment.tds} onChange={(e) => setPrev('tds', e.target.value)} /></Field>
              <Field label="Other taxable income" error={err('otherIncome')}><input className={inputCls} type="number" min={0} value={form.otherIncome} onChange={(e) => setP('otherIncome', e.target.value)} /></Field>
              <Field label="Tax already deducted elsewhere" error={err('taxDeductedElsewhere')} hint="Before this system took over"><input className={inputCls} type="number" min={0} value={form.taxDeductedElsewhere} onChange={(e) => setP('taxDeductedElsewhere', e.target.value)} /></Field>
            </div>
            <Section title="Declarations">
              <div className="space-y-1.5">{form.declarations.map((x: Row, i: number) => (
                <div key={i} className="grid grid-cols-[1fr_2fr_1fr_1fr_auto] gap-2 items-center">
                  <input className={inputCls} placeholder="Section" aria-label="Section" value={x.section ?? ''} onChange={(e) => setP('declarations', form.declarations.map((y: Row, j: number) => (j === i ? { ...y, section: e.target.value } : y)))} />
                  <input className={inputCls} placeholder="Description" aria-label="Description" value={x.description ?? ''} onChange={(e) => setP('declarations', form.declarations.map((y: Row, j: number) => (j === i ? { ...y, description: e.target.value } : y)))} />
                  <input className={inputCls} type="number" min={0} placeholder="Amount" aria-label="Amount" value={x.amount ?? ''} onChange={(e) => setP('declarations', form.declarations.map((y: Row, j: number) => (j === i ? { ...y, amount: e.target.value } : y)))} />
                  <select className={inputCls} aria-label="Status" value={x.status || 'declared'} onChange={(e) => setP('declarations', form.declarations.map((y: Row, j: number) => (j === i ? { ...y, status: e.target.value } : y)))}><option value="declared">Declared</option><option value="accepted">Accepted</option><option value="rejected">Rejected</option></select>
                  <IconBtn label="Remove declaration" danger onClick={() => setP('declarations', form.declarations.filter((_: Row, j: number) => j !== i))}><Trash2 className="w-4 h-4" /></IconBtn></div>))}
                <button type="button" className={btnGhost} onClick={() => setP('declarations', [...form.declarations, { section: '', description: '', amount: '', status: 'declared' }])}><Plus className="w-4 h-4" />Add declaration</button>
                <p className="text-xs text-slate-500">Only accepted declarations reduce taxable income, and only where the employee's regime allows the section, up to its limit.</p></div>
            </Section>
            <Section title="Supporting documents">
              <div className="space-y-1.5">{form.documents.map((x: Row, i: number) => (
                <div key={i} className="grid grid-cols-[2fr_1fr_2fr_auto] gap-2 items-center">
                  <input className={inputCls} placeholder="Title" aria-label="Title" value={x.title ?? ''} onChange={(e) => setP('documents', form.documents.map((y: Row, j: number) => (j === i ? { ...y, title: e.target.value } : y)))} />
                  <input className={inputCls} placeholder="Type" aria-label="Type" value={x.docType ?? ''} onChange={(e) => setP('documents', form.documents.map((y: Row, j: number) => (j === i ? { ...y, docType: e.target.value } : y)))} />
                  <input className={inputCls} placeholder="Reference (e.g. document ID in Employee Documents)" aria-label="Reference" value={x.reference ?? ''} onChange={(e) => setP('documents', form.documents.map((y: Row, j: number) => (j === i ? { ...y, reference: e.target.value } : y)))} />
                  <IconBtn label="Remove document" danger onClick={() => setP('documents', form.documents.filter((_: Row, j: number) => j !== i))}><Trash2 className="w-4 h-4" /></IconBtn></div>))}
                <button type="button" className={btnGhost} onClick={() => setP('documents', [...form.documents, { title: '', docType: '', reference: '' }])}><Plus className="w-4 h-4" />Add document</button></div>
            </Section>
            <div className="flex flex-wrap gap-2 justify-end"><button className={btnGhost} onClick={() => setAsk('adj')}>Add tax adjustment…</button><button className={btnPrimary} disabled={busy} onClick={() => setAsk('save')}>Save tax information</button></div>
            {d?.adjustments?.length > 0 && <Section title="Tax-related adjustments"><ul className="text-sm space-y-0.5">{d.adjustments.map((a: Row) => <li key={a.id}>{a.kind === 'income' ? 'Taxable income' : 'Tax'} {a.amount > 0 ? '+' : ''}{money(a.amount)} — {a.reason} <span className="text-xs text-slate-500">({a.byName}, {fmtDateTime(a.at)})</span></li>)}</ul></Section>}
          </div>
          <div className={`${card} p-4 space-y-3`}>
            <Section title="Statutory identifiers and exemptions (PF, ESI, Professional Tax)">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Field label="UAN" error={err('uan')}><input className={inputCls} value={infoForm.uan} onChange={(e) => setInfo({ ...infoForm, uan: e.target.value })} /></Field>
                <Field label="PF number" error={err('pfNumber')}><input className={inputCls} value={infoForm.pfNumber} onChange={(e) => setInfo({ ...infoForm, pfNumber: e.target.value })} /></Field>
                <Field label="ESI number" error={err('esiNumber')}><input className={inputCls} value={infoForm.esiNumber} onChange={(e) => setInfo({ ...infoForm, esiNumber: e.target.value })} /></Field>
                <Field label="Note"><input className={inputCls} value={infoForm.note} onChange={(e) => setInfo({ ...infoForm, note: e.target.value })} /></Field>
              </div>
              <div className="flex flex-wrap gap-4 mt-2"><Check label="PF-exempt" checked={infoForm.pfExempt} onChange={(b) => setInfo({ ...infoForm, pfExempt: b })} /><Check label="ESI-exempt" checked={infoForm.esiExempt} onChange={(b) => setInfo({ ...infoForm, esiExempt: b })} /><Check label="Professional Tax-exempt" checked={infoForm.ptExempt} onChange={(b) => setInfo({ ...infoForm, ptExempt: b })} /></div>
              <div className="flex justify-end mt-2"><button className={btnPrimary} disabled={busy} onClick={() => setAsk('info')}>Save identifiers</button></div>
            </Section>
          </div>
        </div>)}
      {ask === 'save' && <ReasonModal title="Save tax information" label="Reason for the change" confirm="Save" required={!!d} onClose={() => setAsk('')} onSubmit={(reason) => run(() => api(`/statutory/employees/${emp}/tax`, 'PUT', { ...form, financialYear: fy, reason }), 'Tax information saved')} />}
      {ask === 'info' && <ReasonModal title="Save statutory identifiers" label="Reason (needed when an exemption changes)" confirm="Save" required={false} onClose={() => setAsk('')} onSubmit={(reason) => run(() => api(`/statutory/employees/${emp}/statutory-info`, 'PUT', { ...infoForm, reason }), 'Identifiers saved')} />}
      {ask === 'adj' && (
        <Modal title="Tax-related adjustment" size="sm" onClose={() => setAsk('')}>
          <div className="space-y-3">
            <Field label="Adjusts"><select className={inputCls} value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value })}><option value="income">Taxable income</option><option value="tax">Estimated annual tax</option></select></Field>
            <Field label="Amount (negative reduces)" error={err('amount')}><input className={inputCls} type="number" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} /></Field>
            <Field label="Reason" required error={err('reason')}><input className={inputCls} maxLength={300} value={adj.reason || ''} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Field>
            <div className="flex justify-end gap-2"><button className={btnGhost} onClick={() => setAsk('')}>Cancel</button><button className={btnPrimary} disabled={busy} onClick={() => run(() => api(`/statutory/employees/${emp}/tax/adjustments`, 'POST', { ...adj, financialYear: fy }), 'Adjustment added').then(() => setAsk('')).catch(() => undefined)}>Add</button></div>
          </div>
        </Modal>)}
    </div>
  );
};
