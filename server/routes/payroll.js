// Payroll (Phase 1). Every route is tenant-scoped (organizationId always comes from the session, never the request), checked against the
// caller's role on the server, and audited. Only the Super Admin holds payroll permissions; see PERMISSIONS.payrollView / payrollManage in lib.js.
const router = require('express').Router();
const { PayrollPeriod, PayrollRecord, PayrollInput, PayrollException, PayrollConfig, PayrollStatutoryRecord, Employee, Master, PAYROLL_INPUT_TYPES, STATUTORY_TARGETS, PROMETHOD, ACTIVE_PERIOD } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const P = require('../payroll');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const view = can('payrollView'), manage = can('payrollManage');

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const dayOf = (v) => { const s = String(v ?? ''); const d = new Date(s + 'T00:00:00.000Z'); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? d : undefined; };
const reasonOf = (req, min = 3) => { const r = str(req.body?.reason); if (r.length < min) throw bad({ reason: 'A reason is required' }); return r; };
const who = (req) => ({ by: req.user._id, byName: req.user.name });

const periodView = (p) => ({ id: p._id, payrollMonth: p.payrollMonth, financialYear: p.financialYear, startDate: ymd(p.startDate), endDate: ymd(p.endDate), cutoffDate: ymd(p.cutoffDate), paymentDate: ymd(p.paymentDate), status: p.status,
  needsRecalc: !!p.needsRecalc, calcCount: p.calcCount || 0, lastCalculatedAt: p.lastCalculatedAt, lastCalculatedByName: p.lastCalculatedByName, summary: p.summary || {}, config: p.config, reopened: p.reopened || [], statusHistory: p.statusHistory || [], createdByName: p.createdByName, createdAt: p.createdAt, updatedAt: p.updatedAt });
const loadPeriod = async (req, id = req.params.id) => {
  const p = isId(id) && (await PayrollPeriod.findOne({ _id: id, organizationId: req.org }));
  if (!p) throw new HttpError(404, 'Payroll period not found');
  return p;
};
// Moves a period from one of `from` to `to`, atomically: two people (or two clicks) cannot both make the same move.
const move = async (req, p, from, to, { reason, set = {} } = {}) => {
  const u = await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: { $in: from } },
    { $set: { status: to, ...set }, $push: { statusHistory: { from: p.status, to, at: new Date(), ...who(req), reason } } }, { new: true });
  if (!u) throw new HttpError(409, `This payroll period is ${p.status === 'finalized' ? 'finalized and read-only' : `${p.status.replace('_', ' ')}`}; it cannot move to ${to.replace('_', ' ')} from here. Reload and try again`);
  return u;
};
const audited = (req, p, action, extra = {}) => audit(req, action, { payrollMonth: p.payrollMonth, ...extra });

// ---------------------------------------------------------------- configuration
const cfgView = (c) => ({ prorationMethod: c.prorationMethod, fixedDays: c.fixedDays, requireBankInfo: c.requireBankInfo, requireStatutoryInfo: !!c.requireStatutoryInfo, includedEmployeeTypes: (c.includedEmployeeTypes || []).map(String), methods: PROMETHOD });
router.get('/config', view, async (req, res) => res.json(cfgView(await P.getConfig(req.org))));
router.put('/config', manage, async (req, res) => {
  const b = req.body, errors = {}, d = {};
  if (!PROMETHOD.includes(b.prorationMethod)) errors.prorationMethod = 'Choose how a partial month is divided'; else d.prorationMethod = b.prorationMethod;
  d.fixedDays = Number(b.fixedDays ?? 30); if (!Number.isInteger(d.fixedDays) || d.fixedDays < 1 || d.fixedDays > 31) errors.fixedDays = 'Whole number, 1 to 31';
  d.requireBankInfo = !!b.requireBankInfo; d.requireStatutoryInfo = !!b.requireStatutoryInfo;
  const types = (Array.isArray(b.includedEmployeeTypes) ? b.includedEmployeeTypes : []).filter(isId);
  d.includedEmployeeTypes = types;
  if (types.length && (await Master.countDocuments({ organizationId: req.org, kind: 'employeeType', _id: { $in: types } })) !== types.length) errors.includedEmployeeTypes = 'Unknown employee type';
  if (Object.keys(errors).length) throw bad(errors);
  const c = await PayrollConfig.findOneAndUpdate({ organizationId: req.org }, { $set: d, $setOnInsert: { organizationId: req.org } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  await PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review'] } }, { needsRecalc: true }); // calculated results no longer match the settings
  await audit(req, 'Payroll Configuration Updated', { detail: 'Fields: prorationMethod, fixedDays, requireBankInfo, requireStatutoryInfo, includedEmployeeTypes' });
  res.json(cfgView(c));
});

// ---------------------------------------------------------------- periods
router.get('/periods', view, async (req, res) => {
  const f = { organizationId: req.org };
  if (req.query.status) f.status = str(req.query.status, 20);
  if (req.query.financialYear) f.financialYear = str(req.query.financialYear, 10);
  const { limit, page, skip } = paging(req.query, 100);
  const [items, total] = await Promise.all([PayrollPeriod.find(f).sort({ startDate: -1 }).skip(skip).limit(limit).lean(), PayrollPeriod.countDocuments(f)]);
  res.json({ items: items.map(periodView), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

router.post('/periods', manage, async (req, res) => {
  const b = req.body, errors = {};
  const startDate = dayOf(b.startDate), endDate = dayOf(b.endDate), cutoffDate = dayOf(b.cutoffDate), paymentDate = dayOf(b.paymentDate);
  if (!startDate) errors.startDate = 'Required (YYYY-MM-DD)';
  if (!endDate) errors.endDate = 'Required (YYYY-MM-DD)';
  if (!cutoffDate) errors.cutoffDate = 'Required (YYYY-MM-DD)';
  if (!paymentDate) errors.paymentDate = 'Required (YYYY-MM-DD)';
  if (startDate && endDate && endDate < startDate) errors.endDate = 'Must be on or after the start date';
  if (startDate && endDate && (endDate - startDate) / 864e5 > 61) errors.endDate = 'A payroll period is at most about two months';
  if (startDate && cutoffDate && cutoffDate < startDate) errors.cutoffDate = 'Must be on or after the start date';
  if (cutoffDate && paymentDate && paymentDate < cutoffDate) errors.paymentDate = 'Must be on or after the cutoff date';
  const month = str(b.payrollMonth, 7) || (startDate ? ymd(startDate).slice(0, 7) : '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) errors.payrollMonth = 'Use YYYY-MM';
  const org = await require('../models').Organization.findById(req.org).select('financialYearStartMonth').lean();
  const fy = str(b.financialYear, 10) || (startDate ? P.financialYearOf(ymd(startDate), org?.financialYearStartMonth) : '');
  if (!/^\d{4}(-\d{2})?$/.test(fy)) errors.financialYear = 'Use a format like 2026-27';
  if (Object.keys(errors).length) throw bad(errors);
  const clash = await PayrollPeriod.findOne({ organizationId: req.org, status: { $in: ACTIVE_PERIOD }, $or: [{ payrollMonth: month }, { startDate: { $lte: endDate }, endDate: { $gte: startDate } }] }).lean();
  if (clash) throw new HttpError(409, clash.payrollMonth === month ? `A payroll period for ${month} already exists` : `These dates overlap the payroll period for ${clash.payrollMonth} (${ymd(clash.startDate)} to ${ymd(clash.endDate)})`, { startDate: 'Overlaps an existing payroll period' });
  let p;
  try { p = await PayrollPeriod.create({ organizationId: req.org, payrollMonth: month, financialYear: fy, startDate, endDate, cutoffDate, paymentDate, status: 'draft', createdBy: req.user._id, createdByName: req.user.name, statusHistory: [{ from: null, to: 'draft', at: new Date(), ...who(req) }] }); }
  catch (e) { if (e.code === 11000) throw new HttpError(409, `A payroll period for ${month} already exists`); throw e; }
  await audited(req, p, 'Payroll Period Created', { detail: `Month: ${month}; ${ymd(startDate)} to ${ymd(endDate)}` });
  res.status(201).json(periodView(p));
});

router.get('/periods/:id', view, async (req, res) => res.json(periodView(await loadPeriod(req))));

// ---------------------------------------------------------------- eligibility (shown before processing)
router.get('/periods/:id/eligibility', view, async (req, res) => {
  const p = await loadPeriod(req), list = await P.eligibility(req.org, p, await P.getConfig(req.org));
  const { q, filter } = req.query, s = str(q, 60).toLowerCase();
  let rows = list;
  if (filter === 'eligible') rows = rows.filter((r) => r.eligible); else if (filter === 'excluded') rows = rows.filter((r) => !r.eligible);
  if (s) rows = rows.filter((r) => `${r.view.code} ${r.view.name} ${r.view.department}`.toLowerCase().includes(s));
  const { limit, page, skip } = paging(req.query, 200);
  res.json({ eligible: list.filter((r) => r.eligible).length, excluded: list.filter((r) => !r.eligible).length, total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / limit)),
    items: rows.slice(skip, skip + limit).map((r) => ({ ...r.view, eligible: r.eligible, reasons: r.reasons, flags: r.flags, payrollEligible: r.e.payrollEligible !== false, window: r.window })) });
});

router.put('/employees/:id/eligibility', manage, async (req, res) => {
  const e = isId(req.params.id) && (await Employee.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!e) throw new HttpError(404, 'Employee not found');
  if (typeof req.body.eligible !== 'boolean') throw bad({ eligible: 'Choose include or exclude' });
  const reason = reasonOf(req);
  if (await PayrollPeriod.exists({ organizationId: req.org, status: 'processing' })) throw new HttpError(409, 'Payroll is being processed; try again in a moment');
  e.payrollEligible = req.body.eligible; await e.save();
  await PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review'] } }, { needsRecalc: true });
  await audit(req, req.body.eligible ? 'Payroll Eligibility Restored' : 'Payroll Eligibility Removed', { employee: e, reason });
  res.json({ id: e._id, payrollEligible: e.payrollEligible });
});

// ---------------------------------------------------------------- processing and status flow
const runCalc = async (req, p, from, recalculation) => {
  const reason = str(req.body?.reason) || undefined;
  if (recalculation && !from.includes(p.status)) throw new HttpError(409, `A ${p.status.replace('_', ' ')} payroll cannot be recalculated${p.status === 'finalized' ? '. Reopen it first' : ''}`);
  const locked = await move(req, p, from, 'processing', { reason });
  try {
    const out = await P.processPeriod(req.org, locked, req.user, { reason, recalculation });
    const done = await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: 'processing' },
      { $set: { status: 'calculated', needsRecalc: false, lastCalculatedAt: out.calculatedAt, lastCalculatedBy: req.user._id, lastCalculatedByName: req.user.name, summary: out.summary, config: out.config }, $inc: { calcCount: 1 }, $push: { statusHistory: { from: 'processing', to: 'calculated', at: new Date(), ...who(req) } } }, { new: true });
    await audited(req, p, recalculation ? 'Payroll Recalculated' : 'Payroll Processed', { detail: `Employees: ${out.eligible}; Errors: ${out.summary.employeesWithErrors}`, reason });
    if (recalculation) await audited(req, p, 'Payroll Statutory Recalculated', { detail: `Employees: ${out.eligible}; Statutory exceptions open: ${out.summary.statutoryExceptions ?? 0}`, reason });
    return done;
  } catch (e) {
    await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org, status: 'processing' }, { $set: { status: p.status } }); // back to where it was; nothing half-processed is exposed as calculated
    throw e;
  }
};
router.post('/periods/:id/process', manage, async (req, res) => res.json(periodView(await runCalc(req, await loadPeriod(req), ['draft'], false))));
router.post('/periods/:id/recalculate', manage, async (req, res) => res.json(periodView(await runCalc(req, await loadPeriod(req), ['calculated', 'under_review'], true))));

const fresh = (p) => { if (p.needsRecalc) throw new HttpError(409, 'Payroll inputs or settings changed after the last calculation. Recalculate first'); };
router.post('/periods/:id/review', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  const u = await move(req, p, ['calculated'], 'under_review');
  await audited(req, p, 'Payroll Sent For Review');
  res.json(periodView(u));
});
router.post('/periods/:id/approve', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  const u = await move(req, p, ['under_review'], 'approved');
  await audited(req, p, 'Payroll Approved');
  res.json(periodView(u));
});
router.post('/periods/:id/finalize', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  if (p.status !== 'approved') throw new HttpError(409, 'Only an approved payroll can be finalized');
  const open = await PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, severity: 'error', status: 'open' });
  if (open) throw new HttpError(409, `${open} payroll exception(s) must be resolved or waived before finalization`, { exceptions: String(open) });
  if (!(await PayrollRecord.countDocuments({ organizationId: req.org, payrollPeriodId: p._id }))) throw new HttpError(409, 'There is no payroll to finalize');
  const now = new Date();
  const u = await move(req, p, ['approved'], 'finalized', { set: { 'summary.finalizedAt': now } });
  await PayrollStatutoryRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: true });
  await PayrollRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: true, finalizedAt: now }); // the lock: every later write path checks the period status and the record flag
  await audited(req, p, 'Payroll Finalized');
  res.json(periodView(u));
});
router.post('/periods/:id/reopen', manage, async (req, res) => {
  const p = await loadPeriod(req), reason = reasonOf(req, 5);
  const u = await move(req, p, ['finalized'], 'under_review', { reason, set: { needsRecalc: false }, });
  await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $push: { reopened: { at: new Date(), ...who(req), reason } } });
  await PayrollRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: false, finalizedAt: null });
  await PayrollStatutoryRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: false });
  await audited(req, p, 'Payroll Reopened', { reason });
  res.json(periodView(await PayrollPeriod.findById(u._id)));
});
router.post('/periods/:id/cancel', manage, async (req, res) => {
  const p = await loadPeriod(req), reason = str(req.body?.reason) || undefined;
  const u = await move(req, p, ['draft'], 'cancelled', { reason });
  await PayrollInput.updateMany({ organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } }, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: 'Payroll period cancelled' });
  await audited(req, p, 'Payroll Cancelled', { reason });
  res.json(periodView(u));
});

// ---------------------------------------------------------------- results
const SORT = { code: 'employee.code', name: 'employee.name', department: 'employee.department', gross: 'grossEarnings', deductions: 'totalDeductions', employerContributions: 'totalEmployerContributions', lop: 'lop.amount', arrears: 'arrears', adjustments: 'adjustments', netPay: 'netPay', employerCost: 'employerCost', status: 'status' };
const rowView = (r) => ({ id: r._id, employeeId: r.employeeId, code: r.employee?.code, name: r.employee?.name, department: r.employee?.department, grossEarnings: r.grossEarnings, deductions: r.totalDeductions, employerContributions: r.totalEmployerContributions,
  lopDays: r.lop?.days || 0, lopAmount: r.lop?.amount || 0, statutoryWage: r.statutoryWage || 0, taxableIncome: r.taxableIncome || 0, statutory: r.statutory || {}, arrears: r.arrears, otherAdjustments: r.adjustments, netPay: r.netPay, employerCost: r.employerCost, status: r.status, finalized: r.finalized, calcVersion: r.calcVersion });

router.get('/periods/:id/records', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  const { q, status, department, sort, dir } = req.query;
  if (q) f.searchText = { $regex: esc(str(q, 60).toLowerCase()) };
  if (['calculated', 'with_exceptions', 'failed', 'skipped'].includes(status)) f.status = status;
  if (department) f['employee.department'] = str(department, 100);
  const { limit, page, skip } = paging(req.query, 200);
  const order = { [SORT[sort] || 'employee.code']: dir === 'desc' ? -1 : 1 };
  const [items, total, departments] = await Promise.all([PayrollRecord.find(f).select('-components -inputs -calcHistory -structure -attendance -leave -earnings -deductions -employerContributions -lop.details').sort(order).skip(skip).limit(limit).lean(), PayrollRecord.countDocuments(f),
    PayrollRecord.distinct('employee.department', { organizationId: req.org, payrollPeriodId: p._id })]);
  const exc = await PayrollException.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: { $in: items.map((r) => r.employeeId) }, status: 'open' }).select('employeeId severity').lean();
  const n = new Map();
  for (const x of exc) { const o = n.get(String(x.employeeId)) || { errors: 0, warnings: 0 }; o[x.severity === 'error' ? 'errors' : 'warnings']++; n.set(String(x.employeeId), o); }
  res.json({ items: items.map((r) => ({ ...rowView(r), exceptions: n.get(String(r.employeeId)) || { errors: 0, warnings: 0 } })), total, page, pages: Math.max(1, Math.ceil(total / limit)), departments: departments.filter(Boolean).sort(), summary: await P.summaryOf(req.org, p._id), period: periodView(p) });
});

router.get('/periods/:id/records/:employeeId', view, async (req, res) => {
  const p = await loadPeriod(req);
  const r = isId(req.params.employeeId) && (await PayrollRecord.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: req.params.employeeId }).lean());
  if (!r) throw new HttpError(404, 'Payroll record not found');
  const [exceptions, statutory] = await Promise.all([PayrollException.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: r.employeeId }).lean(), PayrollStatutoryRecord.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: r.employeeId }).select('-organizationId -__v').lean()]);
  res.json({ ...rowView(r), statutoryDetail: statutory || null, period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, employee: r.employee, structure: r.structure, components: r.components, proration: r.proration, attendance: r.attendance, leave: r.leave, lop: r.lop, earnings: r.earnings,
    deductionsDetail: r.deductions, employerContributionsDetail: r.employerContributions, inputs: r.inputs, adjustments: r.adjustments, calcHistory: r.calcHistory, calculatedAt: r.calculatedAt, calculatedByName: r.calculatedByName, exceptions: exceptions.map(excView),
    result: { grossEarnings: r.grossEarnings, lop: r.lop?.amount || 0, reimbursements: r.earnings?.reimbursements || 0, arrears: r.arrears, adjustments: r.adjustments, deductions: r.totalDeductions, netPay: r.netPay, employerCost: r.employerCost,
      formula: 'Net pay = gross earnings - loss of pay + reimbursements + arrears + adjustments - deductions (employee statutory deductions + other deductions + recoveries)', statutoryWage: r.statutoryWage || 0, taxableIncome: r.taxableIncome || 0 } });
});

// ---------------------------------------------------------------- inputs
const SIGNED = ['manual_adjustment', 'lop_adjustment', 'statutory_adjustment'], NEEDS_REASON = ['manual_adjustment', 'lop_adjustment', 'statutory_adjustment', 'recovery', 'arrears'];
const inputView = (i) => ({ id: i._id, employeeId: i.employeeId, employeeCode: i.employeeCode, type: i.type, target: i.target, amount: i.amount, reason: i.reason, description: i.description, voided: !!i.voided, voidReason: i.voidReason, createdByName: i.createdByName, createdAt: i.createdAt });
const editable = (p) => { if (!['draft', 'calculated', 'under_review'].includes(p.status)) throw new HttpError(423, p.status === 'finalized' ? 'This payroll is finalized and read-only. Reopen it to change inputs' : `Payroll inputs cannot be changed while the payroll is ${p.status.replace('_', ' ')}`); };
const touched = (req, p) => (p.status === 'draft' ? null : PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { needsRecalc: true }));

router.get('/periods/:id/inputs', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } };
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  res.json({ types: PAYROLL_INPUT_TYPES, items: (await PayrollInput.find(f).sort({ createdAt: -1 }).limit(500).lean()).map(inputView) });
});
router.post('/periods/:id/inputs', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const b = req.body, errors = {};
  const e = isId(b.employeeId) && (await Employee.findOne({ _id: b.employeeId, organizationId: req.org }));
  if (!e) errors.employeeId = 'Choose an employee';
  if (!PAYROLL_INPUT_TYPES.includes(b.type)) errors.type = 'Choose an input type';
  if (b.type === 'statutory_adjustment' && !STATUTORY_TARGETS.includes(b.target)) errors.target = 'Choose the statutory item to adjust';
  const amount = Number(b.amount);
  if (b.amount === '' || b.amount == null || !Number.isFinite(amount) || Math.abs(amount) > 1e9) errors.amount = 'Enter a valid number';
  else if (amount === 0 || (!SIGNED.includes(b.type) && amount < 0)) errors.amount = SIGNED.includes(b.type) ? 'Enter a non-zero number (negative reduces)' : 'Enter an amount greater than 0';
  const reason = str(b.reason);
  if (NEEDS_REASON.includes(b.type) && reason.length < 3) errors.reason = 'A reason is required for this input';
  if (Object.keys(errors).length) throw bad(errors);
  const i = await PayrollInput.create({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, employeeCode: e.employeeId, type: b.type, ...(b.type === 'statutory_adjustment' && { target: b.target }), amount: Math.round(amount * 100) / 100, reason: reason || undefined, description: str(b.description, 200) || undefined, createdBy: req.user._id, createdByName: req.user.name });
  await touched(req, p);
  await audited(req, p, b.type === 'manual_adjustment' ? 'Payroll Manual Adjustment Added' : b.type === 'statutory_adjustment' ? 'Payroll Statutory Adjustment Added' : 'Payroll Input Added', { employee: e, detail: `Type: ${b.type}${b.type === 'statutory_adjustment' ? `; Item: ${b.target}` : ''}`, reason });
  res.status(201).json(inputView(i));
});
router.delete('/periods/:id/inputs/:inputId', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const i = isId(req.params.inputId) && (await PayrollInput.findOne({ _id: req.params.inputId, organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } }));
  if (!i) throw new HttpError(404, 'Payroll input not found');
  const reason = NEEDS_REASON.includes(i.type) ? reasonOf(req) : str(req.body?.reason) || undefined;
  Object.assign(i, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: reason }); await i.save(); // kept, never deleted: the audit trail needs it
  await touched(req, p);
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  await audited(req, p, i.type === 'statutory_adjustment' ? 'Payroll Statutory Adjustment Removed' : 'Payroll Input Removed', { employee: e, detail: `Type: ${i.type}`, reason });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- exceptions
const excView = (x) => ({ id: x._id, employeeId: x.employeeId, employeeCode: x.employeeCode, employeeName: x.employeeName, code: x.code, severity: x.severity, message: x.message, status: x.status, handledByName: x.handledByName, handledAt: x.handledAt, note: x.note });
router.get('/periods/:id/exceptions', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  for (const k of ['status', 'severity', 'code']) if (req.query[k]) f[k] = str(req.query[k], 40);
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total, open] = await Promise.all([PayrollException.find(f).sort({ severity: 1, employeeCode: 1 }).skip(skip).limit(limit).lean(), PayrollException.countDocuments(f),
    PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, severity: 'error', status: 'open' })]);
  res.json({ items: items.map(excView), total, page, pages: Math.max(1, Math.ceil(total / limit)), openErrors: open });
});
router.post('/periods/:id/exceptions/:xid/waive', manage, async (req, res) => {
  const p = await loadPeriod(req);
  if (!['calculated', 'under_review', 'approved'].includes(p.status)) throw new HttpError(423, 'Exceptions can only be handled on a calculated payroll that is not finalized');
  const note = reasonOf(req, 5);
  const x = isId(req.params.xid) && (await PayrollException.findOne({ _id: req.params.xid, organizationId: req.org, payrollPeriodId: p._id }));
  if (!x) throw new HttpError(404, 'Exception not found');
  Object.assign(x, { status: 'waived', handledBy: req.user._id, handledByName: req.user.name, handledAt: new Date(), note }); await x.save();
  await P.syncStatuses(req.org, p._id);
  await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $set: { summary: { ...p.summary, ...(await P.summaryOf(req.org, p._id)) } } });
  const e = x.employeeId && (await Employee.findOne({ _id: x.employeeId, organizationId: req.org }));
  await audited(req, p, 'Payroll Exception Waived', { employee: e || undefined, detail: `Exception: ${x.code}`, reason: note });
  res.json(excView(x));
});

// ---------------------------------------------------------------- dashboard
router.get('/dashboard', view, async (req, res) => {
  const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z');
  const live = { organizationId: req.org, status: { $in: ACTIVE_PERIOD } };
  const p = (await PayrollPeriod.findOne({ ...live, startDate: { $lte: today }, endDate: { $gte: today } }).lean()) || (await PayrollPeriod.findOne(live).sort({ startDate: -1 }).lean());
  if (!p) return res.json({ period: null });
  const [summary, elig, counts] = await Promise.all([P.summaryOf(req.org, p._id), p.status === 'draft' ? P.eligibility(req.org, p, await P.getConfig(req.org)) : null, PayrollPeriod.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])]);
  const eligible = elig ? elig.filter((r) => r.eligible).length : p.summary?.eligible ?? summary.records;
  res.json({ period: periodView(p), eligible, ...summary, periodsByStatus: Object.fromEntries(counts.map((c) => [c._id, c.n])) });
});

// ---------------------------------------------------------------- history
router.get('/history', view, async (req, res) => {
  const f = { organizationId: req.org };
  if (isId(req.query.periodId)) f.payrollPeriodId = req.query.periodId;
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  if (req.query.q) f.searchText = { $regex: esc(str(req.query.q, 60).toLowerCase()) };
  if (req.query.finalized === 'true') f.finalized = true;
  const { limit, page, skip } = paging(req.query, 100);
  const [items, total] = await Promise.all([PayrollRecord.find(f).select('employee payrollPeriodId grossEarnings totalDeductions netPay employerCost status finalized calcVersion calculatedAt employeeId').sort({ createdAt: -1, 'employee.code': 1 }).skip(skip).limit(limit).lean(), PayrollRecord.countDocuments(f)]);
  const periods = new Map((await PayrollPeriod.find({ organizationId: req.org, _id: { $in: [...new Set(items.map((r) => String(r.payrollPeriodId)))] } }).select('payrollMonth status').lean()).map((x) => [String(x._id), x]));
  res.json({ items: items.map((r) => ({ id: r._id, periodId: r.payrollPeriodId, payrollMonth: periods.get(String(r.payrollPeriodId))?.payrollMonth, periodStatus: periods.get(String(r.payrollPeriodId))?.status, employeeId: r.employeeId, code: r.employee?.code, name: r.employee?.name, department: r.employee?.department,
    grossEarnings: r.grossEarnings, deductions: r.totalDeductions, netPay: r.netPay, employerCost: r.employerCost, status: r.status, finalized: r.finalized, calcVersion: r.calcVersion, calculatedAt: r.calculatedAt })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// ---------------------------------------------------------------- reports (Super Admin; every generation is audited)
const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const REPORTS = {
  register: { title: 'Payroll Register', columns: ['Employee ID', 'Name', 'Department', 'Gross Earnings', 'LOP', 'Reimbursements', 'Arrears', 'Adjustments', 'Deductions', 'Employer Contributions', 'Net Pay', 'Employer Cost', 'Status'],
    rows: async (f) => (await PayrollRecord.find(f).sort({ 'employee.code': 1 }).lean()).map((r) => [r.employee?.code, r.employee?.name, r.employee?.department, r.grossEarnings, r.lop?.amount, r.earnings?.reimbursements, r.arrears, r.adjustments, r.totalDeductions, r.totalEmployerContributions, r.netPay, r.employerCost, r.status]) },
  department: { title: 'Department Summary', columns: ['Department', 'Employees', 'Gross Earnings', 'Deductions', 'Employer Contributions', 'Net Pay', 'Employer Cost'],
    rows: async (f) => { const m = new Map(); for (const r of await PayrollRecord.find(f).lean()) { const k = r.employee?.department || '(none)', o = m.get(k) || [k, 0, 0, 0, 0, 0, 0]; o[1]++; o[2] += r.grossEarnings; o[3] += r.totalDeductions; o[4] += r.totalEmployerContributions; o[5] += r.netPay; o[6] += r.employerCost; m.set(k, o); } return [...m.values()].map((o) => o.map((x, i) => (i > 1 ? Math.round(x * 100) / 100 : x))); } },
  lop: { title: 'Loss of Pay', columns: ['Employee ID', 'Name', 'LOP Days', 'LOP Amount', 'Attendance Absent', 'Attendance Half Day', 'Unpaid Leave', 'Payroll Adjustment'],
    rows: async (f) => (await PayrollRecord.find({ ...f, 'lop.days': { $gt: 0 } }).sort({ 'employee.code': 1 }).lean()).map((r) => [r.employee?.code, r.employee?.name, r.lop.days, r.lop.amount, r.lop.sources?.attendanceAbsent, r.lop.sources?.attendanceHalfDay, r.lop.sources?.unpaidLeave, r.lop.sources?.payrollAdjustment]) },
  exceptions: { title: 'Payroll Exceptions', columns: ['Employee ID', 'Name', 'Exception', 'Severity', 'Status', 'Message', 'Handled By', 'Note'], exc: true,
    rows: async (f) => (await PayrollException.find(f).sort({ employeeCode: 1 }).lean()).map((x) => [x.employeeCode, x.employeeName, x.code, x.severity, x.status, x.message, x.handledByName, x.note]) },
};
router.get('/reports/:type', manage, async (req, res) => {
  const d = REPORTS[req.params.type];
  if (!d) throw new HttpError(404, 'Unknown report');
  const p = await loadPeriod(req, req.query.periodId);
  const rows = await d.rows({ organizationId: req.org, payrollPeriodId: p._id });
  await audited(req, p, 'Payroll Report Generated', { detail: `Report: ${req.params.type}` });
  if (req.query.format === 'csv') {
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="payroll-${req.params.type}-${p.payrollMonth}.csv"` });
    return res.send([d.columns, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n'));
  }
  res.json({ title: d.title, period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, columns: d.columns, rows });
});

module.exports = router;
