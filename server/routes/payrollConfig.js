// Payroll Configuration & Rules Center (Phase 6). Super Admin only (PERMISSIONS.payrollConfig, checked on the server for every route).
// This router manages the configuration that did not exist before (versioned frequency / cut-off / proration / rounding / lock settings and the payroll
// behaviour of CTC components) and gives one read-only view over what other modules own (statutory and tax rules, minimum wage, FnF, payroll settings).
// It never calculates payroll. Audit entries name the configuration and its fields; the old and new values go to the change log (payroll_rule_versions).
const router = require('express').Router();
const { PayrollConfiguration, PayrollRuleVersion, PayrollConfig, PayrollPeriod, PayrollRecord, PayrollStatutoryRecord, StatutoryRule, PfConfig, WageRule, CtcComponent, FnfConfig,
  PAYROLL_CONFIG_TYPES, CLOSED_PERIOD } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId } = require('../lib');
const PC = require('../payrollConfig');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const guard = can('payrollConfig');
router.use(guard);

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const reasonOf = (req) => { const r = str(req.body?.reason); if (r.length < 3) throw bad({ reason: 'A reason is required' }); return r; };
const typeOf = (req) => { if (!PAYROLL_CONFIG_TYPES.includes(req.params.type)) throw new HttpError(404, 'Unknown configuration type'); return req.params.type; };
const verr = (errors) => bad(Object.fromEntries(errors.map((e) => [e.field, e.message])));
const view = (d) => ({ id: d._id, type: d.configurationType, version: d.version, data: d.data, effectiveFrom: PC.ymd(d.effectiveFrom), effectiveTo: d.effectiveTo ? PC.ymd(d.effectiveTo) : null, status: d.status,
  reason: d.reason, restoredFrom: d.restoredFrom, createdByName: d.createdByName, createdAt: d.createdAt, activatedAt: d.activatedAt, activatedByName: d.activatedByName });
const load = async (req) => {
  const d = isId(req.params.id) && (await PayrollConfiguration.findOne({ _id: req.params.id, organizationId: req.org, configurationType: typeOf(req) }));
  if (!d) throw new HttpError(404, 'Configuration version not found');
  return d;
};
const effDate = (v) => (PC.isDay(String(v)) ? PC.day(v) : null);
const note = (req, type, d, action, extra = {}) => PC.logChange(req, { configurationType: type, configurationId: String(d._id), version: d.version, effectiveFrom: d.effectiveFrom, status: d.status, ...extra, action });
const stale = (req, from) => PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review'] }, endDate: { $gte: from } }, { needsRecalc: true }); // calculated results no longer match

router.get('/meta', (_req, res) => res.json({ types: PAYROLL_CONFIG_TYPES.map((t) => ({ type: t, label: PC.LABELS[t], defaults: PC.DEFAULTS[t]() })), frequencies: PC.FREQUENCIES, paymentModes: PC.PAYMENT_MODES, roundMethods: PC.ROUND_METHODS, cutActions: PC.CUT_ACTIONS,
  cutCategories: PC.CUT_CATEGORIES, prorationCases: PC.PRORATION_CASES, prorationBases: require('../models').PROMETHOD, lockFlags: PC.LOCK_FLAGS, behaviorFlags: PC.BEHAVIOR_FLAGS }));

// ---------------------------------------------------------------- dashboard: one row per configuration area
const row = (key, label, o) => ({ key, label, status: 'default', effectiveFrom: null, updatedAt: null, updatedByName: null, version: null, source: 'versioned', ...o });
router.get('/dashboard', async (req, res) => {
  const org = req.org, now = new Date();
  const [versions, periods, comps, stat, pf, wages, fnf, pcfg] = await Promise.all([
    Promise.all(PAYROLL_CONFIG_TYPES.map(async (t) => [t, await PayrollConfiguration.findOne({ organizationId: org, configurationType: t, status: { $in: ['active', 'superseded'] }, effectiveFrom: { $lte: now }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: now } }] }).sort({ effectiveFrom: -1 }).lean()])),
    PayrollPeriod.find({ organizationId: org, status: { $ne: 'cancelled' } }).select('payrollMonth status startDate updatedAt createdByName').sort({ startDate: -1 }).lean(),
    CtcComponent.find({ organizationId: org }).select('updatedAt updatedByName status payrollBehavior').sort({ updatedAt: -1 }).lean(),
    StatutoryRule.find({ organizationId: org }).select('ruleType status version effectiveFrom updatedAt updatedByName').sort({ updatedAt: -1 }).lean(),
    PfConfig.find({ organizationId: org }).select('status version effectiveFrom updatedAt updatedByName').sort({ updatedAt: -1 }).lean(),
    WageRule.find({ organizationId: org }).select('status effectiveFrom updatedAt updatedByName source').sort({ updatedAt: -1 }).lean(),
    FnfConfig.findOne({ organizationId: org }).lean(), PayrollConfig.findOne({ organizationId: org }).lean(),
  ]);
  const byType = Object.fromEntries(versions), rows = [];
  rows.push(row('calendar', 'Payroll calendar', { status: periods.length ? 'active' : 'not configured', effectiveFrom: periods.length ? PC.ymd(periods[periods.length - 1].startDate) : null, updatedAt: periods[0]?.updatedAt, version: null,
    source: 'periods', summary: `${periods.length} period(s); ${periods.filter((p) => new Date(p.startDate) > now).length} in the future` }));
  const v = (key, label) => rows.push(row(key, label, byType[key] ? { status: 'active', effectiveFrom: PC.ymd(byType[key].effectiveFrom), updatedAt: byType[key].updatedAt, updatedByName: byType[key].activatedByName || byType[key].createdByName, version: byType[key].version } : { status: 'default', summary: 'Built-in default in use' }));
  v('frequency', 'Payroll frequency and payment date rules'); v('cutoffs', 'Payroll cut-offs'); v('proration', 'Proration'); v('rounding', 'Rounding');
  rows.push(row('components', 'Payroll components', { status: comps.length ? 'active' : 'not configured', updatedAt: comps[0]?.updatedAt, updatedByName: comps[0]?.updatedByName, source: 'components', summary: `${comps.length} component(s) from the CTC master; ${comps.filter((c) => c.payrollBehavior).length} with payroll behaviour set` }));
  const act = (list) => list.filter((x) => x.status === 'active'), latest = (list) => list[0];
  const statRules = stat.filter((r) => r.ruleType !== 'tds'), tax = stat.filter((r) => r.ruleType === 'tds');
  const sum = (key, label, list, extra, link) => rows.push(row(key, label, { status: act(list).length ? 'active' : 'not configured', effectiveFrom: act(list).length ? PC.ymd(act(list).map((x) => x.effectiveFrom).sort()[act(list).length - 1]) : null,
    updatedAt: latest(list)?.updatedAt, updatedByName: latest(list)?.updatedByName, version: Math.max(0, ...list.map((x) => x.version || 1)) || null, source: 'link', link, summary: `${act(list).length} active rule(s)${extra || ''}` }));
  sum('statutory', 'Statutory configuration (PF, ESI, PT, LWF)', [...pf, ...statRules], '', 'statutory-config');
  sum('tax', 'Tax configuration (TDS)', tax, '', 'statutory-config');
  rows.push(row('minimumWage', 'Minimum wage', { status: act(wages).length ? 'active' : 'not configured', effectiveFrom: act(wages).length ? PC.ymd(act(wages).map((x) => x.effectiveFrom).sort()[0]) : null, updatedAt: latest(wages)?.updatedAt, updatedByName: latest(wages)?.updatedByName,
    source: 'link', link: 'minimum-wage', summary: `${act(wages).length} active rule(s): ${act(wages).filter((w) => w.source).length} from the dataset, ${act(wages).filter((w) => !w.source).length} organization-level` }));
  rows.push(row('processing', 'Payroll processing settings', { status: 'active', updatedAt: pcfg?.updatedAt, updatedByName: null, source: 'processing', summary: pcfg ? `Existing proration method: ${pcfg.prorationMethod}` : 'Defaults' }));
  v('lock', 'Payroll lock');
  rows.push(row('fnf', 'FnF settings', { status: fnf ? 'active' : 'not configured', updatedAt: fnf?.updatedAt, updatedByName: fnf?.updatedByName, source: 'link', link: 'fnf', summary: fnf ? `Notice period ${fnf.noticePeriodDays} day(s); ${(fnf.leaveEncashment || []).filter((e) => e.enabled !== false).length} leave type(s) encashable` : 'Not configured' }));
  res.json({ items: rows, check: await PC.checkAll(org) });
});

// ---------------------------------------------------------------- versioned configuration
router.get('/types/:type', async (req, res) => {
  const type = typeOf(req), now = new Date();
  const [items, current] = await Promise.all([PayrollConfiguration.find({ organizationId: req.org, configurationType: type }).sort({ version: -1 }).limit(100).lean(), PC.resolve(req.org, type, now)]);
  res.json({ type, label: PC.LABELS[type], items: items.map(view), current: { version: current.version, configured: current.configured, data: current.data, effectiveFrom: current.effectiveFrom } });
});
router.get('/types/:type/effective', async (req, res) => {
  const type = typeOf(req), asOf = req.query.asOf ? effDate(req.query.asOf) : new Date();
  if (!asOf) throw bad({ asOf: 'Use YYYY-MM-DD' });
  res.json(await PC.resolve(req.org, type, asOf));
});
router.post('/types/:type', async (req, res) => {
  const type = typeOf(req), b = req.body || {}, from = effDate(b.effectiveFrom), reason = reasonOf(req);
  if (!from) throw bad({ effectiveFrom: 'Effective date is required (YYYY-MM-DD)' });
  const { data, errors } = PC.normalize(type, b.data);
  if (errors.length) throw verr(errors);
  const last = await PayrollConfiguration.findOne({ organizationId: req.org, configurationType: type }).sort({ version: -1 }).select('version').lean();
  let d;
  try { d = await PayrollConfiguration.create({ organizationId: req.org, configurationType: type, version: (last?.version || 0) + 1, data, effectiveFrom: from, status: 'draft', reason, createdBy: req.user._id, createdByName: req.user.name }); }
  catch (e) { if (e.code === 11000) throw new HttpError(409, 'Another version was created at the same time. Reload and try again'); throw e; }
  await note(req, type, d, 'created', { newValue: data, reason });
  await audit(req, 'Payroll Configuration Version Created', { detail: `Type: ${type}; Version ${d.version}; From: ${PC.ymd(from)}`, reason });
  res.status(201).json(view(d));
});
router.put('/types/:type/:id', async (req, res) => {
  const d = await load(req), b = req.body || {}, reason = reasonOf(req);
  if (d.status !== 'draft') throw new HttpError(409, 'Only a draft can be edited. Create a new version to change an active configuration');
  const { data, errors } = PC.normalize(d.configurationType, b.data ?? d.data);
  if (errors.length) throw verr(errors);
  const from = b.effectiveFrom !== undefined ? effDate(b.effectiveFrom) : d.effectiveFrom;
  if (!from) throw bad({ effectiveFrom: 'Effective date is required (YYYY-MM-DD)' });
  const before = { data: d.data, effectiveFrom: PC.ymd(d.effectiveFrom) };
  Object.assign(d, { data, effectiveFrom: from, reason }); d.markModified('data'); await d.save();
  await note(req, d.configurationType, d, 'edited', { previousValue: before, newValue: { data, effectiveFrom: PC.ymd(from) }, reason });
  await audit(req, 'Payroll Configuration Draft Edited', { detail: `Type: ${d.configurationType}; Version ${d.version}`, reason });
  res.json(view(d));
});
router.post('/types/:type/:id/validate', async (req, res) => { const d = await load(req); res.json(await PC.validateVersion(req.org, d.configurationType, d)); });
router.post('/types/:type/:id/preview', async (req, res) => { const d = await load(req); res.json({ ...(await PC.validateVersion(req.org, d.configurationType, d)), preview: await PC.preview(req.org, d.configurationType, d) }); });

router.post('/types/:type/:id/activate', async (req, res) => {
  const d = await load(req), reason = reasonOf(req);
  if (!['draft', 'inactive'].includes(d.status)) throw new HttpError(409, `This version is ${d.status}; only a draft can be activated`);
  const v = await PC.validateVersion(req.org, d.configurationType, d);
  if (!v.valid) throw bad(Object.fromEntries(v.errors.map((e) => [e.field, e.message])), 'This configuration is not valid and was not activated');
  const prev = await PayrollConfiguration.findOne({ organizationId: req.org, configurationType: d.configurationType, status: 'active', _id: { $ne: d._id } }).sort({ effectiveFrom: -1 });
  const u = await PayrollConfiguration.findOneAndUpdate({ _id: d._id, organizationId: req.org, status: { $in: ['draft', 'inactive'] } }, { status: 'active', effectiveTo: null, activatedAt: new Date(), activatedByName: req.user.name }, { new: true });
  if (!u) throw new HttpError(409, 'This version just changed. Reload and try again');
  if (prev) await PayrollConfiguration.updateOne({ _id: prev._id, organizationId: req.org }, { status: 'superseded', effectiveTo: PC.addDays(d.effectiveFrom, -1) }); // the earlier version stops the day before
  await stale(req, d.effectiveFrom);
  await note(req, d.configurationType, u, 'activated', { previousValue: prev ? { version: prev.version, data: prev.data } : null, newValue: u.data, reason });
  await audit(req, 'Payroll Configuration Activated', { detail: `Type: ${d.configurationType}; Version ${u.version}; From: ${PC.ymd(u.effectiveFrom)}`, reason });
  res.json({ ...view(u), warnings: v.warnings });
});
router.post('/types/:type/:id/deactivate', async (req, res) => {
  const d = await load(req), reason = reasonOf(req);
  if (!['active', 'superseded'].includes(d.status)) throw new HttpError(409, 'Only an active configuration can be deactivated');
  const latest = await PayrollConfiguration.findOne({ organizationId: req.org, configurationType: d.configurationType, status: { $in: ['active', 'superseded'] } }).sort({ effectiveFrom: -1 }).select('_id').lean();
  if (String(latest._id) !== String(d._id)) throw new HttpError(409, 'Only the latest version can be deactivated; earlier versions are history');
  d.status = 'inactive'; await d.save();
  await PayrollConfiguration.updateOne({ organizationId: req.org, configurationType: d.configurationType, status: 'superseded', effectiveTo: PC.addDays(d.effectiveFrom, -1) }, { status: 'active', effectiveTo: null }); // the version it replaced applies again
  await stale(req, d.effectiveFrom);
  await note(req, d.configurationType, d, 'deactivated', { previousValue: d.data, reason });
  await audit(req, 'Payroll Configuration Deactivated', { detail: `Type: ${d.configurationType}; Version ${d.version}`, reason });
  res.json({ ...view(d), note: 'Payroll falls back to the earlier version or the built-in default for dates after this version took effect. Finalized payroll is unchanged.' });
});
// Restore: copy an earlier version into a new draft. It takes effect only when that draft is activated.
router.post('/types/:type/:id/restore', async (req, res) => {
  const old = await load(req), reason = reasonOf(req), from = effDate(req.body?.effectiveFrom);
  if (!from) throw bad({ effectiveFrom: 'Effective date is required (YYYY-MM-DD)' });
  const last = await PayrollConfiguration.findOne({ organizationId: req.org, configurationType: old.configurationType }).sort({ version: -1 }).select('version').lean();
  const d = await PayrollConfiguration.create({ organizationId: req.org, configurationType: old.configurationType, version: last.version + 1, data: old.data, effectiveFrom: from, status: 'draft', reason, restoredFrom: old.version, createdBy: req.user._id, createdByName: req.user.name });
  await note(req, d.configurationType, d, 'restored', { newValue: d.data, reason: `Restored from version ${old.version}: ${reason}` });
  await audit(req, 'Payroll Configuration Restored', { detail: `Type: ${d.configurationType}; Version ${old.version} copied to draft ${d.version}`, reason });
  res.status(201).json(view(d));
});

// ---------------------------------------------------------------- change history
router.get('/history', async (req, res) => {
  const f = { organizationId: req.org };
  if (req.query.type) f.configurationType = str(req.query.type, 30);
  if (req.query.id) f.configurationId = str(req.query.id, 40);
  const items = await PayrollRuleVersion.find(f).sort({ changedAt: -1 }).limit(Math.min(parseInt(req.query.limit) || 100, 500)).lean();
  res.json({ items: items.map((h) => ({ id: h._id, type: h.configurationType, configurationId: h.configurationId, version: h.version, action: h.action, previousValue: h.previousValue, newValue: h.newValue, effectiveFrom: h.effectiveFrom && PC.ymd(h.effectiveFrom), status: h.status, reason: h.reason, changedByName: h.changedByName, changedAt: h.changedAt })) });
});

// ---------------------------------------------------------------- component payroll behaviour (on the existing CTC components)
router.get('/components', async (req, res) => {
  const [items, use] = await Promise.all([CtcComponent.find({ organizationId: req.org }).sort({ displayOrder: 1, code: 1 }).lean(), PC.statutoryUse(req.org)]);
  res.json({ flags: PC.BEHAVIOR_FLAGS, items: items.map((c) => ({ code: c.code, name: c.name, type: c.type, category: c.category, frequency: c.frequency, status: c.status, behavior: PC.behaviorOf(c), configured: !!c.payrollBehavior,
    employerContribution: c.type === 'employer_contribution' || c.statutory?.side === 'employer', // from the CTC master
    appliesTo: { pf: use.pf.has(c.code), esi: use.esi.has(c.code), pt: use.pt.has(c.code), tds: use.tds.has(c.code), lwf: use.lwf.has(c.code) }, // read from the statutory configuration, changed there
    updatedAt: c.updatedAt, updatedByName: c.updatedByName })) });
});
router.put('/components/:code', async (req, res) => {
  const c = await CtcComponent.findOne({ organizationId: req.org, code: str(req.params.code, 30).toUpperCase() });
  if (!c) throw new HttpError(404, 'Component not found');
  const reason = reasonOf(req), { data, errors } = PC.normalizeBehavior(req.body?.behavior);
  if (errors.length) throw verr(errors);
  const before = PC.behaviorOf(c), after = { ...before, ...data };
  c.payrollBehavior = after; c.updatedByName = req.user.name; c.markModified('payrollBehavior'); await c.save();
  await stale(req, new Date(0));
  await PC.logChange(req, { configurationType: 'component', configurationId: c.code, action: 'updated', previousValue: before, newValue: after, status: c.status, reason });
  await audit(req, 'Payroll Component Behaviour Changed', { detail: `Component: ${c.code}; Fields: ${PC.diff(before, after).map((x) => x.field).join(', ') || 'none'}`, reason });
  res.json({ code: c.code, behavior: after });
});

// ---------------------------------------------------------------- minimum wage: the existing dataset and the result stored with each payroll record
router.get('/minimum-wage', async (req, res) => {
  const rules = await WageRule.find({ organizationId: req.org }).select('state zone employmentCategory skillCategory jobCategory minimumWage wagePeriod effectiveFrom effectiveTo status enforcement source').sort({ state: 1, effectiveFrom: -1 }).limit(500).lean();
  const out = { rules: rules.map((r) => ({ id: r._id, state: r.state, zone: r.zone, employmentCategory: r.employmentCategory, skillCategory: r.skillCategory, jobCategory: r.jobCategory, minimumWage: r.minimumWage, wagePeriod: r.wagePeriod, effectiveFrom: PC.ymd(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? PC.ymd(r.effectiveTo) : null, status: r.status, enforcement: r.enforcement, origin: r.source ? `Dataset (${r.source})` : 'Organization override' })) };
  if (isId(req.query.periodId)) {
    const p = await PayrollPeriod.findOne({ _id: req.query.periodId, organizationId: req.org }).select('payrollMonth').lean();
    if (!p) throw new HttpError(404, 'Payroll period not found');
    const recs = await PayrollStatutoryRecord.find({ organizationId: req.org, payrollPeriodId: p._id }).select('employeeId employeeCode minimumWage').lean();
    const counts = {};
    for (const r of recs) { const s = r.minimumWage?.status || 'Not checked'; counts[s] = (counts[s] || 0) + 1; }
    out.period = { payrollMonth: p.payrollMonth, counts, rows: recs.filter((r) => r.minimumWage && r.minimumWage.status !== 'Compliant').map((r) => ({ employeeCode: r.employeeCode, status: r.minimumWage.status, applicableMinimumWage: r.minimumWage.applicableMinimumWage, wagePeriod: r.minimumWage.wagePeriod, calculatedWage: r.minimumWage.calculatedWage,
      difference: r.minimumWage.difference, ruleId: r.minimumWage.rule?.id, action: r.minimumWage.action })) };
  }
  res.json(out);
});

// ---------------------------------------------------------------- what a payroll run used (historical protection)
router.get('/references', async (req, res) => {
  if (!isId(req.query.periodId)) throw bad({ periodId: 'Choose a payroll period' });
  const p = await PayrollPeriod.findOne({ _id: req.query.periodId, organizationId: req.org }).select('payrollMonth status config lastCalculatedAt').lean();
  if (!p) throw new HttpError(404, 'Payroll period not found');
  const out = { payrollMonth: p.payrollMonth, status: p.status, calculatedAt: p.lastCalculatedAt, periodConfiguration: p.config?.refs || null };
  if (isId(req.query.employeeId)) out.record = (await PayrollRecord.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: req.query.employeeId }).select('configRefs calcVersion roundingAdjustment').lean()) || null;
  res.json(out);
});

router.get('/check', async (req, res) => res.json(await PC.checkAll(req.org)));

module.exports = router;
