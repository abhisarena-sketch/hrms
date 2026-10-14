// Payroll Control & Reconciliation Center (Phase 8). Super Admin only (PERMISSIONS.payrollControl, checked on the server for every route).
// This router reads payroll results and the records they came from, records reconciliation findings and the Super Admin's decisions about them, and reports.
// It never calculates or changes payroll. Approval, finalization and reopening are the existing payroll routes; they consult payrollControl.gate()
// so a started reconciliation cannot be skipped. Every query carries organizationId from the session; audit entries name types and counts, never amounts or identity numbers.
const router = require('express').Router();
const { PayrollPeriod, PayrollRecord, PayrollException, PayrollConfig, PayrollReconRun, PayrollReconException, Employee, AuditLog, NON_DISMISSIBLE: CALC_NON_DISMISSIBLE, CLOSED_PERIOD, RECON_STATUSES } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const P = require('../payroll');
const RC = require('../payrollControl');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
router.use(can('payrollControl'));

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const reasonOf = (req, min = 3) => { const r = str(req.body?.reason); if (r.length < min) throw bad({ reason: min > 3 ? `A reason of at least ${min} characters is required` : 'A reason is required' }); return r; };
const loadPeriod = async (req, id = req.params.id) => {
  const p = isId(id) && (await PayrollPeriod.findOne({ _id: id, organizationId: req.org }));
  if (!p) throw new HttpError(404, 'Payroll period not found');
  return p;
};
const readOnly = (p) => { if (CLOSED_PERIOD.includes(p.status)) throw new HttpError(423, `This payroll is ${p.status} and read-only. Reopen it through the payroll reopen process to make changes`); };
const SEV_ORDER = { critical: 0, error: 1, warning: 2, info: 3 };
const SEVERITY_LABEL = { critical: 'Critical', error: 'High', warning: 'Medium', info: 'Low' };
const employeeOf = (req, id) => (id ? Employee.findOne({ _id: id, organizationId: req.org }) : null);

// ---------------------------------------------------------------- meta and settings
router.get('/meta', async (req, res) => {
  const cfg = await P.getConfig(req.org);
  res.json({ checks: RC.CHECKS, stages: RC.STAGES, reconciliationStatuses: RECON_STATUSES, categories: RC.CATEGORY, severities: SEVERITY_LABEL, metrics: RC.METRICS.map(([key, label, unit]) => ({ key, label, unit })),
    types: Object.entries(RC.TYPES).map(([type, [check, severity]]) => ({ type, check, category: RC.CATEGORY[check], severity, dismissible: !RC.NON_DISMISSIBLE.includes(type) })), settings: { requireReconciliation: !!cfg.requireReconciliation } });
});
router.get('/settings', async (req, res) => res.json({ requireReconciliation: !!(await P.getConfig(req.org)).requireReconciliation }));
router.put('/settings', async (req, res) => {
  if (typeof req.body?.requireReconciliation !== 'boolean') throw bad({ requireReconciliation: 'Choose on or off' });
  const reason = reasonOf(req);
  await P.getConfig(req.org);
  await PayrollConfig.updateOne({ organizationId: req.org }, { $set: { requireReconciliation: req.body.requireReconciliation } });
  await audit(req, 'Payroll Reconciliation Setting Changed', { detail: `Field: requireReconciliation; ${req.body.requireReconciliation ? 'on' : 'off'}`, reason });
  res.json({ requireReconciliation: req.body.requireReconciliation });
});

// ---------------------------------------------------------------- Phase 9: deadlines, alerts and the late-change trail (the calendar and cut-off rules are Phase 6's)
const PC = require('../payrollConfig');
router.get('/deadlines', async (req, res) => {
  const periods = await PC.deadlinesFor(req.org);
  await PC.syncAlerts(req.org); // in-app alerts go to the existing notifications
  const all = periods.flatMap((p) => p.items.map((i) => ({ ...i, payrollMonth: p.payrollMonth })));
  res.json({ periods, overdue: all.filter((i) => i.state === 'overdue'), dueSoon: all.filter((i) => i.state === 'due_soon'), passed: all.filter((i) => i.state === 'passed') });
});
const LATE_ACTIONS = ['Payroll Late Change Warned', 'Payroll Late Change Blocked', 'Payroll Cut-off Override', 'Payroll Processing Blocked', 'Payroll Reopened'];
router.get('/late-changes', async (req, res) => {
  const { limit, skip } = paging({ limit: 50, ...req.query }, 200);
  const f = { organizationId: req.org, action: { $in: LATE_ACTIONS }, ...(req.query.payrollMonth && { payrollMonth: str(req.query.payrollMonth, 7) }) };
  res.json({ items: await AuditLog.find(f).sort({ at: -1 }).skip(skip).limit(limit).lean() });
});

// ---------------------------------------------------------------- dashboard: one row per payroll period
router.get('/periods', async (req, res) => {
  const f = { organizationId: req.org, status: req.query.status ? str(req.query.status, 20) : { $ne: 'cancelled' } };
  if (req.query.financialYear) f.financialYear = str(req.query.financialYear, 10);
  const { limit, page, skip } = paging(req.query, 100);
  const [items, total] = await Promise.all([PayrollPeriod.find(f).select('-reopenChanges -statusHistory').sort({ startDate: -1 }).skip(skip).limit(limit).lean(), PayrollPeriod.countDocuments(f)]);
  const ids = items.map((p) => p._id);
  const [agg, calc, rec] = await Promise.all([RC.aggregateBy(req.org, ids),
    PayrollException.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: { $in: ids }, status: 'open' } }, { $group: { _id: '$payrollPeriodId', n: { $sum: 1 } } }]),
    PayrollReconException.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: { $in: ids }, status: { $in: ['open', 'investigating'] }, overridden: { $ne: true } } }, { $group: { _id: '$payrollPeriodId', n: { $sum: 1 } } }])]);
  const nCalc = new Map(calc.map((x) => [String(x._id), x.n])), nRec = new Map(rec.map((x) => [String(x._id), x.n]));
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), items: items.map((p) => {
    const a = agg.get(String(p._id)) || {}, eligible = p.summary?.eligible ?? null, processed = a.processed || 0, started = !['draft', 'processing', 'failed'].includes(p.status);
    const payroll = nCalc.get(String(p._id)) || 0, reconciliation = nRec.get(String(p._id)) || 0;
    return { id: p._id, payrollMonth: p.payrollMonth, financialYear: p.financialYear, startDate: ymd(p.startDate), endDate: ymd(p.endDate), status: p.status, stage: RC.stageOf(p), reconciliationStatus: p.reconciliation?.status || 'not_started', needsRecalc: !!p.needsRecalc,
      eligible, processed, pending: started && eligible != null ? Math.max(eligible - processed, 0) : null, exceptions: { payroll, reconciliation, total: payroll + reconciliation },
      grossPay: a.gross || 0, totalDeductions: a.deductions || 0, netPay: a.netPay || 0, employerContributions: a.employerContributions || 0, totalEmployerCost: a.employerCost || 0, lastReconciledAt: p.reconciliation?.runAt || null };
  }) });
});

// ---------------------------------------------------------------- one period: everything needed to investigate it
const periodDetail = async (req, p) => {
  const [totals, ready, runs, byStatus] = await Promise.all([RC.aggOf(req.org, p._id), RC.readiness(req.org, p),
    PayrollReconRun.find({ organizationId: req.org, payrollPeriodId: p._id }).select('-checks -totals').sort({ runNo: -1 }).limit(20).lean(),
    PayrollReconException.aggregate([{ $match: { organizationId: req.org, payrollPeriodId: p._id } }, { $group: { _id: { status: '$status', severity: '$severity' }, n: { $sum: 1 } } }])]);
  const last = await PayrollReconRun.findOne({ organizationId: req.org, payrollPeriodId: p._id }).sort({ runNo: -1 }).lean();
  const rc = p.reconciliation || {}, closed = CLOSED_PERIOD.includes(p.status), fresh = ready.fresh;
  const open = byStatus.filter((x) => ['open', 'investigating'].includes(x._id.status)).reduce((t, x) => t + x.n, 0);
  return { id: p._id, payrollMonth: p.payrollMonth, financialYear: p.financialYear, startDate: ymd(p.startDate), endDate: ymd(p.endDate), paymentDate: ymd(p.paymentDate), status: p.status, stage: RC.stageOf(p), needsRecalc: !!p.needsRecalc, calcCount: p.calcCount || 0, lastCalculatedAt: p.lastCalculatedAt, lastCalculatedByName: p.lastCalculatedByName,
    eligible: last?.eligible ?? p.summary?.eligible ?? null, processed: totals.processed, pending: last && fresh ? last.pending : p.summary?.eligible != null ? Math.max(p.summary.eligible - totals.processed, 0) : null,
    totals, checks: await RC.checksOf(req.org, p._id, !!last), readiness: ready, runs: runs.map((r) => ({ runNo: r.runNo, at: r.at, byName: r.byName, eligible: r.eligible, processed: r.processed, pending: r.pending, found: r.found, calcCount: r.calcCount })),
    reconciliation: { status: rc.status || 'not_started', runNo: rc.runNo || 0, runAt: rc.runAt, runByName: rc.runByName, completedAt: rc.completedAt, completedByName: rc.completedByName, overridden: !!rc.overridden, overrideReason: rc.overrideReason, fresh, history: rc.history || [] },
    exceptionCounts: { reconciliationOpen: open, byStatus: byStatus.map((x) => ({ status: x._id.status, severity: x._id.severity, count: x.n })), payrollOpen: await PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, status: 'open' }) },
    statusHistory: p.statusHistory || [], reopened: (p.reopened || []).map((r) => ({ at: r.at, byName: r.byName, reason: r.reason, previousStatus: r.previousStatus, refinalizedAt: r.refinalizedAt })), readOnly: closed,
    actions: { run: ['calculated', 'under_review'].includes(p.status) && !p.needsRecalc, complete: ['calculated', 'under_review'].includes(p.status) && ['pending', 'exceptions_review'].includes(rc.status) && fresh,
      approve: p.status === 'under_review' && rc.status === 'reconciled' && ready.items.filter((i) => ['calculations', 'reconciliation', 'exceptions'].includes(i.key)).every((i) => i.passed), finalize: p.status === 'approved' && ready.ready, reopen: closed } };
};
router.get('/periods/:id', async (req, res) => res.json(await periodDetail(req, await loadPeriod(req))));
router.get('/periods/:id/readiness', async (req, res) => res.json(await RC.readiness(req.org, await loadPeriod(req))));

// ---------------------------------------------------------------- reconciliation workflow
router.post('/periods/:id/reconciliation/run', async (req, res) => {
  const p = await loadPeriod(req); readOnly(p);
  if (!['calculated', 'under_review'].includes(p.status)) throw new HttpError(409, `A payroll that is ${p.status.replace('_', ' ')} cannot be reconciled${p.status === 'approved' ? '. Return it to review first' : '. Calculate it first'}`);
  if (p.needsRecalc) throw new HttpError(409, 'Payroll inputs or settings changed after the last calculation. Recalculate first');
  const out = await RC.run(req.org, p, req.user);
  await audit(req, out.runNo === 1 ? 'Payroll Reconciliation Started' : 'Payroll Reconciliation Re-run', { payrollMonth: p.payrollMonth, detail: `Run: ${out.runNo}; Findings: ${out.findings.length}; Pending employees: ${out.pending}` });
  res.json({ runNo: out.runNo, state: out.state, found: out.findings.length, period: await periodDetail(req, await loadPeriod(req)) });
});

// Reconciled: the Super Admin confirms the reconciliation. Findings still unresolved can be accepted only with an explicit override and a reason.
router.post('/periods/:id/reconciliation/complete', async (req, res) => {
  const p = await loadPeriod(req); readOnly(p);
  const rc = p.reconciliation || {};
  if (!['calculated', 'under_review'].includes(p.status)) throw new HttpError(409, `A payroll that is ${p.status.replace('_', ' ')} cannot be marked reconciled`);
  if (rc.status === 'reconciled') throw new HttpError(409, 'This payroll is already reconciled');
  if (!['pending', 'exceptions_review'].includes(rc.status)) throw new HttpError(409, 'Run the reconciliation first');
  if (p.needsRecalc || rc.calcCount !== p.calcCount) throw new HttpError(409, 'The payroll changed after the last reconciliation run. Run the reconciliation again');
  const calcErrors = await PayrollException.countDocuments({ organizationId: req.org, payrollPeriodId: p._id, severity: 'error', status: { $in: ['open', 'resolved'] } });
  if (calcErrors) throw new HttpError(409, `${calcErrors} payroll calculation exception(s) must be resolved or dismissed first; they cannot be overridden`, { exceptions: String(calcErrors) });
  const open = await RC.blockers(req.org, p._id), override = open.length > 0;
  let reason;
  if (override) {
    if (req.body?.override !== true) throw new HttpError(409, `${open.length} reconciliation exception(s) are unresolved. Resolve or dismiss them, or override with a reason`, { override: 'Override needed' });
    reason = reasonOf(req, 10);
  }
  const now = new Date();
  const u = await PayrollPeriod.findOneAndUpdate({ _id: p._id, organizationId: req.org, status: { $in: ['calculated', 'under_review'] }, 'reconciliation.status': { $in: ['pending', 'exceptions_review'] }, 'reconciliation.calcCount': p.calcCount, needsRecalc: { $ne: true } },
    { $set: { 'reconciliation.status': 'reconciled', 'reconciliation.completedAt': now, 'reconciliation.completedByName': req.user.name, 'reconciliation.overridden': override, 'reconciliation.overrideReason': reason || null },
      $push: { 'reconciliation.history': { at: now, byName: req.user.name, action: override ? `Reconciled with an override of ${open.length} exception(s)` : 'Reconciled', from: rc.status, to: 'reconciled', reason } } }, { new: true });
  if (!u) throw new HttpError(409, 'This payroll period just changed. Reload and try again');
  if (override) await PayrollReconException.updateMany({ _id: { $in: open.map((x) => x._id) }, organizationId: req.org }, { $set: { overridden: true }, $push: { history: { at: now, action: 'Overridden at reconciliation', byName: req.user.name, note: reason } } });
  await audit(req, override ? 'Payroll Reconciliation Overridden' : 'Payroll Reconciled', { payrollMonth: p.payrollMonth, detail: override ? `Exceptions overridden: ${open.length}; Types: ${[...new Set(open.map((x) => x.type))].join(', ')}` : `Run: ${rc.runNo}`, reason });
  res.json(await periodDetail(req, u));
});

// ---------------------------------------------------------------- exceptions: reconciliation findings and payroll calculation exceptions, listed together
const history = (x) => (x.history || []).map((h) => ({ at: h.at, action: h.action, byName: h.byName, note: h.note }));
const reconView = (x) => ({ id: x._id, kind: 'reconciliation', employeeId: x.employeeId || null, employeeCode: x.employeeCode || null, employeeName: x.employeeName || null, payrollMonth: x.payrollMonth, type: x.type, category: x.category, check: x.check, severity: x.severity, severityLabel: SEVERITY_LABEL[x.severity],
  description: x.message, related: x.related || null, financialImpact: x.impact ?? null, status: x.status, overridden: !!x.overridden, remarks: x.note || null, handledByName: x.handledByName, handledAt: x.handledAt, dismissible: !RC.NON_DISMISSIBLE.includes(x.type), blocking: RC.BLOCKING_SEVERITY.includes(x.severity), history: history(x), createdAt: x.createdAt, updatedAt: x.updatedAt });
const calcView = (x, month) => ({ id: x._id, kind: 'payroll', employeeId: x.employeeId || null, employeeCode: x.employeeCode || null, employeeName: x.employeeName || null, payrollMonth: month, type: x.code, category: RC.categoryOfCalc(x.code), check: null, severity: x.severity, severityLabel: SEVERITY_LABEL[x.severity],
  description: x.message, related: { type: RC.calcSource(x.code) }, financialImpact: null, status: x.status === 'waived' ? 'dismissed' : x.status, overridden: false, remarks: x.note || null, handledByName: x.handledByName, handledAt: x.handledAt, dismissible: !CALC_NON_DISMISSIBLE.includes(x.code), blocking: x.severity === 'error', history: history(x), createdAt: x.createdAt, updatedAt: x.updatedAt });
const CATEGORY_OF = Object.fromEntries(Object.entries(RC.CATEGORY).map(([k, v]) => [v, k]));

const allExceptions = async (req, p, q) => {
  const org = req.org, base = { organizationId: org, payrollPeriodId: p._id };
  const status = q.status === 'all' ? null : q.status ? str(q.status, 20) : '!cleared';
  const rf = { ...base }, cf = { ...base };
  if (status === '!cleared') { rf.status = { $ne: 'cleared' }; cf.status = { $ne: 'cleared' }; } else if (status) { rf.status = status; cf.status = status === 'dismissed' ? 'waived' : status; }
  if (q.severity) { rf.severity = str(q.severity, 10); cf.severity = str(q.severity, 10); }
  if (isId(q.employeeId)) { rf.employeeId = q.employeeId; cf.employeeId = q.employeeId; }
  if (q.q) { const re = { $regex: esc(str(q.q, 60)), $options: 'i' }; rf.$or = [{ employeeCode: re }, { employeeName: re }, { message: re }]; cf.$or = [{ employeeCode: re }, { employeeName: re }, { message: re }]; }
  if (q.category) { const key = CATEGORY_OF[str(q.category, 40)]; rf.check = key; }
  const [rec, calc] = await Promise.all([q.kind === 'payroll' ? [] : PayrollReconException.find(rf).limit(2000).lean(), q.kind === 'reconciliation' ? [] : PayrollException.find(cf).limit(2000).lean()]);
  let items = [...rec.map(reconView), ...calc.map((x) => calcView(x, p.payrollMonth))];
  if (q.category) items = items.filter((x) => x.category === str(q.category, 40));
  items.sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9) || String(a.employeeCode).localeCompare(String(b.employeeCode)) || a.type.localeCompare(b.type));
  return items;
};
router.get('/periods/:id/exceptions', async (req, res) => {
  const p = await loadPeriod(req), items = await allExceptions(req, p, req.query);
  const { limit, page, skip } = paging(req.query, 200);
  const unresolved = items.filter((x) => ['open', 'investigating'].includes(x.status));
  res.json({ total: items.length, page, pages: Math.max(1, Math.ceil(items.length / limit)), items: items.slice(skip, skip + limit),
    counts: { open: unresolved.length, blocking: unresolved.filter((x) => x.blocking && !x.overridden).length, bySeverity: Object.fromEntries(Object.keys(SEV_ORDER).map((s) => [s, unresolved.filter((x) => x.severity === s).length])) } });
});
const loadException = async (req, p) => {
  const kind = req.params.kind;
  if (!['reconciliation', 'payroll'].includes(kind)) throw new HttpError(404, 'Exception not found');
  const Model = kind === 'payroll' ? PayrollException : PayrollReconException;
  const x = isId(req.params.xid) && (await Model.findOne({ _id: req.params.xid, organizationId: req.org, payrollPeriodId: p._id }));
  if (!x) throw new HttpError(404, 'Exception not found');
  return { kind, x };
};
router.get('/periods/:id/exceptions/:kind/:xid', async (req, res) => {
  const p = await loadPeriod(req), { kind, x } = await loadException(req, p);
  res.json(kind === 'payroll' ? calcView(x.toObject(), p.payrollMonth) : reconView(x.toObject()));
});

// Investigate, resolve or dismiss with a reason. History is only ever added to. A payroll calculation exception is handled exactly as on the payroll screen
// (dismissed = waived; resolved needs a recalculation to be confirmed); a reconciliation finding is confirmed or raised again by the next reconciliation run.
const ACTIONS = { investigate: 'Under investigation', resolve: 'Marked resolved', dismiss: 'Dismissed' };
router.post('/periods/:id/exceptions/:kind/:xid/:action', async (req, res) => {
  const p = await loadPeriod(req); readOnly(p);
  const action = req.params.action;
  if (!ACTIONS[action]) throw new HttpError(404, 'Unknown action');
  const { kind, x } = await loadException(req, p);
  if (!['calculated', 'under_review', ...(kind === 'payroll' ? ['approved'] : [])].includes(p.status)) throw new HttpError(409, `Exceptions cannot be handled while the payroll is ${p.status.replace('_', ' ')}${p.status === 'approved' ? '. Return it to review first' : ''}`);
  const note = reasonOf(req, action === 'investigate' ? 3 : 5), now = new Date();
  if (x.status === 'cleared') throw new HttpError(409, 'This exception is no longer raised');
  const entry = { at: now, action: ACTIONS[action], byName: req.user.name, note };
  if (kind === 'reconciliation') {
    if (!['open', 'investigating'].includes(x.status)) throw new HttpError(409, `This exception is already ${x.status}`);
    if (action === 'investigate' && x.status === 'investigating') throw new HttpError(409, 'This exception is already under investigation');
    if (action === 'dismiss' && RC.NON_DISMISSIBLE.includes(x.type)) throw new HttpError(409, 'This exception cannot be dismissed. Correct the cause, recalculate and run the reconciliation again, or override it when marking the payroll reconciled');
    const next = { investigate: 'investigating', resolve: 'resolved', dismiss: 'dismissed' }[action];
    const u = await PayrollReconException.findOneAndUpdate({ _id: x._id, organizationId: req.org, status: x.status }, { $set: { status: next, note, handledBy: req.user._id, handledByName: req.user.name, handledAt: now }, $push: { history: entry } }, { new: true });
    if (!u) throw new HttpError(409, 'This exception just changed. Reload and try again');
    if (['pending', 'exceptions_review'].includes(p.reconciliation?.status)) { // Exceptions Review while findings remain
      const to = await RC.stateAfter(req.org, p._id);
      if (to !== p.reconciliation.status) await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $set: { 'reconciliation.status': to }, $push: { 'reconciliation.history': { at: now, byName: req.user.name, action: `Exception ${action === 'dismiss' ? 'dismissed' : action === 'resolve' ? 'resolved' : 'under investigation'}`, from: p.reconciliation.status, to } } });
    }
    await audit(req, `Payroll Reconciliation Exception ${action === 'investigate' ? 'Investigated' : action === 'resolve' ? 'Resolved' : 'Dismissed'}`, { employee: (await employeeOf(req, u.employeeId)) || undefined, payrollMonth: p.payrollMonth, detail: `Exception: ${u.type}`, reason: note });
    return res.json(reconView(u.toObject()));
  }
  // payroll calculation exception
  if (action === 'investigate') { x.history.push(entry); await x.save(); }
  else if (action === 'dismiss') {
    if (CALC_NON_DISMISSIBLE.includes(x.code)) throw new HttpError(409, 'This exception cannot be dismissed. Correct the cause and recalculate');
    Object.assign(x, { status: 'waived', handledBy: req.user._id, handledByName: req.user.name, handledAt: now, note }); x.history.push({ ...entry, action: 'Dismissed (waived)' }); await x.save();
  } else {
    if (x.status === 'resolved') throw new HttpError(409, 'Already marked resolved; recalculate to confirm it');
    Object.assign(x, { status: 'resolved', handledBy: req.user._id, handledByName: req.user.name, handledAt: now, note }); x.history.push(entry); await x.save();
    await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { needsRecalc: true });
  }
  if (action !== 'investigate') {
    await P.syncStatuses(req.org, p._id);
    await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $set: { summary: { ...p.summary, ...(await P.summaryOf(req.org, p._id)) } } });
  }
  await audit(req, `Payroll Exception ${action === 'investigate' ? 'Investigated' : action === 'resolve' ? 'Resolved' : 'Waived'}`, { employee: (await employeeOf(req, x.employeeId)) || undefined, payrollMonth: p.payrollMonth, detail: `Exception: ${x.code}`, reason: note });
  res.json(calcView(x.toObject(), p.payrollMonth));
});

// ---------------------------------------------------------------- comparison with a chosen previous period (read only; nothing is recalculated)
const comparisonOf = async (req, p, q) => {
  const cfg = await P.getConfig(req.org), num = (v) => (v === undefined || v === '' || !Number.isFinite(Number(v)) || Number(v) < 0 ? undefined : Number(v));
  if (q.previousId && !isId(String(q.previousId))) throw bad({ previousId: 'Choose a payroll period' });
  const t = await RC.compareTotals(req.org, p, cfg, { previousId: q.previousId || undefined, pct: num(q.pct), min: num(q.min) });
  if (q.previousId && !t.previous) throw new HttpError(404, 'The chosen payroll period was not found, is not calculated, or is not earlier than this one');
  const employees = t.previous ? (await P.comparison(req.org, p, cfg, { previousId: t.previous.id, pct: num(q.pct), min: num(q.min) })).items.filter((i) => i.significant) : [];
  return { ...t, employees: employees.slice(0, 200).map((i) => ({ employeeId: i.employeeId, code: i.code, name: i.name, department: i.department, state: i.state, reasons: i.reasons, gross: i.cells.gross, deductions: i.cells.deductions, netPay: i.cells.netPay, employerCost: i.cells.employerCost })), employeesFlagged: employees.length };
};
router.get('/periods/:id/comparison', async (req, res) => {
  const p = await loadPeriod(req);
  const available = await PayrollPeriod.find({ organizationId: req.org, payrollMonth: { $lt: p.payrollMonth }, status: { $in: RC.COMPARABLE } }).select('payrollMonth status').sort({ payrollMonth: -1 }).lean();
  res.json({ period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, available: available.map((x) => ({ id: x._id, payrollMonth: x.payrollMonth, status: x.status })), ...(await comparisonOf(req, p, req.query)) });
});

// ---------------------------------------------------------------- report: totals, comparison, exceptions with their history, finalization status. No identity numbers.
const scrub = (v) => (v == null ? '' : typeof v === 'number' ? v : String(v).replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN]').replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[ID]'));
const csvCell = (v) => { v = scrub(v); let s = String(v); if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
router.get('/periods/:id/report', async (req, res) => {
  const p = await loadPeriod(req), d = await periodDetail(req, p);
  const cmp = await comparisonOf(req, p, { previousId: req.query.previousId });
  const ex = await allExceptions(req, p, { status: 'all' });
  const cleanEx = ex.map((x) => ({ employeeId: x.employeeCode, kind: x.kind, type: x.type, category: x.category, severity: x.severityLabel, description: scrub(x.description), related: scrub(x.related ? `${x.related.type}${x.related.label ? `: ${x.related.label}` : ''}` : ''), financialImpact: x.financialImpact, status: x.status, overridden: x.overridden ? 'Yes' : 'No', remarks: scrub(x.remarks),
    resolutionHistory: x.history.map((h) => `${ymd(h.at)} ${h.byName}: ${h.action}${h.note ? ` (${scrub(h.note)})` : ''}`).join(' | ') }));
  const fin = { stage: d.stage, payrollStatus: d.status, reconciliationStatus: d.reconciliation.status, overridden: d.reconciliation.overridden, overrideReason: scrub(d.reconciliation.overrideReason), ready: d.readiness.ready, readiness: d.readiness.items.map((i) => ({ check: i.label, passed: i.passed, detail: i.detail })),
    statusHistory: d.statusHistory.map((h) => ({ at: h.at, from: h.from, to: h.to, byName: h.byName, reason: scrub(h.reason) })), reconciliationHistory: d.reconciliation.history.map((h) => ({ at: h.at, byName: h.byName, action: h.action, reason: scrub(h.reason) })) };
  await audit(req, 'Payroll Reconciliation Report Generated', { payrollMonth: p.payrollMonth, detail: `Format: ${req.query.format === 'csv' ? 'csv' : 'json'}; Exceptions: ${cleanEx.length}` });
  const totals = RC.METRICS.map(([key, label]) => [label, d.totals[key]]);
  if (req.query.format === 'csv') {
    const T = (title, head, rows) => [[title], head, ...rows, []];
    const lines = [
      ...T('Payroll period', ['Month', 'Stage', 'Payroll status', 'Reconciliation status', 'Eligible', 'Processed', 'Pending'], [[p.payrollMonth, d.stage, d.status, d.reconciliation.status, d.eligible, d.processed, d.pending]]),
      ...T('Payroll totals', ['Measure', 'Amount'], totals),
      ...T(`Comparison with ${cmp.previous ? cmp.previous.payrollMonth : 'no previous payroll'}`, ['Measure', 'Current', 'Previous', 'Change', 'Change %', 'Flagged for review'], cmp.metrics.map((m) => [m.label, m.current, m.previous, m.change, m.pct, m.significant ? 'Yes' : 'No'])),
      ...T('Reconciliation checks', ['Check', 'Mandatory', 'Result', 'Unresolved', 'Overridden', 'Warnings'], d.checks.map((c) => [c.label, c.mandatory ? 'Yes' : 'No', c.status, c.blocking, c.overridden, c.warnings])),
      ...T('Exceptions and resolution history', ['Employee ID', 'Source', 'Type', 'Category', 'Severity', 'Description', 'Related record', 'Financial impact', 'Status', 'Overridden', 'Remarks', 'History'], cleanEx.map((x) => [x.employeeId, x.kind, x.type, x.category, x.severity, x.description, x.related, x.financialImpact, x.status, x.overridden, x.remarks, x.resolutionHistory])),
      ...T('Finalization status', ['Check', 'Passed', 'Detail'], [['Workflow stage', '', fin.stage], ['Override', fin.overridden ? 'Yes' : 'No', fin.overrideReason || ''], ...fin.readiness.map((r) => [r.check, r.passed ? 'Yes' : 'No', r.detail])]),
    ];
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="payroll-reconciliation-${p.payrollMonth}.csv"` });
    return res.send(lines.map((r) => r.map(csvCell).join(',')).join('\r\n'));
  }
  res.json({ period: { id: p._id, payrollMonth: p.payrollMonth, stage: d.stage, status: d.status, eligible: d.eligible, processed: d.processed, pending: d.pending }, totals: Object.fromEntries(totals), comparison: cmp, checks: d.checks.map((c) => ({ key: c.key, label: c.label, mandatory: c.mandatory, status: c.status, unresolved: c.blocking, overridden: c.overridden, warnings: c.warnings })), exceptions: cleanEx, finalization: fin });
});

module.exports = router;
