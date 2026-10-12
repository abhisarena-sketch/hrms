// Payroll Phase 5: full and final settlement. Super Admin holds every right (fnfManage), checked here on the server.
// An employee may see and download only their own settled FnF, and only when the organization has enabled that. HR Admin and Manager have no access.
// The statement PDF is built per request and returned: nothing generated here is stored.
const crypto = require('crypto');
const router = require('express').Router();
const { Employee, CtcComponent, LeaveType, SEP_TYPES, FnfConfig, FnfCase, FnfCalculation, FnfAdjustment, FnfException, FnfPaymentRecord, FnfCalculationHistory, FNF_STATUSES, FNF_PAYMENT, RECOVERY_TYPES } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const A = require('../attendance');
const F = require('../fnf');
const O = require('../payrollOutputs');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const manage = can('fnfManage');
const ymd = F.ymd, day = F.day;
const text = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const dateIn = (v, field, errors, { required = false } = {}) => {
  if (v == null || v === '') { if (required) errors[field] = 'A date is required'; return undefined; }
  if (!A.isYmd(v)) { errors[field] = 'Use the form 2026-07-01'; return undefined; }
  return v;
};
const reasonOf = (req, field = 'reason') => {
  const r = text(req.body?.[field]);
  if (r.length < 3) throw bad({ [field]: 'A reason is required' });
  return r;
};
const money = (v, field, { min = 0, allowZero = true } = {}) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || (!allowZero && n === 0) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw bad({ [field]: allowZero ? 'Enter an amount of 0 or more (up to 2 decimals)' : 'Enter an amount above 0 (up to 2 decimals)' });
  return Math.round(n * 100) / 100;
};

const loadCase = async (req, id = req.params.id) => {
  const c = isId(id) && (await FnfCase.findOne({ _id: id, organizationId: req.org }).lean());
  if (!c) throw new HttpError(404, 'Settlement not found');
  return c;
};
const editable = (c) => { if (!['draft', 'under_review'].includes(c.status)) throw new HttpError(409, c.status === 'cancelled' ? 'This settlement is cancelled' : `This settlement is ${c.status.replace('_', ' ')} and read-only${['approved', 'settled'].includes(c.status) ? ': reopen it to change it' : ''}`); };
const caseView = (c) => ({ id: c._id, employeeId: c.employeeId, employeeCode: c.employeeCode, employeeName: c.exit?.name, department: c.exit?.department, designation: c.exit?.designation, status: c.status, paymentStatus: c.paymentStatus,
  resignationDate: ymd(c.resignationDate), lastWorkingDate: ymd(c.lastWorkingDate), calculationDate: ymd(c.calculationDate), settlementDate: ymd(c.settlementDate), noticePeriodDays: c.noticePeriodDays, remarks: c.remarks,
  gross: c.gross, netPayable: c.netPayable, blockingExceptions: c.blockingExceptions, openWarnings: c.openWarnings, calcVersion: c.calcVersion, approvedByName: c.approvedByName, approvedAt: c.approvedAt, finalizedAt: c.finalizedAt, finalizedByName: c.finalizedByName,
  rejectedReason: c.rejectedReason, cancelledReason: c.cancelledReason, reopened: c.reopened || [], statusHistory: c.statusHistory || [], exit: c.exit, createdByName: c.createdByName, createdAt: c.createdAt, updatedByName: c.updatedByName, updatedAt: c.updatedAt });
const hist = (c, req, action, extra) => F.noteHistory(c, action, req.user.name, extra);
const move = async (req, c, from, to, set = {}, reason) => {
  const u = await FnfCase.findOneAndUpdate({ _id: c._id, organizationId: req.org, status: { $in: from } }, { $set: { status: to, updatedBy: req.user._id, updatedByName: req.user.name, ...set }, $push: { statusHistory: { from: c.status, to, at: new Date(), byName: req.user.name, reason } } }, { returnDocument: 'after' }).lean();
  if (!u) throw new HttpError(409, 'The settlement changed while you were working. Reload and try again');
  return u;
};

// ---------------------------------------------------------------- configuration
const catalogs = async (org) => {
  const [leaveTypes, components] = await Promise.all([LeaveType.find({ organizationId: org, active: true, paid: true }).select('name code').sort({ name: 1 }).lean(), CtcComponent.find({ organizationId: org, type: 'earning' }).select('code name').sort({ displayOrder: 1 }).lean()]);
  return { leaveTypes: leaveTypes.map((t) => ({ id: t._id, name: t.name, code: t.code })), components: [...new Map(components.map((c) => [c.code, { code: c.code, name: c.name }])).values()], exitTypes: SEP_TYPES, noticeModes: ['recovery', 'payout', 'none'], rounding: ['nearest', 'up', 'down', 'none'] };
};
router.get('/config', manage, async (req, res) => {
  const cfg = await F.getConfig(req.org);
  res.json({ config: { noticePeriodDays: cfg.noticePeriodDays, noticeRules: cfg.noticeRules, noticeBasisCodes: cfg.noticeBasisCodes, employeeAccess: !!cfg.employeeAccess,
    leaveEncashment: (cfg.leaveEncashment || []).map((r) => ({ ...r, effectiveFrom: ymd(r.effectiveFrom), effectiveTo: ymd(r.effectiveTo) })) }, catalogs: await catalogs(req.org) });
});
router.put('/config', manage, async (req, res) => {
  const b = req.body || {}, errors = {}, set = {};
  const cat = await catalogs(req.org);
  const codes = new Set(cat.components.map((c) => c.code)), leaveIds = new Set(cat.leaveTypes.map((t) => String(t.id)));
  const codeList = (v, f) => { if (!Array.isArray(v) || v.some((x) => !codes.has(x))) { errors[f] = 'Choose earning components that exist'; return []; } return [...new Set(v)]; };
  if (b.noticePeriodDays !== undefined) { if (!Number.isInteger(b.noticePeriodDays) || b.noticePeriodDays < 0 || b.noticePeriodDays > 365) errors.noticePeriodDays = 'Enter 0 to 365 days'; else set.noticePeriodDays = b.noticePeriodDays; }
  if (b.noticeRules !== undefined) {
    if (!b.noticeRules || SEP_TYPES.some((t) => !cat.noticeModes.includes(b.noticeRules[t]))) errors.noticeRules = 'Choose recovery, payout or none for every exit type'; else set.noticeRules = Object.fromEntries(SEP_TYPES.map((t) => [t, b.noticeRules[t]]));
  }
  if (b.noticeBasisCodes !== undefined) set.noticeBasisCodes = codeList(b.noticeBasisCodes, 'noticeBasisCodes');
  if (b.employeeAccess !== undefined) set.employeeAccess = !!b.employeeAccess;
  if (b.leaveEncashment !== undefined) {
    if (!Array.isArray(b.leaveEncashment) || b.leaveEncashment.length > 50) errors.leaveEncashment = 'Provide a list of leave encashment rules';
    else {
      const rules = b.leaveEncashment.map((r, i) => {
        const e = (m) => { errors[`leaveEncashment.${i}`] = `Rule ${i + 1}: ${m}`; };
        if (!leaveIds.has(String(r.leaveTypeId))) e('choose a paid leave type');
        const num = (v, k, min = 0) => { if (v == null || v === '') return undefined; const n = Number(v); if (!Number.isFinite(n) || n < min) { e(`${k} must be ${min} or more`); return undefined; } return n; };
        const from = dateIn(r.effectiveFrom || undefined, `leaveEncashment.${i}`, errors), to = dateIn(r.effectiveTo || undefined, `leaveEncashment.${i}`, errors);
        if (from && to && to < from) e('effective-to is before effective-from');
        if ((r.exitTypes || []).some((t) => !SEP_TYPES.includes(t))) e('unknown exit type');
        const divisor = num(r.divisor, 'Days divisor', 1), to_ = r.rounding?.to == null ? 1 : Number(r.rounding.to);
        if (r.rounding?.mode && !cat.rounding.includes(r.rounding.mode)) e('unknown rounding mode');
        if (!(to_ > 0)) e('rounding unit must be above 0');
        return { leaveTypeId: r.leaveTypeId, enabled: r.enabled !== false, maxDays: num(r.maxDays, 'Maximum days'), minBalance: num(r.minBalance, 'Minimum balance kept') ?? 0, minServiceMonths: Math.floor(num(r.minServiceMonths, 'Minimum service') ?? 0),
          exitTypes: r.exitTypes || [], basisCodes: codeList(r.basisCodes || [], `leaveEncashment.${i}`), divisor, rounding: { mode: r.rounding?.mode || 'nearest', to: to_ }, effectiveFrom: from && day(from), effectiveTo: to && day(to) };
      });
      rules.forEach((a, i) => rules.forEach((b2, j) => { if (j > i && a.enabled && b2.enabled && String(a.leaveTypeId) === String(b2.leaveTypeId) && (!b2.effectiveTo || !a.effectiveFrom || b2.effectiveTo >= a.effectiveFrom) && (!a.effectiveTo || !b2.effectiveFrom || a.effectiveTo >= b2.effectiveFrom)) errors[`leaveEncashment.${j}`] = `Rules ${i + 1} and ${j + 1} are for the same leave type and overlap in time`; }));
      set.leaveEncashment = rules;
    }
  }
  if (Object.keys(errors).length) throw bad(errors);
  await F.getConfig(req.org);
  const cfg = await FnfConfig.findOneAndUpdate({ organizationId: req.org }, { $set: { ...set, updatedByName: req.user.name } }, { returnDocument: 'after' }).lean();
  await audit(req, 'FnF Configuration Changed', { detail: `Changed: ${Object.keys(set).join(', ') || 'nothing'}` });
  res.json({ config: { noticePeriodDays: cfg.noticePeriodDays, noticeRules: cfg.noticeRules, noticeBasisCodes: cfg.noticeBasisCodes, employeeAccess: !!cfg.employeeAccess, leaveEncashment: (cfg.leaveEncashment || []).map((r) => ({ ...r, effectiveFrom: ymd(r.effectiveFrom), effectiveTo: ymd(r.effectiveTo) })) } });
});

// ---------------------------------------------------------------- exits (employees leaving who have no settlement yet) and cases
router.get('/exits', manage, async (req, res) => res.json({ items: await F.exitCandidates(req.org) }));

const rowOf = (c) => ({ id: c._id, employeeId: c.employeeId, employeeCode: c.employeeCode, employeeName: c.exit?.name, department: c.exit?.department, settlementDate: ymd(c.settlementDate), lastWorkingDate: ymd(c.lastWorkingDate), status: c.status,
  gross: c.gross, netPayable: c.netPayable, approvalStatus: c.status === 'approved' || c.status === 'settled' ? 'approved' : c.status === 'cancelled' ? 'cancelled' : c.rejectedReason && c.status === 'draft' ? 'rejected' : 'pending', approvedByName: c.approvedByName, paymentStatus: c.paymentStatus, blockingExceptions: c.blockingExceptions, calcVersion: c.calcVersion });
const list = async (req, res) => {
  const f = { organizationId: req.org };
  if (req.query.status) { if (!FNF_STATUSES.includes(req.query.status)) throw bad({ status: 'Unknown status' }); f.status = req.query.status; }
  if (req.query.paymentStatus) { if (!FNF_PAYMENT.includes(req.query.paymentStatus)) throw bad({ paymentStatus: 'Unknown payment status' }); f.paymentStatus = req.query.paymentStatus; }
  if (req.query.employeeId) { if (!isId(req.query.employeeId)) throw bad({ employeeId: 'Not a valid id' }); f.employeeId = req.query.employeeId; }
  for (const [k, op] of [['from', '$gte'], ['to', '$lte']]) if (req.query[k]) { if (!A.isYmd(req.query[k])) throw bad({ [k]: 'Use the form 2026-07-01' }); (f.settlementDate ||= {})[op] = day(req.query[k]); }
  if (req.query.q) { const q = new RegExp(esc(text(req.query.q, 60)), 'i'); f.$or = [{ employeeCode: q }, { 'exit.name': q }]; }
  const csv = req.query.format === 'csv', { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([FnfCase.find(f).sort({ createdAt: -1 }).skip(csv ? 0 : skip).limit(csv ? 5000 : limit).lean(), FnfCase.countDocuments(f)]);
  if (csv) {
    const cols = ['Settlement Date', 'Employee ID', 'Employee', 'Last Working Date', 'Status', 'Gross Settlement', 'Net Settlement', 'Approval', 'Payment Status'];
    const rows = items.map(rowOf).map((r) => [r.settlementDate || '', r.employeeCode, r.employeeName, r.lastWorkingDate || '', r.status, r.gross, r.netPayable, r.approvalStatus, r.paymentStatus]);
    await audit(req, 'FnF Report Generated', { detail: `FnF history; rows: ${rows.length}` });
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="fnf-history.csv"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.send(O.toFile(cols, rows, { delimiter: ',', header: true }, Object.fromEntries(cols.map((c) => [c, c]))));
  }
  res.json({ items: items.map(rowOf), total, page, pages: Math.ceil(total / limit) || 1 });
};
router.get('/cases', manage, list);
router.get('/history', manage, list);

router.post('/cases', manage, async (req, res) => {
  const b = req.body || {}, errors = {};
  if (!isId(b.employeeId)) throw bad({ employeeId: 'An employee is required' });
  const rd = dateIn(b.resignationDate, 'resignationDate', errors), lw = dateIn(b.lastWorkingDate, 'lastWorkingDate', errors), cd = dateIn(b.calculationDate, 'calculationDate', errors);
  if (b.noticePeriodDays != null && (!Number.isInteger(b.noticePeriodDays) || b.noticePeriodDays < 0 || b.noticePeriodDays > 365)) errors.noticePeriodDays = 'Enter 0 to 365 days';
  if (Object.keys(errors).length) throw bad(errors);
  const emp = await Employee.findOne({ _id: b.employeeId, organizationId: req.org }).lean();
  if (!emp) throw new HttpError(404, 'Employee not found');
  const sep = await F.latestSeparation(req.org, emp._id);
  if (!sep && !F.EXIT_STATUSES.includes(emp.employmentStatus)) throw new HttpError(409, 'This employee has not been marked for separation. Record the separation first');
  if (await FnfCase.exists({ organizationId: req.org, employeeId: emp._id, status: { $ne: 'cancelled' } })) throw new HttpError(409, 'This employee already has a settlement');
  const [cfg, nm] = await Promise.all([F.getConfig(req.org), F.names(req.org)]);
  const own = { resignationDate: rd && day(rd), lastWorkingDate: lw && day(lw), noticePeriodDays: b.noticePeriodDays ?? undefined };
  const exit = F.exitView(emp, sep, nm, cfg, own);
  const now = new Date();
  let c;
  try {
    c = await FnfCase.create({ organizationId: req.org, employeeId: emp._id, employeeCode: emp.employeeId, separationId: sep?._id, exit, resignationDate: exit.resignationDate && day(exit.resignationDate), lastWorkingDate: exit.lastWorkingDate && day(exit.lastWorkingDate), calculationDate: cd ? day(cd) : now,
      noticePeriodDays: exit.noticePeriodDays, remarks: text(b.remarks), status: 'draft', statusHistory: [{ from: null, to: 'draft', at: now, byName: req.user.name }], createdBy: req.user._id, createdByName: req.user.name, updatedBy: req.user._id, updatedByName: req.user.name });
  } catch (x) { if (x.code === 11000) throw new HttpError(409, 'This employee already has a settlement'); throw x; }
  await audit(req, 'FnF Case Created', { employee: emp, detail: `Last working date: ${exit.lastWorkingDate || 'not set'}` });
  await hist(c.toObject(), req, 'created', { version: 0 });
  res.status(201).json({ case: caseView(c.toObject()) });
});

const fullView = async (req, c) => {
  const [calc, adjustments, exceptions, payments, events, calcs] = await Promise.all([
    c.currentCalculationId ? FnfCalculation.findOne({ _id: c.currentCalculationId, organizationId: req.org }).lean() : null,
    FnfAdjustment.find({ organizationId: req.org, caseId: c._id }).sort({ createdAt: -1 }).lean(),
    FnfException.find({ organizationId: req.org, caseId: c._id, status: 'open' }).sort({ severity: 1, createdAt: 1 }).lean(),
    FnfPaymentRecord.find({ organizationId: req.org, caseId: c._id }).sort({ createdAt: -1 }).lean(),
    FnfCalculationHistory.find({ organizationId: req.org, caseId: c._id }).sort({ at: -1 }).limit(100).lean(),
    FnfCalculation.find({ organizationId: req.org, caseId: c._id }).select('version status gross totals reason outdatedAt outdatedReason createdByName createdAt').sort({ version: -1 }).limit(50).lean(),
  ]);
  return { case: caseView(c), calculation: calc && { id: calc._id, version: calc.version, status: calc.status, breakdown: calc.breakdown, reconciliation: calc.reconciliation, totals: calc.totals, createdByName: calc.createdByName, createdAt: calc.createdAt },
    adjustments: adjustments.map((a) => ({ id: a._id, kind: a.kind, key: a.key, mode: a.mode, amount: a.amount, days: a.days, label: a.label, reason: a.reason, status: a.status, createdByName: a.createdByName, createdAt: a.createdAt, voidedByName: a.voidedByName, voidReason: a.voidReason })),
    exceptions: exceptions.map((x) => ({ id: x._id, code: x.code, severity: x.severity, message: x.message })), payments: payments.map((p) => ({ id: p._id, status: p.status, previousStatus: p.previousStatus, amount: p.amount, paymentDate: ymd(p.paymentDate), paymentReference: p.paymentReference, paymentMethod: p.paymentMethod, remarks: p.remarks, byName: p.byName, at: p.createdAt })),
    history: events.map((h) => ({ action: h.action, version: h.version, status: h.status, reason: h.reason, gross: h.gross, netPayable: h.netPayable, byName: h.byName, at: h.at })),
    calculations: calcs.map((k) => ({ version: k.version, status: k.status, net: k.totals?.net, gross: k.totals?.gross, reason: k.reason, outdatedAt: k.outdatedAt, outdatedReason: k.outdatedReason, byName: k.createdByName, at: k.createdAt })) };
};
router.get('/cases/:id', manage, async (req, res) => res.json(await fullView(req, await loadCase(req))));
router.get('/cases/:id/history', manage, async (req, res) => {
  const c = await loadCase(req);
  res.json({ items: (await FnfCalculationHistory.find({ organizationId: req.org, caseId: c._id }).sort({ at: -1 }).limit(200).lean()).map((h) => ({ action: h.action, version: h.version, status: h.status, reason: h.reason, gross: h.gross, netPayable: h.netPayable, byName: h.byName, at: h.at })) });
});

// Changing the dates, notice period or remarks of a case that has not been approved. A calculated case is calculated again so it never shows stale figures.
router.patch('/cases/:id', manage, async (req, res) => {
  const c = await loadCase(req);
  editable(c);
  const b = req.body || {}, errors = {}, set = {};
  const rd = dateIn(b.resignationDate, 'resignationDate', errors), lw = dateIn(b.lastWorkingDate, 'lastWorkingDate', errors), cd = dateIn(b.calculationDate, 'calculationDate', errors);
  if (b.noticePeriodDays != null && (!Number.isInteger(b.noticePeriodDays) || b.noticePeriodDays < 0 || b.noticePeriodDays > 365)) errors.noticePeriodDays = 'Enter 0 to 365 days';
  if (Object.keys(errors).length) throw bad(errors);
  if (rd) set.resignationDate = day(rd);
  if (lw) set.lastWorkingDate = day(lw);
  if (cd) set.calculationDate = day(cd);
  if (b.noticePeriodDays != null) set.noticePeriodDays = b.noticePeriodDays;
  if (b.remarks !== undefined) set.remarks = text(b.remarks);
  const affects = ['resignationDate', 'lastWorkingDate', 'noticePeriodDays'].some((k) => set[k] !== undefined);
  if (affects) reasonOf(req);
  if (!Object.keys(set).length) throw bad({ body: 'Nothing to change' });
  await FnfCase.updateOne({ _id: c._id, organizationId: req.org, status: c.status }, { $set: { ...set, updatedBy: req.user._id, updatedByName: req.user.name } });
  await audit(req, 'FnF Case Updated', { employee: { _id: c.employeeId, employeeId: c.employeeCode, firstName: c.exit?.name || '', lastName: '' }, detail: `Changed: ${Object.keys(set).join(', ')}`, reason: affects ? req.body.reason : undefined });
  if (affects && c.calcVersion > 0) await F.calculate(req.org, req.user, c._id, { reason: text(req.body.reason), action: 'recalculated' });
  res.json(await fullView(req, await loadCase(req)));
});

// ---------------------------------------------------------------- reconciliation and calculation
router.get('/cases/:id/reconciliation', manage, async (req, res) => {
  const c = await loadCase(req);
  const r = await F.compute(req.org, c); // a dry run: nothing is saved
  res.json({ exit: r.exit, reconciliation: r.reconciliation, exceptions: r.exceptions });
});
const empOf = (c) => ({ _id: c.employeeId, employeeId: c.employeeCode, firstName: c.exit?.name || '', lastName: '' });
router.post('/cases/:id/calculate', manage, async (req, res) => {
  const c = await loadCase(req);
  const again = c.calcVersion > 0;
  const out = await F.calculate(req.org, req.user, c._id, { reason: text(req.body?.reason) || undefined, action: again ? 'recalculated' : 'calculated' });
  await audit(req, again ? 'FnF Recalculated' : 'FnF Calculated', { employee: empOf(c), detail: `Version ${out.case.calcVersion}; blocking exceptions: ${out.case.blockingExceptions}`, reason: req.body?.reason });
  res.json(await fullView(req, out.case));
});

// ---------------------------------------------------------------- adjustments and decisions (each recalculates)
const ADJ_AUDIT = { leave_encashment: 'FnF Leave Encashment Adjusted', notice: 'FnF Notice Recovery Adjusted', recovery: 'FnF Recovery Adjusted', pending_item: 'FnF Pending Item Reviewed', earning: 'FnF Manual Adjustment', deduction: 'FnF Manual Adjustment' };
const RECOVERY_ADD = RECOVERY_TYPES.filter((t) => t !== 'other_deduction' && t !== 'loan');
router.post('/cases/:id/adjustments', manage, async (req, res) => {
  const c = await loadCase(req);
  editable(c);
  const b = req.body || {}, kind = b.kind, errors = {};
  let doc;
  if (kind === 'leave_encashment') {
    if (!isId(b.key)) errors.key = 'Choose a leave type';
    const days = Number(b.days);
    if (!Number.isFinite(days) || days < 0 || days > 366) errors.days = 'Enter 0 to 366 days';
    doc = { mode: 'override', key: b.key, days };
  } else if (kind === 'notice') {
    if (!['waive', 'override'].includes(b.mode)) errors.mode = 'Choose waive or override';
    doc = { mode: b.mode, amount: b.mode === 'override' ? money(b.amount, 'amount') : 0 };
  } else if (kind === 'recovery') {
    if (b.mode === 'add') { if (!RECOVERY_ADD.includes(b.key)) errors.key = 'Choose a recovery type'; doc = { mode: 'add', key: b.key, amount: money(b.amount, 'amount', { allowZero: false }), label: text(b.label, 80) }; }
    else { if (!isId(b.key)) errors.key = 'Choose a recovery'; doc = { mode: 'override', key: b.key, amount: money(b.amount, 'amount') }; }
  } else if (kind === 'pending_item') {
    if (!['include', 'exclude'].includes(b.mode) || !text(b.key, 80)) errors.mode = 'Choose an item and include or exclude';
    doc = { mode: b.mode, key: text(b.key, 80), ...(b.mode === 'include' && b.amount != null && b.amount !== '' && { amount: money(b.amount, 'amount', { allowZero: false }) }) };
  } else if (kind === 'earning') {
    if (!['bonus', 'incentive', 'variable_pay', 'reimbursement', 'other_earning', 'arrears'].includes(b.key)) errors.key = 'Choose the type of earning';
    doc = { mode: 'add', key: b.key, amount: money(b.amount, 'amount', { allowZero: false }), label: text(b.label, 80) };
  } else if (kind === 'deduction') doc = { mode: 'add', amount: money(b.amount, 'amount', { allowZero: false }), label: text(b.label, 80) };
  else throw bad({ kind: 'Choose the kind of adjustment' });
  if (Object.keys(errors).length) throw bad(errors);
  const reason = kind === 'pending_item' && !text(b.reason) ? 'Reviewed by Super Admin' : reasonOf(req);
  const a = await FnfAdjustment.create({ organizationId: req.org, caseId: c._id, employeeId: c.employeeId, kind, ...doc, reason, createdBy: req.user._id, createdByName: req.user.name });
  await audit(req, ADJ_AUDIT[kind], { employee: empOf(c), detail: `Kind: ${kind}; mode: ${doc.mode}`, reason });
  const out = await F.calculate(req.org, req.user, c._id, { reason: `Adjustment: ${kind}`, action: `adjusted:${kind}` });
  res.status(201).json({ id: a._id, ...(await fullView(req, out.case)) });
});
router.post('/cases/:id/adjustments/:adjId/void', manage, async (req, res) => {
  const c = await loadCase(req);
  editable(c);
  const reason = reasonOf(req);
  const a = isId(req.params.adjId) && (await FnfAdjustment.findOneAndUpdate({ _id: req.params.adjId, organizationId: req.org, caseId: c._id, status: 'active' }, { status: 'voided', voidedAt: new Date(), voidedByName: req.user.name, voidReason: reason }, { returnDocument: 'after' }).lean());
  if (!a) throw new HttpError(404, 'Adjustment not found');
  await audit(req, 'FnF Adjustment Voided', { employee: empOf(c), detail: `Kind: ${a.kind}`, reason });
  const out = await F.calculate(req.org, req.user, c._id, { reason: `Adjustment voided: ${a.kind}`, action: 'adjustment_voided' });
  res.json(await fullView(req, out.case));
});

// ---------------------------------------------------------------- approval, finalization, rejection, cancellation, reopening
router.post('/cases/:id/approve', manage, async (req, res) => {
  const c = await loadCase(req);
  if (c.status !== 'under_review') throw new HttpError(409, `Only a settlement under review can be approved; this one is ${c.status.replace('_', ' ')}`);
  if (!c.currentCalculationId) throw new HttpError(409, 'Calculate the settlement before approving it');
  const open = await FnfException.countDocuments({ organizationId: req.org, caseId: c._id, status: 'open', severity: 'error' });
  if (open) throw new HttpError(409, `${open} blocking exception(s) must be resolved before approval`);
  const now = new Date();
  const u = await move(req, c, ['under_review'], 'approved', { approvedBy: req.user._id, approvedByName: req.user.name, approvedAt: now, settlementDate: now});
  await audit(req, 'FnF Approved', { employee: empOf(c), detail: `Version ${u.calcVersion}` });
  await hist(u, req, 'approved');
  res.json(await fullView(req, u));
});
router.post('/cases/:id/reject', manage, async (req, res) => {
  const c = await loadCase(req), reason = reasonOf(req);
  if (c.status !== 'under_review') throw new HttpError(409, 'Only a settlement under review can be rejected');
  const u = await move(req, c, ['under_review'], 'draft', { rejectedReason: reason }, reason);
  await audit(req, 'FnF Rejected', { employee: empOf(c), reason });
  await hist(u, req, 'rejected', { reason });
  res.json(await fullView(req, u));
});
router.post('/cases/:id/finalize', manage, async (req, res) => {
  const c = await loadCase(req);
  if (c.status !== 'approved') throw new HttpError(409, `Only an approved settlement can be finalized; this one is ${c.status.replace('_', ' ')}`);
  const calc = await FnfCalculation.findOne({ _id: c.currentCalculationId, organizationId: req.org, status: 'current' }).lean();
  if (!calc) throw new HttpError(409, 'The approved calculation is no longer current. Reopen the settlement');
  const now = new Date();
  const claimed = await move(req, c, ['approved'], 'settled', { finalizedAt: now, finalizedByName: req.user.name }); // claimed first, so a second request cannot post the ledgers twice
  try { await F.postFinal(req.org, req.user, claimed, calc); } catch (x) {
    await FnfCase.updateOne({ _id: c._id, organizationId: req.org }, { $set: { status: 'approved' }, $unset: { finalizedAt: 1, finalizedByName: 1 } });
    throw new HttpError(x.status === 400 ? 409 : (x.status || 500), x.status === 400 ? `The settlement could not be finalized: ${x.message}. Reopen it to recalculate` : x.message);
  }
  await audit(req, 'FnF Finalized', { employee: empOf(c), detail: `Version ${claimed.calcVersion}` });
  await hist(claimed, req, 'finalized');
  res.json(await fullView(req, await loadCase(req)));
});
router.post('/cases/:id/cancel', manage, async (req, res) => {
  const c = await loadCase(req), reason = reasonOf(req);
  if (['settled', 'cancelled'].includes(c.status)) throw new HttpError(409, c.status === 'settled' ? 'A finalized settlement cannot be cancelled: reopen it first' : 'This settlement is already cancelled');
  if (['payment_initiated', 'paid'].includes(c.paymentStatus)) throw new HttpError(409, 'A payment has been initiated or made: cancel the payment first');
  const u = await move(req, c, ['draft', 'under_calculation', 'under_review', 'approved'], 'cancelled', { cancelledReason: reason, paymentStatus: 'cancelled' }, reason);
  await audit(req, 'FnF Cancelled', { employee: empOf(c), reason });
  await hist(u, req, 'cancelled', { reason });
  res.json(await fullView(req, u));
});
router.post('/cases/:id/reopen', manage, async (req, res) => {
  const c = await loadCase(req), reason = reasonOf(req);
  if (!['approved', 'settled'].includes(c.status)) throw new HttpError(409, 'Only an approved or finalized settlement can be reopened');
  if (['payment_initiated', 'paid'].includes(c.paymentStatus)) throw new HttpError(409, 'A payment has been initiated or made. Record it as failed or cancelled before reopening');
  const u = await FnfCase.findOneAndUpdate({ _id: c._id, organizationId: req.org, status: { $in: ['approved', 'settled'] } }, { $set: { status: 'draft', updatedBy: req.user._id, updatedByName: req.user.name, paymentStatus: c.paymentStatus === 'ready_for_payment' ? 'pending' : c.paymentStatus },
    $unset: { approvedBy: 1, approvedByName: 1, approvedAt: 1, settlementDate: 1, finalizedAt: 1, finalizedByName: 1 }, $push: { reopened: { at: new Date(), by: req.user._id, byName: req.user.name, reason, previousStatus: c.status, previousNet: c.netPayable }, statusHistory: { from: c.status, to: 'draft', at: new Date(), byName: req.user.name, reason } } }, { returnDocument: 'after' }).lean();
  if (!u) throw new HttpError(409, 'The settlement changed while you were working. Reload and try again');
  await audit(req, 'FnF Reopened', { employee: empOf(c), detail: `Previous status: ${c.status}; version ${c.calcVersion}`, reason });
  await hist(u, req, 'reopened', { reason });
  if (c.status === 'settled') await F.reversePosted(req.org, req.user, u);
  if (c.paymentStatus === 'ready_for_payment') await FnfPaymentRecord.create({ organizationId: req.org, caseId: c._id, employeeId: c.employeeId, status: 'pending', previousStatus: 'ready_for_payment', remarks: 'Reset: the settlement was reopened', byName: req.user.name });
  const out = await F.calculate(req.org, req.user, c._id, { reason: `Reopened: ${reason}`, action: 'recalculated' });
  res.json(await fullView(req, out.case));
});

// ---------------------------------------------------------------- payment tracking (a record of what happened; nothing here pays anyone)
const METHODS = ['bank_transfer', 'cheque', 'cash', 'upi', 'other'];
const PAY_FLOW = { ready_for_payment: { from: ['pending', 'failed', 'cancelled'], needs: [] }, payment_initiated: { from: ['ready_for_payment', 'failed'], needs: ['paymentMethod'] }, paid: { from: ['payment_initiated'], needs: ['paymentDate', 'paymentReference', 'paymentMethod'] },
  failed: { from: ['payment_initiated'], needs: ['remarks'] }, cancelled: { from: ['ready_for_payment', 'payment_initiated', 'failed'], needs: ['remarks'] } };
router.post('/cases/:id/payment', manage, async (req, res) => {
  const c = await loadCase(req), b = req.body || {}, to = text(b.status, 30), flow = PAY_FLOW[to];
  if (!['approved', 'settled'].includes(c.status)) throw new HttpError(409, 'Payment can only be tracked for an approved or finalized settlement');
  if (!flow) throw bad({ status: 'Choose ready for payment, payment initiated, paid, failed or cancelled' });
  const v = { paymentDate: b.paymentDate, paymentReference: text(b.paymentReference, 60), paymentMethod: text(b.paymentMethod, 20), remarks: text(b.remarks, 300) }, labels = { paymentDate: 'Payment date', paymentReference: 'Payment reference', paymentMethod: 'Payment method', remarks: 'Remarks' };
  const errors = {};
  for (const k of flow.needs) if (!v[k]) errors[k] = `${labels[k]} is required`;
  if (v.paymentDate && !A.isYmd(v.paymentDate)) errors.paymentDate = 'Use the form 2026-07-01';
  if (v.paymentMethod && !METHODS.includes(v.paymentMethod)) errors.paymentMethod = `Choose one of: ${METHODS.join(', ')}`;
  if (Object.keys(errors).length) throw bad(errors);
  if (!(c.netPayable > 0)) throw new HttpError(409, 'There is no net amount to pay in this settlement');
  const u = await FnfCase.findOneAndUpdate({ _id: c._id, organizationId: req.org, status: { $in: ['approved', 'settled'] }, paymentStatus: { $in: flow.from } }, { $set: { paymentStatus: to, updatedBy: req.user._id, updatedByName: req.user.name } }, { returnDocument: 'after' }).lean();
  if (!u) throw new HttpError(409, `This payment is ${c.paymentStatus.replace(/_/g, ' ')} and cannot move to ${to.replace(/_/g, ' ')} from here. Reload and try again`);
  await FnfPaymentRecord.create({ organizationId: req.org, caseId: c._id, employeeId: c.employeeId, status: to, previousStatus: c.paymentStatus, amount: c.netPayable, paymentDate: v.paymentDate && day(v.paymentDate), paymentReference: v.paymentReference || undefined, paymentMethod: v.paymentMethod || undefined, remarks: v.remarks || undefined, byName: req.user.name });
  await audit(req, 'FnF Payment Status Changed', { employee: empOf(c), detail: `${c.paymentStatus} -> ${to}`, reason: v.remarks || undefined });
  await hist(u, req, `payment:${to}`, { reason: v.remarks });
  res.json(await fullView(req, u));
});

// ---------------------------------------------------------------- statement (generated on request; never stored) and the employee's own view
const staff = (req, _res, next) => { if (!['super_admin', 'employee'].includes(req.role)) throw new HttpError(403, 'You do not have permission to do this'); next(); };
const ownSettled = async (req, id) => {
  const cfg = await F.getConfig(req.org);
  const c = await loadCase(req, id).catch(() => null);
  if (!cfg.employeeAccess || !c || c.status !== 'settled' || String(req.user.employeeId || '') !== String(c.employeeId)) throw new HttpError(404, 'Settlement not found'); // not theirs, not finalized, or not enabled: it does not exist for them
  return c;
};
router.get('/cases/:id/statement', staff, async (req, res) => {
  let c;
  if (req.role === 'employee') c = await ownSettled(req, req.params.id);
  else { c = await loadCase(req); if (!['approved', 'settled'].includes(c.status)) throw new HttpError(409, 'A statement can only be generated for an approved or finalized settlement'); }
  const reference = crypto.randomUUID();
  const pdf = await F.renderStatement(await F.statementOf(req.org, c)); // built in memory, returned, then dropped
  await audit(req, 'FnF Statement Generated', { employee: empOf(c), detail: `Reference ${reference}` });
  await audit(req, 'FnF Statement Downloaded', { employee: empOf(c), detail: `Reference ${reference}` });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="fnf-${c.employeeCode}.pdf"`, 'Content-Length': pdf.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Request-Reference': reference });
  res.end(pdf);
});
router.get('/me', staff, async (req, res) => {
  if (req.role !== 'employee') throw new HttpError(403, 'You do not have permission to do this');
  const cfg = await F.getConfig(req.org);
  if (!cfg.employeeAccess || !req.user.employeeId) return res.json({ enabled: !!cfg.employeeAccess, settlement: null });
  const c = await FnfCase.findOne({ organizationId: req.org, employeeId: req.user.employeeId, status: 'settled' }).lean();
  if (!c) return res.json({ enabled: true, settlement: null });
  const calc = await FnfCalculation.findOne({ organizationId: req.org, caseId: c._id, status: 'current' }).lean();
  const line = ({ label, amount }) => ({ label, amount });
  res.json({ enabled: true, settlement: { id: c._id, lastWorkingDate: ymd(c.lastWorkingDate), settlementDate: ymd(c.settlementDate), paymentStatus: c.paymentStatus, earnings: (calc?.breakdown.earnings || []).filter((x) => x.amount).map(line), deductions: (calc?.breakdown.deductions || []).map(line), totals: calc?.totals } });
});

module.exports = router;
