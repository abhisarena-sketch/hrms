// Compensation (CTC foundation): CTC components and formulas, PF configuration, minimum-wage rules, and the calculation service.
// All values, rates and formulas are configuration owned by HR/Admin. Every route is tenant-scoped, permission-checked on the server, and audited.
const router = require('express').Router();
const { CtcAssignment, Employee, FORMER, CtcComponent, PfConfig, WageRule, CTC_TYPES, CTC_CALC, CTC_FREQ, CTC_CATEGORIES, WAGE_PERIODS, WAGE_ENFORCEMENT } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging, PERMISSIONS } = require('../lib');
const C = require('../ctc');
const PC = require('../payrollConfig'); // Phase 9: payroll cut-offs apply to late attendance, leave and salary changes

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));

const str = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const blank = (v) => v === undefined || v === null || v === '';
const num = (v) => (blank(v) ? undefined : Number(v));
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const day = (v) => { const d = new Date(String(v ?? '') + 'T00:00:00.000Z'); return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) && !isNaN(d) ? d : undefined; };
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const codes = (v) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => str(x, 30).toUpperCase()).filter(Boolean))];
const who = (req) => ({ name: req.user.name });

const compView = (c) => ({
  id: c._id, name: c.name, code: c.code, description: c.description, type: c.type, category: c.category || '', calculationType: c.calculationType,
  amount: c.amount, percentage: c.percentage, percentOf: c.percentOf, formula: c.formula, statutory: c.statutory?.kind ? { kind: c.statutory.kind, side: c.statutory.side } : undefined,
  frequency: c.frequency, annualPeriods: c.annualPeriods, includeInCtc: c.includeInCtc, basicWage: c.basicWage,
  effectiveFrom: ymd(c.effectiveFrom), effectiveTo: ymd(c.effectiveTo), status: c.status, displayOrder: c.displayOrder,
  roundingRule: c.roundingRule, decimalPrecision: c.decimalPrecision, minValue: c.minValue, maxValue: c.maxValue, minPercent: c.minPercent, maxPercent: c.maxPercent,
  createdByName: c.createdByName, updatedByName: c.updatedByName, createdAt: c.createdAt, updatedAt: c.updatedAt,
});
const pfView = (p) => ({ id: p._id, name: p.name, employeeRate: p.employeeRate, employerRate: p.employerRate, wageCeiling: p.wageCeiling, maxContribution: p.maxContribution, epsRate: p.epsRate, epsWageCeiling: p.epsWageCeiling, version: p.version || 1, applicableComponents: p.applicableComponents, employeeCategory: p.employeeCategory, state: p.state, effectiveFrom: ymd(p.effectiveFrom), effectiveTo: ymd(p.effectiveTo), status: p.status, updatedByName: p.updatedByName || p.createdByName, updatedAt: p.updatedAt });
const ruleView = (r) => ({ id: r._id, state: r.state, zone: r.zone, employmentCategory: r.employmentCategory, skillCategory: r.skillCategory, jobCategory: r.jobCategory, minimumWage: r.minimumWage, wagePeriod: r.wagePeriod, daysPerMonth: r.daysPerMonth, hoursPerDay: r.hoursPerDay, minimumBasic: r.minimumBasic, minimumGross: r.minimumGross, applicableComponents: r.applicableComponents, effectiveFrom: ymd(r.effectiveFrom), effectiveTo: ymd(r.effectiveTo), status: r.status, enforcement: r.enforcement, source: r.source, updatedByName: r.updatedByName || r.createdByName, updatedAt: r.updatedAt });

const detail = (code, fields) => [code && `Code: ${code}`, fields?.length && `Fields: ${fields.join(', ')}`].filter(Boolean).join('; ') || undefined;
const dupMsg = (e, field, msg) => (e.code === 11000 ? bad({ [field]: msg }) : e);
const shared = (req, b, errors, d) => {
  d.effectiveFrom = day(b.effectiveFrom); if (!d.effectiveFrom) errors.effectiveFrom = 'Required (YYYY-MM-DD)';
  if (!blank(b.effectiveTo)) { d.effectiveTo = day(b.effectiveTo); if (!d.effectiveTo) errors.effectiveTo = 'Use YYYY-MM-DD'; else if (d.effectiveFrom && d.effectiveTo < d.effectiveFrom) errors.effectiveTo = 'Must be on or after Effective From'; } else d.effectiveTo = undefined;
  d.status = b.status === 'active' ? 'active' : 'inactive';
};
const nonNeg = (b, key, errors, d, label = 'Enter a number, 0 or more') => { const n = num(b[key]); if (n !== undefined && !(Number.isFinite(n) && n >= 0)) errors[key] = label; d[key] = n; };

// ======================================================================
// CTC components
// ======================================================================
router.get('/ctc-meta', can('ctcConfig'), (_req, res) => res.json({ types: CTC_TYPES, calculationTypes: CTC_CALC, frequencies: CTC_FREQ, categories: CTC_CATEGORIES, functions: Object.keys(C.FUNCTIONS), pfVariables: C.PF_VARS, wagePeriods: WAGE_PERIODS, enforcement: WAGE_ENFORCEMENT }));

router.get('/ctc-components', can('ctcConfig'), async (req, res) => {
  const { q, type, status } = req.query, f = { organizationId: req.org };
  if (CTC_TYPES.includes(type)) f.type = type;
  if (status === 'active' || status === 'inactive') f.status = status;
  if (q) { const r = { $regex: esc(str(q)), $options: 'i' }; f.$or = [{ name: r }, { code: r }]; }
  res.json((await CtcComponent.find(f).sort({ displayOrder: 1, code: 1 }).lean()).map(compView));
});

// Builds the checked document fields for a component. `others` = every other component of the organization.
const componentFields = async (req, existing) => {
  const b = req.body, errors = {}, d = {};
  d.name = str(b.name, 80); if (!d.name) errors.name = 'Required (max 80 characters)';
  d.code = existing ? existing.code : str(b.code, 30).toUpperCase();
  if (existing && !blank(b.code) && str(b.code).toUpperCase() !== existing.code) errors.code = 'Code cannot be changed once created: formulas refer to it';
  else if (!C.CODE_RE.test(d.code)) errors.code = 'Required: capital letters, digits and _, starting with a letter (max 30)';
  else if (C.RESERVED.includes(d.code)) errors.code = `'${d.code}' is reserved for formulas`;
  d.description = str(b.description, 300) || undefined;
  if (!CTC_TYPES.includes(b.type)) errors.type = 'Choose a type'; else d.type = b.type;
  d.category = CTC_CATEGORIES.includes(b.category) ? b.category : '';
  if (!CTC_CALC.includes(b.calculationType)) errors.calculationType = 'Choose a calculation type'; else d.calculationType = b.calculationType;
  if (!CTC_FREQ.includes(b.frequency)) errors.frequency = 'Choose a frequency'; else d.frequency = b.frequency;
  d.annualPeriods = num(b.annualPeriods); if (d.annualPeriods !== undefined && !(Number.isFinite(d.annualPeriods) && d.annualPeriods > 0 && d.annualPeriods <= 366)) errors.annualPeriods = 'Enter payments per year (1 to 366)';
  d.includeInCtc = bool(b.includeInCtc, !['deduction', 'informational'].includes(d.type));
  d.basicWage = bool(b.basicWage, false);
  shared(req, b, errors, d);
  d.displayOrder = num(b.displayOrder) ?? 0; if (!Number.isFinite(d.displayOrder)) errors.displayOrder = 'Enter a number';
  d.roundingRule = ['none', 'nearest', 'up', 'down'].includes(b.roundingRule) ? b.roundingRule : 'nearest';
  d.decimalPrecision = num(b.decimalPrecision) ?? 2; if (!Number.isInteger(d.decimalPrecision) || d.decimalPrecision < 0 || d.decimalPrecision > 6) errors.decimalPrecision = 'Whole number, 0 to 6';
  for (const k of ['minValue', 'maxValue', 'minPercent', 'maxPercent']) { d[k] = num(b[k]); if (d[k] !== undefined && !Number.isFinite(d[k])) errors[k] = 'Enter a number'; }
  if (d.minValue != null && d.maxValue != null && d.minValue > d.maxValue) errors.maxValue = 'Must be at least the minimum value';
  if (d.minPercent != null && d.maxPercent != null && d.minPercent > d.maxPercent) errors.maxPercent = 'Must be at least the minimum percentage';
  // calculation-specific fields; the others are cleared so stale values never linger
  Object.assign(d, { amount: undefined, percentage: undefined, percentOf: undefined, formula: undefined, statutory: undefined });
  if (d.calculationType === 'fixed') { d.amount = num(b.amount); if (!(Number.isFinite(d.amount) && d.amount >= 0)) errors.amount = 'Enter an amount, 0 or more'; }
  if (d.calculationType === 'percentage') { d.percentage = num(b.percentage); if (!(Number.isFinite(d.percentage) && d.percentage >= 0)) errors.percentage = 'Enter a percentage, 0 or more'; }
  if (d.calculationType === 'percentage' || d.minPercent != null || d.maxPercent != null) {
    d.percentOf = str(b.percentOf, 30).toUpperCase();
    if (!d.percentOf) errors.percentOf = 'Choose the component this percentage is of'; else if (d.percentOf === d.code) errors.percentOf = 'A component cannot refer to itself';
  }
  if (d.calculationType === 'formula') { d.formula = str(b.formula, 1000); if (!d.formula) errors.formula = 'Enter a formula'; }
  if (d.calculationType === 'statutory') { if (b.statutory?.kind === 'pf' && ['employee', 'employer'].includes(b.statutory.side)) d.statutory = { kind: 'pf', side: b.statutory.side }; else errors.statutory = 'Choose PF and employee or employer side'; }
  return { d, errors };
};

// Cross-checks against the organization's other components and PF configs: references exist (and are active for an active component), no loops.
const checkGraph = async (req, d, existingId, errors) => {
  const [others, pfs] = await Promise.all([CtcComponent.find({ organizationId: req.org, ...(existingId && { _id: { $ne: existingId } }) }).lean(), PfConfig.find({ organizationId: req.org, status: 'active' }).lean()]);
  const known = new Map(others.map((c) => [c.code, c]));
  const needActive = d.status === 'active';
  const refErr = (field, code) => { if (!known.has(code)) errors[field] = `Missing component: '${code}' does not exist`; else if (needActive && known.get(code).status !== 'active') errors[field] = `Component '${code}' is inactive`; };
  if (d.formula) { const v = C.validateFormula(d.formula, { selfCode: d.code, known, requireActive: needActive }); if (v.errors.length) errors.formula = v.errors.join('. '); }
  if (d.percentOf && d.percentOf !== d.code) refErr('percentOf', d.percentOf);
  if (!Object.keys(errors).length) {
    try { C.orderComponents([...others, { ...d }], pfs); } catch (e) { if (e instanceof C.FormulaError) errors[d.formula ? 'formula' : 'percentOf'] = e.message; else throw e; }
  }
};

const saveComponent = async (req, existing) => {
  const { d, errors } = await componentFields(req, existing);
  if (!errors.code && !errors.name) await checkGraph(req, d, existing?._id, errors);
  // switching off a component that active components or PF configs still use would leave them broken
  if (existing && existing.status === 'active' && d.status === 'inactive') {
    const [users, pfs] = await Promise.all([CtcComponent.find({ organizationId: req.org, status: 'active', _id: { $ne: existing._id } }).lean(), PfConfig.find({ organizationId: req.org, status: 'active', applicableComponents: existing.code }).lean()]);
    const used = users.filter((c) => C.depsOf(c, []).has(existing.code)).map((c) => c.code);
    if (used.length || pfs.length) errors.status = `Still used by ${[...used, ...(pfs.length ? ['PF configuration'] : [])].join(', ')}. Deactivate or change those first`;
  }
  if (Object.keys(errors).length) throw bad(errors);
  const before = existing && compView(existing.toObject());
  const c = existing || new CtcComponent({ organizationId: req.org, createdBy: req.user._id, createdByName: who(req).name });
  const wasStatus = c.status;
  Object.assign(c, d, { updatedBy: req.user._id, updatedByName: who(req).name });
  if (!d.statutory) c.statutory = undefined;
  try { await c.save(); } catch (e) { throw dupMsg(e, 'code', 'A component with this code already exists'); }
  if (!existing) await audit(req, 'CTC Component Created', { detail: detail(c.code) });
  else {
    const after = compView(c.toObject());
    const changed = Object.keys(after).filter((k) => !['updatedAt', 'updatedByName', 'status'].includes(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
    if (changed.length) await audit(req, 'CTC Component Updated', { detail: detail(c.code, changed) });
    if (changed.some((k) => ['formula', 'percentage', 'percentOf', 'amount', 'calculationType', 'statutory'].includes(k))) await audit(req, 'CTC Formula Changed', { detail: detail(c.code) });
    if (wasStatus !== c.status) await audit(req, `CTC Component ${c.status === 'active' ? 'Activated' : 'Deactivated'}`, { detail: detail(c.code) });
  }
  return compView(c);
};
const loadComponent = async (req) => {
  const c = isId(req.params.id) && (await CtcComponent.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!c) throw new HttpError(404, 'Not found');
  return c;
};
router.post('/ctc-components', can('ctcConfig'), async (req, res) => res.status(201).json(await saveComponent(req)));
router.put('/ctc-components/:id', can('ctcConfig'), async (req, res) => res.json(await saveComponent(req, await loadComponent(req))));

// Formula builder: validate (and optionally preview with sample values) without saving. values: { CODE: number } for the references.
router.post('/formula/validate', can('ctcConfig'), async (req, res) => {
  const code = str(req.body.code, 30).toUpperCase(), formula = str(req.body.formula, 1000);
  const comps = await CtcComponent.find({ organizationId: req.org }).lean();
  const known = new Map(comps.map((c) => [c.code, c]));
  if (code && !known.has(code)) known.set(code, { code, status: 'inactive' });
  const v = C.validateFormula(formula, { selfCode: code, known });
  const errors = [...v.errors];
  if (!errors.length) {
    const others = comps.filter((c) => c.code !== code);
    try { C.orderComponents([...others, { code, calculationType: 'formula', formula }], await PfConfig.find({ organizationId: req.org, status: 'active' }).lean()); } catch (e) { if (e instanceof C.FormulaError) errors.push(e.message); else throw e; }
  }
  const out = { valid: !errors.length, errors, references: v.refs };
  if (!errors.length && req.body.values && typeof req.body.values === 'object') {
    const vars = Object.fromEntries(v.refs.map((r) => [r, Number(req.body.values[r]) || 0]));
    try { out.preview = C.evaluate(formula, vars); } catch (e) { out.valid = false; out.errors = [e.message]; }
  }
  res.json(out);
});

// ======================================================================
// PF configuration
// ======================================================================
router.get('/pf-configs', can('ctcConfig'), async (req, res) => res.json((await PfConfig.find({ organizationId: req.org }).sort({ effectiveFrom: -1 }).lean()).map(pfView)));
const savePf = async (req, existing) => {
  const b = req.body, errors = {}, d = {};
  d.name = str(b.name, 80) || undefined;
  for (const k of ['employeeRate', 'employerRate']) { d[k] = num(b[k]); if (!(Number.isFinite(d[k]) && d[k] >= 0 && d[k] <= 100)) errors[k] = 'Enter a percentage from 0 to 100'; }
  nonNeg(b, 'wageCeiling', errors, d); nonNeg(b, 'maxContribution', errors, d); nonNeg(b, 'epsWageCeiling', errors, d);
  d.epsRate = num(b.epsRate); if (d.epsRate !== undefined && !(Number.isFinite(d.epsRate) && d.epsRate >= 0 && d.epsRate <= 100)) errors.epsRate = 'Enter a percentage from 0 to 100';
  for (const k of ['adminChargeRate', 'edliRate', 'edliAdminRate']) { d[k] = num(b[k]); if (d[k] !== undefined && !(Number.isFinite(d[k]) && d[k] >= 0 && d[k] <= 100)) errors[k] = 'Enter a percentage from 0 to 100'; }
  nonNeg(b, 'adminChargeMin', errors, d); nonNeg(b, 'edliWageCeiling', errors, d);
  d.applicableComponents = codes(b.applicableComponents);
  d.state = str(b.state, 80); d.employeeCategory = str(b.employeeCategory, 80);
  shared(req, b, errors, d);
  d.status = b.status === 'inactive' ? 'inactive' : 'active';
  const comps = await CtcComponent.find({ organizationId: req.org }).lean();
  const known = new Set(comps.map((c) => c.code));
  if (!d.applicableComponents.length) errors.applicableComponents = 'Choose the components PF is calculated on';
  else { const miss = d.applicableComponents.filter((k) => !known.has(k)); if (miss.length) errors.applicableComponents = `Missing component: ${miss.join(', ')}`; }
  if (!Object.keys(errors).length && d.status === 'active') {
    const pfs = await PfConfig.find({ organizationId: req.org, status: 'active', ...(existing && { _id: { $ne: existing._id } }) }).lean();
    try { C.orderComponents(comps, [...pfs, d]); } catch (e) { if (e instanceof C.FormulaError) errors.applicableComponents = e.message; else throw e; }
  }
  if (!Object.keys(errors).length && d.status === 'active' && d.effectiveFrom) {
    // two active configurations for the same state and category must not cover the same dates
    const clash = await PfConfig.findOne({ organizationId: req.org, status: 'active', state: d.state, employeeCategory: d.employeeCategory, ...(existing && { _id: { $ne: existing._id } }),
      effectiveFrom: { $lte: d.effectiveTo || new Date('9999-12-31') }, $or: [{ effectiveTo: null }, { effectiveTo: { $exists: false } }, { effectiveTo: { $gte: d.effectiveFrom } }] }).lean();
    if (clash) errors.effectiveFrom = `Overlaps an active PF configuration for the same state and category (from ${ymd(clash.effectiveFrom)}${clash.effectiveTo ? ` to ${ymd(clash.effectiveTo)}` : ''}). End that one first`;
  }
  if (Object.keys(errors).length) throw bad(errors);
  const before = existing && pfView(existing.toObject());
  if (existing) { const snap = existing.toObject(); delete snap.history; existing.history.push({ version: existing.version || 1, at: new Date(), byName: who(req).name, snapshot: snap }); existing.version = (existing.version || 1) + 1; }
  const p = existing || new PfConfig({ organizationId: req.org, createdByName: who(req).name });
  Object.assign(p, d, { updatedByName: who(req).name });
  await p.save();
  const label = [p.state, p.employeeCategory].filter(Boolean).join('/') || 'all';
  if (!existing) await audit(req, 'PF Configuration Created', { detail: `Scope: ${label}` });
  else { const after = pfView(p.toObject()); const changed = Object.keys(after).filter((k) => !['updatedAt', 'updatedByName'].includes(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)); if (changed.length) await audit(req, 'PF Configuration Updated', { detail: `Scope: ${label}; Fields: ${changed.join(', ')}` }); }
  return pfView(p);
};
const loadDoc = (Model) => async (req) => { const x = isId(req.params.id) && (await Model.findOne({ _id: req.params.id, organizationId: req.org })); if (!x) throw new HttpError(404, 'Not found'); return x; };
router.post('/pf-configs', can('ctcConfig'), async (req, res) => res.status(201).json(await savePf(req)));
router.put('/pf-configs/:id', can('ctcConfig'), async (req, res) => res.json(await savePf(req, await loadDoc(PfConfig)(req))));

// ======================================================================
// Minimum-wage rules
// ======================================================================
router.get('/wage-rules', can('ctcConfig'), async (req, res) => {
  const { q, state, status } = req.query, f = { organizationId: req.org };
  if (state) f.state = { $regex: `^${esc(str(state))}$`, $options: 'i' };
  if (status === 'active' || status === 'inactive') f.status = status;
  if (q) { const r = { $regex: esc(str(q)), $options: 'i' }; f.$or = [{ zone: r }, { employmentCategory: r }, { skillCategory: r }, { jobCategory: r }]; }
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total, states] = await Promise.all([WageRule.find(f).sort({ state: 1, zone: 1, employmentCategory: 1, skillCategory: 1, effectiveFrom: -1 }).skip(skip).limit(limit).lean(), WageRule.countDocuments(f), WageRule.distinct('state', { organizationId: req.org })]);
  res.json({ items: items.map(ruleView), total, page, pages: Math.max(1, Math.ceil(total / limit)), states: states.filter(Boolean).sort() });
});
const saveRule = async (req, existing) => {
  const b = req.body, errors = {}, d = {};
  for (const k of ['state', 'zone', 'employmentCategory', 'skillCategory', 'jobCategory']) d[k] = str(b[k], 120);
  d.minimumWage = num(b.minimumWage); if (!(Number.isFinite(d.minimumWage) && d.minimumWage >= 0)) errors.minimumWage = 'Enter the minimum wage, 0 or more';
  d.wagePeriod = WAGE_PERIODS.includes(b.wagePeriod) ? b.wagePeriod : (errors.wagePeriod = 'Choose monthly, daily or hourly');
  d.enforcement = WAGE_ENFORCEMENT.includes(b.enforcement) ? b.enforcement : (errors.enforcement = 'Choose warning, block or auto adjust');
  d.daysPerMonth = num(b.daysPerMonth) ?? 26; d.hoursPerDay = num(b.hoursPerDay) ?? 8;
  if (!(d.daysPerMonth > 0 && d.daysPerMonth <= 31)) errors.daysPerMonth = 'Enter days per month (1 to 31)';
  if (!(d.hoursPerDay > 0 && d.hoursPerDay <= 24)) errors.hoursPerDay = 'Enter hours per day (1 to 24)';
  nonNeg(b, 'minimumBasic', errors, d); nonNeg(b, 'minimumGross', errors, d);
  d.applicableComponents = codes(b.applicableComponents);
  shared(req, b, errors, d); d.status = b.status === 'inactive' ? 'inactive' : 'active';
  if (d.applicableComponents.length) {
    const have = new Set((await CtcComponent.find({ organizationId: req.org }).select('code').lean()).map((c) => c.code));
    const miss = d.applicableComponents.filter((k) => !have.has(k));
    if (miss.length) errors.applicableComponents = `Missing component: ${miss.join(', ')}`;
  }
  if (Object.keys(errors).length) throw bad(errors);
  const before = existing && ruleView(existing.toObject());
  const r = existing || new WageRule({ organizationId: req.org, createdByName: who(req).name });
  Object.assign(r, d, { updatedByName: who(req).name });
  await r.save();
  const scope = `State: ${r.state || 'any'}; Zone: ${r.zone || 'any'}; From: ${ymd(r.effectiveFrom)}`;
  if (!existing) await audit(req, 'Minimum Wage Rule Created', { detail: scope });
  else { const after = ruleView(r.toObject()); const changed = Object.keys(after).filter((k) => !['updatedAt', 'updatedByName'].includes(k) && JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)); if (changed.length) await audit(req, 'Minimum Wage Rule Updated', { detail: `${scope}; Fields: ${changed.join(', ')}` }); }
  return ruleView(r);
};
router.post('/wage-rules', can('ctcConfig'), async (req, res) => res.status(201).json(await saveRule(req)));
router.put('/wage-rules/:id', can('ctcConfig'), async (req, res) => res.json(await saveRule(req, await loadDoc(WageRule)(req))));

// ======================================================================
// Calculation
// ======================================================================
const CTX_FIELDS = ['state', 'zone', 'employeeCategory', 'employmentCategory', 'skillCategory', 'jobCategory'];
// Reads and checks the calculation request, loads the organization's configuration and runs the engine.
const runCalc = async (req, b, asOfRaw) => {
  const errors = {};
  const asOf = blank(asOfRaw) ? day(new Date().toISOString().slice(0, 10)) : day(asOfRaw);
  if (!asOf) errors.asOf = 'Use YYYY-MM-DD';
  const inputs = {};
  for (const [k, v] of Object.entries(b.inputs && typeof b.inputs === 'object' ? b.inputs : {})) {
    if (blank(v)) continue;
    if (!Number.isFinite(Number(v))) errors[`input.${k}`] = 'Enter a number'; else inputs[k.toUpperCase()] = Number(v);
  }
  if (Object.keys(errors).length) throw bad(errors);
  const context = Object.fromEntries(CTX_FIELDS.map((k) => [k, str(b[k], 120)]));
  const [components, pfConfigs, wageRules] = await Promise.all([CtcComponent.find({ organizationId: req.org }).lean(), PfConfig.find({ organizationId: req.org }).lean(), WageRule.find({ organizationId: req.org, status: 'active', ...(context.state && { $or: [{ state: '' }, { state: { $regex: `^${esc(context.state)}$`, $options: 'i' } }] }) }).lean()]);
  return { result: C.calculate({ components, pfConfigs, wageRules, ctx: { asOf, inputs, ...context } }), inputs, context, asOf };
};
router.post('/ctc-calculate', can('ctcCalculate'), async (req, res) => res.json((await runCalc(req, req.body, req.body.asOf)).result));

// ======================================================================
// Assignment (Super Admin) and "My CTC" (everyone, own record only)
// ======================================================================
const asgView = (a) => ({ id: a._id, employeeId: a.employeeId, employeeCode: a.employeeCode, effectiveFrom: ymd(a.effectiveFrom), inputs: a.inputs, context: a.context, assignedByName: a.assignedByName, createdAt: a.createdAt, snapshot: a.snapshot });
const brief = (a) => ({ id: a._id, effectiveFrom: ymd(a.effectiveFrom), assignedByName: a.assignedByName, monthlyCtc: a.snapshot?.summary?.monthlyCtc, annualCtc: a.snapshot?.summary?.annualCtc });
const loadEmployee = async (req, id) => {
  const e = isId(id) && (await Employee.findOne({ _id: id, organizationId: req.org }));
  if (!e) throw new HttpError(404, 'Employee not found');
  return e;
};

router.get('/assignments/employee/:id', can('ctcAssign'), async (req, res) => {
  const e = await loadEmployee(req, req.params.id);
  const list = await CtcAssignment.find({ organizationId: req.org, employeeId: e._id }).sort({ effectiveFrom: -1 }).lean();
  res.json({ employee: { id: e._id, code: e.employeeId, name: `${e.firstName} ${e.lastName}`, state: e.currentState || '' }, assignments: list.map(asgView) });
});

// The one place a salary structure is assigned. POST /assignments below and the Day-1 conversion both go through it.
const assignSalary = async (req, e, b) => {
  if (!PERMISSIONS.ctcAssign.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this'); // whoever calls this, only Super Admin assigns salary
  if (FORMER.includes(e.employmentStatus)) throw bad({ employeeId: 'This employee has left the organization' });
  if (blank(b.effectiveFrom)) throw bad({ effectiveFrom: 'Required (YYYY-MM-DD)' });
  const { result, inputs, context, asOf } = await runCalc(req, { ...b, state: b.state || e.currentState || '' }, b.effectiveFrom);
  if (result.minimumWage.blocked) throw new HttpError(400, `Below the minimum wage (${result.minimumWage.calculatedWage} vs ${result.minimumWage.applicableMinimumWage}); this rule blocks the assignment`, { minimumWage: 'Blocked by minimum-wage rule' });
  const cutoffWarning = await PC.lateChangeOn(req, asOf, 'salaryChanges', { employee: e }); // a salary revision after the payroll cut-off: warn, block, or Super Admin override
  try {
    const a = await CtcAssignment.create({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, effectiveFrom: asOf, inputs, context, snapshot: result, assignedBy: req.user._id, assignedByName: req.user.name });
    await audit(req, 'Salary Structure Assigned', { employee: e, detail: `From: ${ymd(asOf)}; Components: ${result.components.length}` });
    return { assignment: a, cutoffWarning };
  } catch (x) { throw dupMsg(x, 'effectiveFrom', 'This employee already has a salary structure from that date'); }
};
router.post('/assignments', can('ctcAssign'), async (req, res) => {
  const e = await loadEmployee(req, req.body.employeeId);
  const { assignment, cutoffWarning } = await assignSalary(req, e, req.body);
  res.status(201).json({ ...asgView(assignment), cutoffWarning });
});

// The signed-in person's own CTC only: the assignment in effect today (and the dates of earlier ones). No employee id is accepted.
router.get('/my-ctc', async (req, res) => {
  if (!req.user.employeeId) return res.json({ current: null, history: [] });
  const list = await CtcAssignment.find({ organizationId: req.org, employeeId: req.user.employeeId }).sort({ effectiveFrom: -1 }).lean();
  const now = new Date();
  const cur = list.find((a) => a.effectiveFrom <= now);
  // compliance details, inputs and lookup context are for the Super Admin only
  res.json({ current: cur ? { ...asgView(cur), inputs: undefined, context: undefined, snapshot: { ...cur.snapshot, minimumWage: undefined } } : null, history: list.filter((a) => a.effectiveFrom <= now).map(brief) });
});

module.exports = router;
module.exports.assignSalary = assignSalary;
module.exports.saveComponent = saveComponent; // the Import Center's CTC imports
module.exports.runCalc = runCalc;
