// Payroll Phase 2: statutory configuration (ESI, Professional Tax, TDS, LWF), employee tax information and the statutory month-on-month comparison.
// PF is configured in the CTC module (PfConfig) and is not duplicated here. Every route is tenant-scoped (organizationId comes from the session),
// checked against the caller's role on the server (Super Admin only) and audited. Audit details name fields, never values; PAN is never read or written here.
const router = require('express').Router();
const { StatutoryRule, EmployeeTaxDetail, PayrollStatutoryRecord, PayrollPeriod, PayrollRecord, PfConfig, CtcComponent, Employee, STATUTORY_TYPES, STAT_FREQ, PAYROLL_INPUT_TYPES, ACTIVE_PERIOD } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const S = require('../statutory');
const YE = require('../yearEnd');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const cfg = can('statutoryConfig'), tax = can('employeeTax');

const str = (v, max = 100) => String(v ?? '').trim().slice(0, max);
const blank = (v) => v === undefined || v === null || v === '';
const num = (v) => (blank(v) ? undefined : Number(v));
const day = (v) => { const s = String(v ?? ''); const d = new Date(s + 'T00:00:00.000Z'); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? d : undefined; };
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const list = (v, max = 40) => [...new Set((Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => str(x, max)).filter(Boolean))];
const reasonOf = (req, min = 3) => { const r = str(req.body?.reason, 300); if (r.length < min) throw bad({ reason: 'A reason is required' }); return r; };
const who = (req) => ({ by: req.user._id, byName: req.user.name });
const MAX_DATE = new Date('9999-12-31T00:00:00.000Z');
const stale = (req) => PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review'] } }, { needsRecalc: true }); // calculated results no longer match the configuration
const dayBefore = (d) => new Date(new Date(d).getTime() - 864e5);

// ---------------------------------------------------------------- rules
const NUMS = { esi: ['employeeRate', 'employerRate', 'wageCeiling', 'maxContribution', 'decimalPrecision'], lwf: ['employeeRate', 'employerRate', 'employeeAmount', 'employerAmount', 'wageCeiling', 'maxContribution', 'decimalPrecision'],
  pt: ['decimalPrecision'], tds: ['standardDeduction', 'rebateLimit', 'rebateAmount', 'cessRate'] };
const view = (r, used) => ({ id: r._id, ruleType: r.ruleType, name: r.name, state: r.state, employeeCategory: r.employeeCategory, applicableComponents: r.applicableComponents || [], applicableInputs: r.applicableInputs || [],
  eligibility: r.eligibility || {}, exemption: r.exemption || {}, employeeRate: r.employeeRate, employerRate: r.employerRate, wageCeiling: r.wageCeiling, maxContribution: r.maxContribution, employeeAmount: r.employeeAmount, employerAmount: r.employerAmount,
  roundingRule: r.roundingRule, decimalPrecision: r.decimalPrecision, frequency: r.frequency, deductionMonths: r.deductionMonths || [], slabs: r.slabs || [],
  financialYear: r.financialYear, regime: r.regime, regimeName: r.regimeName, standardDeduction: r.standardDeduction, rebateLimit: r.rebateLimit, rebateAmount: r.rebateAmount, cessRate: r.cessRate, taxSlabs: r.taxSlabs || [], surcharge: r.surcharge || [],
  allowDeclarations: !!r.allowDeclarations, deductionSections: r.deductionSections || [], effectiveFrom: ymd(r.effectiveFrom), effectiveTo: ymd(r.effectiveTo), status: r.status, version: r.version || 1, rootId: r.rootId, supersedes: r.supersedes,
  used: !!used, createdByName: r.createdByName, updatedByName: r.updatedByName, createdAt: r.createdAt, updatedAt: r.updatedAt });
const usedIds = async (org) => new Set((await PayrollStatutoryRecord.distinct('rules.id', { organizationId: org })).map(String));

const rows = (v) => (Array.isArray(v) ? v : []);
const parseRule = async (req, b, type) => {
  const errors = {}, d = { ruleType: type };
  d.name = str(b.name, 80) || undefined;
  d.state = str(b.state, 80); d.employeeCategory = str(b.employeeCategory, 80);
  d.applicableComponents = list(b.applicableComponents, 30).map((x) => x.toUpperCase());
  d.applicableInputs = list(b.applicableInputs).filter((x) => PAYROLL_INPUT_TYPES.includes(x));
  d.effectiveFrom = day(b.effectiveFrom); if (!d.effectiveFrom) errors.effectiveFrom = 'Required (YYYY-MM-DD)';
  if (!blank(b.effectiveTo)) { d.effectiveTo = day(b.effectiveTo); if (!d.effectiveTo) errors.effectiveTo = 'Use YYYY-MM-DD'; else if (d.effectiveFrom && d.effectiveTo < d.effectiveFrom) errors.effectiveTo = 'Must be on or after Effective From'; }
  d.status = b.status === 'inactive' ? 'inactive' : 'active';
  for (const k of NUMS[type]) { d[k] = num(b[k]); if (d[k] !== undefined && !Number.isFinite(d[k])) errors[k] = 'Enter a number'; }
  const el = b.eligibility || {}, ex = b.exemption || {};
  d.eligibility = { minWage: num(el.minWage), maxWage: num(el.maxWage), genders: list(el.genders, 20).map((x) => x.toLowerCase()) };
  d.exemption = { wageBelow: num(ex.wageBelow), genders: list(ex.genders, 20).map((x) => x.toLowerCase()), note: str(ex.note, 120) || undefined };
  for (const [o, k] of [[d.eligibility, 'minWage'], [d.eligibility, 'maxWage'], [d.exemption, 'wageBelow']]) if (o[k] !== undefined && !(Number.isFinite(o[k]) && o[k] >= 0)) errors[`${o === d.eligibility ? 'eligibility' : 'exemption'}.${k}`] = 'Enter a number, 0 or more';
  if (['none', 'nearest', 'up', 'down'].includes(b.roundingRule)) d.roundingRule = b.roundingRule;
  if (type === 'pt' || type === 'lwf' || type === 'esi') {
    d.frequency = STAT_FREQ.includes(b.frequency) ? b.frequency : 'monthly';
    d.deductionMonths = rows(b.deductionMonths).map(Number).filter((m) => Number.isInteger(m));
  }
  if (type === 'pt') d.slabs = rows(b.slabs).map((s) => ({ from: num(s.from) ?? 0, to: blank(s.to) ? undefined : Number(s.to), amount: num(s.amount), monthOverrides: rows(s.monthOverrides).map((o) => ({ month: Number(o.month), amount: Number(o.amount) })) }));
  if (type === 'tds') {
    d.financialYear = str(b.financialYear, 10); d.regime = str(b.regime, 30).toLowerCase(); d.regimeName = str(b.regimeName, 60) || undefined;
    if (!/^\d{4}(-\d{2})?$/.test(d.financialYear)) errors.financialYear = 'Use a format like 2026-27';
    if (!/^[a-z0-9_-]{2,30}$/.test(d.regime)) errors.regime = 'Use a short code such as new or old';
    d.taxSlabs = rows(b.taxSlabs).map((s) => ({ from: num(s.from) ?? 0, to: blank(s.to) ? undefined : Number(s.to), rate: num(s.rate) }));
    d.surcharge = rows(b.surcharge).map((s) => ({ from: num(s.from) ?? 0, to: blank(s.to) ? undefined : Number(s.to), rate: num(s.rate) }));
    d.allowDeclarations = !!b.allowDeclarations;
    d.deductionSections = rows(b.deductionSections).map((s) => ({ code: str(s.code, 20).toUpperCase(), name: str(s.name, 60) || undefined, limit: num(s.limit) })).filter((s) => s.code);
  }
  const problems = S.ruleProblems(d);
  if (problems.length) errors.rule = problems.join('; ');
  if (d.applicableComponents.length) {
    const known = new Set((await CtcComponent.find({ organizationId: req.org }).select('code').lean()).map((c) => c.code));
    const miss = d.applicableComponents.filter((k) => !known.has(k));
    if (miss.length) errors.applicableComponents = `Missing component: ${miss.join(', ')}`;
  }
  if (Object.keys(errors).length) throw bad(errors);
  return d;
};

// A rule cannot overlap another active rule with the same applicability (type + state + category, or financial year + regime for TDS)
const scopeOf = (d) => (d.ruleType === 'tds' ? { financialYear: d.financialYear, regime: d.regime } : { state: d.state ? new RegExp(`^${esc(d.state)}$`, 'i') : '', employeeCategory: d.employeeCategory ? new RegExp(`^${esc(d.employeeCategory)}$`, 'i') : '' });
const clashOf = (req, d, selfIds = []) => StatutoryRule.findOne({ organizationId: req.org, ruleType: d.ruleType, status: 'active', _id: { $nin: selfIds }, ...scopeOf(d),
  effectiveFrom: { $lte: d.effectiveTo || MAX_DATE }, $or: [{ effectiveTo: null }, { effectiveTo: { $exists: false } }, { effectiveTo: { $gte: d.effectiveFrom } }] }).lean();
const refuseClash = async (req, d, selfIds) => {
  if (d.status !== 'active') return;
  const c = await clashOf(req, d, selfIds);
  if (c) throw new HttpError(409, `This overlaps an active ${d.ruleType.toUpperCase()} rule with the same applicability (${c.name || c.regime || c.state || 'all'}, from ${ymd(c.effectiveFrom)}${c.effectiveTo ? ` to ${ymd(c.effectiveTo)}` : ''}). End that rule first or use Revise`, { effectiveFrom: 'Overlaps an existing active rule' });
};

const loadRule = async (req) => { const r = isId(req.params.id) && (await StatutoryRule.findOne({ _id: req.params.id, organizationId: req.org })); if (!r) throw new HttpError(404, 'Rule not found'); return r; };
const snapshotOf = (r) => { const o = r.toObject ? r.toObject() : { ...r }; delete o.history; return JSON.parse(JSON.stringify(o)); };
const scopeLabel = (d) => (d.ruleType === 'tds' ? `${d.financialYear}/${d.regime}` : [d.state, d.employeeCategory].filter(Boolean).join('/') || 'all');

router.get('/meta', cfg, async (req, res) => {
  const comps = await CtcComponent.find({ organizationId: req.org }).select('code name type status').sort({ displayOrder: 1 }).lean();
  res.json({ types: STATUTORY_TYPES, frequencies: STAT_FREQ, inputTypes: PAYROLL_INPUT_TYPES.filter((t) => ['bonus', 'incentive', 'variable_pay', 'other_earning', 'arrears', 'manual_adjustment'].includes(t)), components: comps.map((c) => ({ code: c.code, name: c.name, type: c.type, status: c.status })), defaultTaxInputs: S.TDS_INPUTS });
});

router.get('/rules', cfg, async (req, res) => {
  const f = { organizationId: req.org };
  if (STATUTORY_TYPES.includes(req.query.ruleType)) f.ruleType = req.query.ruleType;
  if (req.query.status === 'active' || req.query.status === 'inactive') f.status = req.query.status;
  if (req.query.state) f.state = new RegExp(`^${esc(str(req.query.state, 80))}$`, 'i');
  if (req.query.financialYear) f.financialYear = str(req.query.financialYear, 10);
  const used = await usedIds(req.org);
  const items = await StatutoryRule.find(f).sort({ ruleType: 1, state: 1, financialYear: -1, regime: 1, effectiveFrom: -1 }).limit(500).lean();
  res.json({ items: items.map((r) => view(r, used.has(String(r._id)))) });
});

router.post('/rules', cfg, async (req, res) => {
  const type = STATUTORY_TYPES.includes(req.body.ruleType) ? req.body.ruleType : null;
  if (!type) throw bad({ ruleType: 'Choose ESI, Professional Tax, TDS or Labour Welfare Fund' });
  const d = await parseRule(req, req.body, type);
  await refuseClash(req, d, []);
  const r = await StatutoryRule.create({ ...d, organizationId: req.org, version: 1, createdBy: req.user._id, createdByName: req.user.name, updatedByName: req.user.name });
  r.rootId = r._id; r.history.push({ version: 1, at: new Date(), byName: req.user.name, action: 'created', snapshot: snapshotOf(r) }); await r.save();
  await stale(req);
  await audit(req, 'Statutory Rule Created', { detail: `Type: ${type.toUpperCase()}; Scope: ${scopeLabel(d)}; From: ${ymd(d.effectiveFrom)}; Version 1` });
  res.status(201).json(view(r.toObject()));
});

// Edit in place only while no payroll has used the rule. After that the rule is history: close it and revise it instead.
router.put('/rules/:id', cfg, async (req, res) => {
  const r = await loadRule(req), reason = reasonOf(req);
  const used = (await usedIds(req.org)).has(String(r._id));
  const d = await parseRule(req, { ...view(r.toObject()), ...req.body }, r.ruleType);
  if (used) {
    const frozenKeys = Object.keys(d).filter((k) => !['name', 'effectiveTo', 'status'].includes(k) && JSON.stringify(JSON.parse(JSON.stringify(d[k] ?? null))) !== JSON.stringify(JSON.parse(JSON.stringify(r[k] ?? null))));
    if (frozenKeys.length) throw new HttpError(409, `Payroll has already used this rule, so it cannot be changed in place (${frozenKeys.slice(0, 5).join(', ')}). Use Revise to create a new version from a date; the old version is kept for historical payroll`);
  }
  await refuseClash(req, d, [r._id]);
  const before = snapshotOf(r);
  const changed = Object.keys(d).filter((k) => JSON.stringify(JSON.parse(JSON.stringify(d[k] ?? null))) !== JSON.stringify(JSON.parse(JSON.stringify(before[k] ?? null))));
  if (!changed.length) return res.json(view(r.toObject(), used));
  r.history.push({ version: r.version || 1, at: new Date(), byName: req.user.name, action: 'updated', reason, snapshot: before });
  Object.assign(r, d, { version: (r.version || 1) + 1, updatedByName: req.user.name }); await r.save();
  await stale(req);
  await audit(req, 'Statutory Rule Updated', { detail: `Type: ${r.ruleType.toUpperCase()}; Scope: ${scopeLabel(r)}; Fields: ${changed.join(', ')}; Version ${r.version}`, reason });
  res.json(view(r.toObject(), used));
});

// A new version of a rule from a date: the current version ends the day before, history is untouched.
router.post('/rules/:id/revise', cfg, async (req, res) => {
  const old = await loadRule(req), reason = reasonOf(req);
  if (old.status !== 'active') throw new HttpError(409, 'Only an active rule can be revised');
  const from = day(req.body.effectiveFrom);
  if (!from) throw bad({ effectiveFrom: 'Required (YYYY-MM-DD)' });
  if (from <= old.effectiveFrom) throw bad({ effectiveFrom: `Must be after the current version's start (${ymd(old.effectiveFrom)})` });
  if (old.effectiveTo && from > old.effectiveTo) throw bad({ effectiveFrom: `Must be on or before the current version's end (${ymd(old.effectiveTo)})` });
  const d = await parseRule(req, { ...view(old.toObject()), ...req.body, effectiveFrom: ymd(from), effectiveTo: blank(req.body.effectiveTo) ? ymd(old.effectiveTo) : req.body.effectiveTo, status: 'active' }, old.ruleType);
  const endOld = dayBefore(from);
  await refuseClash(req, d, [old._id]);
  const closed = await StatutoryRule.findOneAndUpdate({ _id: old._id, organizationId: req.org, status: 'active', version: old.version }, { $set: { effectiveTo: endOld, updatedByName: req.user.name }, $push: { history: { version: old.version, at: new Date(), byName: req.user.name, action: 'closed by revision', reason, snapshot: snapshotOf(old) } } }, { new: true });
  if (!closed) throw new HttpError(409, 'This rule was changed by someone else. Reload and try again');
  let n;
  try { n = await StatutoryRule.create({ ...d, organizationId: req.org, version: (old.version || 1) + 1, supersedes: old._id, rootId: old.rootId || old._id, createdBy: req.user._id, createdByName: req.user.name, updatedByName: req.user.name }); }
  catch (e) { await StatutoryRule.updateOne({ _id: old._id, organizationId: req.org }, { $set: { effectiveTo: old.effectiveTo ?? null } }); throw e; }
  n.history.push({ version: n.version, at: new Date(), byName: req.user.name, action: 'revised from earlier version', reason, snapshot: snapshotOf(n) }); await n.save();
  await stale(req);
  await audit(req, 'Statutory Rule Revised', { detail: `Type: ${n.ruleType.toUpperCase()}; Scope: ${scopeLabel(n)}; New version ${n.version} from ${ymd(from)}; previous version ends ${ymd(endOld)}`, reason });
  res.status(201).json(view(n.toObject()));
});

router.post('/rules/:id/status', cfg, async (req, res) => {
  const r = await loadRule(req), reason = reasonOf(req);
  if (!['active', 'inactive'].includes(req.body.status)) throw bad({ status: 'Choose active or inactive' });
  if (r.status === req.body.status) return res.json(view(r.toObject()));
  if (req.body.status === 'active') await refuseClash(req, { ...r.toObject(), status: 'active' }, [r._id]);
  r.history.push({ version: r.version || 1, at: new Date(), byName: req.user.name, action: req.body.status === 'active' ? 'activated' : 'deactivated', reason, snapshot: snapshotOf(r) });
  r.status = req.body.status; r.updatedByName = req.user.name; await r.save();
  await stale(req);
  await audit(req, req.body.status === 'active' ? 'Statutory Rule Activated' : 'Statutory Rule Deactivated', { detail: `Type: ${r.ruleType.toUpperCase()}; Scope: ${scopeLabel(r)}; Version ${r.version}`, reason });
  res.json(view(r.toObject(), (await usedIds(req.org)).has(String(r._id))));
});

// every version of one rule, newest first, with what changed and why
router.get('/rules/:id/history', cfg, async (req, res) => {
  const r = await loadRule(req);
  const versions = await StatutoryRule.find({ organizationId: req.org, rootId: r.rootId || r._id }).sort({ version: -1 }).lean();
  const used = await usedIds(req.org);
  res.json({ versions: versions.map((v) => ({ ...view(v, used.has(String(v._id))), history: (v.history || []).map((h) => ({ version: h.version, at: h.at, byName: h.byName, action: h.action, reason: h.reason })) })) });
});

// the tax regimes configured for a financial year (what an employee can be put on)
router.get('/regimes', tax, async (req, res) => {
  const fy = str(req.query.financialYear, 10);
  const rules = await StatutoryRule.find({ organizationId: req.org, ruleType: 'tds', status: 'active', ...(fy && { financialYear: fy }) }).select('financialYear regime regimeName allowDeclarations deductionSections effectiveFrom effectiveTo').lean();
  res.json({ regimes: [...new Map(rules.map((r) => [`${r.financialYear}|${r.regime}`, { financialYear: r.financialYear, regime: r.regime, name: r.regimeName || r.regime, allowDeclarations: !!r.allowDeclarations, sections: r.deductionSections || [] }])).values()] });
});

// ---------------------------------------------------------------- employee tax information
const loadEmp = async (req) => { const e = isId(req.params.id) && (await Employee.findOne({ _id: req.params.id, organizationId: req.org })); if (!e) throw new HttpError(404, 'Employee not found'); return e; };
const fyOf = (req) => { const fy = str(req.query.financialYear ?? req.body?.financialYear, 10); if (!/^\d{4}(-\d{2})?$/.test(fy)) throw bad({ financialYear: 'Use a format like 2026-27' }); return fy; };
const infoView = (e) => { const i = e.statutoryInfo || {}; return { uan: i.uan || '', pfNumber: i.pfNumber || '', esiNumber: i.esiNumber || '', pfExempt: !!i.pfExempt, esiExempt: !!i.esiExempt, ptExempt: !!i.ptExempt, note: i.note || '' }; };
const detailView = (t) => t && ({ id: t._id, financialYear: t.financialYear, regime: t.regime || '', panStatus: t.panStatus || '', previousEmployment: { income: t.previousEmployment?.income || 0, tds: t.previousEmployment?.tds || 0, employer: t.previousEmployment?.employer || '' }, otherIncome: t.otherIncome || 0, taxDeductedElsewhere: t.taxDeductedElsewhere || 0,
  declarations: (t.declarations || []).map((d) => ({ id: d._id, section: d.section, description: d.description, amount: d.amount, status: d.status })), documents: (t.documents || []).map((d) => ({ id: d._id, title: d.title, docType: d.docType, reference: d.reference, note: d.note, addedByName: d.addedByName, addedAt: d.addedAt })),
  adjustments: (t.adjustments || []).map((a) => ({ id: a._id, kind: a.kind, amount: a.amount, reason: a.reason, byName: a.byName, at: a.at })), effectiveFrom: ymd(t.effectiveFrom), effectiveTo: ymd(t.effectiveTo), updatedByName: t.updatedByName, updatedAt: t.updatedAt });

router.get('/employees/:id/tax', tax, async (req, res) => {
  const e = await loadEmp(req), fy = fyOf(req);
  const [t, last] = await Promise.all([EmployeeTaxDetail.findOne({ organizationId: req.org, employeeId: e._id, financialYear: fy }).lean(),
    PayrollStatutoryRecord.findOne({ organizationId: req.org, employeeId: e._id, financialYear: fy }).sort({ payrollMonth: -1 }).select('payrollMonth tds').lean()]);
  const regimes = await StatutoryRule.distinct('regime', { organizationId: req.org, ruleType: 'tds', status: 'active', financialYear: fy });
  res.json({ employee: { id: e._id, code: e.employeeId, name: `${e.firstName} ${e.lastName}` }, financialYear: fy, detail: detailView(t), statutoryInfo: infoView(e), pan: { onFile: !!e.panEnc }, regimes,
    estimate: last?.tds?.applicable ? { payrollMonth: last.payrollMonth, regime: last.tds.regime, taxableIncome: last.tds.taxableIncome, annualEstimatedIncome: last.tds.annualEstimatedIncome, estimatedAnnualTax: last.tds.estimatedAnnualTax, taxAlreadyDeducted: last.tds.taxAlreadyDeducted, remainingTax: last.tds.remainingTax, current: last.tds.current } : null });
});

router.put('/employees/:id/tax', tax, async (req, res) => {
  const e = await loadEmp(req), fy = fyOf(req), b = req.body, errors = {}, d = {};
  await YE.assertOpen(req.org, fy); // tax information of a closed year is what the year-end was reconciled on
  const old = await EmployeeTaxDetail.findOne({ organizationId: req.org, employeeId: e._id, financialYear: fy });
  if (b.regime !== undefined) {
    d.regime = str(b.regime, 30).toLowerCase();
    if (d.regime && !(await StatutoryRule.exists({ organizationId: req.org, ruleType: 'tds', status: 'active', financialYear: fy, regime: d.regime }))) errors.regime = `Regime '${d.regime}' is not configured for ${fy}`;
  }
  if (b.panStatus !== undefined) { if (!['', 'applied_for', 'not_available'].includes(b.panStatus)) errors.panStatus = 'Choose applied for or not available'; else d.panStatus = b.panStatus; }
  const money = (v, k) => { const n = Number(v ?? 0); if (!Number.isFinite(n) || n < 0 || n > 1e10) { errors[k] = 'Enter an amount, 0 or more'; return 0; } return Math.round(n * 100) / 100; };
  if (b.previousEmployment !== undefined) d.previousEmployment = { income: money(b.previousEmployment?.income, 'previousEmployment.income'), tds: money(b.previousEmployment?.tds, 'previousEmployment.tds'), employer: str(b.previousEmployment?.employer, 100) || undefined };
  if (b.otherIncome !== undefined) d.otherIncome = money(b.otherIncome, 'otherIncome');
  if (b.taxDeductedElsewhere !== undefined) d.taxDeductedElsewhere = money(b.taxDeductedElsewhere, 'taxDeductedElsewhere');
  if (b.declarations !== undefined) d.declarations = rows(b.declarations).slice(0, 50).map((x) => ({ section: str(x.section, 20).toUpperCase(), description: str(x.description, 120) || undefined, amount: money(x.amount, 'declarations'), status: ['declared', 'accepted', 'rejected'].includes(x.status) ? x.status : 'declared' })).filter((x) => x.section);
  if (b.documents !== undefined) d.documents = rows(b.documents).slice(0, 30).map((x) => ({ title: str(x.title, 100), docType: str(x.docType, 40) || undefined, reference: str(x.reference, 100) || undefined, note: str(x.note, 200) || undefined, addedByName: x.addedByName || req.user.name, addedAt: x.addedAt || new Date() })).filter((x) => x.title);
  for (const k of ['effectiveFrom', 'effectiveTo']) if (b[k] !== undefined) { if (blank(b[k])) d[k] = null; else { d[k] = day(b[k]); if (!d[k]) errors[k] = 'Use YYYY-MM-DD'; } }
  if (d.effectiveFrom && d.effectiveTo && d.effectiveTo < d.effectiveFrom) errors.effectiveTo = 'Must be on or after Effective From';
  if (Object.keys(errors).length) throw bad(errors);
  const view0 = detailView(old?.toObject?.() ?? old) || {};
  const sensitive = ['regime', 'previousEmployment', 'otherIncome', 'taxDeductedElsewhere', 'declarations'];
  const changed = Object.keys(d).filter((k) => JSON.stringify(JSON.parse(JSON.stringify(d[k] ?? null))) !== JSON.stringify(JSON.parse(JSON.stringify(old?.[k] ?? null))) && !(k === 'documents' && !d.documents.length && !old?.documents?.length));
  if (!changed.length && old) return res.json({ detail: detailView(old.toObject()) });
  const reason = old && changed.some((k) => sensitive.includes(k)) ? reasonOf(req) : str(req.body.reason, 300) || undefined;
  void view0;
  const doc = old || new EmployeeTaxDetail({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, financialYear: fy });
  Object.assign(doc, d, { updatedByName: req.user.name });
  try { await doc.save(); } catch (x) { if (x.code === 11000) throw new HttpError(409, 'Tax information for this employee and financial year was just created by someone else. Reload'); throw x; }
  await stale(req);
  await audit(req, 'Employee Tax Information Updated', { employee: e, detail: `Financial year: ${fy}; Fields: ${changed.join(', ')}`, reason });
  res.json({ detail: detailView(doc.toObject()) });
});

// a tax-related adjustment: income adds to taxable income, tax adds to the estimated annual tax; signed, always with a reason
router.post('/employees/:id/tax/adjustments', tax, async (req, res) => {
  const e = await loadEmp(req), fy = fyOf(req), reason = reasonOf(req);
  await YE.assertOpen(req.org, fy);
  const amount = Number(req.body.amount);
  if (!['income', 'tax'].includes(req.body.kind)) throw bad({ kind: 'Choose income or tax' });
  if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > 1e10) throw bad({ amount: 'Enter a non-zero amount (negative reduces)' });
  const doc = (await EmployeeTaxDetail.findOne({ organizationId: req.org, employeeId: e._id, financialYear: fy })) || new EmployeeTaxDetail({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, financialYear: fy });
  doc.adjustments.push({ kind: req.body.kind, amount: Math.round(amount * 100) / 100, reason, byName: req.user.name, at: new Date() }); doc.updatedByName = req.user.name; await doc.save();
  await stale(req);
  await audit(req, 'Employee Tax Adjustment Added', { employee: e, detail: `Financial year: ${fy}; Kind: ${req.body.kind}`, reason });
  res.status(201).json({ detail: detailView(doc.toObject()) });
});

router.put('/employees/:id/statutory-info', tax, async (req, res) => {
  const e = await loadEmp(req), b = req.body, errors = {}, cur = infoView(e), d = {};
  const id = (k, label, re, hint) => { if (b[k] === undefined) return; const v = str(b[k], 30).replace(/\s/g, ''); if (v && !re.test(v)) errors[k] = `${label}: ${hint}`; else d[k] = v || undefined; };
  id('uan', 'UAN', /^\d{12}$/, '12 digits'); id('pfNumber', 'PF number', /^[A-Za-z0-9/.-]{3,30}$/, 'letters, digits and / . -'); id('esiNumber', 'ESI number', /^\d{10,17}$/, '10 to 17 digits');
  for (const k of ['pfExempt', 'esiExempt', 'ptExempt']) if (b[k] !== undefined) d[k] = !!b[k];
  if (b.note !== undefined) d.note = str(b.note, 200) || undefined;
  if (Object.keys(errors).length) throw bad(errors);
  const changed = Object.keys(d).filter((k) => (d[k] ?? (typeof cur[k] === 'boolean' ? false : '')) !== cur[k]);
  if (!changed.length) return res.json(infoView(e));
  const reason = changed.some((k) => k.endsWith('Exempt')) ? reasonOf(req) : undefined;
  e.statutoryInfo = { ...(e.statutoryInfo?.toObject?.() || {}), ...d }; await e.save();
  await stale(req);
  await audit(req, 'Employee Statutory Information Updated', { employee: e, detail: `Fields: ${changed.join(', ')}`, reason });
  res.json(infoView(e));
});

// ---------------------------------------------------------------- statutory comparison with the previous payroll month
const METRICS = [['gross', 'Gross'], ['pf', 'PF'], ['esi', 'ESI'], ['pt', 'Professional Tax'], ['tds', 'TDS'], ['otherDeductions', 'Other deductions'], ['netPay', 'Net pay'], ['employerContributions', 'Employer contributions'], ['employerCost', 'Employer cost']];
const metricsOf = (r) => ({ gross: r.grossEarnings, pf: r.statutory?.pf || 0, esi: r.statutory?.esi || 0, pt: r.statutory?.pt || 0, tds: r.statutory?.tds || 0,
  otherDeductions: Math.round(((r.deductions?.employee || 0) + (r.deductions?.other || 0) + (r.deductions?.recoveries || 0) + (r.statutory?.lwf || 0)) * 100) / 100, netPay: r.netPay, employerContributions: r.totalEmployerContributions, employerCost: r.employerCost });
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const TYPE_LABEL = { pf: 'PF', esi: 'ESI', pt: 'Professional Tax', lwf: 'Labour Welfare Fund', tds: 'TDS' };

// What the system can tell about why a month differs for one employee
const reasonsFor = (c, p, cs, ps) => {
  const out = [];
  if (!p) return ['First payroll in the comparison: no previous month'];
  if (!c) return ['Not on this payroll (left, held out or no salary structure)'];
  if ((c.lop?.days || 0) !== (p.lop?.days || 0)) out.push(`Loss of pay changed from ${p.lop?.days || 0} to ${c.lop?.days || 0} day(s)`);
  if (c.proration?.employedDays !== p.proration?.employedDays) out.push(`Days employed changed from ${p.proration?.employedDays} to ${c.proration?.employedDays}`);
  const ids = (r) => (r.structure?.assignments || []).map((a) => String(a.id)).join(',');
  if (ids(c) !== ids(p)) out.push('Salary structure changed');
  const byType = (r) => (r.inputs || []).reduce((m, i) => m.set(i.type, (m.get(i.type) || 0) + i.amount), new Map());
  const ci = byType(c), pi = byType(p), changedIn = [...new Set([...ci.keys(), ...pi.keys()])].filter((k) => (ci.get(k) || 0) !== (pi.get(k) || 0));
  if (changedIn.length) out.push(`Payroll inputs changed: ${changedIn.map((k) => k.replace(/_/g, ' ')).join(', ')}`);
  const rv = (s) => new Map((s?.rules || []).map((x) => [x.type, `${x.id}:${x.version}`]));
  const cr = rv(cs), pr = rv(ps);
  for (const [t, v] of cr) if (pr.has(t) && pr.get(t) !== v) out.push(`${TYPE_LABEL[t] || t} rule changed to a newer version`);
  if (cs?.pf?.applicable && ps?.pf?.applicable && cs.pf.pfWage === ps.pf.pfWage && cs.pf.pfWage === cs.pf.wageCeiling) out.push('PF wage is at the ceiling in both months');
  if (cs?.pt?.slab && ps?.pt?.slab && (cs.pt.slab.amount !== ps.pt.slab?.amount)) out.push(`Professional Tax slab changed (${ps.pt.slab?.amount} to ${cs.pt.slab.amount})`);
  if (cs?.pt?.deducted === false && ps?.pt?.deducted) out.push('Professional Tax is not deducted in this month');
  if (cs?.tds?.regime !== ps?.tds?.regime && (cs?.tds || ps?.tds)) out.push(`Tax regime changed from ${ps?.tds?.regime || '—'} to ${cs?.tds?.regime || '—'}`);
  if (cs?.tds?.applicable && ps?.tds?.applicable) {
    if (cs.tds.estimatedAnnualTax !== ps.tds.estimatedAnnualTax) out.push(`Estimated annual tax changed from ${ps.tds.estimatedAnnualTax} to ${cs.tds.estimatedAnnualTax}`);
    if (cs.tds.remainingPeriods !== ps.tds.remainingPeriods) out.push(`Remaining payroll periods changed from ${ps.tds.remainingPeriods} to ${cs.tds.remainingPeriods}`);
  }
  if (cs?.esi && ps?.esi && cs.esi.applicable !== ps.esi.applicable) out.push(cs.esi.applicable ? 'Employee became ESI-eligible' : `No longer ESI-eligible: ${cs.esi.reason || 'wage above the limit'}`);
  return out;
};

router.get('/periods/:id/comparison', cfg, async (req, res) => {
  const p = isId(req.params.id) && (await PayrollPeriod.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!p) throw new HttpError(404, 'Payroll period not found');
  const pct = Math.max(0, Number(req.query.pct ?? 10)), min = Math.max(0, Number(req.query.min ?? 100));
  const prev = await PayrollPeriod.findOne({ organizationId: req.org, payrollMonth: { $lt: p.payrollMonth }, status: { $in: ACTIVE_PERIOD.filter((s) => !['draft', 'processing', 'failed'].includes(s)) } }).sort({ payrollMonth: -1 }).lean();
  const period = { id: p._id, payrollMonth: p.payrollMonth, status: p.status };
  if (!prev) return res.json({ period, previous: null, metrics: METRICS.map(([key, label]) => ({ key, label })), totals: {}, items: [], total: 0, thresholds: { pct, min } });
  const sel = '-calcHistory -attendance -leave';
  const [cur, old, cs, ps] = await Promise.all([PayrollRecord.find({ organizationId: req.org, payrollPeriodId: p._id }).select(sel).lean(), PayrollRecord.find({ organizationId: req.org, payrollPeriodId: prev._id }).select(sel).lean(),
    PayrollStatutoryRecord.find({ organizationId: req.org, payrollPeriodId: p._id }).lean(), PayrollStatutoryRecord.find({ organizationId: req.org, payrollPeriodId: prev._id }).lean()]);
  const idx = (a, k = 'employeeId') => new Map(a.map((x) => [String(x[k]), x]));
  const C = idx(cur), P = idx(old), CS = idx(cs), PS = idx(ps);
  const totals = Object.fromEntries(METRICS.map(([k]) => [k, { current: 0, previous: 0 }]));
  const sig = (a, b) => { const d = a - b; return { current: a, previous: b, change: r2(d), pct: b ? r2((d / Math.abs(b)) * 100) : (a ? null : 0), significant: Math.abs(d) >= min && (b ? Math.abs(d / b) * 100 >= pct : true) }; };
  const items = [];
  for (const k of new Set([...C.keys(), ...P.keys()])) {
    const c = C.get(k), o = P.get(k), mc = c ? metricsOf(c) : null, mp = o ? metricsOf(o) : null;
    const cells = {}; let any = false, significant = !c || !o;
    for (const [m] of METRICS) { totals[m].current += mc?.[m] || 0; totals[m].previous += mp?.[m] || 0; cells[m] = sig(mc?.[m] || 0, mp?.[m] || 0); if (cells[m].change) any = true; if (cells[m].significant && cells[m].change) significant = true; }
    if (!any && c && o) continue; // unchanged: not listed
    const e = (c || o).employee || {};
    items.push({ employeeId: c?.employeeId || o.employeeId, code: e.code, name: e.name, department: e.department, state: !o ? 'new' : !c ? 'removed' : 'changed', significant, cells, reasons: significant ? reasonsFor(c, o, CS.get(k), PS.get(k)) : [] });
  }
  items.sort((a, b) => Number(b.significant) - Number(a.significant) || String(a.code).localeCompare(String(b.code)));
  const { limit, page, skip } = paging(req.query, 200);
  const filtered = req.query.significant === 'true' ? items.filter((i) => i.significant) : items;
  res.json({ period, previous: { id: prev._id, payrollMonth: prev.payrollMonth, status: prev.status }, metrics: METRICS.map(([key, label]) => ({ key, label })), thresholds: { pct, min },
    totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, sig(r2(v.current), r2(v.previous))])), total: filtered.length, page, pages: Math.max(1, Math.ceil(filtered.length / limit)), items: filtered.slice(skip, skip + limit) });
});

module.exports = router;
