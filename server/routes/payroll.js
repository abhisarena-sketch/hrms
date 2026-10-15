// Payroll (Phases 1 and 3). Every route is tenant-scoped (organizationId always comes from the session, never the request), checked against the
// caller's role on the server, and audited. Only the Super Admin holds payroll permissions; see PERMISSIONS.payrollView / payrollManage in lib.js.
// Phase 3 adds payroll operations: the Locked and Failed statuses (with one server-side transition table), system-generated inputs, input editing,
// LOP review and overrides, arrears, recoveries, exception resolve / dismiss / history, the month-on-month comparison and the calculation history.
// Audit entries name fields and types, never amounts or identity numbers.
const router = require('express').Router();
const { PayrollPeriod, PayrollRecord, PayrollInput, PayrollException, PayrollConfig, PayrollStatutoryRecord, PayrollArrear, PayrollRecovery, PayrollCalculationHistory, CtcComponent, Employee, Master,
  PAYROLL_INPUT_TYPES, SYSTEM_INPUT_TYPES, STATUTORY_TARGETS, PROMETHOD, ACTIVE_PERIOD, CLOSED_PERIOD, NON_DISMISSIBLE, ARREAR_TYPES, RECOVERY_TYPES } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const P = require('../payroll');
const YE = require('../yearEnd');
const O = require('../payrollOutputs');
const PC = require('../payrollConfig');
const RC = require('../payrollControl'); // Phase 8: a started reconciliation cannot be skipped by approving or finalizing

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const view = can('payrollView'), manage = can('payrollManage');

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const dayOf = (v) => { const s = String(v ?? ''); const d = new Date(s + 'T00:00:00.000Z'); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(d) && d.toISOString().slice(0, 10) === s ? d : undefined; };
const monthOf = (v) => { const s = str(v, 7); return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : undefined; };
const blank = (v) => v === undefined || v === null || v === '';
const reasonOf = (req, min = 3) => { const r = str(req.body?.reason); if (r.length < min) throw bad({ reason: 'A reason is required' }); return r; };
const who = (req) => ({ by: req.user._id, byName: req.user.name });
const r2 = P.r2, LINKABLE = P.LINKABLE;

// ---------------------------------------------------------------- status flow: the only moves a period can make (server-side; the UI only shows them)
// Draft -> Processing -> Calculated -> Under Review -> Approved -> Finalized -> Locked. Processing ends in Calculated or Failed.
const FLOW = {
  process: { from: ['draft', 'failed'], to: 'processing' },
  recalculate: { from: ['calculated', 'under_review'], to: 'processing' },
  review: { from: ['calculated'], to: 'under_review' },
  return: { from: ['approved'], to: 'under_review' },
  approve: { from: ['under_review'], to: 'approved' },
  finalize: { from: ['approved'], to: 'finalized' },
  lock: { from: ['finalized'], to: 'locked' },
  reopen: { from: CLOSED_PERIOD, to: 'under_review' },
  cancel: { from: ['draft', 'failed', 'calculated', 'under_review', 'approved'], to: 'cancelled' }, // any time before finalization
};
const EDITABLE = ['draft', 'failed', 'calculated', 'under_review'];
const actionsFor = (s) => Object.keys(FLOW).filter((a) => FLOW[a].from.includes(s));
const SUM_KEYS = ['records', 'grossEarnings', 'deductions', 'netPay', 'employerCost', 'employerContributions', 'arrears', 'recoveries', 'lopAmount'];
const totalsOf = (s = {}) => Object.fromEntries(SUM_KEYS.map((k) => [k, s[k] ?? 0]));

const periodView = (doc) => { const p = doc.toObject ? doc.toObject() : doc; return { id: p._id, payrollMonth: p.payrollMonth, financialYear: p.financialYear, startDate: ymd(p.startDate), endDate: ymd(p.endDate), cutoffDate: ymd(p.cutoffDate), paymentDate: ymd(p.paymentDate), attendanceCutoff: ymd(p.attendanceCutoff), leaveCutoff: ymd(p.leaveCutoff), inputCutoff: ymd(p.inputCutoff), processingDate: ymd(p.processingDate), approvalDate: ymd(p.approvalDate), status: p.status,
  needsRecalc: !!p.needsRecalc, calcCount: p.calcCount || 0, lastCalculatedAt: p.lastCalculatedAt, lastCalculatedByName: p.lastCalculatedByName, summary: p.summary || {}, config: p.config, lastError: p.status === 'failed' ? p.lastError : undefined,
  reopened: (p.reopened || []).map((r, i) => ({ ...r, changes: (p.reopenChanges || []).filter((c) => c.reopenNo === i + 1) })), reopenActive: !!p.reopenActive,
  statusHistory: p.statusHistory || [], allowedActions: actionsFor(p.status), editable: EDITABLE.includes(p.status), readOnly: CLOSED_PERIOD.includes(p.status), createdByName: p.createdByName, createdAt: p.createdAt, updatedAt: p.updatedAt }; };
const loadPeriod = async (req, id = req.params.id) => {
  const p = isId(id) && (await PayrollPeriod.findOne({ _id: id, organizationId: req.org }));
  if (!p) throw new HttpError(404, 'Payroll period not found');
  return p;
};
const statusText = (s) => (CLOSED_PERIOD.includes(s) ? `${s} and read-only` : s.replace('_', ' '));
// Moves a period by one of the FLOW actions, atomically: two people (or two clicks) cannot both make the same move.
const move = async (req, p, action, { reason, set = {}, to = FLOW[action].to } = {}) => {
  const { from } = FLOW[action] || { from: [] };
  const u = from.includes(p.status) && await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: { $in: from } },
    { $set: { status: to, ...set }, $push: { statusHistory: { from: p.status, to, at: new Date(), ...who(req), reason } } }, { new: true });
  if (!u) throw new HttpError(409, `This payroll period is ${statusText(p.status)}; it cannot move to ${to.replace('_', ' ')} from here. Reload and try again`);
  return u;
};
// Every payroll action is audited; while a reopened payroll is being corrected the same entry is also listed under that reopen.
const audited = async (req, p, action, extra = {}) => {
  await audit(req, action, { payrollMonth: p.payrollMonth, ...extra });
  if (p.reopenActive) await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $push: { reopenChanges: { reopenNo: (p.reopened || []).length, at: new Date(), byName: req.user.name, action, detail: extra.detail, employeeCode: extra.employee?.employeeId, reason: extra.reason } } });
};

// ---------------------------------------------------------------- configuration
const cfgView = (c) => ({ prorationMethod: c.prorationMethod, fixedDays: c.fixedDays, requireBankInfo: c.requireBankInfo, requireStatutoryInfo: !!c.requireStatutoryInfo, includedEmployeeTypes: (c.includedEmployeeTypes || []).map(String), methods: PROMETHOD,
  comparisonThresholdPct: c.comparisonThresholdPct ?? 10, comparisonMinAmount: c.comparisonMinAmount ?? 100, recoverBalanceOnExit: c.recoverBalanceOnExit !== false });
router.get('/config', view, async (req, res) => res.json(cfgView(await P.getConfig(req.org))));
router.put('/config', manage, async (req, res) => {
  const b = req.body, errors = {}, d = {};
  if (!PROMETHOD.includes(b.prorationMethod)) errors.prorationMethod = 'Choose how a partial month is divided'; else d.prorationMethod = b.prorationMethod;
  d.fixedDays = Number(b.fixedDays ?? 30); if (!Number.isInteger(d.fixedDays) || d.fixedDays < 1 || d.fixedDays > 31) errors.fixedDays = 'Whole number, 1 to 31';
  d.requireBankInfo = !!b.requireBankInfo; d.requireStatutoryInfo = !!b.requireStatutoryInfo;
  const types = (Array.isArray(b.includedEmployeeTypes) ? b.includedEmployeeTypes : []).filter(isId);
  d.includedEmployeeTypes = types;
  if (types.length && (await Master.countDocuments({ organizationId: req.org, kind: 'employeeType', _id: { $in: types } })) !== types.length) errors.includedEmployeeTypes = 'Unknown employee type';
  for (const k of ['comparisonThresholdPct', 'comparisonMinAmount']) if (!blank(b[k])) { d[k] = Number(b[k]); if (!Number.isFinite(d[k]) || d[k] < 0) errors[k] = 'Enter a number, 0 or more'; }
  if (typeof b.recoverBalanceOnExit === 'boolean') d.recoverBalanceOnExit = b.recoverBalanceOnExit;
  if (Object.keys(errors).length) throw bad(errors);
  const before = cfgView(await P.getConfig(req.org));
  const c = await PayrollConfig.findOneAndUpdate({ organizationId: req.org }, { $set: d, $setOnInsert: { organizationId: req.org } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  await PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review'] } }, { needsRecalc: true }); // calculated results no longer match the settings
  await audit(req, 'Payroll Configuration Updated', { detail: `Fields: ${Object.keys(d).join(', ')}` });
  await PC.logChange(req, { configurationType: 'processing', configurationId: String(c._id), action: 'updated', previousValue: before, newValue: cfgView(c), status: 'active' });
  res.json(cfgView(c));
});

// ---------------------------------------------------------------- periods
router.get('/periods', view, async (req, res) => {
  const f = { organizationId: req.org };
  if (req.query.status) f.status = str(req.query.status, 20);
  if (req.query.financialYear) f.financialYear = str(req.query.financialYear, 10);
  const { limit, page, skip } = paging(req.query, 100);
  const [items, total] = await Promise.all([PayrollPeriod.find(f).select('-reopenChanges').sort({ startDate: -1 }).skip(skip).limit(limit).lean(), PayrollPeriod.countDocuments(f)]);
  res.json({ items: items.map(periodView), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});

// Optional calendar dates (Phase 6): a blank one is simply not set.
const CAL = ['attendanceCutoff', 'leaveCutoff', 'inputCutoff', 'processingDate', 'approvalDate'];
const calendarDates = (b, errors, d = {}) => { for (const k of CAL) if (b[k] !== undefined) { if (blank(b[k])) d[k] = null; else if (!(d[k] = dayOf(b[k]))) errors[k] = 'Use YYYY-MM-DD'; } return d; };
router.post('/periods', manage, async (req, res) => {
  const b = req.body, errors = {};
  const startDate = dayOf(b.startDate), endDate = dayOf(b.endDate), cutoffDate = dayOf(b.cutoffDate);
  let paymentDate = dayOf(b.paymentDate);
  if (!paymentDate && blank(b.paymentDate) && startDate && endDate) paymentDate = await PC.paymentDateFor(req.org, { startDate, endDate }); // the payment date rule decides
  const extra = calendarDates(b, errors);
  if (!startDate) errors.startDate = 'Required (YYYY-MM-DD)';
  if (!endDate) errors.endDate = 'Required (YYYY-MM-DD)';
  if (!cutoffDate) errors.cutoffDate = 'Required (YYYY-MM-DD)';
  if (!paymentDate) errors.paymentDate = 'Required (YYYY-MM-DD)';
  if (startDate && endDate && endDate < startDate) errors.endDate = 'Must be on or after the start date';
  if (startDate && endDate && (endDate - startDate) / 864e5 > 61) errors.endDate = 'A payroll period is at most about two months';
  if (startDate && cutoffDate && cutoffDate < startDate) errors.cutoffDate = 'Must be on or after the start date';
  if (cutoffDate && paymentDate && paymentDate < cutoffDate) errors.paymentDate = 'Must be on or after the cutoff date';
  for (const k of ['attendanceCutoff', 'leaveCutoff', 'inputCutoff']) if (extra[k] && startDate && extra[k] < startDate) errors[k] = 'Must be on or after the start date';
  if (extra.approvalDate && extra.processingDate && extra.approvalDate < extra.processingDate) errors.approvalDate = 'Must be on or after the processing date';
  const month = str(b.payrollMonth, 7) || (startDate ? ymd(startDate).slice(0, 7) : '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) errors.payrollMonth = 'Use YYYY-MM';
  const org = await require('../models').Organization.findById(req.org).select('financialYearStartMonth').lean();
  const fy = str(b.financialYear, 10) || (startDate ? P.financialYearOf(ymd(startDate), org?.financialYearStartMonth) : '');
  if (fy) await YE.assertOpen(req.org, fy); // a closed financial year takes no new payroll until the Super Admin reopens it
  if (!/^\d{4}(-\d{2})?$/.test(fy)) errors.financialYear = 'Use a format like 2026-27';
  if (Object.keys(errors).length) throw bad(errors);
  const clash = await PayrollPeriod.findOne({ organizationId: req.org, status: { $in: ACTIVE_PERIOD }, $or: [{ payrollMonth: month }, { startDate: { $lte: endDate }, endDate: { $gte: startDate } }] }).lean();
  if (clash) throw new HttpError(409, clash.payrollMonth === month ? `A payroll period for ${month} already exists` : `These dates overlap the payroll period for ${clash.payrollMonth} (${ymd(clash.startDate)} to ${ymd(clash.endDate)})`, { startDate: 'Overlaps an existing payroll period' });
  let p;
  try { p = await PayrollPeriod.create({ organizationId: req.org, payrollMonth: month, financialYear: fy, startDate, endDate, cutoffDate, paymentDate, ...extra, status: 'draft', createdBy: req.user._id, createdByName: req.user.name, statusHistory: [{ from: null, to: 'draft', at: new Date(), ...who(req) }] }); }
  catch (e) { if (e.code === 11000) throw new HttpError(409, `A payroll period for ${month} already exists`); throw e; }
  await audited(req, p, 'Payroll Period Created', { detail: `Month: ${month}; ${ymd(startDate)} to ${ymd(endDate)}` });
  res.status(201).json(periodView(p));
});

// Edit a period's dates. A finalized or locked period cannot be changed here: it goes through the reopen process first.
router.put('/periods/:id', manage, async (req, res) => {
  const p = await loadPeriod(req);
  if (CLOSED_PERIOD.includes(p.status)) throw new HttpError(423, `This payroll is ${p.status} and read-only. Reopen it to change its dates`);
  if (!['draft', 'failed', 'calculated', 'under_review'].includes(p.status)) throw new HttpError(409, `A payroll that is ${p.status.replace('_', ' ')} cannot be edited`);
  const b = req.body, errors = {}, d = calendarDates(b, errors);
  for (const k of ['cutoffDate', 'paymentDate']) if (b[k] !== undefined && !(d[k] = dayOf(b[k]))) errors[k] = 'Required (YYYY-MM-DD)';
  if (['startDate', 'endDate'].some((k) => b[k] !== undefined && b[k] !== ymd(p[k]))) {
    if (p.status !== 'draft') errors.startDate = 'The period dates can only change while the payroll is a draft';
    for (const k of ['startDate', 'endDate']) if (b[k] !== undefined && !(d[k] = dayOf(b[k]))) errors[k] = 'Required (YYYY-MM-DD)';
  }
  const m = { ...p.toObject(), ...d };
  if (m.endDate < m.startDate) errors.endDate = 'Must be on or after the start date';
  if (m.cutoffDate < m.startDate) errors.cutoffDate = 'Must be on or after the start date';
  if (m.paymentDate < m.cutoffDate) errors.paymentDate = 'Must be on or after the cutoff date';
  for (const k of ['attendanceCutoff', 'leaveCutoff', 'inputCutoff']) if (m[k] && m[k] < m.startDate) errors[k] = 'Must be on or after the start date';
  if (Object.keys(errors).length) throw bad(errors);
  if (d.startDate || d.endDate) {
    const clash = await PayrollPeriod.findOne({ organizationId: req.org, _id: { $ne: p._id }, status: { $in: ACTIVE_PERIOD }, startDate: { $lte: m.endDate }, endDate: { $gte: m.startDate } }).lean();
    if (clash) throw new HttpError(409, `These dates overlap the payroll period for ${clash.payrollMonth}`, { startDate: 'Overlaps an existing payroll period' });
  }
  const before = periodView(p), u = await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: p.status }, { $set: { ...d, ...(p.status !== 'draft' && { needsRecalc: true }) } }, { new: true });
  if (!u) throw new HttpError(409, 'This payroll period just changed. Reload and try again');
  const changed = Object.keys(d).filter((k) => ymd(d[k]) !== before[k]);
  await audited(req, p, 'Payroll Period Dates Changed', { detail: `Fields: ${changed.join(', ') || 'none'}` });
  await PC.logChange(req, { configurationType: 'calendar', configurationId: String(p._id), action: 'updated', previousValue: Object.fromEntries(changed.map((k) => [k, before[k]])), newValue: Object.fromEntries(changed.map((k) => [k, ymd(d[k])])), status: u.status, reason: str(b.reason) || undefined });
  res.json(periodView(u));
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
const runCalc = async (req, p, action) => {
  const reason = str(req.body?.reason) || undefined, recalculation = action === 'recalculate';
  if (recalculation && !FLOW.recalculate.from.includes(p.status)) throw new HttpError(409, `A ${statusText(p.status)} payroll cannot be recalculated${CLOSED_PERIOD.includes(p.status) ? '. Reopen it first' : p.status === 'approved' ? '. Return it to review first' : ''}`);
  let locked;
  try { if (!recalculation) await PC.periodGuard(req.org, p); locked = await move(req, p, action, { reason }); } // Phase 9: invalid, overlapping, duplicate, closed: refused and audited
  catch (e) { if (e instanceof HttpError) await audit(req, 'Payroll Processing Blocked', { payrollMonth: p.payrollMonth, detail: `Action: ${action}; ${e.message}`.slice(0, 280) }); throw e; }
  let out;
  try { out = await P.processPeriod(req.org, locked, req.user, { reason }); }
  catch (e) {
    // the run did not complete: the period is marked Failed (nothing half-processed is exposed as calculated) and can be processed again
    await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org, status: 'processing' }, { $set: { status: 'failed', lastError: 'Processing did not complete. Correct the problem and process the payroll again' }, $push: { statusHistory: { from: 'processing', to: 'failed', at: new Date(), ...who(req) } } });
    await audited(req, p, 'Payroll Processing Failed', { reason });
    if (e instanceof HttpError) throw e;
    console.error('payroll processing failed', e);
    throw new HttpError(500, 'Payroll processing failed. The period is marked Failed; process it again once the problem is corrected');
  }
  const done = await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: 'processing' },
    { $set: { status: 'calculated', needsRecalc: false, lastCalculatedAt: out.calculatedAt, lastCalculatedBy: req.user._id, lastCalculatedByName: req.user.name, summary: out.summary, config: out.config }, $unset: { lastError: 1 }, $inc: { calcCount: 1 }, $push: { statusHistory: { from: 'processing', to: 'calculated', at: new Date(), ...who(req) } } }, { new: true });
  await audited(req, p, recalculation ? 'Payroll Recalculated' : 'Payroll Processed', { detail: `Employees: ${out.eligible}; Errors: ${out.summary.employeesWithErrors}`, reason });
  if (recalculation) await audited(req, p, 'Payroll Statutory Recalculated', { detail: `Employees: ${out.eligible}; Statutory exceptions open: ${out.summary.statutoryExceptions ?? 0}`, reason });
  await O.outdate(req.org, p._id, recalculation ? 'Payroll recalculated after the output was made' : 'Payroll processed after the output was made'); // reports and exports made before are outdated
  await RC.invalidate(req.org, p._id, 'the payroll was calculated again'); // a reconciliation that had started must be run again
  return done;
};
router.post('/periods/:id/process', manage, async (req, res) => res.json(periodView(await runCalc(req, await loadPeriod(req), 'process'))));
router.post('/periods/:id/recalculate', manage, async (req, res) => res.json(periodView(await runCalc(req, await loadPeriod(req), 'recalculate'))));

// Loads the system inputs (attendance, leave, LOP, joining, exit, salary revision) so they can be reviewed before processing.
router.post('/periods/:id/load-inputs', manage, async (req, res) => {
  const p = await loadPeriod(req);
  if (!['draft', 'failed'].includes(p.status)) throw new HttpError(409, 'System inputs are loaded before processing; after that every calculation refreshes them');
  const out = await P.processPeriod(req.org, p, req.user, { inputsOnly: true });
  await audited(req, p, 'Payroll Inputs Loaded', { detail: `Employees: ${out.eligible}; System inputs: ${out.systemInputs}` });
  res.json(out);
});

const fresh = (p) => { if (p.needsRecalc) throw new HttpError(409, 'Payroll inputs or settings changed after the last calculation. Recalculate first'); };
router.post('/periods/:id/review', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  const u = await move(req, p, 'review');
  await audited(req, p, 'Payroll Sent For Review');
  res.json(periodView(u));
});
router.post('/periods/:id/return', manage, async (req, res) => {
  const p = await loadPeriod(req), reason = reasonOf(req);
  const u = await move(req, p, 'return', { reason });
  await audited(req, p, 'Payroll Returned To Review', { reason });
  res.json(periodView(u));
});
router.post('/periods/:id/approve', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  await RC.gate(req.org, p, 'approve');
  const u = await move(req, p, 'approve');
  await audited(req, p, 'Payroll Approved');
  res.json(periodView(u));
});
router.post('/periods/:id/finalize', manage, async (req, res) => {
  const p = await loadPeriod(req); fresh(p);
  if (p.status !== 'approved') throw new HttpError(409, 'Only an approved payroll can be finalized');
  await RC.gate(req.org, p, 'finalize');
  const open = await PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, severity: 'error', status: { $in: ['open', 'resolved'] } });
  if (open) throw new HttpError(409, `${open} payroll exception(s) must be resolved or waived before finalization (a resolved one needs a recalculation)`, { exceptions: String(open) });
  if (!(await PayrollRecord.countDocuments({ organizationId: req.org, payrollPeriodId: p._id }))) throw new HttpError(409, 'There is no payroll to finalize');
  const now = new Date(), n = (p.reopened || []).length;
  const summary = { ...(p.summary || {}), ...(await P.summaryOf(req.org, p._id)), finalizedAt: now };
  const u = await move(req, p, 'finalize', { set: { summary, reopenActive: false, ...(p.reopenActive && n && { [`reopened.${n - 1}.refinalizedAt`]: now, [`reopened.${n - 1}.finalSummary`]: totalsOf(summary) }) } });
  await PayrollStatutoryRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: true });
  await PayrollRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: true, finalizedAt: now }); // the lock: every later write path checks the period status and the record flag
  // arrears in this payroll are paid; recoveries record the amount as recovered, and finish when nothing is left
  await PayrollArrear.updateMany({ organizationId: req.org, payrollPeriodId: p._id, status: 'included' }, { status: 'paid', $push: { history: { at: now, byName: req.user.name, action: 'Paid: payroll finalized' } } });
  await PayrollRecovery.updateMany({ organizationId: req.org, 'applied.payrollPeriodId': p._id }, { $set: { 'applied.$[a].finalized': true } }, { arrayFilters: [{ 'a.payrollPeriodId': p._id }] });
  for (const r of await PayrollRecovery.find({ organizationId: req.org, 'applied.payrollPeriodId': p._id, status: 'active' }).lean()) {
    const b = P.recoveryBalance(r), ended = r.mode === 'recurring' && b.total == null && r.endMonth && r.endMonth <= p.payrollMonth;
    if ((b.remaining != null && b.remaining <= 0) || ended) await PayrollRecovery.updateOne({ _id: r._id, organizationId: req.org }, { status: 'completed', $push: { history: { at: now, byName: req.user.name, action: `Completed with the ${p.payrollMonth} payroll` } } });
  }
  await audited(req, p, 'Payroll Finalized');
  if ((await PC.resolve(req.org, 'lock', p.startDate)).data.lockAfterFinalization) { // Phase 6 lock configuration
    await move(req, u, 'lock', { reason: 'Locked automatically after finalization (payroll configuration)' });
    await audited(req, p, 'Payroll Locked', { reason: 'Automatic: lock after finalization' });
  }
  res.json(periodView(await loadPeriod(req))); // re-read: the audit above adds to the reopen log
});
router.post('/periods/:id/lock', manage, async (req, res) => {
  const p = await loadPeriod(req);
  const u = await move(req, p, 'lock', { reason: str(req.body?.reason) || undefined });
  await audited(req, p, 'Payroll Locked', { reason: str(req.body?.reason) || undefined });
  res.json(periodView(u));
});
router.post('/periods/:id/reopen', manage, async (req, res) => {
  const p = await loadPeriod(req), now = new Date(), L = (await PC.resolve(req.org, 'lock', p.startDate)).data;
  await YE.assertOpen(req.org, p.financialYear); // finalized payroll of a year-end closed year cannot be reopened silently
  if (!L.allowReopen) throw new HttpError(403, 'Reopening a finalized payroll is turned off in the payroll lock configuration');
  const reason = L.reopenReasonRequired ? reasonOf(req, 5) : str(req.body?.reason) || 'No reason given';
  const u = await move(req, p, 'reopen', { reason, set: { needsRecalc: !!L.recalculateAfterReopen, reopenActive: true } });
  await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $push: { reopened: { at: now, ...who(req), reason, previousStatus: p.status, previousSummary: totalsOf(p.summary) } } });
  await PayrollRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: false, finalizedAt: null });
  await PayrollStatutoryRecord.updateMany({ organizationId: req.org, payrollPeriodId: p._id }, { finalized: false });
  await PayrollArrear.updateMany({ organizationId: req.org, payrollPeriodId: p._id, status: 'paid' }, { status: 'included', $push: { history: { at: now, byName: req.user.name, action: 'Payroll reopened', reason } } });
  await PayrollRecovery.updateMany({ organizationId: req.org, 'applied.payrollPeriodId': p._id }, { $set: { 'applied.$[a].finalized': false } }, { arrayFilters: [{ 'a.payrollPeriodId': p._id }] });
  await PayrollRecovery.updateMany({ organizationId: req.org, 'applied.payrollPeriodId': p._id, status: 'completed' }, { status: 'active', $push: { history: { at: now, byName: req.user.name, action: `Reopened with the ${p.payrollMonth} payroll`, reason } } });
  await audit(req, 'Payroll Reopened', { payrollMonth: p.payrollMonth, reason, detail: `Previous status: ${p.status}` });
  await RC.invalidate(req.org, p._id, 'the payroll was reopened');
  if (L.regenerateOutputsAfterReopen) await O.outdate(req.org, p._id, 'Payroll reopened; outputs must be generated again');
  res.json(periodView(await PayrollPeriod.findById(u._id)));
});
router.post('/periods/:id/cancel', manage, async (req, res) => {
  const p = await loadPeriod(req);
  if (!FLOW.cancel.from.includes(p.status)) await move(req, p, 'cancel'); // refuses with the reason
  const reason = p.status === 'draft' ? str(req.body?.reason) || undefined : reasonOf(req); // a calculated payroll needs a reason to be cancelled
  const u = await move(req, p, 'cancel', { reason });
  const now = new Date();
  await PayrollInput.updateMany({ organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true }, source: { $ne: 'system' } }, { voided: true, voidedAt: now, voidedByName: req.user.name, voidReason: 'Payroll period cancelled' });
  await PayrollArrear.updateMany({ organizationId: req.org, payrollPeriodId: p._id, status: { $in: ['pending', 'included'] } }, { status: 'cancelled', $push: { history: { at: now, byName: req.user.name, action: 'Payroll period cancelled', reason } } });
  await PayrollRecovery.updateMany({ organizationId: req.org, 'applied.payrollPeriodId': p._id }, { $pull: { applied: { payrollPeriodId: p._id } } });
  await audited(req, p, 'Payroll Cancelled', { reason });
  res.json(periodView(u));
});

// ---------------------------------------------------------------- results
const SORT = { code: 'employee.code', name: 'employee.name', department: 'employee.department', gross: 'grossEarnings', deductions: 'totalDeductions', employerContributions: 'totalEmployerContributions', lop: 'lop.amount', arrears: 'arrears', adjustments: 'adjustments', netPay: 'netPay', employerCost: 'employerCost', status: 'status' };
const rowView = (r) => ({ id: r._id, employeeId: r.employeeId, code: r.employee?.code, name: r.employee?.name, department: r.employee?.department, grossEarnings: r.grossEarnings, deductions: r.totalDeductions, employerContributions: r.totalEmployerContributions,
  lopDays: r.lop?.days || 0, lopAmount: r.lop?.amount || 0, statutoryWage: r.statutoryWage || 0, taxableIncome: r.taxableIncome || 0, statutory: r.statutory || {}, arrears: r.arrears, recoveries: r.recoveries || 0, otherAdjustments: r.adjustments, netPay: r.netPay, employerCost: r.employerCost, status: r.status, finalized: r.finalized, calcVersion: r.calcVersion,
  flags: [r.joiner && 'joiner', r.leaver && 'leaver', r.revision && 'revision', r.lop?.override && 'lop_override'].filter(Boolean) });

router.get('/periods/:id/records', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  const { q, status, department, sort, dir } = req.query;
  if (q) f.searchText = { $regex: esc(str(q, 60).toLowerCase()) };
  if (['calculated', 'with_exceptions', 'failed', 'skipped'].includes(status)) f.status = status;
  if (department) f['employee.department'] = str(department, 100);
  const { limit, page, skip } = paging(req.query, 200);
  const order = { [SORT[sort] || 'employee.code']: dir === 'desc' ? -1 : 1 };
  const [items, total, departments] = await Promise.all([PayrollRecord.find(f).select('-components -inputs -calcHistory -structure -attendance -leave -earnings -deductions -employerContributions -lop.details -arrearLines -recoveryLines').sort(order).skip(skip).limit(limit).lean(), PayrollRecord.countDocuments(f),
    PayrollRecord.distinct('employee.department', { organizationId: req.org, payrollPeriodId: p._id })]);
  const exc = await PayrollException.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: { $in: items.map((r) => r.employeeId) }, status: 'open' }).select('employeeId severity').lean();
  const n = new Map();
  for (const x of exc) { const o = n.get(String(x.employeeId)) || { errors: 0, warnings: 0 }; o[x.severity === 'error' ? 'errors' : 'warnings']++; n.set(String(x.employeeId), o); }
  res.json({ items: items.map((r) => ({ ...rowView(r), exceptions: n.get(String(r.employeeId)) || { errors: 0, warnings: 0 } })), total, page, pages: Math.max(1, Math.ceil(total / limit)), departments: departments.filter(Boolean).sort(), summary: await P.summaryOf(req.org, p._id), period: periodView(p) });
});

// Employee drill-down: every figure with the inputs it came from, so the net pay can be traced back.
router.get('/periods/:id/records/:employeeId', view, async (req, res) => {
  const p = await loadPeriod(req);
  const r = isId(req.params.employeeId) && (await PayrollRecord.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: req.params.employeeId }).lean());
  if (!r) throw new HttpError(404, 'Payroll record not found');
  const [exceptions, statutory, systemInputs, cmp] = await Promise.all([PayrollException.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: r.employeeId }).sort({ status: 1, severity: 1 }).lean(), PayrollStatutoryRecord.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: r.employeeId }).select('-organizationId -__v').lean(),
    PayrollInput.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: r.employeeId, source: 'system' }).lean(), P.comparison(req.org, p, await P.getConfig(req.org), { only: r.employeeId })]);
  res.json({ ...rowView(r), statutoryDetail: statutory || null, period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, employee: r.employee, structure: r.structure, components: r.components, proration: r.proration, attendance: r.attendance, leave: r.leave, lop: r.lop, earnings: r.earnings,
    deductionsDetail: r.deductions, employerContributionsDetail: r.employerContributions, inputs: r.inputs, systemInputs: systemInputs.map(inputView), adjustments: r.adjustments, calcHistory: r.calcHistory, calculatedAt: r.calculatedAt, calculatedByName: r.calculatedByName, exceptions: exceptions.map(excView),
    revision: r.revision || null, joiner: r.joiner || null, leaver: r.leaver || null, arrearLines: r.arrearLines || [], recoveryLines: r.recoveryLines || [],
    comparison: cmp.previous ? { previous: cmp.previous, metrics: cmp.metrics, item: cmp.items[0] || null } : null,
    result: { grossEarnings: r.grossEarnings, lop: r.lop?.amount || 0, reimbursements: r.earnings?.reimbursements || 0, arrears: r.arrears, adjustments: r.adjustments, deductions: r.totalDeductions, netPay: r.netPay, employerCost: r.employerCost,
      employeeStatutory: r.deductions?.statutory?.total || 0, otherDeductions: r.deductions?.other || 0, recoveries: r.deductions?.recoveries || 0, structureDeductions: r.deductions?.employee || 0, employerContributions: r.totalEmployerContributions,
      formula: 'Net pay = gross earnings - loss of pay + reimbursements + arrears + adjustments - deductions (structure deductions + employee statutory deductions + other deductions + recoveries)',
      costFormula: 'Employer cost = gross earnings - loss of pay + reimbursements + arrears + adjustments + employer contributions + other employer cost', statutoryWage: r.statutoryWage || 0, taxableIncome: r.taxableIncome || 0 } });
});
router.get('/periods/:id/records/:employeeId/history', view, async (req, res) => {
  const p = await loadPeriod(req);
  if (!isId(req.params.employeeId)) throw new HttpError(404, 'Payroll record not found');
  const items = await PayrollCalculationHistory.find({ organizationId: req.org, payrollPeriodId: p._id, employeeId: req.params.employeeId }).select('-snapshot').sort({ calcVersion: -1 }).limit(100).lean();
  res.json({ items: items.map((h) => ({ version: h.calcVersion, at: h.calculatedAt, byName: h.calculatedByName, reason: h.reason, status: h.status, grossEarnings: h.grossEarnings, deductions: h.totalDeductions, netPay: h.netPay, employerCost: h.employerCost })) });
});
router.get('/periods/:id/records/:employeeId/history/:version', view, async (req, res) => {
  const p = await loadPeriod(req);
  const h = isId(req.params.employeeId) && (await PayrollCalculationHistory.findOne({ organizationId: req.org, payrollPeriodId: p._id, employeeId: req.params.employeeId, calcVersion: Number(req.params.version) }).lean());
  if (!h) throw new HttpError(404, 'Calculation not found');
  res.json({ version: h.calcVersion, at: h.calculatedAt, byName: h.calculatedByName, reason: h.reason, status: h.status, record: h.snapshot });
});

// ---------------------------------------------------------------- comparison with the previous payroll period
router.get('/periods/:id/comparison', view, async (req, res) => {
  const p = await loadPeriod(req), cfg = await P.getConfig(req.org);
  const num = (v) => (blank(v) || !Number.isFinite(Number(v)) || Number(v) < 0 ? undefined : Number(v));
  const out = await P.comparison(req.org, p, cfg, { pct: num(req.query.pct), min: num(req.query.min) });
  let items = out.items;
  if (req.query.significant === 'true') items = items.filter((i) => i.significant);
  else if (req.query.all !== 'true') items = items.filter((i) => i.state !== 'unchanged');
  const s = str(req.query.q, 60).toLowerCase();
  if (s) items = items.filter((i) => `${i.code} ${i.name} ${i.department}`.toLowerCase().includes(s));
  const { limit, page, skip } = paging(req.query, 200);
  res.json({ period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, ...out, significantCount: out.items.filter((i) => i.significant).length, total: items.length, page, pages: Math.max(1, Math.ceil(items.length / limit)), items: items.slice(skip, skip + limit) });
});

// ---------------------------------------------------------------- inputs
const SIGNED = ['manual_adjustment', 'lop_adjustment', 'statutory_adjustment'], NEEDS_REASON = ['manual_adjustment', 'lop_adjustment', 'lop_override', 'statutory_adjustment', 'recovery', 'arrears'];
const inputView = (i) => ({ id: i._id, employeeId: i.employeeId, employeeCode: i.employeeCode, type: i.type, source: i.source || 'manual', target: i.target, componentCode: i.componentCode, useComponentAmount: !!i.useComponentAmount, amount: i.amount, effectiveDate: ymd(i.effectiveDate) || null,
  reason: i.reason, remarks: i.remarks, description: i.description, data: i.data, voided: !!i.voided, voidReason: i.voidReason, history: i.history || [], createdByName: i.createdByName, createdAt: i.createdAt, updatedByName: i.updatedByName, updatedAt: i.updatedAt });
const editable = (p) => { if (!EDITABLE.includes(p.status)) throw new HttpError(423, CLOSED_PERIOD.includes(p.status) ? `This payroll is ${p.status} and read-only. Reopen it to make changes` : `Payroll inputs cannot be changed while the payroll is ${p.status.replace('_', ' ')}`); };
const touched = (req, p) => (['draft', 'failed'].includes(p.status) ? null : PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { needsRecalc: true }));
// Phase 6 cut-offs: refuse (409) or warn about a change made after the configured cut-off for its category.
const cutoff = (req, p, category, employee) => PC.lateChange(req, p, category, { employee }); // Phase 9: warn / block / Super Admin override, audited
const earningComponent = async (req, code) => CtcComponent.findOne({ organizationId: req.org, code: str(code, 30).toUpperCase(), type: 'earning' }).lean();
const INPUT_ACTION = { manual_adjustment: 'Payroll Manual Adjustment', statutory_adjustment: 'Payroll Statutory Adjustment', lop_override: 'Payroll LOP Override' };

router.get('/periods/:id/inputs', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } };
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  if (['manual', 'system'].includes(req.query.source)) f.source = req.query.source === 'manual' ? { $ne: 'system' } : 'system';
  if (req.query.type) f.type = str(req.query.type, 30);
  if (req.query.voided === 'true') delete f.voided;
  res.json({ types: PAYROLL_INPUT_TYPES, systemTypes: SYSTEM_INPUT_TYPES, items: (await PayrollInput.find(f).sort({ source: 1, createdAt: -1 }).limit(1000).lean()).map(inputView) });
});
// Input summary for the period: manual and system inputs by type, arrears and recoveries.
router.get('/periods/:id/inputs/summary', view, async (req, res) => {
  const p = await loadPeriod(req);
  const [byType, arrears, recoveries] = await Promise.all([
    PayrollInput.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } } }, { $group: { _id: { type: '$type', source: { $ifNull: ['$source', 'manual'] } }, count: { $sum: 1 }, amount: { $sum: '$amount' }, employees: { $addToSet: '$employeeId' } } }]),
    PayrollArrear.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: p._id } }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    PayrollRecovery.aggregate([{ $match: { organizationId: req.org, 'applied.payrollPeriodId': p._id } }, { $unwind: '$applied' }, { $match: { 'applied.payrollPeriodId': p._id } }, { $group: { _id: '$recoveryType', count: { $sum: 1 }, amount: { $sum: '$applied.amount' } } }]),
  ]);
  const rows = byType.map((x) => ({ type: x._id.type, source: x._id.source, count: x.count, employees: x.employees.length, total: r2(x.amount), unit: ['lop_adjustment', 'lop_override', 'attendance', 'leave', 'lop', 'joiner', 'exit'].includes(x._id.type) ? 'days' : 'amount' })).sort((a, b) => a.source.localeCompare(b.source) || a.type.localeCompare(b.type));
  res.json({ inputs: rows, manualCount: rows.filter((r) => r.source === 'manual').reduce((t, r) => t + r.count, 0), systemCount: rows.filter((r) => r.source === 'system').reduce((t, r) => t + r.count, 0),
    arrears: arrears.map((a) => ({ status: a._id, count: a.count, total: r2(a.amount) })), recoveries: recoveries.map((a) => ({ recoveryType: a._id, count: a.count, total: r2(a.amount) })) });
});

const parseInput = async (req, b, errors, { creating, type }) => {
  const d = {};
  if (creating || b.amount !== undefined || b.useComponentAmount !== undefined) {
    const fromComponent = !!b.useComponentAmount && LINKABLE.includes(type) && type !== 'arrears';
    if (fromComponent && !b.componentCode && creating) errors.componentCode = 'Choose the component whose configured amount is paid';
    if (fromComponent) { d.useComponentAmount = true; d.amount = 0; }
    else {
      const amount = Number(b.amount);
      d.useComponentAmount = false;
      if (blank(b.amount) || !Number.isFinite(amount) || Math.abs(amount) > 1e9) errors.amount = 'Enter a valid number';
      else if (type === 'lop_override' ? amount < 0 || amount > 62 : amount === 0 || (!SIGNED.includes(type) && amount < 0)) errors.amount = type === 'lop_override' ? 'Enter the LOP days for the period (0 or more)' : SIGNED.includes(type) ? 'Enter a non-zero number (negative reduces)' : 'Enter an amount greater than 0';
      else d.amount = Math.round(amount * 100) / 100;
    }
  }
  if (b.componentCode !== undefined && !blank(b.componentCode)) {
    if (!LINKABLE.includes(type)) errors.componentCode = 'Only bonus, incentive, variable pay, other earnings and arrears can be paid against a component';
    else { const c = await earningComponent(req, b.componentCode); if (!c) errors.componentCode = 'Choose an earning component'; else d.componentCode = c.code; }
  } else if (b.componentCode !== undefined) d.componentCode = undefined;
  if (b.effectiveDate !== undefined) { if (blank(b.effectiveDate)) d.effectiveDate = undefined; else { d.effectiveDate = dayOf(b.effectiveDate); if (!d.effectiveDate) errors.effectiveDate = 'Use YYYY-MM-DD'; } }
  if (b.remarks !== undefined) d.remarks = str(b.remarks) || undefined;
  if (b.description !== undefined) d.description = str(b.description, 200) || undefined;
  return d;
};

router.post('/periods/:id/inputs', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const b = req.body, errors = {};
  const e = isId(b.employeeId) && (await Employee.findOne({ _id: b.employeeId, organizationId: req.org }));
  if (!e) errors.employeeId = 'Choose an employee';
  if (!PAYROLL_INPUT_TYPES.includes(b.type)) errors.type = SYSTEM_INPUT_TYPES.includes(b.type) ? 'System inputs are generated by payroll and cannot be entered' : 'Choose an input type';
  if (b.type === 'statutory_adjustment' && !STATUTORY_TARGETS.includes(b.target)) errors.target = 'Choose the statutory item to adjust';
  const d = await parseInput(req, b, errors, { creating: true, type: b.type });
  const reason = str(b.reason);
  if (NEEDS_REASON.includes(b.type) && reason.length < 3) errors.reason = 'A reason is required for this input';
  if (Object.keys(errors).length) throw bad(errors);
  const warning = await cutoff(req, p, PC.categoryOf(b.type));
  if (b.type === 'lop_override') await PayrollInput.updateMany({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, type: 'lop_override', voided: { $ne: true } }, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: 'Replaced by a newer LOP override' });
  const i = await PayrollInput.create({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, employeeCode: e.employeeId, type: b.type, source: 'manual', ...(b.type === 'statutory_adjustment' && { target: b.target }), ...d, reason: reason || undefined, createdBy: req.user._id, createdByName: req.user.name });
  await touched(req, p);
  await audited(req, p, INPUT_ACTION[b.type] ? `${INPUT_ACTION[b.type]} Added` : 'Payroll Input Added', { employee: e, detail: `Type: ${b.type}${b.type === 'statutory_adjustment' ? `; Item: ${b.target}` : ''}${d.componentCode ? `; Component: ${d.componentCode}` : ''}`, reason });
  res.status(201).json({ ...inputView(i), warning });
});
router.put('/periods/:id/inputs/:inputId', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const i = isId(req.params.inputId) && (await PayrollInput.findOne({ _id: req.params.inputId, organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } }));
  if (!i) throw new HttpError(404, 'Payroll input not found');
  if (i.source === 'system') throw new HttpError(409, 'System inputs come from attendance, leave and salary records; correct the source or add a manual input instead');
  const errors = {}, d = await parseInput(req, req.body, errors, { creating: false, type: i.type });
  const reason = reasonOf(req); // a change always needs a reason
  if (Object.keys(errors).length) throw bad(errors);
  const warning = await cutoff(req, p, PC.categoryOf(i.type));
  const changed = Object.keys(d).filter((k) => JSON.stringify(d[k] ?? null) !== JSON.stringify(i[k] ?? null));
  i.history.push({ at: new Date(), byName: req.user.name, amount: i.amount, remarks: i.remarks, reason, effectiveDate: i.effectiveDate });
  Object.assign(i, d, { updatedBy: req.user._id, updatedByName: req.user.name, reason: NEEDS_REASON.includes(i.type) ? reason : i.reason });
  await i.save();
  await touched(req, p);
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  await audited(req, p, INPUT_ACTION[i.type] ? `${INPUT_ACTION[i.type]} Changed` : 'Payroll Input Changed', { employee: e, detail: `Type: ${i.type}; Fields: ${changed.join(', ') || 'none'}`, reason });
  res.json({ ...inputView(i), warning });
});
router.delete('/periods/:id/inputs/:inputId', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const i = isId(req.params.inputId) && (await PayrollInput.findOne({ _id: req.params.inputId, organizationId: req.org, payrollPeriodId: p._id, voided: { $ne: true } }));
  if (!i) throw new HttpError(404, 'Payroll input not found');
  if (i.source === 'system') throw new HttpError(409, 'System inputs cannot be removed; they are rebuilt by every calculation');
  await cutoff(req, p, PC.categoryOf(i.type));
  const reason = NEEDS_REASON.includes(i.type) ? reasonOf(req) : str(req.body?.reason) || undefined;
  Object.assign(i, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: reason }); await i.save(); // kept, never deleted: the audit trail needs it
  await touched(req, p);
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  await audited(req, p, INPUT_ACTION[i.type] ? `${INPUT_ACTION[i.type]} Removed` : 'Payroll Input Removed', { employee: e, detail: `Type: ${i.type}`, reason });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- loss of pay review
router.get('/periods/:id/lop', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  if (req.query.only === 'lop') f['lop.days'] = { $gt: 0 };
  if (req.query.q) f.searchText = { $regex: esc(str(req.query.q, 60).toLowerCase()) };
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([PayrollRecord.find(f).select('employeeId employee lop leave attendance status').sort({ 'employee.code': 1 }).skip(skip).limit(limit).lean(), PayrollRecord.countDocuments(f)]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), editable: EDITABLE.includes(p.status) && p.status !== 'draft',
    items: items.map((r) => ({ employeeId: r.employeeId, code: r.employee?.code, name: r.employee?.name, department: r.employee?.department, employedDays: r.lop?.employedDays ?? null, payableDays: r.lop?.payableDays ?? null, paidLeaveDays: r.lop?.paidLeaveDays ?? r.leave?.paidLeave ?? 0, unpaidLeaveDays: r.lop?.unpaidLeaveDays ?? r.leave?.unpaidLeave ?? 0,
      lopDays: r.lop?.days || 0, derivedDays: r.lop?.derivedDays ?? r.lop?.days ?? 0, lopAmount: r.lop?.amount || 0, attendanceDeduction: r.lop?.attendanceDeduction || 0, sources: r.lop?.sources || {}, dataSource: r.lop?.dataSource, override: r.lop?.override || null, absent: r.attendance?.absent || 0, halfDays: r.attendance?.halfDay || 0 })) });
});
router.put('/periods/:id/lop/:employeeId', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const e = isId(req.params.employeeId) && (await Employee.findOne({ _id: req.params.employeeId, organizationId: req.org }));
  if (!e) throw new HttpError(404, 'Employee not found');
  const days = Number(req.body.days);
  const errors = {};
  if (blank(req.body.days) || !Number.isFinite(days) || days < 0 || days > 62 || Math.round(days * 2) !== days * 2) errors.days = 'Enter LOP days, 0 or more, in half days';
  const reason = str(req.body.reason); if (reason.length < 3) errors.reason = 'A reason is required';
  if (Object.keys(errors).length) throw bad(errors);
  await PayrollInput.updateMany({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, type: 'lop_override', voided: { $ne: true } }, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: 'Replaced by a newer LOP override' });
  const i = await PayrollInput.create({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, employeeCode: e.employeeId, type: 'lop_override', source: 'manual', amount: days, reason, remarks: str(req.body.remarks) || undefined, createdBy: req.user._id, createdByName: req.user.name });
  await touched(req, p);
  await audited(req, p, 'Payroll LOP Override Added', { employee: e, detail: 'Type: lop_override', reason });
  res.json(inputView(i));
});
router.delete('/periods/:id/lop/:employeeId', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const e = isId(req.params.employeeId) && (await Employee.findOne({ _id: req.params.employeeId, organizationId: req.org }));
  if (!e) throw new HttpError(404, 'Employee not found');
  const reason = reasonOf(req);
  const r = await PayrollInput.updateMany({ organizationId: req.org, payrollPeriodId: p._id, employeeId: e._id, type: 'lop_override', voided: { $ne: true } }, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: reason });
  if (!r.modifiedCount) throw new HttpError(404, 'There is no LOP override for this employee');
  await touched(req, p);
  await audited(req, p, 'Payroll LOP Override Removed', { employee: e, detail: 'Type: lop_override', reason });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- arrears
const arrearView = (a) => ({ id: a._id, employeeId: a.employeeId, employeeCode: a.employeeCode, payrollMonth: a.payrollMonth, arrearType: a.arrearType, componentCode: a.componentCode, components: a.components || [], amount: a.amount, effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo,
  reason: a.reason, remarks: a.remarks, source: a.source, status: a.status, history: a.history || [], createdByName: a.createdByName, createdAt: a.createdAt, updatedByName: a.updatedByName, updatedAt: a.updatedAt });
const parseArrear = async (req, b, errors, creating) => {
  const d = {};
  if (creating || b.arrearType !== undefined) { if (!ARREAR_TYPES.includes(b.arrearType)) errors.arrearType = 'Choose the arrear type'; else d.arrearType = b.arrearType; }
  if (creating || b.amount !== undefined) { const n = Number(b.amount); if (blank(b.amount) || !Number.isFinite(n) || n <= 0 || n > 1e9) errors.amount = 'Enter an amount greater than 0'; else d.amount = Math.round(n * 100) / 100; }
  if (b.componentCode !== undefined) { if (blank(b.componentCode)) d.componentCode = undefined; else { const c = await earningComponent(req, b.componentCode); if (!c) errors.componentCode = 'Choose an earning component'; else d.componentCode = c.code; } }
  if (creating || b.effectiveFrom !== undefined) { d.effectiveFrom = monthOf(b.effectiveFrom); if (!d.effectiveFrom) errors.effectiveFrom = 'The month the arrear relates to is required (YYYY-MM)'; }
  if (b.effectiveTo !== undefined || creating) { if (blank(b.effectiveTo)) d.effectiveTo = d.effectiveFrom; else { d.effectiveTo = monthOf(b.effectiveTo); if (!d.effectiveTo) errors.effectiveTo = 'Use YYYY-MM'; else if (d.effectiveFrom && d.effectiveTo < d.effectiveFrom) errors.effectiveTo = 'Must not be before the start month'; } }
  if (b.remarks !== undefined) d.remarks = str(b.remarks) || undefined;
  return d;
};
router.get('/periods/:id/arrears', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  if (req.query.status) f.status = str(req.query.status, 20); else f.status = { $ne: 'cancelled' };
  res.json({ types: ARREAR_TYPES, items: (await PayrollArrear.find(f).sort({ createdAt: -1 }).limit(500).lean()).map(arrearView) });
});
router.post('/periods/:id/arrears', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const b = req.body, errors = {};
  const e = isId(b.employeeId) && (await Employee.findOne({ _id: b.employeeId, organizationId: req.org }));
  if (!e) errors.employeeId = 'Choose an employee';
  const d = await parseArrear(req, b, errors, true);
  const reason = str(b.reason); if (reason.length < 3) errors.reason = 'A reason is required';
  if (d.effectiveFrom && d.effectiveFrom > p.payrollMonth) errors.effectiveFrom = 'An arrear relates to this or an earlier month';
  if (Object.keys(errors).length) throw bad(errors);
  if (d.componentCode) { const c = await CtcComponent.findOne({ organizationId: req.org, code: d.componentCode }).select('payrollBehavior').lean(); if (c && PC.behaviorOf(c).arrearApplicable === false) throw bad({ componentCode: 'Arrears are not allowed for this component (see Payroll Configuration)' }); }
  const warning = await cutoff(req, p, 'arrears');
  const a = await PayrollArrear.create({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, payrollPeriodId: p._id, payrollMonth: p.payrollMonth, ...d, reason, source: 'manual', status: 'pending', history: [{ at: new Date(), byName: req.user.name, action: 'Added', amount: d.amount, reason }], createdBy: req.user._id, createdByName: req.user.name });
  await touched(req, p);
  await audited(req, p, 'Payroll Arrear Added', { employee: e, detail: `Type: ${d.arrearType}${d.componentCode ? `; Component: ${d.componentCode}` : ''}`, reason });
  res.status(201).json({ ...arrearView(a), warning });
});
const loadArrear = async (req, p) => {
  const a = isId(req.params.aid) && (await PayrollArrear.findOne({ _id: req.params.aid, organizationId: req.org, payrollPeriodId: p._id }));
  if (!a) throw new HttpError(404, 'Arrear not found');
  if (['paid', 'cancelled'].includes(a.status)) throw new HttpError(409, `This arrear is ${a.status} and cannot be changed`);
  return a;
};
router.put('/periods/:id/arrears/:aid', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const a = await loadArrear(req, p), errors = {};
  const d = await parseArrear(req, req.body, errors, false);
  if (a.source === 'system' && (d.componentCode !== undefined || d.arrearType)) errors.componentCode = 'A calculated salary arrear keeps its components; change the amount or cancel it';
  const reason = reasonOf(req);
  if (Object.keys(errors).length) throw bad(errors);
  if (a.source === 'system' && d.amount !== undefined && d.amount !== a.amount) { const k = d.amount / a.amount; a.components = (a.components || []).map((c) => ({ ...c, amount: Math.round(c.amount * k * 100) / 100 })); }
  Object.assign(a, d, { updatedBy: req.user._id, updatedByName: req.user.name }); a.history.push({ at: new Date(), byName: req.user.name, action: 'Changed', amount: a.amount, reason });
  await a.save();
  await touched(req, p);
  const e = await Employee.findOne({ _id: a.employeeId, organizationId: req.org });
  await audited(req, p, 'Payroll Arrear Changed', { employee: e, detail: `Type: ${a.arrearType}; Fields: ${Object.keys(d).join(', ')}`, reason });
  res.json(arrearView(a));
});
router.post('/periods/:id/arrears/:aid/cancel', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const a = await loadArrear(req, p), reason = reasonOf(req);
  a.status = 'cancelled'; a.history.push({ at: new Date(), byName: req.user.name, action: 'Cancelled', reason }); a.updatedByName = req.user.name; await a.save();
  await touched(req, p);
  const e = await Employee.findOne({ _id: a.employeeId, organizationId: req.org });
  await audited(req, p, 'Payroll Arrear Cancelled', { employee: e, detail: `Type: ${a.arrearType}`, reason });
  res.json(arrearView(a));
});
// Salary arrears for a revision that reaches already-finalized periods: worked out by the payroll calculation itself, one arrear per period.
router.post('/periods/:id/arrears/calculate', manage, async (req, res) => {
  const p = await loadPeriod(req); editable(p);
  const e = isId(req.body.employeeId) && (await Employee.findOne({ _id: req.body.employeeId, organizationId: req.org }));
  if (!e) throw bad({ employeeId: 'Choose an employee' });
  const found = await P.salaryArrears(req.org, p, e._id);
  const created = [], now = new Date();
  for (const f of found.filter((x) => !x.skipped && x.amount > 0)) {
    created.push(await PayrollArrear.create({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, payrollPeriodId: p._id, payrollMonth: p.payrollMonth, arrearType: 'salary', components: f.components.filter((c) => c.amount > 0), amount: r2(f.components.filter((c) => c.amount > 0).reduce((t, c) => t + c.amount, 0)),
      effectiveFrom: f.payrollMonth, effectiveTo: f.payrollMonth, reason: `Salary revision: difference for ${f.payrollMonth}`, source: 'system', sourcePeriodId: f.periodId, status: 'pending', history: [{ at: now, byName: req.user.name, action: 'Calculated' }], createdBy: req.user._id, createdByName: req.user.name }));
  }
  if (created.length) await touched(req, p);
  await audited(req, p, 'Payroll Arrears Calculated', { employee: e, detail: `Periods checked: ${found.length}; Arrears created: ${created.length}` });
  res.json({ checked: found.map((f) => ({ payrollMonth: f.payrollMonth, amount: f.amount ?? null, components: f.components || [], skipped: f.skipped || (f.amount < 0 ? 'The revision lowers pay for this month; no arrear is created (add a recovery if the excess is to be taken back)' : f.amount === 0 ? 'No difference' : undefined) })), created: created.map(arrearView) });
});

// ---------------------------------------------------------------- recoveries (employee-level, deducted by each payroll that falls in their months)
const recoveryView = (r) => ({ id: r._id, employeeId: r.employeeId, employeeCode: r.employeeCode, recoveryType: r.recoveryType, mode: r.mode, startMonth: r.startMonth, endMonth: r.endMonth || null, installmentAmount: r.installmentAmount, totalAmount: r.mode === 'one_time' ? r.totalAmount ?? r.installmentAmount : r.totalAmount ?? null,
  balance: P.recoveryBalance(r), applied: r.applied || [], reason: r.reason, remarks: r.remarks, status: r.status, history: r.history || [], createdByName: r.createdByName, createdAt: r.createdAt, updatedByName: r.updatedByName, updatedAt: r.updatedAt });
// open (not finalized) payrolls from this month on are recalculated to pick the change up
const staleFrom = (req, month) => PayrollPeriod.updateMany({ organizationId: req.org, status: { $in: ['calculated', 'under_review', 'approved'] }, payrollMonth: { $gte: month } }, { needsRecalc: true });
const parseRecovery = (b, errors, creating, r) => {
  const d = {};
  if (creating) {
    if (!RECOVERY_TYPES.includes(b.recoveryType)) errors.recoveryType = 'Choose the recovery type'; else d.recoveryType = b.recoveryType;
    if (!['one_time', 'recurring'].includes(b.mode)) errors.mode = 'Choose one-time or recurring'; else d.mode = b.mode;
    d.startMonth = monthOf(b.startMonth); if (!d.startMonth) errors.startMonth = 'Required (YYYY-MM)';
  }
  const mode = d.mode || r?.mode;
  if (creating || b.installmentAmount !== undefined) { const n = Number(b.installmentAmount); if (blank(b.installmentAmount) || !Number.isFinite(n) || n <= 0 || n > 1e9) errors.installmentAmount = mode === 'one_time' ? 'Enter the amount to recover' : 'Enter the amount recovered each month'; else d.installmentAmount = Math.round(n * 100) / 100; }
  if (mode === 'recurring') {
    if (b.totalAmount !== undefined) { if (blank(b.totalAmount)) d.totalAmount = undefined; else { const n = Number(b.totalAmount); if (!Number.isFinite(n) || n <= 0 || n > 1e9) errors.totalAmount = 'Enter the total to recover'; else d.totalAmount = Math.round(n * 100) / 100; } }
    if (b.endMonth !== undefined) { if (blank(b.endMonth)) d.endMonth = undefined; else { d.endMonth = monthOf(b.endMonth); if (!d.endMonth) errors.endMonth = 'Use YYYY-MM'; } }
    const total = 'totalAmount' in d ? d.totalAmount : r?.totalAmount, end = 'endMonth' in d ? d.endMonth : r?.endMonth, start = d.startMonth || r?.startMonth, inst = d.installmentAmount ?? r?.installmentAmount;
    if (total == null && !end && !errors.totalAmount && !errors.endMonth) errors.totalAmount = 'Give the total to recover, or an end month';
    if (total != null && inst != null && total < inst) errors.totalAmount = 'The total cannot be less than one installment';
    if (end && start && end < start) errors.endMonth = 'Must not be before the start month';
  } else if (mode === 'one_time') { d.endMonth = undefined; if (d.installmentAmount != null) d.totalAmount = d.installmentAmount; }
  if (b.remarks !== undefined) d.remarks = str(b.remarks) || undefined;
  return d;
};
router.get('/recoveries', view, async (req, res) => {
  const f = { organizationId: req.org };
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  if (req.query.status) f.status = str(req.query.status, 20);
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([PayrollRecovery.find(f).sort({ status: 1, createdAt: -1 }).skip(skip).limit(limit).lean(), PayrollRecovery.countDocuments(f)]);
  res.json({ types: RECOVERY_TYPES, items: items.map(recoveryView), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});
router.post('/recoveries', manage, async (req, res) => {
  const b = req.body, errors = {};
  const e = isId(b.employeeId) && (await Employee.findOne({ _id: b.employeeId, organizationId: req.org }));
  if (!e) errors.employeeId = 'Choose an employee';
  const d = parseRecovery(b, errors, true);
  const reason = str(b.reason); if (reason.length < 3) errors.reason = 'A reason is required';
  if (Object.keys(errors).length) throw bad(errors);
  if (d.startMonth && await PayrollPeriod.exists({ organizationId: req.org, payrollMonth: d.startMonth, status: { $in: CLOSED_PERIOD } })) throw bad({ startMonth: `The ${d.startMonth} payroll is finalized; start from a later month` });
  const rp = d.startMonth && await PayrollPeriod.findOne({ organizationId: req.org, payrollMonth: d.startMonth, status: { $in: ACTIVE_PERIOD } }), warning = rp ? await cutoff(req, rp, 'recoveries', e) : undefined;
  const r = await PayrollRecovery.create({ organizationId: req.org, employeeId: e._id, employeeCode: e.employeeId, ...d, reason, status: 'active', history: [{ at: new Date(), byName: req.user.name, action: 'Added', reason }], createdBy: req.user._id, createdByName: req.user.name });
  await staleFrom(req, d.startMonth);
  await audit(req, 'Payroll Recovery Added', { employee: e, detail: `Type: ${d.recoveryType}; Mode: ${d.mode}`, reason });
  res.status(201).json({ ...recoveryView(r), warning });
});
const loadRecovery = async (req) => {
  const r = isId(req.params.rid) && (await PayrollRecovery.findOne({ _id: req.params.rid, organizationId: req.org }));
  if (!r) throw new HttpError(404, 'Recovery not found');
  if (['completed', 'cancelled'].includes(r.status)) throw new HttpError(409, `This recovery is ${r.status} and cannot be changed`);
  return r;
};
router.put('/recoveries/:rid', manage, async (req, res) => {
  const r = await loadRecovery(req), errors = {};
  const d = parseRecovery(req.body, errors, false, r);
  if (req.body.status !== undefined) { if (!['active', 'on_hold'].includes(req.body.status)) errors.status = 'Choose active or on hold'; else d.status = req.body.status; }
  const reason = reasonOf(req);
  const recovered = P.recoveryBalance(r).recovered, total = 'totalAmount' in d ? d.totalAmount : r.totalAmount;
  if (total != null && total < recovered) errors.totalAmount = `${recovered} has already been recovered by finalized payrolls; the total cannot be lower`;
  if (Object.keys(errors).length) throw bad(errors);
  // finalized payrolls keep what they recovered; only open payrolls pick the change up
  Object.assign(r, d, { updatedBy: req.user._id, updatedByName: req.user.name }); r.history.push({ at: new Date(), byName: req.user.name, action: `Changed: ${Object.keys(d).join(', ')}`, reason });
  await r.save();
  await staleFrom(req, r.startMonth);
  const e = await Employee.findOne({ _id: r.employeeId, organizationId: req.org });
  await audit(req, 'Payroll Recovery Changed', { employee: e, detail: `Type: ${r.recoveryType}; Fields: ${Object.keys(d).join(', ')}`, reason });
  res.json(recoveryView(r));
});
router.post('/recoveries/:rid/cancel', manage, async (req, res) => {
  const r = await loadRecovery(req), reason = reasonOf(req);
  r.status = 'cancelled'; r.history.push({ at: new Date(), byName: req.user.name, action: 'Cancelled', reason }); r.updatedByName = req.user.name; await r.save();
  await staleFrom(req, r.startMonth);
  const e = await Employee.findOne({ _id: r.employeeId, organizationId: req.org });
  await audit(req, 'Payroll Recovery Cancelled', { employee: e, detail: `Type: ${r.recoveryType}`, reason });
  res.json(recoveryView(r));
});

// ---------------------------------------------------------------- exceptions
const excView = (x) => ({ id: x._id, employeeId: x.employeeId, employeeCode: x.employeeCode, employeeName: x.employeeName, code: x.code, severity: x.severity, message: x.message, status: x.status, handledByName: x.handledByName, handledAt: x.handledAt, note: x.note,
  dismissible: !NON_DISMISSIBLE.includes(x.code), history: x.history || [], createdAt: x.createdAt, updatedAt: x.updatedAt });
router.get('/periods/:id/exceptions', view, async (req, res) => {
  const p = await loadPeriod(req), f = { organizationId: req.org, payrollPeriodId: p._id };
  for (const k of ['severity', 'code']) if (req.query[k]) f[k] = str(req.query[k], 40);
  // cleared exceptions are history: listed only when asked for
  if (req.query.status === 'all') { /* every status */ } else if (req.query.status) f.status = str(req.query.status, 20); else f.status = { $ne: 'cleared' };
  if (isId(req.query.employeeId)) f.employeeId = req.query.employeeId;
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total, open, byStatus] = await Promise.all([PayrollException.find(f).sort({ severity: 1, employeeCode: 1 }).skip(skip).limit(limit).lean(), PayrollException.countDocuments(f),
    PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, severity: 'error', status: 'open' }),
    PayrollException.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: p._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }])]);
  res.json({ items: items.map(excView), total, page, pages: Math.max(1, Math.ceil(total / limit)), openErrors: open, counts: Object.fromEntries(byStatus.map((c) => [c._id, c.n])) });
});
router.get('/periods/:id/exceptions/:xid', view, async (req, res) => {
  const p = await loadPeriod(req);
  const x = isId(req.params.xid) && (await PayrollException.findOne({ _id: req.params.xid, organizationId: req.org, payrollPeriodId: p._id }).lean());
  if (!x) throw new HttpError(404, 'Exception not found');
  res.json(excView(x));
});
const handleable = (p) => { if (!['calculated', 'under_review', 'approved'].includes(p.status)) throw new HttpError(423, 'Exceptions can only be handled on a calculated payroll that is not finalized'); };
const loadExc = async (req, p) => {
  const x = isId(req.params.xid) && (await PayrollException.findOne({ _id: req.params.xid, organizationId: req.org, payrollPeriodId: p._id }));
  if (!x) throw new HttpError(404, 'Exception not found');
  if (x.status === 'cleared') throw new HttpError(409, 'This exception is no longer raised by the calculation');
  return x;
};
const afterHandling = async (req, p) => {
  await P.syncStatuses(req.org, p._id);
  await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $set: { summary: { ...p.summary, ...(await P.summaryOf(req.org, p._id)) } } });
};
// Dismiss (waive): accepted as it is, with a note. Some exceptions can only be fixed.
const dismiss = async (req, res) => {
  const p = await loadPeriod(req); handleable(p);
  const note = reasonOf(req, 5), x = await loadExc(req, p);
  if (NON_DISMISSIBLE.includes(x.code)) throw new HttpError(409, 'This exception cannot be dismissed. Correct the cause and recalculate');
  Object.assign(x, { status: 'waived', handledBy: req.user._id, handledByName: req.user.name, handledAt: new Date(), note }); x.history.push({ at: new Date(), action: 'Dismissed (waived)', byName: req.user.name, note }); await x.save();
  await afterHandling(req, p);
  const e = x.employeeId && (await Employee.findOne({ _id: x.employeeId, organizationId: req.org }));
  await audited(req, p, 'Payroll Exception Waived', { employee: e || undefined, detail: `Exception: ${x.code}`, reason: note });
  res.json(excView(x));
};
router.post('/periods/:id/exceptions/:xid/waive', manage, dismiss);
router.post('/periods/:id/exceptions/:xid/dismiss', manage, dismiss);
// Resolve: the cause was corrected. The payroll must be recalculated, which either confirms it (cleared) or raises it again.
router.post('/periods/:id/exceptions/:xid/resolve', manage, async (req, res) => {
  const p = await loadPeriod(req); handleable(p);
  const note = reasonOf(req, 5), x = await loadExc(req, p);
  if (x.status === 'resolved') throw new HttpError(409, 'Already marked resolved; recalculate to confirm it');
  Object.assign(x, { status: 'resolved', handledBy: req.user._id, handledByName: req.user.name, handledAt: new Date(), note }); x.history.push({ at: new Date(), action: 'Marked resolved', byName: req.user.name, note }); await x.save();
  await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { needsRecalc: true });
  await afterHandling(req, p);
  const e = x.employeeId && (await Employee.findOne({ _id: x.employeeId, organizationId: req.org }));
  await audited(req, p, 'Payroll Exception Resolved', { employee: e || undefined, detail: `Exception: ${x.code}`, reason: note });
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
    rows: async (f) => (await PayrollException.find({ ...f, status: { $ne: 'cleared' } }).sort({ employeeCode: 1 }).lean()).map((x) => [x.employeeCode, x.employeeName, x.code, x.severity, x.status, x.message, x.handledByName, x.note]) },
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
