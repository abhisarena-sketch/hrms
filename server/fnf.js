// Full & Final Settlement service (Payroll Phase 5). It contains no salary, leave, notice or statutory formula of its own:
//   - final salary, proration, loss of pay, PF / ESI / PT / LWF / TDS and employer cost come from the payroll engine (payroll.computePeriod, run for the exit
//     month without saving anything), so the CTC formula engine and the statutory configuration decide every number;
//   - leave balances are read from the leave ledger (leave.js) and only posted back to it when a settlement is finalized;
//   - recoveries are read from payroll_recoveries; leave encashment and notice rules are the organization's own (FnfConfig).
// Settlement items (encashment, notice, pending pay, recoveries) are fed to the engine as payroll inputs of an unsaved period, so tax and
// contributions apply to them exactly as they would in a payroll. If the exit month was already paid through a finalized payroll, the salary is
// not paid again and the statutory effect of the settlement is the difference between two runs of the same engine (with and without the items).
const mongoose = require('mongoose');
const PDFDocument = require('pdfkit');
const { Employee, Master, Separation, Organization, LeaveType, LeaveBalance, PayrollPeriod, PayrollRecord, PayrollInput, PayrollArrear, PayrollRecovery, PayrollException,
  FnfConfig, FnfCase, FnfCalculation, FnfAdjustment, FnfRecovery, FnfException, FnfCalculationHistory, CLOSED_PERIOD, FORMER } = require('./models');
const P = require('./payroll');
const L = require('./leave');
const A = require('./attendance');
const C = require('./ctc');
const { HttpError } = require('./lib');

const r2 = C.r2;
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);
const day = (s) => (s ? new Date(`${s}T00:00:00.000Z`) : null);
const sum = (xs) => xs.reduce((t, x) => t + (Number(x) || 0), 0);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1; // inclusive
const lastOfMonth = (m) => A.ymdOf(new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)));
const EXIT_STATUSES = ['notice_period', 'resigned', 'terminated', 'inactive'];
const PENDING_TYPES = ['bonus', 'incentive', 'variable_pay', 'reimbursement', 'other_earning', 'arrears'];
const TYPE_LABEL = { bonus: 'Bonus', incentive: 'Incentive', variable_pay: 'Variable pay', reimbursement: 'Reimbursement', other_earning: 'Other earning', arrears: 'Arrears' };
const GROUP_OF = { bonus: 'bonus', incentive: 'incentive', variable_pay: 'variablePay', reimbursement: 'reimbursements', other_earning: 'otherEarnings', arrears: 'arrears' };
// Engine exceptions that mean the same as one of the settlement's own; everything else is passed through under its own code.
const CODE_MAP = { no_salary_structure: 'missing_salary_structure', invalid_salary_structure: 'missing_salary_structure', formula_error: 'calculation_error', invalid_result: 'calculation_error', tax_calculation_error: 'calculation_error',
  missing_pan: 'missing_statutory_info', missing_tax_regime: 'missing_statutory_info', invalid_tax_config: 'missing_statutory_info', missing_pf_info: 'missing_statutory_info', missing_esi_info: 'missing_statutory_info',
  missing_statutory_rule: 'missing_statutory_info', invalid_statutory_rule: 'missing_statutory_info', invalid_contribution: 'missing_statutory_info', missing_employee_info: 'invalid_employee_info' };
const PAID_MONTH_IGNORED = ['missing_attendance', 'missing_punch', 'missing_leave_info', 'minimum_wage', 'salary_revision_conflict', 'duplicate_record', 'negative_net_pay'];

const getConfig = (org) => FnfConfig.findOneAndUpdate({ organizationId: org }, { $setOnInsert: { organizationId: org } }, { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }).lean();
const names = async (org) => new Map((await Master.find({ organizationId: org }).select('name').lean()).map((m) => [String(m._id), m.name]));
const latestSeparation = (org, employeeId) => Separation.findOne({ organizationId: org, employee: employeeId, status: { $in: ['pending', 'approved', 'completed'] } }).sort({ createdAt: -1 }).lean();

// ---------------------------------------------------------------------------------------------
// Exit details: the separation workflow's record plus the case's own dates. The notice period is the case's, else the organization's.
// ---------------------------------------------------------------------------------------------
const exitView = (emp, sep, nm, cfg, c = {}) => {
  const resignationDate = c.resignationDate ? ymd(c.resignationDate) : sep ? ymd(sep.createdAt) : null;
  const lastWorkingDate = c.lastWorkingDate ? ymd(c.lastWorkingDate) : sep ? ymd(sep.lastWorkingDay) : null;
  const noticePeriodDays = c.noticePeriodDays ?? cfg.noticePeriodDays;
  const served = resignationDate && lastWorkingDate && lastWorkingDate >= resignationDate ? Math.min(noticePeriodDays, daysBetween(resignationDate, lastWorkingDate)) : 0;
  return { employeeId: emp._id, employeeCode: emp.employeeId, name: `${emp.firstName} ${emp.lastName}`, department: nm.get(String(emp.departmentId)) || '', designation: nm.get(String(emp.designationId)) || '',
    dateOfJoining: ymd(emp.dateOfJoining), resignationDate, lastWorkingDate, exitType: sep?.type || null, exitReason: sep?.reason || '', noticePeriodDays, noticeServedDays: served, noticeShortfallDays: Math.max(0, noticePeriodDays - served),
    exitStatus: sep?.status || emp.employmentStatus, employmentStatus: emp.employmentStatus, separationId: sep?._id || null };
};

// Employees who are leaving and have no live settlement yet.
const exitCandidates = async (org) => {
  const [cfg, nm, live] = await Promise.all([getConfig(org), names(org), FnfCase.find({ organizationId: org, status: { $ne: 'cancelled' } }).distinct('employeeId')]);
  const seps = await Separation.find({ organizationId: org, status: { $in: ['pending', 'approved', 'completed'] } }).sort({ createdAt: -1 }).lean();
  const sepBy = new Map();
  for (const s of seps) if (!sepBy.has(String(s.employee))) sepBy.set(String(s.employee), s);
  const emps = await Employee.find({ organizationId: org, _id: { $nin: live }, $or: [{ _id: { $in: [...sepBy.keys()] } }, { employmentStatus: { $in: EXIT_STATUSES } }] }).sort({ employeeId: 1 }).limit(300).lean();
  return emps.map((e) => exitView(e, sepBy.get(String(e._id)), nm, cfg));
};

// ---------------------------------------------------------------------------------------------
// Pending payroll components: unpaid inputs and arrears sitting in payrolls that are not finalized, and salary-revision arrears the engine works out.
// Each one waits for the Super Admin's decision.
// ---------------------------------------------------------------------------------------------
const pendingItems = async (org, emp, period) => {
  const open = await PayrollPeriod.find({ organizationId: org, status: { $in: ['draft', 'processing', 'calculated', 'under_review', 'approved', 'failed'] } }).select('_id payrollMonth').lean();
  const month = new Map(open.map((p) => [String(p._id), p.payrollMonth]));
  const ids = open.map((p) => p._id);
  const [inputs, arrears, salary] = await Promise.all([
    PayrollInput.find({ organizationId: org, employeeId: emp._id, payrollPeriodId: { $in: ids }, source: 'manual', voided: { $ne: true }, type: { $in: PENDING_TYPES } }).sort({ createdAt: 1 }).lean(),
    PayrollArrear.find({ organizationId: org, employeeId: emp._id, payrollPeriodId: { $in: ids }, status: { $in: ['pending', 'included'] } }).sort({ createdAt: 1 }).lean(),
    P.salaryArrears(org, period, emp._id),
  ]);
  const items = [];
  for (const i of inputs) if (i.amount > 0 && !i.useComponentAmount) items.push({ key: `input:${i._id}`, type: i.type, label: `${TYPE_LABEL[i.type]}${i.description ? `: ${i.description}` : ''}`, amount: r2(i.amount), source: `Payroll input of ${month.get(String(i.payrollPeriodId))} (not yet paid)` });
  for (const a of arrears) if (a.amount > 0) items.push({ key: `arrear:${a._id}`, type: 'arrears', label: `Arrears (${String(a.arrearType).replace(/_/g, ' ')})`, amount: r2(a.amount), source: `Payroll arrear of ${month.get(String(a.payrollPeriodId))} (not yet paid)` });
  for (const s of salary) if (s.amount > 0) items.push({ key: `salary-arrears:${s.payrollMonth}`, type: 'arrears', label: `Salary revision arrears for ${s.payrollMonth}`, amount: r2(s.amount), source: 'Salary structure revised after this month was finalized (payroll arrears calculation)' });
  return items;
};

// ---------------------------------------------------------------------------------------------
// The calculation of one case. Pure with respect to the case: it reads, runs the payroll engine unsaved, and returns everything.
// ---------------------------------------------------------------------------------------------
const money = (n) => r2(Number(n) || 0);
const rounded = (v, { mode = 'nearest', to = 1 } = {}) => { const t = to > 0 ? to : 1; if (mode === 'none') return r2(v); const f = v / t; return r2((mode === 'up' ? Math.ceil(f - 1e-9) : mode === 'down' ? Math.floor(f + 1e-9) : Math.round(f)) * t); };
const basisOf = (rec, codes) => r2(sum((rec?.components || []).filter((c) => c.type === 'earning' && !c.replacedByStatutory && c.frequency === 'monthly' && (!codes?.length || codes.includes(c.code))).map((c) => c.fullMonthly)));
const latest = (adjs, kind, key) => adjs.filter((a) => a.kind === kind && (key == null || a.key === key)).sort((a, b) => b.createdAt - a.createdAt)[0];

const compute = async (org, c) => {
  const [cfg, emp, sep, nm, adjs] = await Promise.all([getConfig(org), Employee.findOne({ _id: c.employeeId, organizationId: org }).lean(), latestSeparation(org, c.employeeId), names(org), FnfAdjustment.find({ organizationId: org, caseId: c._id, status: 'active' }).sort({ createdAt: 1 }).lean()]);
  const exc = [];
  const raise = (code, message, severity = 'error') => exc.push({ code, severity, message });
  const exit = exitView(emp, sep, nm, cfg, c);
  const lwd = exit.lastWorkingDate;
  const empty = (extra = {}) => ({ exit, exceptions: exc, breakdown: { earnings: [], deductions: [], employerContributions: [], statutory: null, totals: { gross: 0, totalDeductions: 0, statutoryDeductions: 0, tax: 0, net: 0, employerContributions: 0, employerCost: 0 }, leaveEncashment: [], notice: null, pending: [], recoveries: [], salary: null }, recoveryLines: [], encashmentLines: [], reconciliation: { flags: exc.map(({ code, severity, message }) => ({ code, severity, message })) }, ...extra });

  if (!emp.dateOfJoining) raise('invalid_employee_info', 'Date of joining is missing');
  if (!lwd) { raise('missing_last_working_date', 'The last working date is missing: set it on the settlement case or complete the separation record'); return empty(); }
  if (emp.dateOfJoining && lwd < ymd(emp.dateOfJoining)) { raise('invalid_employee_info', `The last working date (${lwd}) is before the date of joining (${ymd(emp.dateOfJoining)})`); return empty(); }
  if (exit.resignationDate && exit.resignationDate > lwd) raise('invalid_employee_info', `The resignation date (${exit.resignationDate}) is after the last working date (${lwd})`, 'warning');
  if (sep && ymd(sep.lastWorkingDay) !== lwd) raise('invalid_employee_info', `The last working date differs from the separation record (${ymd(sep.lastWorkingDay)}); the settlement uses ${lwd}`, 'warning');
  if (!sep && !FORMER.includes(emp.employmentStatus) && emp.employmentStatus !== 'notice_period') raise('invalid_employee_info', 'The employee has no separation record and is not marked as leaving', 'warning');
  if (sep?.status === 'pending') raise('invalid_employee_info', 'The separation has not been approved yet', 'warning');

  // ---- payroll of the exit month: already paid, still open, or not run
  const month = lwd.slice(0, 7);
  const [monthPeriods, openPeriods] = await Promise.all([
    PayrollPeriod.find({ organizationId: org, payrollMonth: month, status: { $in: [...CLOSED_PERIOD, 'draft', 'processing', 'calculated', 'under_review', 'approved', 'failed'] } }).lean(),
    PayrollPeriod.find({ organizationId: org, payrollMonth: { $lte: month }, status: { $in: ['draft', 'processing', 'calculated', 'under_review', 'approved', 'failed'] } }).select('_id payrollMonth status').lean(),
  ]);
  const [paidRecs, openRecs] = await Promise.all([
    monthPeriods.length ? PayrollRecord.find({ organizationId: org, employeeId: emp._id, payrollPeriodId: { $in: monthPeriods.filter((p) => CLOSED_PERIOD.includes(p.status)).map((p) => p._id) }, status: { $in: ['calculated', 'with_exceptions'] } }).select('payrollPeriodId').lean() : [],
    openPeriods.length ? PayrollRecord.find({ organizationId: org, employeeId: emp._id, payrollPeriodId: { $in: openPeriods.map((p) => p._id) }, status: { $ne: 'skipped' } }).select('payrollPeriodId').lean() : [],
  ]);
  const paid = paidRecs.length > 0;
  for (const m of new Set(openRecs.map((r) => openPeriods.find((p) => String(p._id) === String(r.payrollPeriodId)).payrollMonth))) raise('pending_payroll', `Payroll for ${m} includes this employee and is not finalized. Finalize it, or hold the employee out of it, so the salary is not paid twice`);
  const unresolved = await PayrollException.countDocuments({ organizationId: org, employeeId: emp._id, status: 'open', severity: 'error' });
  if (unresolved) raise('unresolved_payroll_exception', `${unresolved} payroll exception(s) for this employee are still open`);

  const real = monthPeriods.find((p) => !CLOSED_PERIOD.includes(p.status)) || monthPeriods[0];
  const org_ = await Organization.findById(org).select('financialYearStartMonth name legalName logo').lean();
  const start = real ? ymd(real.startDate) : `${month}-01`, end = real ? ymd(real.endDate) : lastOfMonth(month);
  const period = { _id: new mongoose.Types.ObjectId(), payrollMonth: month, financialYear: real?.financialYear || P.financialYearOf(start, org_?.financialYearStartMonth || 4), startDate: day(start), endDate: day(end), cutoffDate: day(end), paymentDate: day(end), status: 'draft' };
  const run = async (extraInputs) => {
    const out = await P.computePeriod(org, period, { only: [emp._id], skipRecoveries: true, extraInputs, adjustRow: (row) => {
      row.exit = lwd; row.eligible = true;
      row.window = { start: row.window.start, end: lwd < end ? lwd : end };
      row.assignments = (row.allAssignments || []).filter((a) => ymd(a.effectiveFrom) <= row.window.end);
    } });
    return out.results[0] || null;
  };
  let base;
  try { base = await run([]); } catch (x) { raise('calculation_error', `The payroll calculation failed: ${String(x.message).slice(0, 160)}`); return empty(); }
  if (!base) { raise('invalid_employee_info', 'The employee cannot be calculated for the month of the last working date (not on payroll that month)'); return empty(); }
  const failed = base.rec.status === 'failed';
  const monthly = failed ? 0 : basisOf(base.rec);
  const divisor = base.rec.proration?.divisor || 30;
  const rates = (codes, over) => { const b = failed ? 0 : basisOf(base.rec, codes); const d = over || divisor; return { basis: b, divisor: d, perDay: d ? b / d : 0 }; };

  // ---- leave encashment (balances come from the leave ledger; nothing is copied here)
  const year = L.yearOf(lwd);
  const [types, balances] = await Promise.all([LeaveType.find({ organizationId: org }).select('name code paid').lean(), LeaveBalance.find({ organizationId: org, employee: emp._id, year }).lean()]);
  const T = new Map(types.map((t) => [String(t._id), t])), B = new Map(balances.map((b) => [String(b.leaveType), b]));
  const service = (() => { const j = emp.dateOfJoining, [y, m, d] = lwd.split('-').map(Number); return (y - j.getUTCFullYear()) * 12 + (m - 1 - j.getUTCMonth()) - (d < j.getUTCDate() ? 1 : 0); })();
  const encashmentLines = [];
  for (const rule of cfg.leaveEncashment || []) {
    const t = T.get(String(rule.leaveTypeId));
    if (!rule.enabled || !t || !t.paid) continue;
    if (rule.effectiveFrom && ymd(rule.effectiveFrom) > lwd) continue;
    if (rule.effectiveTo && ymd(rule.effectiveTo) < lwd) continue;
    if (rule.exitTypes?.length && !rule.exitTypes.includes(exit.exitType)) continue;
    const line = { leaveTypeId: String(rule.leaveTypeId), leaveType: t.name, code: t.code, year, available: 0, encashableDays: 0, days: 0, perDay: 0, basis: 0, divisor: 0, amount: 0, source: '', note: '' };
    if (service < (rule.minServiceMonths || 0)) { line.note = `Needs ${rule.minServiceMonths} month(s) of service; the employee has ${service}`; line.source = 'Not eligible'; encashmentLines.push(line); continue; }
    const b = B.get(String(rule.leaveTypeId));
    if (!b) { raise('missing_leave_balance', `No ${t.name} balance exists for ${year}, but ${t.name} is configured for encashment`); line.note = 'No balance record'; encashmentLines.push(line); continue; }
    const avail = L.availableOf(b);
    line.available = avail;
    if (!Number.isFinite(avail) || avail < 0) { raise('invalid_leave_balance', `The ${t.name} balance is invalid (${avail})`); line.note = 'Invalid balance'; encashmentLines.push(line); continue; }
    const cap = Math.max(0, avail - (rule.minBalance || 0));
    line.encashableDays = L.round(rule.maxDays != null ? Math.min(cap, rule.maxDays) : cap);
    const adj = latest(adjs, 'leave_encashment', line.leaveTypeId);
    line.days = adj?.days != null ? L.round(adj.days) : line.encashableDays;
    if (line.days > avail + 1e-9) { raise('invalid_leave_balance', `${line.days} ${t.name} day(s) cannot be encashed: only ${avail} are available`); }
    const rt = rates(rule.basisCodes, rule.divisor);
    Object.assign(line, { basis: rt.basis, divisor: rt.divisor, perDay: r2(rt.perDay), amount: rounded(line.days * rt.perDay, rule.rounding), source: `${line.days} day(s) x ${r2(rt.perDay)} (${rule.basisCodes?.length ? rule.basisCodes.join('+') : 'monthly earnings'} ${rt.basis} / ${rt.divisor} days); balance from the leave ledger` });
    if (adj) { line.adjusted = { reason: adj.reason, by: adj.createdByName, at: adj.createdAt, calculatedDays: line.encashableDays }; line.source += `; days adjusted by ${adj.createdByName}: ${adj.reason}`; }
    encashmentLines.push(line);
  }

  // ---- notice period
  const direction = (cfg.noticeRules || {})[exit.exitType] || 'none';
  const nr = rates(cfg.noticeBasisCodes);
  const noticeAdj = latest(adjs, 'notice');
  const calculated = direction === 'none' ? 0 : r2(exit.noticeShortfallDays * nr.perDay);
  const noticeAmount = noticeAdj ? (noticeAdj.mode === 'waive' ? 0 : money(noticeAdj.amount)) : calculated;
  const notice = { direction, periodDays: exit.noticePeriodDays, servedDays: exit.noticeServedDays, remainingDays: exit.noticeShortfallDays, perDay: r2(nr.perDay), calculated, amount: noticeAmount,
    adjustment: noticeAdj ? { mode: noticeAdj.mode, amount: noticeAdj.mode === 'waive' ? 0 : noticeAdj.amount, reason: noticeAdj.reason, by: noticeAdj.createdByName, at: noticeAdj.createdAt } : null,
    source: direction === 'none' ? `No notice settlement applies to a ${exit.exitType || 'this'} exit` : `${exit.noticeShortfallDays} short day(s) x ${r2(nr.perDay)} (${cfg.noticeBasisCodes?.length ? cfg.noticeBasisCodes.join('+') : 'monthly earnings'} ${nr.basis} / ${nr.divisor} days)${noticeAdj ? `; ${noticeAdj.mode === 'waive' ? 'waived' : 'adjusted'} by ${noticeAdj.createdByName}: ${noticeAdj.reason}` : ''}` };

  // ---- pending payroll components and the Super Admin's decisions on them
  const pending = (await pendingItems(org, emp, period)).map((it) => {
    const d = latest(adjs, 'pending_item', it.key);
    const state = !d ? 'unreviewed' : d.mode === 'include' ? 'included' : 'excluded';
    return { ...it, state, paidAmount: state === 'included' ? money(d.amount ?? it.amount) : 0, decision: d ? { reason: d.reason, by: d.createdByName, at: d.createdAt } : null };
  });
  const unreviewed = pending.filter((p) => p.state === 'unreviewed').length;
  if (unreviewed) raise('unreviewed_pending_items', `${unreviewed} pending payroll item(s) have not been reviewed: include or exclude each one`);
  const manual = adjs.filter((a) => a.kind === 'earning' && a.mode === 'add' && PENDING_TYPES.includes(a.key)).map((a) => ({ type: a.key, label: a.label || TYPE_LABEL[a.key], amount: money(a.amount), source: `Added by ${a.createdByName}: ${a.reason}` }));
  const manualDed = adjs.filter((a) => a.kind === 'deduction' && a.mode === 'add').map((a) => ({ label: a.label || 'Other deduction', amount: money(a.amount), source: `Added by ${a.createdByName}: ${a.reason}` }));

  // ---- recoveries: what is outstanding and what this settlement takes
  const recoveryLines = [];
  for (const r of await PayrollRecovery.find({ organizationId: org, employeeId: emp._id, status: { $in: ['active', 'on_hold'] } }).sort({ createdAt: 1 }).lean()) {
    const bal = P.recoveryBalance(r);
    if (bal.total == null) continue; // a standing deduction with no total has no outstanding amount
    const outstanding = Math.max(0, r2(bal.total - bal.recovered)), adj = latest(adjs, 'recovery', String(r._id));
    const take = adj ? money(adj.amount) : outstanding;
    if (take > outstanding + 0.005) raise('recovery_exceeds_outstanding', `The ${String(r.recoveryType).replace(/_/g, ' ')} recovery of ${take} is more than the outstanding ${outstanding}`);
    recoveryLines.push({ recoveryId: String(r._id), recoveryType: r.recoveryType, source: adj ? `Adjusted by ${adj.createdByName}: ${adj.reason}` : 'Outstanding balance of the payroll recovery', originalAmount: r2(bal.total), alreadyRecovered: bal.recovered, outstanding, recoveredInFnf: take, remaining: r2(outstanding - take), reason: r.reason || '' });
  }
  for (const a of adjs.filter((x) => x.kind === 'recovery' && x.mode === 'add')) recoveryLines.push({ recoveryId: null, recoveryType: a.key || 'other_recovery', source: `Added by ${a.createdByName}: ${a.reason}`, originalAmount: money(a.amount), alreadyRecovered: 0, outstanding: money(a.amount), recoveredInFnf: money(a.amount), remaining: 0, reason: a.label || a.reason });

  // ---- what goes to the engine
  const by = { bonus: 0, incentive: 0, variable_pay: 0, reimbursement: 0, other_earning: 0, arrears: 0 };
  const earningItems = []; // every line the Super Admin sees beyond salary, in the order shown
  for (const l of encashmentLines) if (l.amount > 0) { by.other_earning += l.amount; earningItems.push({ group: 'leaveEncashment', label: `Leave encashment: ${l.leaveType}`, amount: l.amount, source: l.source }); }
  if (direction === 'payout' && noticeAmount > 0) { by.other_earning += noticeAmount; earningItems.push({ group: 'noticePayout', label: 'Notice period payout', amount: noticeAmount, source: notice.source }); }
  for (const p of pending.filter((x) => x.state === 'included' && x.paidAmount > 0)) { by[p.type] += p.paidAmount; earningItems.push({ group: GROUP_OF[p.type], label: p.label, amount: p.paidAmount, source: `${p.source}; included by ${p.decision.by}: ${p.decision.reason}` }); }
  for (const m of manual) { by[m.type] += m.amount; earningItems.push({ group: GROUP_OF[m.type], label: m.label, amount: m.amount, source: m.source }); }
  const noticeRecovery = direction === 'recovery' ? noticeAmount : 0;
  const recoverTotal = r2(sum(recoveryLines.map((l) => l.recoveredInFnf)));
  const otherDed = r2(sum(manualDed.map((d) => d.amount)));
  const now = new Date();
  const mk = (type, amount, reason) => ({ _id: new mongoose.Types.ObjectId(), employeeId: emp._id, type, amount: r2(amount), reason, source: 'manual', effectiveDate: day(lwd), createdAt: now, createdByName: 'Full and final settlement' });
  const extras = [...Object.entries(by).filter(([, v]) => v > 0).map(([t, v]) => mk(t, v, 'Full and final settlement')), ...(noticeRecovery + otherDed > 0 ? [mk('other_deduction', noticeRecovery + otherDed, 'Full and final settlement')] : []), ...(recoverTotal > 0 ? [mk('recovery', recoverTotal, 'Full and final settlement')] : [])];
  let full = base;
  if (!failed && extras.length) { try { full = await run(extras); } catch (x) { raise('calculation_error', `The settlement calculation failed: ${String(x.message).slice(0, 160)}`); full = null; } }
  if (!full) return empty();

  // ---- exceptions raised by the engine, in the settlement's terms
  for (const x of full.exc) {
    if (paid && PAID_MONTH_IGNORED.includes(x.code)) continue;
    if (x.code === 'negative_net_pay') continue;
    raise(CODE_MAP[x.code] || x.code, x.message, x.severity);
  }

  // ---- amounts: the engine's record (less what the already-paid payroll covered)
  const rec = full.rec, b0 = paid ? base.rec : null, z = (f) => (b0 ? f(b0) : 0);
  const d = (f) => r2(f(rec) - z(f));
  const grossEngine = d((r) => r.grossEarnings), lopAmount = d((r) => r.lop?.amount || 0), attLop = d((r) => r.lop?.attendanceDeduction || 0);
  const reimb = d((r) => r.earnings?.reimbursements || 0), arrearsAmt = d((r) => r.arrears || 0);
  const injected = by.bonus + by.incentive + by.variable_pay + by.other_earning;
  const finalSalary = failed ? 0 : r2(grossEngine - injected);
  const structDed = d((r) => r.deductions?.employee || 0);
  const sE = rec.deductions?.statutory || {}, sR = rec.employerContributions?.statutory || {}, s0 = b0?.deductions?.statutory || {}, r0 = b0?.employerContributions?.statutory || {};
  const stat = { employee: Object.fromEntries(['pf', 'esi', 'pt', 'lwf', 'tds', 'total'].map((k) => [k, r2((sE[k] || 0) - (s0[k] || 0))])), employer: Object.fromEntries(['pf', 'esi', 'lwf', 'total'].map((k) => [k, r2((sR[k] || 0) - (r0[k] || 0))])) };
  stat.employer.employerPf = r2((sR.employerPf || 0) - (r0.employerPf || 0)); stat.employer.eps = r2((sR.eps || 0) - (r0.eps || 0));
  const empOther = d((r) => (r.employerContributions?.statutoryAndOther || 0) + (r.employerContributions?.otherEmployerCost || 0));
  const earnings = [];
  if (!paid && !failed) {
    for (const cmp of rec.components.filter((x) => x.type === 'earning' && !x.replacedByStatutory && x.payable)) earnings.push({ group: 'finalSalary', label: cmp.name, amount: r2(cmp.payable), source: cmp.source || `Salary structure component ${cmp.code}` });
    const listed = r2(sum(earnings.map((e) => e.amount)));
    if (Math.abs(finalSalary - listed) >= 0.01) earnings.push({ group: 'finalSalary', label: 'Other salary-structure earnings', amount: r2(finalSalary - listed), source: 'Variable, bonus and incentive parts of the salary structure' });
  } else if (paid) earnings.push({ group: 'finalSalary', label: `Final salary of ${month}`, amount: 0, source: `Already paid through the finalized ${month} payroll` });
  earnings.push(...earningItems);
  if (!failed && reimb - by.reimbursement > 0.004) earnings.push({ group: 'reimbursements', label: 'Reimbursements (salary structure)', amount: r2(reimb - by.reimbursement), source: 'Reimbursement components of the salary structure' });
  const deductions = [];
  if (lopAmount) {
    if (attLop) deductions.push({ group: 'lop', label: 'Loss of pay: attendance', amount: attLop, source: `${rec.lop.sources?.attendanceAbsent || 0} absent + ${rec.lop.sources?.attendanceHalfDay || 0} half-day(s); ${rec.lop.calculation}` });
    if (r2(lopAmount - attLop)) deductions.push({ group: 'lop', label: 'Loss of pay: unpaid leave and adjustments', amount: r2(lopAmount - attLop), source: `${rec.lop.sources?.unpaidLeave || 0} unpaid leave day(s); ${rec.lop.calculation}` });
  }
  if (noticeRecovery > 0) deductions.push({ group: 'notice', label: 'Notice period recovery', amount: noticeRecovery, source: notice.source });
  for (const l of recoveryLines.filter((x) => x.recoveredInFnf > 0)) deductions.push({ group: 'recovery', label: `Recovery: ${String(l.recoveryType).replace(/_/g, ' ')}`, amount: l.recoveredInFnf, source: `${l.source}; outstanding ${l.outstanding}, remaining ${l.remaining}` });
  for (const [k, lbl] of [['pf', 'Provident Fund'], ['esi', 'ESI'], ['pt', 'Professional Tax'], ['lwf', 'Labour Welfare Fund']]) if (stat.employee[k]) deductions.push({ group: 'statutory', label: lbl, amount: stat.employee[k], source: 'Statutory payroll engine (configured statutory rules)' });
  if (stat.employee.tds) deductions.push({ group: 'tax', label: 'Income tax (TDS)', amount: stat.employee.tds, source: 'Statutory payroll engine (configured tax rules)' });
  if (structDed) deductions.push({ group: 'other', label: 'Deductions from the salary structure', amount: structDed, source: 'Deduction components of the salary structure' });
  for (const m of manualDed) deductions.push({ group: 'other', label: m.label, amount: m.amount, source: m.source });
  const grossSettlement = r2(sum(earnings.map((e) => e.amount)));
  const totalDeductions = r2(sum(deductions.map((e) => e.amount)));
  const net = r2(grossSettlement - totalDeductions);
  if (!failed && Math.abs(net - d((r) => r.netPay)) >= 0.02) raise('calculation_error', `The settlement does not agree with the payroll engine (${net} against ${d((r) => r.netPay)})`);
  if (net < 0) raise('negative_settlement', `The net settlement is negative (${net}): the employee owes this amount. Review the recoveries and notice recovery`);
  const employerContributions = [...(stat.employer.pf ? [{ label: 'Employer PF (incl. EPS)', amount: stat.employer.pf }] : []), ...(stat.employer.esi ? [{ label: 'Employer ESI', amount: stat.employer.esi }] : []), ...(stat.employer.lwf ? [{ label: 'Employer LWF', amount: stat.employer.lwf }] : []), ...(empOther ? [{ label: 'Other employer contributions', amount: empOther }] : [])];
  const totals = { gross: grossSettlement, totalDeductions, statutoryDeductions: r2(stat.employee.pf + stat.employee.esi + stat.employee.pt + stat.employee.lwf), tax: stat.employee.tds, net, employerContributions: r2(stat.employer.total + empOther), employerCost: d((r) => r.employerCost) };

  const pendingEarn = r2(sum(pending.filter((p) => p.state !== 'excluded').map((p) => p.amount)));
  const flags = exc.map(({ code, severity, message }) => ({ code, severity, message }));
  const reconciliation = {
    salaryStructure: failed ? null : { assignments: rec.structure?.assignments || [], monthlyGross: monthly, components: rec.components.filter((x) => x.type === 'earning' && x.fullMonthly).map((x) => ({ code: x.code, name: x.name, monthly: x.fullMonthly })) },
    lastWorkingDate: lwd, payrollMonth: month, payroll: { month, finalSalaryPaid: paid, openPayrolls: openRecs.length },
    payableDays: rec.lop?.payableDays ?? null, employedDays: rec.lop?.employedDays ?? null, lopDays: rec.lop?.days ?? 0, attendance: rec.attendance || null, leave: rec.leave || null,
    leaveBalances: balances.filter((b) => T.get(String(b.leaveType))?.paid).map((b) => ({ leaveType: T.get(String(b.leaveType)).name, year, available: L.availableOf(b) })),
    pendingEarnings: pendingEarn, pendingDeductions: r2(sum(manualDed.map((x) => x.amount))), existingRecoveries: r2(sum(recoveryLines.map((l) => l.outstanding))), flags,
  };
  return { exit, exceptions: exc, recoveryLines, encashmentLines,
    breakdown: { earnings, deductions, employerContributions, statutory: stat, totals, leaveEncashment: encashmentLines, notice, pending, recoveries: recoveryLines,
      salary: { paidInPayroll: paid, month, period: { from: start, to: lwd }, proration: rec.proration || null, lop: rec.lop ? { days: rec.lop.days, amount: lopAmount, sources: rec.lop.sources, payableDays: rec.lop.payableDays, employedDays: rec.lop.employedDays } : null, attendance: rec.attendance || null, leave: rec.leave || null, monthlyGross: monthly } },
    reconciliation };
};

// ---------------------------------------------------------------------------------------------
// Calculating and saving. Each run is a new FnfCalculation; the earlier ones are marked outdated and kept.
// ---------------------------------------------------------------------------------------------
const LOCKED = ['approved', 'settled', 'cancelled'];
const noteHistory = (c, action, byName, extra = {}) => FnfCalculationHistory.create({ organizationId: c.organizationId, caseId: c._id, employeeId: c.employeeId, employeeCode: c.employeeCode, action, byName, version: extra.version ?? c.calcVersion, status: extra.status ?? c.status, reason: extra.reason, gross: extra.gross ?? c.gross, netPayable: extra.netPayable ?? c.netPayable });

const calculate = async (org, user, caseId, { reason, action = 'calculated' } = {}) => {
  const from = await FnfCase.findOneAndUpdate({ _id: caseId, organizationId: org, status: { $in: ['draft', 'under_review'] } }, { $set: { status: 'under_calculation' } }, { returnDocument: 'before' }).lean();
  if (!from) { const cur = await FnfCase.findOne({ _id: caseId, organizationId: org }).select('status').lean(); throw new HttpError(409, cur && LOCKED.includes(cur.status) ? `This settlement is ${cur.status} and read-only${cur.status === 'cancelled' ? '' : ': reopen it to change it'}` : 'The settlement is being calculated or cannot be calculated now'); }
  const c = { ...from, status: 'under_calculation' };
  let res;
  try { res = await compute(org, c); } catch (x) {
    await FnfCase.updateOne({ _id: caseId, organizationId: org }, { $set: { status: from.status } });
    throw x;
  }
  const now = new Date(), version = (from.calcVersion || 0) + 1;
  await FnfCalculation.updateMany({ organizationId: org, caseId, status: 'current' }, { status: 'outdated', outdatedAt: now, outdatedReason: reason || 'Recalculated' });
  const calc = await FnfCalculation.create({ organizationId: org, caseId, employeeId: c.employeeId, version, status: 'current', reason, lastWorkingDate: day(res.exit.lastWorkingDate), breakdown: res.breakdown, reconciliation: res.reconciliation, totals: res.breakdown.totals, createdBy: user._id, createdByName: user.name });
  if (res.recoveryLines.length) await FnfRecovery.insertMany(res.recoveryLines.map((l) => ({ ...l, organizationId: org, caseId, employeeId: c.employeeId, calculationVersion: version, recoveryId: l.recoveryId || undefined })));
  await FnfException.updateMany({ organizationId: org, caseId, status: 'open' }, { status: 'cleared', clearedAt: now });
  if (res.exceptions.length) await FnfException.insertMany(res.exceptions.map((x) => ({ ...x, organizationId: org, caseId, employeeId: c.employeeId, calculationVersion: version })));
  const blocking = res.exceptions.filter((x) => x.severity === 'error').length, t = res.breakdown.totals;
  const done = await FnfCase.findOneAndUpdate({ _id: caseId, organizationId: org, status: 'under_calculation' }, { $set: { status: 'under_review', calcVersion: version, currentCalculationId: calc._id, gross: t.gross, netPayable: t.net, blockingExceptions: blocking, openWarnings: res.exceptions.length - blocking,
    calculationDate: now, exit: res.exit, noticePeriodDays: res.exit.noticePeriodDays, updatedBy: user._id, updatedByName: user.name }, $push: { statusHistory: { from: from.status, to: 'under_review', at: now, byName: user.name, reason } } }, { returnDocument: 'after' }).lean();
  await noteHistory(done, action, user.name, { reason, gross: t.gross, netPayable: t.net });
  return { case: done, calculation: calc, exceptions: res.exceptions };
};

// ---------------------------------------------------------------------------------------------
// Finalizing posts the settlement to the ledgers it used: leave encashment to the leave ledger, recoveries to the payroll recoveries. Reopening reverses both.
// ---------------------------------------------------------------------------------------------
const postFinal = async (org, user, c, calc) => {
  const lines = (calc.breakdown?.leaveEncashment || []).filter((l) => l.days > 0 && l.amount > 0);
  const n = c.reopened?.length || 0;
  for (const l of lines) {
    if ((c.ledgerPosted || []).some((p) => String(p.leaveTypeId) === l.leaveTypeId)) continue;
    await L.post(org, { employee: c.employeeId, leaveType: l.leaveTypeId, year: l.year, type: 'encashment', inc: { encashed: l.days }, amount: -l.days, reason: 'Full and final settlement leave encashment', date: new Date(), idem: `fnf:${c._id}:${l.leaveTypeId}:${n}`, user, guard: true });
    await FnfCase.updateOne({ _id: c._id, organizationId: org }, { $push: { ledgerPosted: { leaveTypeId: l.leaveTypeId, year: l.year, days: l.days } } });
  }
  for (const l of (calc.breakdown?.recoveries || []).filter((x) => x.recoveryId && x.recoveredInFnf > 0)) {
    if ((c.recoveriesApplied || []).some((p) => String(p.recoveryId) === l.recoveryId)) continue;
    await PayrollRecovery.updateOne({ _id: l.recoveryId, organizationId: org }, { $push: { applied: { payrollMonth: 'FNF', amount: l.recoveredInFnf, finalized: true, note: `FNF:${c._id}` }, ...(l.remaining <= 0 && { history: { at: new Date(), byName: user.name, action: 'Completed through full and final settlement' } }) }, ...(l.remaining <= 0 && { $set: { status: 'completed' } }) });
    await FnfCase.updateOne({ _id: c._id, organizationId: org }, { $push: { recoveriesApplied: { recoveryId: l.recoveryId, amount: l.recoveredInFnf } } });
  }
};
const reversePosted = async (org, user, c) => {
  const n = c.reopened?.length || 0;
  for (const p of c.ledgerPosted || []) await L.post(org, { employee: c.employeeId, leaveType: p.leaveTypeId, year: p.year, type: 'adjustment', inc: { encashed: -p.days }, amount: p.days, reason: 'Full and final settlement reopened: leave encashment reversed', date: new Date(), idem: `fnf-rev:${c._id}:${p.leaveTypeId}:${n}`, user });
  for (const r of c.recoveriesApplied || []) {
    const rec = await PayrollRecovery.findOne({ _id: r.recoveryId, organizationId: org }).select('status history').lean();
    await PayrollRecovery.updateOne({ _id: r.recoveryId, organizationId: org }, { $pull: { applied: { note: `FNF:${c._id}` } }, ...(rec?.status === 'completed' && { $set: { status: 'active' }, $push: { history: { at: new Date(), byName: user.name, action: 'Reopened: full and final settlement reopened' } } }) });
  }
  await FnfCase.updateOne({ _id: c._id, organizationId: org }, { $set: { ledgerPosted: [], recoveriesApplied: [] } });
};

// ---------------------------------------------------------------------------------------------
// The statement: built from the current calculation of an approved or settled case, on request, in memory. It is returned and dropped.
// ---------------------------------------------------------------------------------------------
const fmt = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const LOGO = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/;
const statementOf = async (org, c) => {
  const [calc, o] = await Promise.all([FnfCalculation.findOne({ organizationId: org, caseId: c._id, status: 'current' }).lean(), Organization.findById(org).select('name legalName logo').lean()]);
  if (!calc) throw new HttpError(409, 'There is no current calculation for this settlement');
  const b = calc.breakdown, logo = o?.logo && LOGO.exec(o.logo), e = c.exit || {};
  return { company: { name: o?.legalName || o?.name || '', logo: logo ? Buffer.from(logo[2], 'base64') : null }, employee: { code: c.employeeCode, name: e.name, department: e.department, designation: e.designation, dateOfJoining: e.dateOfJoining },
    exit: { type: e.exitType, reason: e.exitReason, resignationDate: ymd(c.resignationDate) || e.resignationDate, lastWorkingDate: ymd(c.lastWorkingDate) || e.lastWorkingDate, noticePeriodDays: e.noticePeriodDays, noticeServedDays: e.noticeServedDays, noticeShortfallDays: e.noticeShortfallDays },
    period: b.salary ? { from: b.salary.period.from, to: b.salary.period.to, paidInPayroll: b.salary.paidInPayroll, month: b.salary.month } : null, settlementDate: ymd(c.settlementDate) || ymd(c.approvedAt),
    earnings: b.earnings.filter((x) => x.amount), deductions: b.deductions.filter((x) => !['statutory', 'tax', 'recovery'].includes(x.group)), statutory: b.deductions.filter((x) => ['statutory', 'tax'].includes(x.group)), recoveries: b.deductions.filter((x) => x.group === 'recovery'), totals: b.totals, version: calc.version };
};
const renderStatement = (d) => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Full and Final Settlement Statement', Author: 'Roy Legal HRMS' } });
  const out = [];
  doc.on('data', (x) => out.push(x)); doc.on('end', () => resolve(Buffer.concat(out))); doc.on('error', reject);
  const W = doc.page.width - 80;
  if (d.company.logo) { try { doc.image(d.company.logo, 40, 36, { fit: [90, 44] }); } catch { /* an unreadable logo is left out */ } }
  doc.font('Helvetica-Bold').fontSize(14).text(d.company.name, 40, 40, { width: W, align: 'right' });
  doc.font('Helvetica').fontSize(10).text('Full and Final Settlement Statement', 40, 60, { width: W, align: 'right' });
  let y = 100;
  const ensure = (h) => { if (y + h > doc.page.height - 60) { doc.addPage(); y = 40; } };
  const pair = (k, v, x) => { doc.font('Helvetica-Bold').fontSize(9).text(k, x, y, { width: 120 }); doc.font('Helvetica').text(String(v || '—'), x + 120, y, { width: 150 }); };
  const e = d.employee, x = d.exit;
  for (const [l, r] of [[['Employee name', e.name], ['Employee ID', e.code]], [['Department', e.department], ['Designation', e.designation]], [['Date of joining', e.dateOfJoining], ['Resignation date', x.resignationDate]], [['Last working date', x.lastWorkingDate], ['Exit type', x.type]],
    [['Notice period (days)', x.noticePeriodDays], ['Notice served / short (days)', `${x.noticeServedDays} / ${x.noticeShortfallDays}`]]]) { pair(l[0], l[1], 40); pair(r[0], r[1], 300); y += 15; }
  if (x.reason) { doc.font('Helvetica-Bold').fontSize(9).text('Exit reason', 40, y, { width: 120 }); doc.font('Helvetica').text(String(x.reason).slice(0, 200), 160, y, { width: W - 120 }); y = doc.y + 4; }
  const per = d.period ? (d.period.paidInPayroll ? `Final salary for ${d.period.month} was paid through payroll` : `Final salary period: ${d.period.from} to ${d.period.to}`) : '';
  doc.font('Helvetica-Bold').fontSize(9).text(`${per}${d.settlementDate ? `    Settlement date: ${d.settlementDate}` : ''}`, 40, y + 4, { width: W });
  y = doc.y + 12;
  const table = (title, items, total) => {
    ensure(24 + items.length * 14 + 14);
    doc.font('Helvetica-Bold').fontSize(10).text(title, 40, y, { width: 360 }); y += 16;
    for (const it of items) { doc.font('Helvetica').fontSize(9).text(it.label, 40, y, { width: 360 }); doc.text(fmt(it.amount), 400, y, { width: 155, align: 'right' }); y += 14; }
    if (!items.length) { doc.font('Helvetica').fontSize(9).text('None', 40, y); y += 14; }
    if (total) { doc.font('Helvetica-Bold').fontSize(9).text(total[0], 40, y, { width: 360 }); doc.text(fmt(total[1]), 400, y, { width: 155, align: 'right' }); y += 16; }
    y += 8;
  };
  const tot = (xs) => xs.reduce((s, i) => s + i.amount, 0);
  table('Earnings', d.earnings, ['Gross settlement', d.totals.gross]);
  table('Deductions', d.deductions, ['Total other deductions', tot(d.deductions)]);
  table('Statutory deductions', d.statutory, ['Total statutory deductions', tot(d.statutory)]);
  table('Recoveries', d.recoveries, ['Total recoveries', tot(d.recoveries)]);
  ensure(70);
  doc.font('Helvetica-Bold').fontSize(10);
  [['Gross settlement', d.totals.gross], ['Total deductions', d.totals.totalDeductions], ['Net settlement payable', d.totals.net]].forEach(([k, v]) => { doc.text(k, 40, y, { width: 360 }); doc.text(fmt(v), 400, y, { width: 155, align: 'right' }); y += 15; });
  doc.font('Helvetica').fontSize(7).text('Computer-generated statement, produced on request from the approved settlement. It is not stored by the HRMS portal.', 40, doc.page.height - 50, { width: W, align: 'center' });
  doc.end();
});

module.exports = { getConfig, exitView, exitCandidates, latestSeparation, names, compute, calculate, postFinal, reversePosted, statementOf, renderStatement, noteHistory, LOCKED, EXIT_STATUSES, ymd, day, r2, daysBetween };
