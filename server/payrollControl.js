// Payroll Control & Reconciliation (Phase 8). Checks a calculated payroll against the records it was built from and records what it finds.
// It contains no salary, statutory or proration rule: the figures it checks were calculated by payroll.js, and the only thing recomputed here is
// arithmetic (net pay, employer cost, totals) and a read of the source records (eligibility, assignments, attendance, leave, inputs, arrears,
// recoveries, statutory records). Nothing is ever written back to a payroll record, input or calculation; a finding only points at the problem.
// Reconciliation is a layer over the existing payroll status (PayrollPeriod.reconciliation), not a second status model.
const { Employee, LeaveRequest, PayrollPeriod, PayrollRecord, PayrollInput, PayrollException, PayrollStatutoryRecord, PayrollArrear, PayrollRecovery, PayrollReconRun, PayrollReconException, ACTIVE_PERIOD } = require('./models');
const P = require('./payroll');
const PC = require('./payrollConfig');
const A = require('./attendance');
const { HttpError } = require('./lib');

const r2 = P.r2, ymd = P.ymd;
const sum = (xs) => xs.reduce((t, x) => t + (x || 0), 0);
const TOL = 0.05; // the record is built from amounts rounded to paise, so a few paise of difference is rounding, not a finding

// ---------------------------------------------------------------------------------------------
// What is checked, and how each kind of finding is classified.
// ---------------------------------------------------------------------------------------------
const CHECKS = [
  { key: 'eligibility', label: 'Employee eligibility and employment status', mandatory: true },
  { key: 'salary', label: 'CTC and effective salary assignments', mandatory: true },
  { key: 'attendance', label: 'Attendance, leave and LOP', mandatory: true },
  { key: 'inputs', label: 'Bonus, incentives, reimbursements, arrears and recoveries', mandatory: true },
  { key: 'statutory', label: 'Statutory deductions and employer contributions', mandatory: true },
  { key: 'minimum_wage', label: 'Minimum wage validation', mandatory: true },
  { key: 'totals', label: 'Net pay, employer cost and payroll totals', mandatory: true },
  { key: 'comparison', label: 'Comparison with the previous payroll', mandatory: false },
];
const MANDATORY = CHECKS.filter((c) => c.mandatory).map((c) => c.key);
const CATEGORY = { eligibility: 'Eligibility', salary: 'Salary assignment', attendance: 'Attendance & LOP', inputs: 'Inputs & adjustments', statutory: 'Statutory', minimum_wage: 'Minimum wage', totals: 'Net pay & totals', comparison: 'Comparison', data: 'Employee data' };
// type -> [check, default severity]. Types in NON_DISMISSIBLE can only be corrected (and the payroll recalculated), or covered by an explicit override.
const TYPES = {
  missing_record: ['eligibility', 'error'], unexpected_record: ['eligibility', 'error'], duplicate_payroll_record: ['eligibility', 'critical'], employee_not_processed: ['eligibility', 'error'],
  assignment_changed: ['salary', 'error'],
  attendance_changed: ['attendance', 'error'], leave_changed: ['attendance', 'error'], lop_mismatch: ['attendance', 'error'], lop_exceeds_days: ['attendance', 'error'], lop_override_applied: ['attendance', 'warning'],
  input_not_applied: ['inputs', 'error'], input_removed: ['inputs', 'error'], arrear_mismatch: ['inputs', 'error'], recovery_mismatch: ['inputs', 'error'],
  statutory_missing: ['statutory', 'error'], statutory_mismatch: ['statutory', 'error'], statutory_orphan: ['statutory', 'error'],
  minimum_wage_violation: ['minimum_wage', 'error'], minimum_wage_review: ['minimum_wage', 'warning'],
  net_pay_mismatch: ['totals', 'critical'], deductions_mismatch: ['totals', 'critical'], employer_cost_mismatch: ['totals', 'critical'], totals_mismatch: ['totals', 'critical'],
  unusual_change: ['comparison', 'warning'],
};
const NON_DISMISSIBLE = ['unexpected_record', 'duplicate_payroll_record', 'net_pay_mismatch', 'deductions_mismatch', 'employer_cost_mismatch', 'totals_mismatch'];
const BLOCKING_SEVERITY = ['critical', 'error'];
// The category of a payroll-calculation exception (the ones raised by payroll.js) so that both kinds can be listed together.
const CALC_CATEGORY = { no_salary_structure: 'salary', invalid_salary_structure: 'salary', formula_error: 'salary', calculation_error: 'salary', salary_revision_conflict: 'salary',
  missing_attendance: 'attendance', missing_leave_info: 'attendance', missing_punch: 'attendance', invalid_input: 'inputs', duplicate_input: 'inputs', missing_effective_date: 'inputs',
  minimum_wage: 'minimum_wage', negative_net_pay: 'totals', invalid_result: 'totals', duplicate_record: 'eligibility', missing_employee_info: 'data', missing_bank_info: 'data' };
const categoryOfCalc = (code) => CATEGORY[CALC_CATEGORY[code] || 'statutory'];
const CALC_SOURCE = { salary: 'Salary assignment', attendance: 'Attendance / leave', inputs: 'Payroll input', statutory: 'Statutory record', minimum_wage: 'Statutory record', totals: 'Payroll record', eligibility: 'Employee record', data: 'Employee record' };
const calcSource = (code) => CALC_SOURCE[CALC_CATEGORY[code] || 'statutory'];

// ---------------------------------------------------------------------------------------------
// Totals of a period, straight from its records (one group per period).
// ---------------------------------------------------------------------------------------------
const METRICS = [
  ['employees', 'Employees', 'count'], ['gross', 'Gross pay', 'amount'], ['deductions', 'Total deductions', 'amount'], ['netPay', 'Net pay', 'amount'], ['employerContributions', 'Employer contributions', 'amount'], ['employerCost', 'Total employer cost', 'amount'],
  ['lopDays', 'LOP days', 'days'], ['lopAmount', 'LOP amount', 'amount'], ['bonusIncentive', 'Bonus and incentives', 'amount'], ['arrears', 'Arrears', 'amount'], ['recoveries', 'Recoveries', 'amount'],
  ['statutoryEmployee', 'Statutory deductions (employee)', 'amount'], ['statutoryEmployer', 'Statutory contributions (employer)', 'amount'],
];
const aggregateBy = async (org, ids) => {
  const rows = await PayrollRecord.aggregate([{ $match: { organizationId: org, payrollPeriodId: { $in: ids } } }, { $group: { _id: '$payrollPeriodId', employees: { $sum: 1 }, processed: { $sum: { $cond: [{ $in: ['$status', ['calculated', 'with_exceptions']] }, 1, 0] } },
    gross: { $sum: '$grossEarnings' }, deductions: { $sum: '$totalDeductions' }, netPay: { $sum: '$netPay' }, employerContributions: { $sum: '$totalEmployerContributions' }, employerCost: { $sum: '$employerCost' },
    lopDays: { $sum: '$lop.days' }, lopAmount: { $sum: '$lop.amount' }, reimbursements: { $sum: '$earnings.reimbursements' }, bonusIncentive: { $sum: { $add: [{ $ifNull: ['$earnings.bonus', 0] }, { $ifNull: ['$earnings.incentive', 0] }] } },
    arrears: { $sum: '$arrears' }, recoveries: { $sum: '$recoveries' }, adjustments: { $sum: '$adjustments' }, rounding: { $sum: '$roundingAdjustment' }, statutoryEmployee: { $sum: '$statutory.employeeTotal' }, statutoryEmployer: { $sum: '$statutory.employerTotal' } } }]);
  return new Map(rows.map((x) => [String(x._id), Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === '_id' ? v : r2(v || 0)]))]));
};
const EMPTY = Object.fromEntries([...METRICS.map(([k]) => k), 'processed', 'reimbursements', 'adjustments', 'rounding'].map((k) => [k, 0]));
const aggOf = async (org, pid) => ({ ...EMPTY, ...((await aggregateBy(org, [pid])).get(String(pid)) || {}) });
// The summary stored with the period (written by payroll) must equal the records, and the records' own arithmetic must balance in total.
const totalsProblems = (p, a) => {
  const out = [], s = p.summary || {};
  for (const [k, sk, lbl] of [['gross', 'grossEarnings', 'Gross pay'], ['deductions', 'deductions', 'Total deductions'], ['netPay', 'netPay', 'Net pay'], ['employerCost', 'employerCost', 'Employer cost']]) {
    if (s[sk] != null && Math.abs(s[sk] - a[k]) > TOL) out.push({ key: `summary|${k}`, message: `${lbl} on the payroll summary (${s[sk]}) differs from the sum of the employee records (${a[k]})`, impact: r2(a[k] - s[sk]) });
  }
  const net = r2(a.gross - a.lopAmount + a.reimbursements + a.arrears + a.adjustments - a.deductions + a.rounding);
  if (Math.abs(net - a.netPay) > TOL * Math.max(1, a.employees)) out.push({ key: 'identity|net', message: `Net pay of the payroll (${a.netPay}) does not equal gross - LOP + reimbursements + arrears + adjustments - deductions (${net})`, impact: r2(a.netPay - net) });
  return out;
};

// ---------------------------------------------------------------------------------------------
// The previous payroll to compare with: a chosen one, or the latest earlier period that was calculated.
// ---------------------------------------------------------------------------------------------
const COMPARABLE = ['calculated', 'under_review', 'approved', 'finalized', 'locked'];
const previousOf = (org, period, previousId) => PayrollPeriod.findOne({ organizationId: org, ...(previousId && { _id: previousId }), payrollMonth: { $lt: period.payrollMonth }, status: { $in: COMPARABLE } }).sort({ payrollMonth: -1 }).lean();
const cell = (a, b, pct, min) => { const d = r2(a - b); return { current: r2(a), previous: r2(b), change: d, pct: b ? r2((d / Math.abs(b)) * 100) : (a ? null : 0), significant: !!d && Math.abs(d) >= min && (b ? Math.abs(d / b) * 100 >= pct : true) }; };
const compareTotals = async (org, period, cfg, { previousId, pct, min } = {}) => {
  pct = pct ?? cfg.comparisonThresholdPct ?? 10; min = min ?? cfg.comparisonMinAmount ?? 100;
  const prev = await previousOf(org, period, previousId);
  const metrics = METRICS.map(([key, label, unit]) => ({ key, label, unit }));
  if (!prev) return { previous: null, metrics: metrics.map((m) => ({ ...m })), thresholds: { pct, min }, flagged: 0 };
  const [cur, old] = await Promise.all([aggOf(org, period._id), aggOf(org, prev._id)]);
  const rows = metrics.map((m) => ({ ...m, ...cell(cur[m.key], old[m.key], pct, m.unit === 'amount' ? min : 1) })); // a head count or days change is judged against 1, not the money threshold
  return { previous: { id: prev._id, payrollMonth: prev.payrollMonth, status: prev.status }, metrics: rows, thresholds: { pct, min }, flagged: rows.filter((r) => r.significant).length };
};

// ---------------------------------------------------------------------------------------------
// The reconciliation itself.
// ---------------------------------------------------------------------------------------------
const day = (s) => new Date(s + 'T00:00:00.000Z');
const segmentIds = (row) => { // the salary assignments that cover the days the employee is paid for (same dates the calculation uses; nothing is calculated)
  const asg = row.assignments || [], { start: wStart, end: wEnd } = row.window, out = [];
  asg.forEach((a, i) => {
    const from = ymd(a.effectiveFrom) > wStart ? ymd(a.effectiveFrom) : wStart;
    const nextDay = i + 1 < asg.length ? new Date(Date.parse(ymd(asg[i + 1].effectiveFrom)) - 864e5).toISOString().slice(0, 10) : wEnd;
    if (from <= (nextDay < wEnd ? nextDay : wEnd)) out.push(String(a._id));
  });
  return out;
};
const group = (arr, f) => { const m = new Map(); for (const x of arr) { const k = String(f(x)); (m.get(k) || m.set(k, []).get(k)).push(x); } return m; };

const findings = async (org, period) => {
  const base = await P.getConfig(org), cfg = await PC.effective(org, period, base);
  const start = ymd(period.startDate), end = ymd(period.endDate);
  const list = await P.eligibility(org, period, cfg);
  const byEmp = new Map(list.map((r) => [String(r.e._id), r]));
  const eligible = list.filter((r) => r.eligible);
  const ids = eligible.map((r) => r.e._id);
  const [recs, stats, inputs, arrears, recoveries, calcExc, leaveReqs, ctx, clash] = await Promise.all([
    PayrollRecord.find({ organizationId: org, payrollPeriodId: period._id }).select('-components -calcHistory').lean(),
    PayrollStatutoryRecord.find({ organizationId: org, payrollPeriodId: period._id }).select('employeeId employeeCode employee employer minimumWage').lean(),
    PayrollInput.find({ organizationId: org, payrollPeriodId: period._id, voided: { $ne: true }, source: { $ne: 'system' } }).select('employeeId type amount useComponentAmount').lean(),
    PayrollArrear.find({ organizationId: org, payrollPeriodId: period._id, status: { $ne: 'cancelled' } }).select('employeeId amount arrearType').lean(),
    PayrollRecovery.find({ organizationId: org, 'applied.payrollPeriodId': period._id }).select('employeeId recoveryType applied').lean(),
    PayrollException.find({ organizationId: org, payrollPeriodId: period._id, status: { $ne: 'cleared' }, code: 'invalid_input' }).select('employeeId').lean(),
    LeaveRequest.find({ organizationId: org, employee: { $in: ids }, status: 'approved', fromDate: { $lte: period.endDate }, toDate: { $gte: period.startDate } }).select('employee requestNo leaveCode paid dates halfDay').lean(),
    A.loadCtx(org),
    PayrollPeriod.find({ organizationId: org, _id: { $ne: period._id }, status: { $in: ACTIVE_PERIOD.filter((s) => !['draft', 'failed', 'processing'].includes(s)) }, startDate: { $lte: period.endDate }, endDate: { $gte: period.startDate } }).select('_id payrollMonth').lean(),
  ]);
  const recBy = new Map(recs.map((r) => [String(r.employeeId), r]));
  const statBy = new Map(stats.map((s) => [String(s.employeeId), s]));
  const inBy = group(inputs, (x) => x.employeeId), arBy = group(arrears, (x) => x.employeeId), rcBy = group(recoveries, (x) => x.employeeId), leaveBy = group(leaveReqs, (x) => x.employee);
  const skipInputs = new Set(calcExc.map((x) => String(x.employeeId))); // inputs the calculation already rejected are reported by its own exception
  const dupBy = new Map();
  if (clash.length) for (const r of await PayrollRecord.find({ organizationId: org, payrollPeriodId: { $in: clash.map((c) => c._id) }, employeeId: { $in: recs.map((r) => r.employeeId) } }).select('employeeId payrollPeriodId').lean()) dupBy.set(String(r.employeeId), clash.find((c) => String(c._id) === String(r.payrollPeriodId)));

  const out = [];
  const add = (type, e, message, { impact, related, severity, key } = {}) => {
    const [check, sev] = TYPES[type];
    out.push({ type, check, category: CATEGORY[check], severity: severity || sev, message, impact: impact == null ? undefined : r2(impact), related, employeeId: e?._id, employeeCode: e?.employeeId || e?.code, employeeName: e && (e.firstName ? `${e.firstName} ${e.lastName}` : e.name), key: `${e ? e._id : '-'}|${type}${key ? `|${key}` : ''}` });
  };
  const empRef = (e) => ({ type: 'Employee', id: e._id, label: e.employeeId });

  // fresh attendance for the employees on this payroll (read only: the same source the calculation reads)
  const days = new Map();
  for (let i = 0; i < eligible.length; i += 100) for (const x of await A.daysFor(ctx, eligible.slice(i, i + 100).map((r) => r.e), start, end)) { const k = String(x.emp._id); (days.get(k) || days.set(k, []).get(k)).push(x); }

  // --- eligibility
  for (const row of eligible) if (!recBy.has(String(row.e._id))) add('missing_record', row.e, 'An eligible employee has no payroll record', { related: empRef(row.e) });
  for (const rec of recs) {
    const k = String(rec.employeeId), row = byEmp.get(k), e = row?.e || { _id: rec.employeeId, employeeId: rec.employee?.code, firstName: rec.employee?.name || '', lastName: '' };
    if (!row || !row.eligible) add('unexpected_record', e, `A payroll record exists for an employee who is not eligible: ${row?.reasons?.[0] || 'not found among the organization\'s employees'}`, { impact: rec.netPay, related: { type: 'Payroll record', id: rec._id, label: `${e.employeeId} ${period.payrollMonth}` } });
    if (rec.status === 'failed') add('employee_not_processed', e, 'The payroll for this employee failed and has not been processed', { related: { type: 'Payroll record', id: rec._id, label: `${e.employeeId} ${period.payrollMonth}` } });
    else if (rec.status === 'skipped') add('employee_not_processed', e, 'The payroll for this employee was skipped after its blocking exceptions were waived', { severity: 'warning', related: { type: 'Payroll record', id: rec._id, label: `${e.employeeId} ${period.payrollMonth}` } });
    const dup = dupBy.get(k);
    if (dup) add('duplicate_payroll_record', e, `This employee also has a payroll record in the overlapping ${dup.payrollMonth} payroll`, { impact: rec.netPay, related: { type: 'Payroll period', id: dup._id, label: dup.payrollMonth } });
  }

  const today = ctx.today;
  for (const rec of recs) {
    const k = String(rec.employeeId), row = byEmp.get(k);
    if (!row?.eligible || rec.status === 'failed') continue;
    const e = row.e, recRef = { type: 'Payroll record', id: rec._id, label: `${e.employeeId} ${period.payrollMonth}` };

    // --- salary assignments in effect against the ones the calculation used
    const used = (rec.structure?.assignments || []).map((a) => String(a.id)), now = segmentIds(row);
    if (used.join() !== now.join()) add('assignment_changed', e, `The salary assignments in effect for this period (${now.length}) differ from the ones the calculation used (${used.length}); a salary record changed after the payroll was calculated`, { related: { type: 'Salary assignment', id: now[now.length - 1] || used[used.length - 1], label: e.employeeId } });

    // --- attendance, leave and LOP
    const { start: wStart, end: wEnd } = row.window;
    if (rec.attendance && wStart <= today) {
      const entries = (days.get(k) || []).filter((x) => x.ymd >= wStart && x.ymd <= wEnd);
      const absent = entries.filter((x) => x.status === 'absent').length, half = entries.filter((x) => x.status === 'half_day').length;
      if (absent !== (rec.attendance.absent || 0) || half !== (rec.attendance.halfDay || 0)) add('attendance_changed', e, `Attendance now shows ${absent} absent and ${half} half day(s); the calculation used ${rec.attendance.absent || 0} and ${rec.attendance.halfDay || 0}`, { related: { type: 'Attendance', label: `${e.employeeId} ${wStart} to ${wEnd}` } });
    }
    let unpaid = 0;
    for (const r of leaveBy.get(k) || []) if (r.paid === false) for (const d of r.dates || []) { const dd = ymd(d.date); if (dd >= wStart && dd <= wEnd) unpaid += d.weight ?? (r.halfDay ? 0.5 : 1); }
    if (rec.leave && Math.abs(unpaid - (rec.leave.unpaidLeave || 0)) > 0.001) add('leave_changed', e, `Approved unpaid leave is now ${r2(unpaid)} day(s); the calculation used ${r2(rec.leave.unpaidLeave || 0)}`, { related: { type: 'Leave request', label: (leaveBy.get(k) || []).filter((r) => r.paid === false).map((r) => r.requestNo).join(', ') || e.employeeId } });
    const lop = rec.lop || {};
    if (lop.employedDays != null && lop.days > lop.employedDays + 0.001) add('lop_exceeds_days', e, `LOP of ${lop.days} day(s) is more than the ${lop.employedDays} day(s) the employee was employed`, { impact: lop.amount, related: recRef });
    else if (!lop.override && lop.derivedDays != null && lop.employedDays != null && Math.abs(lop.days - Math.min(lop.derivedDays, lop.employedDays)) > 0.001) add('lop_mismatch', e, `LOP days (${lop.days}) differ from the days derived from attendance and leave (${lop.derivedDays})`, { related: recRef });
    if (lop.override) add('lop_override_applied', e, `LOP days were overridden to ${lop.override.days} (derived ${lop.derivedDays ?? 'n/a'}) by ${lop.override.by}: ${lop.override.reason}`, { impact: lop.days > 0 ? (lop.days - (lop.derivedDays || 0)) * (lop.amount / lop.days) : undefined, related: { type: 'Payroll input', label: 'LOP override' } });

    // --- manual inputs, arrears and recoveries: the records that exist now against the ones the calculation applied
    if (!skipInputs.has(k)) {
      const live = inBy.get(k) || [], applied = new Map((rec.inputs || []).filter((i) => i.id).map((i) => [String(i.id), i]));
      const liveIds = new Set(live.map((i) => String(i._id)));
      const missing = live.filter((i) => !applied.has(String(i._id))), extra = [...applied.entries()].filter(([id, i]) => i.source !== 'system' && !liveIds.has(id)).map(([, i]) => i);
      if (missing.length) add('input_not_applied', e, `${missing.length} payroll input(s) are not reflected in the calculation (${[...new Set(missing.map((i) => i.type))].join(', ')})`, { impact: sum(missing.filter((i) => !i.useComponentAmount).map((i) => i.amount)), related: { type: 'Payroll input', id: missing[0]._id, label: missing[0].type } });
      if (extra.length) add('input_removed', e, `${extra.length} payroll input(s) used by the calculation were removed or changed afterwards (${[...new Set(extra.map((i) => i.type))].join(', ')})`, { impact: sum(extra.map((i) => i.amount)), related: { type: 'Payroll input', id: extra[0].id, label: extra[0].type } });
      const arIds = new Set((rec.arrearLines || []).map((a) => String(a.id))), arLive = arBy.get(k) || [];
      const arMissing = arLive.filter((a) => !arIds.has(String(a._id))), arExtra = (rec.arrearLines || []).filter((a) => !arLive.some((x) => String(x._id) === String(a.id)));
      if (arMissing.length || arExtra.length) add('arrear_mismatch', e, `Arrears differ from the calculation: ${arMissing.length} not applied, ${arExtra.length} no longer recorded`, { impact: sum(arMissing.map((a) => a.amount)) - sum(arExtra.map((a) => a.amount)), related: { type: 'Arrear', id: (arMissing[0] || arLive[0])?._id, label: e.employeeId } });
    }
    const takenNow = r2(sum((rcBy.get(k) || []).flatMap((r) => (r.applied || []).filter((a) => String(a.payrollPeriodId) === String(period._id)).map((a) => a.amount))));
    const takenRec = r2(sum((rec.recoveryLines || []).map((l) => l.amount)));
    if (Math.abs(takenNow - takenRec) > TOL) add('recovery_mismatch', e, `Recoveries scheduled for this payroll (${takenNow}) differ from the recoveries in the calculation (${takenRec})`, { impact: takenNow - takenRec, related: { type: 'Recovery', id: (rcBy.get(k) || [])[0]?._id, label: e.employeeId } });

    // --- statutory records
    const st = statBy.get(k);
    if (!st) add('statutory_missing', e, 'There is no statutory record for this payroll record', { related: recRef });
    else {
      const emp = rec.deductions?.statutory?.total || 0, er = rec.employerContributions?.statutory?.total || 0;
      if (Math.abs((st.employee?.total || 0) - emp) > TOL) add('statutory_mismatch', e, `Employee statutory deductions in the statutory record (${st.employee?.total || 0}) differ from the payroll record (${emp})`, { impact: (st.employee?.total || 0) - emp, key: 'employee', related: { type: 'Statutory record', id: st._id, label: e.employeeId } });
      if (Math.abs((st.employer?.total || 0) - er) > TOL) add('statutory_mismatch', e, `Employer statutory contributions in the statutory record (${st.employer?.total || 0}) differ from the payroll record (${er})`, { impact: (st.employer?.total || 0) - er, key: 'employer', related: { type: 'Statutory record', id: st._id, label: e.employeeId } });
      // --- minimum wage, from the dataset the statutory step already recorded
      const mw = st.minimumWage;
      if (mw?.status === 'Below Minimum Wage') {
        const adjusted = /^Auto-adjusted/.test(mw.action || '');
        add(adjusted ? 'minimum_wage_review' : 'minimum_wage_violation', e, `Below the minimum wage: ${mw.calculatedWage} against ${mw.applicableMinimumWage}${adjusted ? ` (${mw.action})` : ''}`, { impact: mw.difference != null ? Math.abs(mw.difference) : undefined, related: { type: 'Statutory record', id: st._id, label: `${e.employeeId} minimum wage` } });
      } else if (mw?.status === 'Warning') add('minimum_wage_review', e, `Minimum wage warning: ${mw.calculatedWage} against ${mw.applicableMinimumWage}`, { related: { type: 'Statutory record', id: st._id, label: `${e.employeeId} minimum wage` } });
    }

    // --- arithmetic of the record: net pay, deductions and employer cost from the lines it holds
    const D = rec.deductions || {}, EC = rec.employerContributions || {}, reimb = rec.earnings?.reimbursements || 0, lopAmt = lop.amount || 0;
    const ded = r2((D.employee || 0) + (D.statutory?.total || 0) + (D.other || 0) + (D.recoveries || 0));
    if (Math.abs(ded - (rec.totalDeductions || 0)) > TOL) add('deductions_mismatch', e, `Total deductions (${rec.totalDeductions}) differ from their parts (${ded})`, { impact: rec.totalDeductions - ded, related: recRef });
    const net = r2(rec.grossEarnings - lopAmt + reimb + (rec.arrears || 0) + (rec.adjustments || 0) - (rec.totalDeductions || 0) + (rec.roundingAdjustment || 0));
    if (Math.abs(net - rec.netPay) > TOL) add('net_pay_mismatch', e, `Net pay (${rec.netPay}) does not equal gross - LOP + reimbursements + arrears + adjustments - deductions (${net})`, { impact: rec.netPay - net, related: recRef });
    const cost = r2(rec.grossEarnings - lopAmt + reimb + (rec.arrears || 0) + (rec.adjustments || 0) + (rec.totalEmployerContributions || 0) + (EC.otherEmployerCost || 0));
    if (Math.abs(cost - rec.employerCost) > TOL) add('employer_cost_mismatch', e, `Employer cost (${rec.employerCost}) does not equal earnings + employer contributions (${cost})`, { impact: rec.employerCost - cost, related: recRef });
  }
  for (const st of stats) if (!recBy.has(String(st.employeeId))) add('statutory_orphan', { _id: st.employeeId, code: st.employeeCode }, 'A statutory record exists with no payroll record', { related: { type: 'Statutory record', id: st._id, label: st.employeeCode } });

  // --- the payroll as a whole, and against the previous one
  const agg = await aggOf(org, period._id);
  for (const t of totalsProblems(period, agg)) add('totals_mismatch', null, t.message, { impact: t.impact, key: t.key, related: { type: 'Payroll period', id: period._id, label: period.payrollMonth } });
  const cmp = await compareTotals(org, period, cfg);
  for (const m of cmp.metrics.filter((x) => x.significant)) add('unusual_change', null, `${m.label} changed by ${m.pct == null ? 'a new amount' : `${m.pct}%`} (${m.previous} to ${m.current}) against ${cmp.previous.payrollMonth}; review before approving`, { impact: m.unit === 'amount' ? m.change : undefined, key: m.key, related: { type: 'Payroll period', id: cmp.previous.id, label: cmp.previous.payrollMonth } });

  const processed = recs.filter((r) => ['calculated', 'with_exceptions'].includes(r.status)).length;
  const pending = eligible.filter((r) => !recBy.has(String(r.e._id)) || !['calculated', 'with_exceptions'].includes(recBy.get(String(r.e._id)).status)).length;
  return { findings: out, eligible: eligible.length, processed, pending, totals: agg, comparison: { previous: cmp.previous, flagged: cmp.flagged } };
};

// A finding that is found again keeps its record and history; one that is no longer found is cleared, never deleted.
const store = async (org, period, found, runNo, user, now) => {
  const old = await PayrollReconException.find({ organizationId: org, payrollPeriodId: period._id }).lean();
  const byKey = new Map(old.map((x) => [x.key, x]));
  const seen = new Set(), ops = [];
  const h = (action) => ({ at: now, action, byName: user.name });
  for (const f of found) {
    seen.add(f.key);
    const o = byKey.get(f.key), fields = { payrollMonth: period.payrollMonth, employeeCode: f.employeeCode, employeeName: f.employeeName, check: f.check, category: f.category, severity: f.severity, message: f.message, impact: f.impact, related: f.related, lastRunNo: runNo };
    if (!o) { ops.push({ insertOne: { document: { organizationId: org, payrollPeriodId: period._id, employeeId: f.employeeId, key: f.key, type: f.type, ...fields, status: 'open', overridden: false, firstRunNo: runNo, history: [h('Raised')] } } }); continue; }
    let status = o.status, again = null;
    if (o.status === 'cleared') again = 'Raised again';
    else if (o.status === 'resolved') again = 'Raised again: the re-run still finds the problem';
    else if (o.status === 'dismissed' && o.message !== f.message) again = 'Raised again: the finding changed after it was dismissed';
    if (again) status = 'open';
    ops.push({ updateOne: { filter: { _id: o._id, organizationId: org }, update: { $set: { ...fields, status, overridden: false }, ...(again && { $push: { history: h(again) } }) } } }); // an override only covers the run it was made on
  }
  for (const o of old) if (!seen.has(o.key) && o.status !== 'cleared') ops.push({ updateOne: { filter: { _id: o._id, organizationId: org }, update: { $set: { status: 'cleared', overridden: false }, $push: { history: h(o.status === 'resolved' ? 'Confirmed by the re-run: no longer found' : 'Cleared: no longer found by the re-run') } } } });
  if (ops.length) await PayrollReconException.bulkWrite(ops, { ordered: true });
};

const blockers = (org, pid) => PayrollReconException.find({ organizationId: org, payrollPeriodId: pid, status: { $in: ['open', 'investigating'] }, severity: { $in: BLOCKING_SEVERITY }, overridden: { $ne: true } }).select('type check severity').lean();

// The check list for display: each check's state from the findings as they stand now.
const checksOf = async (org, pid, run) => {
  const xs = await PayrollReconException.find({ organizationId: org, payrollPeriodId: pid, status: { $ne: 'cleared' } }).select('check severity status overridden').lean();
  return CHECKS.map((c) => {
    const mine = xs.filter((x) => x.check === c.key), block = mine.filter((x) => BLOCKING_SEVERITY.includes(x.severity) && ['open', 'investigating'].includes(x.status));
    const open = block.filter((x) => !x.overridden).length, over = block.length - open, warn = mine.filter((x) => !BLOCKING_SEVERITY.includes(x.severity) && ['open', 'investigating'].includes(x.status)).length;
    return { ...c, status: !run ? 'not_run' : open ? 'failed' : over ? 'overridden' : warn ? 'warning' : 'passed', blocking: open, overridden: over, warnings: warn, handled: mine.filter((x) => ['resolved', 'dismissed'].includes(x.status)).length };
  });
};

const stateAfter = async (org, pid) => ((await blockers(org, pid)).length ? 'exceptions_review' : 'pending');

// Runs a reconciliation of a calculated payroll. Moves a calculated payroll to Under Review (the existing status) as the reconciliation starts.
const run = async (org, period, user) => {
  const now = new Date();
  const out = await findings(org, period);
  const last = await PayrollReconRun.findOne({ organizationId: org, payrollPeriodId: period._id }).sort({ runNo: -1 }).select('runNo').lean();
  const runNo = (last?.runNo || 0) + 1;
  await store(org, period, out.findings, runNo, user, now);
  const to = await stateAfter(org, period._id), from = period.reconciliation?.status || 'not_started';
  const checks = await checksOf(org, period._id, true);
  await PayrollReconRun.create({ organizationId: org, payrollPeriodId: period._id, payrollMonth: period.payrollMonth, runNo, calcCount: period.calcCount, calculatedAt: period.lastCalculatedAt, eligible: out.eligible, processed: out.processed, pending: out.pending,
    totals: out.totals, checks: checks.map((c) => ({ key: c.key, label: c.label, mandatory: c.mandatory, status: c.status, blocking: c.blocking, warnings: c.warnings })), found: out.findings.length, by: user._id, byName: user.name, at: now });
  const moved = period.status === 'calculated';
  const u = await PayrollPeriod.findOneAndUpdate({ _id: period._id, organizationId: org, status: { $in: ['calculated', 'under_review'] } },
    { $set: { status: 'under_review', 'reconciliation.status': to, 'reconciliation.runNo': runNo, 'reconciliation.calcCount': period.calcCount, 'reconciliation.runAt': now, 'reconciliation.runByName': user.name, 'reconciliation.overridden': false, 'reconciliation.overrideReason': null },
      $push: { 'reconciliation.history': { at: now, byName: user.name, action: runNo === 1 ? 'Reconciliation started' : `Reconciliation re-run (run ${runNo})`, from, to }, ...(moved && { statusHistory: { from: 'calculated', to: 'under_review', at: now, by: user._id, byName: user.name, reason: 'Reconciliation started' } }) } }, { new: true });
  if (!u) throw new HttpError(409, 'This payroll period just changed. Reload and try again');
  return { period: u, runNo, ...out, checks, state: to };
};

// After a calculation or reopening, a reconciliation that had started no longer describes the payroll: it goes back to Pending until it is run again.
const invalidate = async (org, pid, why) => {
  const now = new Date();
  await PayrollPeriod.updateOne({ _id: pid, organizationId: org, 'reconciliation.status': { $in: ['exceptions_review', 'reconciled'] } },
    { $set: { 'reconciliation.status': 'pending', 'reconciliation.overridden': false, 'reconciliation.overrideReason': null }, $push: { 'reconciliation.history': { at: now, byName: 'System', action: `Reconciliation reset: ${why}`, from: 'reconciled', to: 'pending' } } });
};

// ---------------------------------------------------------------------------------------------
// Workflow stage and finalization readiness.
// ---------------------------------------------------------------------------------------------
const STAGES = ['Calculated', 'Reconciliation Pending', 'Exceptions Review', 'Reconciled', 'Approved', 'Finalized'];
const stageOf = (p) => {
  const s = p.status, r = p.reconciliation?.status || 'not_started';
  if (['draft', 'processing', 'failed'].includes(s)) return 'Not calculated';
  if (s === 'cancelled') return 'Cancelled';
  if (['finalized', 'locked'].includes(s)) return 'Finalized';
  if (s === 'approved') return 'Approved';
  return { pending: 'Reconciliation Pending', exceptions_review: 'Exceptions Review', reconciled: 'Reconciled' }[r] || 'Calculated';
};

const readiness = async (org, p) => {
  const rc = p.reconciliation || {};
  const [run, block, overridden, calcErrors, failed, live, agg] = await Promise.all([
    PayrollReconRun.findOne({ organizationId: org, payrollPeriodId: p._id }).sort({ runNo: -1 }).lean(), blockers(org, p._id),
    PayrollReconException.countDocuments({ organizationId: org, payrollPeriodId: p._id, status: { $in: ['open', 'investigating'] }, severity: { $in: BLOCKING_SEVERITY }, overridden: true }),
    PayrollException.countDocuments({ organizationId: org, payrollPeriodId: p._id, severity: 'error', status: { $in: ['open', 'resolved'] } }),
    PayrollRecord.countDocuments({ organizationId: org, payrollPeriodId: p._id, status: 'failed' }), PayrollRecord.countDocuments({ organizationId: org, payrollPeriodId: p._id }), aggOf(org, p._id)]);
  const fresh = !!run && !p.needsRecalc && run.calcCount === p.calcCount && rc.calcCount === p.calcCount;
  const unprocessed = block.filter((x) => ['missing_record', 'employee_not_processed'].includes(x.type)).length, mandatory = block.filter((x) => MANDATORY.includes(x.check)).length;
  const totals = totalsProblems(p, agg);
  const item = (key, label, passed, detail) => ({ key, label, passed: !!passed, detail });
  const items = [
    item('calculations', 'Payroll calculations are complete', !p.needsRecalc && live > 0 && !failed, p.needsRecalc ? 'Inputs or settings changed after the last calculation: recalculate' : !live ? 'There is no payroll calculated' : failed ? `${failed} employee record(s) failed` : `${live} employee record(s) calculated`),
    item('records', 'Required employee records are processed', fresh && !unprocessed, !run ? 'Run the reconciliation' : !fresh ? 'The reconciliation is out of date: run it again' : unprocessed ? `${unprocessed} employee(s) are not processed` : `${run.processed} of ${run.eligible} eligible employee(s) processed`),
    item('validations', 'Mandatory validations have passed', fresh && !mandatory, !run ? 'Run the reconciliation' : !fresh ? 'The reconciliation is out of date: run it again' : mandatory ? `${mandatory} mandatory finding(s) are unresolved` : overridden ? `Passed; ${overridden} finding(s) overridden` : 'All mandatory checks passed'),
    item('reconciliation', 'Reconciliation is complete', rc.status === 'reconciled' && fresh, rc.status === 'reconciled' ? (fresh ? (rc.overridden ? 'Reconciled with an explicit override' : 'Reconciled') : 'The payroll was recalculated after it was reconciled') : `Reconciliation is ${(rc.status || 'not_started').replace(/_/g, ' ')}`),
    item('exceptions', 'Exceptions are resolved or explicitly overridden', !block.length && !calcErrors, calcErrors ? `${calcErrors} payroll exception(s) must be resolved or dismissed` : block.length ? `${block.length} reconciliation exception(s) are unresolved` : overridden ? `${overridden} exception(s) overridden by the Super Admin` : 'No unresolved exceptions'),
    item('totals', 'Payroll totals are consistent', !totals.length, totals.length ? totals[0].message : 'The summary equals the employee records and the totals balance'),
  ];
  return { ready: items.every((i) => i.passed), items, fresh, run: run && { runNo: run.runNo, at: run.at, byName: run.byName, eligible: run.eligible, processed: run.processed, pending: run.pending }, unresolved: block.length, overridden, calculationErrors: calcErrors };
};

// Server-side gate for the existing approve and finalize routes: once a period's reconciliation has been started (or the organization requires it) they cannot be skipped.
const gate = async (org, p, action) => {
  const cfg = await P.getConfig(org);
  if (!cfg.requireReconciliation && (p.reconciliation?.status || 'not_started') === 'not_started') return;
  const r = await readiness(org, p);
  const need = action === 'approve' ? ['calculations', 'reconciliation', 'exceptions'] : r.items.map((i) => i.key);
  const failed = r.items.filter((i) => need.includes(i.key) && !i.passed);
  if (failed.length) throw new HttpError(409, `Reconciliation is not complete. Not satisfied: ${failed.map((i) => i.label).join('; ')}. ${failed[0].detail}`, { reconciliation: failed.map((i) => i.label).join('; ') });
};

module.exports = { CHECKS, MANDATORY, CATEGORY, TYPES, NON_DISMISSIBLE, BLOCKING_SEVERITY, METRICS, STAGES, categoryOfCalc, calcSource, aggregateBy, aggOf, compareTotals, previousOf, run, store, blockers, checksOf, stateAfter, invalidate, stageOf, readiness, gate, totalsProblems, COMPARABLE };
