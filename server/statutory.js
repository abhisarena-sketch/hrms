// Statutory engine (Payroll Phase 2): PF, ESI, Professional Tax, Labour Welfare Fund, TDS and the minimum-wage record for one employee and one period.
// No rate, ceiling, slab or tax table lives here. Everything comes from the organization's configuration:
//   - PF: the PF configuration of the CTC module (PfConfig), through the same contribution rule the structure engine uses (ctc.pfAmounts).
//   - ESI, Professional Tax, Labour Welfare Fund, TDS: effective-dated statutory rules (StatutoryRule).
//   - Minimum wage: the structure engine's wage-rule check (ctc.checkWage), recorded here, not re-implemented.
// All functions are pure: they read the environment prepared by payroll.js and return the numbers, the rules applied and the exceptions raised.
const C = require('./ctc');

const r2 = C.r2;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const lc = (s) => String(s ?? '').trim().toLowerCase();
const sum = (xs) => xs.reduce((t, x) => t + x, 0);
const TDS_INPUTS = ['bonus', 'incentive', 'variable_pay', 'other_earning', 'arrears', 'manual_adjustment']; // taxable payroll inputs unless the rule lists its own
const SCHEMES = ['pf', 'esi', 'pt', 'tds', 'lwf'];

const inEffect = C.inEffect;
const pick = (rules, type, ctx) => C.best(rules.filter((r) => r.ruleType === type && inEffect(r, ctx.asOf)), [['state', 'state'], ['employeeCategory', 'employeeCategory']], ctx);
const configured = (rules, type) => rules.some((r) => r.ruleType === type && r.status === 'active');
// The values a rule applied with, frozen into the payroll record so later changes to the rule never alter it.
const frozen = (type, r) => {
  const o = { ...r }; for (const k of ['_id', '__v', 'history', 'createdAt', 'updatedAt', 'createdBy', 'createdByName', 'updatedByName', 'organizationId', 'rootId', 'supersedes']) delete o[k];
  return { type, id: r._id, version: r.version || 1, name: r.name || type.toUpperCase(), state: r.state || '', effectiveFrom: r.effectiveFrom && ymd(r.effectiveFrom), effectiveTo: r.effectiveTo ? ymd(r.effectiveTo) : null, params: JSON.parse(JSON.stringify(o)) };
};

// Phase 3: payroll inputs and arrears paid against a component (bonus, incentive, variable pay, arrears) follow that component into the statutory wages; loss of pay does not reduce them.
const extraOf = (c) => (c.extraEarning || 0) + (c.arrear || 0);
// Wage of the chosen components for this payroll: after loss of pay, plus the chosen payroll input types. `full` is the monthly rate before proration and loss of pay.
const wageOf = (rec, lopRatio, money, codes, inputTypes) => {
  const earn = rec.components.filter((c) => c.type === 'earning');
  const sel = codes?.length ? rec.components.filter((c) => codes.includes(c.code)) : earn;
  const payable = sum(sel.map((c) => c.payable * (1 - lopRatio) + extraOf(c))), full = sum(sel.map((c) => c.fullMonthly));
  const inputs = sum((inputTypes || []).map((t) => money[t] || 0));
  return { payable: r2(payable + inputs), full: r2(full), components: sel.map((c) => c.code) };
};

// ---------------------------------------------------------------------------------------------
// Rule sanity (also used when a rule is saved): returns a list of problems; empty = usable.
// ---------------------------------------------------------------------------------------------
const rangeProblems = (list, label, valueKey, touching = false) => { // touching: the next range may start exactly where the last one ends (tax slabs)
  const out = [];
  const xs = (list || []).map((s) => ({ ...s, from: Number(s.from ?? 0), to: s.to == null || s.to === '' ? null : Number(s.to) }));
  xs.forEach((s, i) => {
    if (!Number.isFinite(s.from) || s.from < 0) out.push(`${label} ${i + 1}: 'from' must be 0 or more`);
    if (s.to !== null && (!Number.isFinite(s.to) || s.to < s.from)) out.push(`${label} ${i + 1}: 'to' must not be below 'from'`);
    const v = Number(s[valueKey]);
    if (!Number.isFinite(v) || v < 0) out.push(`${label} ${i + 1}: ${valueKey} must be 0 or more`);
  });
  const sorted = [...xs].sort((a, b) => a.from - b.from);
  sorted.forEach((s, i) => { if (i && (sorted[i - 1].to === null || (touching ? s.from < sorted[i - 1].to : s.from <= sorted[i - 1].to))) out.push(`${label}s overlap around ${s.from}`); });
  if (!xs.length) out.push(`At least one ${label.toLowerCase()} is required`);
  return out;
};
const ruleProblems = (r) => {
  const out = [];
  const pct = (v, k) => { if (v != null && !(Number.isFinite(Number(v)) && v >= 0 && v <= 100)) out.push(`${k} must be a percentage from 0 to 100`); };
  const amt = (v, k) => { if (v != null && !(Number.isFinite(Number(v)) && v >= 0)) out.push(`${k} must be 0 or more`); };
  if (r.effectiveTo && r.effectiveFrom && new Date(r.effectiveTo) < new Date(r.effectiveFrom)) out.push('Effective To is before Effective From');
  const months = r.deductionMonths || [];
  if (months.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) out.push('Deduction months must be 1 to 12');
  if (r.frequency && r.frequency !== 'monthly' && !months.length) out.push('Choose the month(s) in which a non-monthly amount is deducted');
  if (r.ruleType === 'esi') {
    if (r.employeeRate == null || r.employerRate == null) out.push('Employee and employer contribution rates are required');
    pct(r.employeeRate, 'Employee rate'); pct(r.employerRate, 'Employer rate'); amt(r.wageCeiling, 'Wage ceiling'); amt(r.maxContribution, 'Maximum contribution');
  } else if (r.ruleType === 'pt') {
    out.push(...rangeProblems(r.slabs, 'Slab', 'amount'));
    for (const s of r.slabs || []) for (const o of s.monthOverrides || []) if (!(o.month >= 1 && o.month <= 12) || !(Number(o.amount) >= 0)) out.push('A month override needs a month (1-12) and an amount of 0 or more');
  } else if (r.ruleType === 'lwf') {
    const rated = r.employeeRate != null || r.employerRate != null, fixed = r.employeeAmount != null || r.employerAmount != null;
    if (!rated && !fixed) out.push('Enter fixed amounts or rates for the employee and employer');
    pct(r.employeeRate, 'Employee rate'); pct(r.employerRate, 'Employer rate'); amt(r.employeeAmount, 'Employee amount'); amt(r.employerAmount, 'Employer amount'); amt(r.maxContribution, 'Maximum contribution');
  } else if (r.ruleType === 'tds') {
    if (!r.financialYear) out.push('Financial year is required');
    if (!r.regime) out.push('Tax regime is required');
    out.push(...rangeProblems(r.taxSlabs, 'Tax slab', 'rate', true));
    for (const s of r.taxSlabs || []) if (Number(s.rate) > 100) out.push('A tax slab rate cannot exceed 100');
    if ((r.surcharge || []).length) out.push(...rangeProblems(r.surcharge, 'Surcharge slab', 'rate', true));
    amt(r.standardDeduction, 'Standard deduction'); amt(r.rebateLimit, 'Rebate income limit'); amt(r.rebateAmount, 'Maximum rebate'); pct(r.cessRate, 'Cess rate');
  }
  const e = r.eligibility || {};
  if (e.minWage != null && e.maxWage != null && e.minWage > e.maxWage) out.push('Eligibility: minimum wage is above the maximum wage');
  return out;
};

// ---------------------------------------------------------------------------------------------
// PF (PfConfig of the CTC module)
// ---------------------------------------------------------------------------------------------
const calcPf = (x) => {
  const { env, rec, lopRatio, ctx, info } = x;
  const active = env.pfConfigs.filter((p) => p.status === 'active');
  if (!active.length) return { applicable: false, inUse: false };
  const cfg = C.pickPf(active, ctx);
  if (!cfg) return { applicable: false, inUse: true, missing: `No PF configuration applies to ${ctx.state || 'this state'}${ctx.employeeCategory ? ` / ${ctx.employeeCategory}` : ''} on ${ymd(ctx.asOf)}` };
  const rule = frozen('pf', cfg);
  if (info.pfExempt) return { applicable: false, inUse: true, exempt: true, reason: 'Employee is marked PF-exempt', rule };
  const w = wageOf(rec, lopRatio, x.money, cfg.applicableComponents, []);
  const a = C.pfAmounts(cfg, w.payable);
  const out = { applicable: true, inUse: true, rule, statutoryWage: w.payable, pfWage: r2(a.pfWage), wageCeiling: cfg.wageCeiling ?? null, employeeRate: cfg.employeeRate, employerRate: cfg.employerRate, maxContribution: cfg.maxContribution ?? null, epsWageCeiling: cfg.epsWageCeiling ?? null,
    employee: r2(a.employee), employer: r2(a.employer), eps: r2(a.eps), employerPf: r2(a.employer - a.eps), epsRate: cfg.epsRate ?? null, components: w.components,
    note: a.pfWage < a.wage ? `PF wage limited to the ceiling of ${cfg.wageCeiling}` : undefined };
  out.employerPf = r2(out.employer - out.eps);
  // Employer-paid challan charges (A/c 2, 21, 22). Informational: they are not part of the payslip or employer-contribution totals.
  const edliWage = Math.min(w.payable, cfg.edliWageCeiling ?? cfg.epsWageCeiling ?? cfg.wageCeiling ?? Infinity);
  const chg = (rate, wage) => (rate ? r2((wage * rate) / 100) : 0);
  out.edliWage = r2(edliWage); out.adminCharge = chg(cfg.adminChargeRate, a.pfWage); out.edli = chg(cfg.edliRate, edliWage); out.edliAdminCharge = chg(cfg.edliAdminRate, edliWage);
  out.adminChargeMin = cfg.adminChargeMin ?? null; out.edliWageCeiling = cfg.edliWageCeiling ?? null;
  return out;
};

// ---------------------------------------------------------------------------------------------
// ESI, Professional Tax, Labour Welfare Fund (StatutoryRule)
// ---------------------------------------------------------------------------------------------
const eligibleBy = (rule, wageFull, gender) => {
  const e = rule.eligibility || {};
  if (e.maxWage != null && wageFull > e.maxWage) return `Monthly wage ${wageFull} is above the eligibility limit of ${e.maxWage}`;
  if (e.minWage != null && wageFull < e.minWage) return `Monthly wage ${wageFull} is below the eligibility minimum of ${e.minWage}`;
  if (e.genders?.length && !e.genders.map(lc).includes(lc(gender))) return 'Employee category (gender) is not covered by this rule';
  return '';
};
const exemptBy = (rule, wage, gender) => {
  const x = rule.exemption || {};
  if (x.wageBelow != null && wage <= x.wageBelow) return `Wage ${wage} is within the exempt limit of ${x.wageBelow}${x.note ? ` (${x.note})` : ''}`;
  if (x.genders?.length && x.genders.map(lc).includes(lc(gender))) return `Exempt: ${x.note || 'employee category'}`;
  return '';
};
const rounded = (v, rule) => r2(C.roundTo(v, rule.roundingRule || 'nearest', rule.decimalPrecision ?? 0));
const inMonth = (rule, monthNo) => (!rule.frequency || rule.frequency === 'monthly' ? true : (rule.deductionMonths || []).includes(monthNo));

const calcContribution = (type, x) => {
  const { env, rec, lopRatio, ctx, info, e } = x;
  if (!configured(env.rules, type)) return { applicable: false, inUse: false };
  const rule = pick(env.rules, type, ctx);
  if (!rule) return { applicable: false, inUse: true, reason: `No ${type.toUpperCase()} rule applies to ${ctx.state || 'this state'}${ctx.employeeCategory ? ` / ${ctx.employeeCategory}` : ''} on ${ymd(ctx.asOf)}` }; // ESI and LWF are scoped by state or category: not covered is not an error
  const frozenRule = frozen(type, rule);
  const problems = ruleProblems(rule);
  if (problems.length) return { applicable: false, inUse: true, invalid: problems.join('; '), rule: frozenRule };
  const w = wageOf(rec, lopRatio, x.money, rule.applicableComponents, rule.applicableInputs || []);
  const base = { inUse: true, rule: frozenRule, statutoryWage: w.payable, components: w.components };
  if (type === 'esi' ? info.esiExempt : type === 'pt' ? info.ptExempt : false) return { ...base, applicable: false, exempt: true, reason: `Employee is marked ${type.toUpperCase()}-exempt` };
  const notElig = eligibleBy(rule, w.full, e.gender);
  if (notElig) return { ...base, applicable: false, eligible: false, reason: notElig, employee: 0, employer: 0 };
  const ex = exemptBy(rule, w.payable, e.gender);
  if (ex) return { ...base, applicable: false, exempt: true, reason: ex, employee: 0, employer: 0 };
  if (!inMonth(rule, x.monthNo)) return { ...base, applicable: true, deducted: false, reason: `Not a deduction month (${rule.frequency.replace('_', '-')}: months ${rule.deductionMonths.join(', ')})`, employee: 0, employer: 0 };
  const wage = rule.wageCeiling != null ? Math.min(w.payable, rule.wageCeiling) : w.payable;
  const cap = (v) => (rule.maxContribution != null ? Math.min(v, rule.maxContribution) : v);
  const side = (rate, amount) => (rate != null ? rounded(cap((wage * rate) / 100), rule) : amount != null ? rounded(amount, rule) : 0);
  return { ...base, applicable: true, deducted: true, wage: r2(wage), wageCeiling: rule.wageCeiling ?? null, employeeRate: rule.employeeRate ?? null, employerRate: rule.employerRate ?? null,
    employee: side(rule.employeeRate, rule.employeeAmount), employer: side(rule.employerRate, rule.employerAmount) };
};

const calcPt = (x) => {
  const { env, rec, lopRatio, ctx, info, e } = x;
  if (!configured(env.rules, 'pt')) return { applicable: false, inUse: false };
  if (!ctx.state) return { applicable: false, inUse: true, noState: true };
  const rule = pick(env.rules, 'pt', ctx);
  if (!rule) return { applicable: false, inUse: true, missing: `No Professional Tax rule applies to ${ctx.state} on ${ymd(ctx.asOf)}` };
  const frozenRule = frozen('pt', rule), problems = ruleProblems(rule);
  if (problems.length) return { applicable: false, inUse: true, invalid: problems.join('; '), rule: frozenRule };
  const w = wageOf(rec, lopRatio, x.money, rule.applicableComponents, rule.applicableInputs || []);
  const base = { inUse: true, rule: frozenRule, statutoryWage: w.payable, components: w.components, frequency: rule.frequency || 'monthly', amount: 0 };
  if (info.ptExempt) return { ...base, applicable: false, exempt: true, reason: 'Employee is marked Professional Tax-exempt' };
  const notElig = eligibleBy(rule, w.full, e.gender);
  if (notElig) return { ...base, applicable: false, eligible: false, reason: notElig };
  const ex = exemptBy(rule, w.payable, e.gender);
  if (ex) return { ...base, applicable: false, exempt: true, reason: ex };
  const slabs = [...rule.slabs].map((s) => ({ ...s, from: Number(s.from ?? 0), to: s.to == null ? null : Number(s.to) })).sort((a, b) => a.from - b.from);
  const slab = slabs.filter((s) => w.payable >= s.from).pop();
  if (!slab || (slab.to !== null && w.payable > slab.to)) return { ...base, applicable: false, invalid: `Wage ${w.payable} is not covered by any slab of the ${ctx.state} rule` };
  const over = (slab.monthOverrides || []).find((o) => o.month === x.monthNo);
  const slabInfo = { from: slab.from, to: slab.to, amount: over ? over.amount : slab.amount, ...(over && { monthOverride: over.month }) };
  if (!inMonth(rule, x.monthNo)) return { ...base, applicable: true, deducted: false, slab: slabInfo, reason: `Not a deduction month (${rule.frequency.replace('_', '-')}: months ${rule.deductionMonths.join(', ')})` };
  return { ...base, applicable: true, deducted: true, slab: slabInfo, amount: rounded(slabInfo.amount, rule) };
};

// ---------------------------------------------------------------------------------------------
// TDS: annual projection spread over the remaining payroll periods
// ---------------------------------------------------------------------------------------------
const slabTax = (slabs, income) => sum([...slabs].map((s) => ({ ...s, from: Number(s.from ?? 0), to: s.to == null ? Infinity : Number(s.to) })).sort((a, b) => a.from - b.from).map((s) => (income > s.from ? (Math.min(income, s.to) - s.from) * (Number(s.rate) / 100) : 0)));
const surchargeRate = (slabs, income) => { const m = [...(slabs || [])].map((s) => ({ ...s, from: Number(s.from ?? 0), to: s.to == null ? Infinity : Number(s.to) })).filter((s) => income > s.from && income <= s.to)[0]; return m ? Number(m.rate) : 0; };

// Number of payroll periods left in the financial year, this one included; an employee who is leaving has fewer.
const remainingPeriods = (payrollMonth, fyStartMonth, exitYmd) => {
  const m = +payrollMonth.slice(5, 7), left = 12 - ((m - fyStartMonth + 12) % 12);
  if (!exitYmd) return left;
  const ex = (+exitYmd.slice(0, 4)) * 12 + +exitYmd.slice(5, 7), cur = +payrollMonth.slice(0, 4) * 12 + m;
  return Math.max(1, Math.min(left, ex - cur + 1));
};

// Annual tax on an annual income under one frozen/configured rule: standard deduction, accepted declarations (only where the regime allows, only up to the
// section limit), slabs, rebate, surcharge, cess and tax adjustments. Used for the monthly projection above and for the year-end reconciliation, so there is one formula.
const annualTaxOf = (rule, detail, annualIncome) => {
  const taxAdj = sum((detail.adjustments || []).filter((a) => a.kind === 'tax').map((a) => a.amount || 0));
  // declarations reduce taxable income only where the regime allows them, only once accepted, and only up to the section limit
  const accepted = (detail.declarations || []).filter((d) => d.status === 'accepted');
  const bySection = new Map(); for (const d of accepted) bySection.set(d.section, (bySection.get(d.section) || 0) + (d.amount || 0));
  const sections = []; let declared = 0;
  if (rule.allowDeclarations) for (const [code, amount] of bySection) {
    const sec = (rule.deductionSections || []).find((s) => s.code === code);
    if (!sec) { sections.push({ code, declared: amount, allowed: 0, note: 'Not an allowed section for this regime' }); continue; }
    const allowed = sec.limit != null ? Math.min(amount, sec.limit) : amount;
    declared += allowed; sections.push({ code, name: sec.name, declared: r2(amount), allowed: r2(allowed), limit: sec.limit ?? null });
  }
  const std = rule.standardDeduction || 0;
  const taxable = Math.max(0, r2(annualIncome - std - declared));
  let tax = slabTax(rule.taxSlabs, taxable);
  let rebate = 0;
  if (rule.rebateLimit != null && taxable <= rule.rebateLimit) { rebate = Math.min(tax, rule.rebateAmount ?? tax); tax -= rebate; }
  const surchargeAmt = (tax * surchargeRate(rule.surcharge, taxable)) / 100;
  const cess = ((tax + surchargeAmt) * (rule.cessRate || 0)) / 100;
  const annualTax = r2(tax + surchargeAmt + cess + taxAdj);
  return { standardDeduction: std, declarations: r2(declared), declarationSections: sections, annualTaxableIncome: taxable, rebate: r2(rebate), surcharge: r2(surchargeAmt), cess: r2(cess), taxAdjustments: r2(taxAdj), annualTax };
};

const calcTds = (x) => {
  const { env, rec, lopRatio, ctx, e, period, detail, prior, exit } = x;
  const fy = period.financialYear;
  const active = env.rules.filter((r) => r.ruleType === 'tds' && r.status === 'active');
  if (!active.length) return { applicable: false, inUse: false };
  const hasPan = !!e.panEnc;
  const base = { inUse: true, financialYear: fy, panOnFile: hasPan, panStatus: hasPan ? 'on_file' : detail?.panStatus || 'missing' };
  if (!detail?.regime) return { ...base, applicable: false, noRegime: true, reason: 'No tax regime is set for this employee and financial year' };
  if (detail.effectiveFrom && ymd(detail.effectiveFrom) > ymd(period.endDate) || detail.effectiveTo && ymd(detail.effectiveTo) < ymd(period.startDate)) return { ...base, regime: detail.regime, applicable: false, noRegime: true, reason: 'The employee tax information is not effective in this period' };
  const rule = active.find((r) => r.financialYear === fy && lc(r.regime) === lc(detail.regime) && inEffect(r, ctx.asOf));
  if (!rule) return { ...base, regime: detail.regime, applicable: false, invalidConfig: `Tax regime '${detail.regime}' is not configured (or not effective) for ${fy}` };
  const problems = ruleProblems(rule);
  if (problems.length) return { ...base, regime: detail.regime, applicable: false, invalidRule: problems.join('; '), rule: frozen('tds', rule) };

  const taxableComps = rule.applicableComponents?.length ? rec.components.filter((c) => rule.applicableComponents.includes(c.code)) : rec.components.filter((c) => c.type === 'earning');
  const inputs = (rule.applicableInputs?.length ? rule.applicableInputs : TDS_INPUTS);
  const periodIncome = r2(sum(taxableComps.map((c) => c.payable * (1 - lopRatio) + extraOf(c))) + sum(inputs.map((t) => x.money[t] || 0)));
  const monthlyRegular = sum(taxableComps.map((c) => c.fullMonthly));
  const periodsLeft = remainingPeriods(period.payrollMonth, env.fyStartMonth, exit);
  const earnedBefore = r2(sum(prior.map((p) => p.taxable || 0))), deductedBefore = r2(sum(prior.map((p) => p.tds || 0)));
  const projected = r2(monthlyRegular * (periodsLeft - 1));
  const prev = detail.previousEmployment || {};
  const incomeAdj = sum((detail.adjustments || []).filter((a) => a.kind === 'income').map((a) => a.amount || 0));
  const annualIncome = r2(earnedBefore + periodIncome + projected + (prev.income || 0) + (detail.otherIncome || 0) + incomeAdj);

  const T = annualTaxOf(rule, detail, annualIncome), annualTax = T.annualTax;
  const already = r2(deductedBefore + (prev.tds || 0) + (detail.taxDeductedElsewhere || 0));
  const remaining = Math.max(0, r2(annualTax - already));
  const current = Number.isFinite(remaining) ? r2(remaining / periodsLeft) : NaN;
  return { ...base, applicable: true, regime: rule.regime, regimeName: rule.regimeName || rule.regime, rule: frozen('tds', rule),
    taxableIncome: periodIncome, annualEstimatedIncome: annualIncome, standardDeduction: T.standardDeduction, declarations: T.declarations, declarationSections: T.declarationSections, annualTaxableIncome: T.annualTaxableIncome,
    incomeBreakdown: { earnedInEarlierPeriods: earnedBefore, thisPeriod: periodIncome, projectedRemaining: projected, previousEmployer: prev.income || 0, otherIncome: detail.otherIncome || 0, incomeAdjustments: r2(incomeAdj) },
    estimatedAnnualTax: annualTax, rebate: T.rebate, cess: T.cess, surcharge: T.surcharge, taxAdjustments: T.taxAdjustments,
    taxAlreadyDeducted: already, previousEmployerTds: prev.tds || 0, deductedInEarlierPeriods: deductedBefore, remainingTax: remaining, remainingPeriods: periodsLeft, current,
    calculation: `Remaining tax ${remaining} / ${periodsLeft} remaining payroll period(s) = ${Number.isFinite(current) ? current : '—'}` };
};

// ---------------------------------------------------------------------------------------------
// One employee: all schemes, totals, exceptions
// ---------------------------------------------------------------------------------------------
// x: { env, e, rec, lopRatio, money, adjustments, mw, segs, period, exit, ctx }
const calcEmployee = (x) => {
  const { e, rec, period, adjustments = [] } = x;
  const exc = [], raise = (code, message, severity = 'error') => exc.push({ code, severity, message });
  const info = e.statutoryInfo || {};
  x.info = info;
  x.monthNo = +period.payrollMonth.slice(5, 7);
  const order = [];
  const st = { order, rules: [], adjustments: [], state: x.ctx.state };

  // wages first (the statutory wage depends only on earnings and loss of pay), then each scheme in dependency order: PF, ESI, PT, LWF, then TDS (needs taxable income)
  order.push('Earnings after loss of pay', 'Statutory wage');
  st.pf = calcPf(x); order.push('PF');
  st.esi = calcContribution('esi', x); order.push('ESI');
  st.pt = calcPt(x); order.push('Professional Tax');
  st.lwf = calcContribution('lwf', x); order.push('Labour Welfare Fund');
  x.detail = x.taxDetail; x.prior = x.prior || [];
  try { st.tds = calcTds(x); } catch (err) { st.tds = { applicable: false, inUse: true, error: err.message }; }
  order.push('Taxable income', 'TDS');

  const label = { pf: 'PF', esi: 'ESI', pt: 'Professional Tax', lwf: 'Labour Welfare Fund' };
  for (const k of ['pf', 'esi', 'pt', 'lwf']) {
    const s = st[k];
    if (s.rule) st.rules.push(s.rule);
    if (s.missing) raise('missing_statutory_rule', s.missing, k === 'pf' ? 'error' : 'warning');
    if (s.invalid) raise('invalid_statutory_rule', `${label[k]}: ${s.invalid}`);
  }
  if (st.pt.noState) raise('missing_statutory_info', 'Employee state is missing; Professional Tax cannot be determined');
  if (!x.ctx.state && configured(x.env.rules, 'lwf')) raise('missing_statutory_info', 'Employee state is missing; Labour Welfare Fund cannot be determined', 'warning');
  if (x.env.cfg.requireStatutoryInfo && st.pf.applicable && !info.uan) raise('missing_pf_info', 'UAN is missing for an employee who is covered by PF');
  if (x.env.cfg.requireStatutoryInfo && st.esi.applicable && !info.esiNumber) raise('missing_esi_info', 'ESI number is missing for an employee who is covered by ESI');

  const t = st.tds;
  if (t.rule) st.rules.push(t.rule);
  if (t.inUse) {
    if (t.noRegime) raise('missing_tax_regime', t.reason);
    if (t.invalidConfig) raise('invalid_tax_config', t.invalidConfig);
    if (t.invalidRule) raise('invalid_statutory_rule', `TDS: ${t.invalidRule}`);
    if (t.error) raise('tax_calculation_error', `Tax could not be calculated: ${t.error}`);
    else if (t.applicable && !Number.isFinite(t.current)) raise('tax_calculation_error', 'Tax calculation produced an invalid number');
    if (!t.panOnFile) raise('missing_pan', t.panStatus === 'applied_for' ? 'PAN is not on file (applied for); tax is deducted without it' : 'PAN is missing; it is required for TDS', t.panStatus === 'applied_for' ? 'warning' : 'error');
  }

  // statutory adjustments entered by the Super Admin: signed, per scheme, with a reason
  const adj = { pf: 0, esi: 0, pt: 0, tds: 0, lwf: 0 };
  for (const a of adjustments) { adj[a.target] += a.amount; st.adjustments.push({ target: a.target, amount: a.amount, reason: a.reason, by: a.by, at: a.at }); }

  const amt = (v) => (Number.isFinite(v) ? v : 0);
  const emp = { pf: amt(st.pf.employee), esi: amt(st.esi.employee), pt: amt(st.pt.amount), tds: amt(st.tds.current), lwf: amt(st.lwf.employee) };
  for (const k of SCHEMES) emp[k] = Math.max(0, r2(emp[k] + adj[k]));
  const er = { pf: amt(st.pf.employer), employerPf: amt(st.pf.employerPf), eps: amt(st.pf.eps), esi: amt(st.esi.employer), lwf: amt(st.lwf.employer) };
  st.employee = { ...emp, adjustments: r2(sum(Object.values(adj))), total: r2(sum(Object.values(emp))) };
  st.employer = { ...er, total: r2(er.pf + er.esi + er.lwf) };
  // a contribution that is negative, not a number, or larger than the wage it is taken from cannot be right
  const bad = [];
  for (const [k, v] of [['PF', st.pf.employee], ['PF (employer)', st.pf.employer], ['ESI', st.esi.employee], ['ESI (employer)', st.esi.employer], ['Professional Tax', st.pt.amount], ['LWF', st.lwf.employee]]) if (v !== undefined && (!Number.isFinite(v) || v < 0)) bad.push(k);
  if (st.pf.applicable && st.pf.employee > st.pf.statutoryWage + 0.005) bad.push('PF exceeds the PF wage');
  if (st.esi.applicable && st.esi.employee > st.esi.statutoryWage + 0.005) bad.push('ESI exceeds the ESI wage');
  if (bad.length) raise('invalid_contribution', `Invalid contribution: ${bad.join(', ')}`);

  // minimum wage: the structure engine's check, recorded for this payroll
  const mw = x.mw;
  if (mw) {
    st.minimumWage = { status: mw.status, applicableMinimumWage: mw.applicableMinimumWage ?? null, calculatedWage: mw.calculatedWage ?? null, difference: mw.difference ?? null, wagePeriod: mw.wagePeriod || null, enforcement: mw.enforcement || null,
      rule: mw.rule ? { id: mw.rule.id, state: mw.rule.state, zone: mw.rule.zone, effectiveFrom: mw.rule.effectiveFrom && ymd(mw.rule.effectiveFrom) } : null, checks: mw.checks || [],
      action: mw.blocked ? 'Blocked: payroll cannot be finalized until resolved' : mw.adjustment ? `Auto-adjusted: ${mw.adjustment.component} +${mw.adjustment.amount}` : mw.status === 'Warning' ? 'Warning only' : mw.status === 'Compliant' ? 'None' : 'None' };
    if (mw.status === 'No Rule Found' && x.env.wageRules.length) raise('minimum_wage', `No minimum wage rule applies (${x.ctx.state || 'state missing'})`, 'warning');
  }

  // wages: how gross, statutory wage and taxable income differ
  const gross = rec.grossEarnings, lop = rec.lop?.amount || 0;
  st.wages = { gross, lop, earnedGross: r2(gross - lop), statutoryWage: st.pf.statutoryWage ?? st.esi.statutoryWage ?? st.pt.statutoryWage ?? st.lwf.statutoryWage ?? 0,
    pf: st.pf.statutoryWage ?? null, pfCapped: st.pf.pfWage ?? null, esi: st.esi.statutoryWage ?? null, pt: st.pt.statutoryWage ?? null, lwf: st.lwf.statutoryWage ?? null, taxable: t.applicable ? t.taxableIncome : 0 };
  st.summary = { statutoryWage: st.wages.statutoryWage, taxableIncome: st.wages.taxable, employeeTotal: st.employee.total, employerTotal: st.employer.total, pf: emp.pf, esi: emp.esi, pt: emp.pt, tds: emp.tds, lwf: emp.lwf, employerPf: er.pf, esiEmployer: er.esi, lwfEmployer: er.lwf, eps: er.eps };
  return { st, exc };
};

module.exports = { annualTaxOf, calcEmployee, calcPf, calcContribution, calcPt, calcTds, ruleProblems, rangeProblems, pick, configured, frozen, remainingPeriods, slabTax, inEffect, SCHEMES, TDS_INPUTS };
