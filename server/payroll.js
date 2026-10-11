// Payroll service (Phase 1): eligibility, input loading, calculation, proration, loss of pay, exceptions, persistence.
// It contains no salary formula or rate. Component amounts come from the CTC engine (ctc.js) run against the employee's assignments;
// attendance and leave are read through the existing attendance engine and leave requests and are never written here.
// Phase 2 adds the statutory step (statutory.js): PF, ESI, Professional Tax, LWF, TDS and the minimum-wage record, after earnings and loss of pay.
// Later phases (payslips, filing, bank files) add to the record/component lines without changing this structure.
const { Employee, Master, Separation, LeaveRequest, CtcAssignment, CtcComponent, PfConfig, WageRule, PayrollConfig, PayrollPeriod, PayrollRecord, PayrollInput, PayrollException, StatutoryRule, EmployeeTaxDetail, PayrollStatutoryRecord, Organization, STATUTORY_TARGETS, FORMER, ACTIVE_PERIOD } = require('./models');
const C = require('./ctc');
const S = require('./statutory');
const A = require('./attendance');
const { HttpError } = require('./lib');

const r2 = C.r2;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const day = (s) => new Date(s + 'T00:00:00.000Z');
const addDays = A.addDays;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1; // inclusive
const maxD = (a, b) => (a > b ? a : b), minD = (a, b) => (a < b ? a : b);
const BLOCKING = ['no_salary_structure', 'invalid_salary_structure', 'formula_error', 'calculation_error'];

const getConfig = async (orgId) => PayrollConfig.findOneAndUpdate({ organizationId: orgId }, { $setOnInsert: { organizationId: orgId } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();

// Financial year label from the period's start date and the organization's year-start month: "2026-27".
const financialYearOf = (startYmd, startMonth = 4) => {
  const y = +startYmd.slice(0, 4), m = +startYmd.slice(5, 7), from = m >= startMonth ? y : y - 1;
  return startMonth === 1 ? String(from) : `${from}-${String((from + 1) % 100).padStart(2, '0')}`;
};

// ---------------------------------------------------------------------------------------------
// Eligibility: every employee who could be on this payroll, with the reasons for including or excluding them.
// ---------------------------------------------------------------------------------------------
const masterNames = async (orgId) => new Map((await Master.find({ organizationId: orgId }).select('name').lean()).map((m) => [String(m._id), m.name]));

const eligibility = async (orgId, period, cfg) => {
  const start = ymd(period.startDate), end = ymd(period.endDate);
  const [emps, names] = await Promise.all([Employee.find({ organizationId: orgId, dateOfJoining: { $lte: period.endDate } }).sort({ employeeId: 1 }).lean(), masterNames(orgId)]);
  const ids = emps.map((e) => e._id);
  const [seps, asg] = await Promise.all([
    Separation.find({ organizationId: orgId, employee: { $in: ids }, status: { $in: ['approved', 'completed'] } }).select('employee lastWorkingDay').lean(),
    CtcAssignment.find({ organizationId: orgId, employeeId: { $in: ids }, effectiveFrom: { $lte: period.endDate } }).select('employeeId effectiveFrom inputs context').sort({ effectiveFrom: 1 }).lean(),
  ]);
  const exitBy = new Map();
  for (const s of seps) { const k = String(s.employee), d = ymd(s.lastWorkingDay); if (!exitBy.has(k) || d > exitBy.get(k)) exitBy.set(k, d); }
  const asgBy = new Map();
  for (const a of asg) (asgBy.get(String(a.employeeId)) || asgBy.set(String(a.employeeId), []).get(String(a.employeeId))).push(a);
  const types = new Set((cfg.includedEmployeeTypes || []).map(String));

  return emps.map((e) => {
    const k = String(e._id), exit = exitBy.get(k), doj = ymd(e.dateOfJoining);
    const why = [], flags = [];
    let ok = true;
    const no = (m) => { ok = false; why.push(m); };
    if (types.size && !types.has(String(e.employeeTypeId))) no('Employee type is not part of payroll');
    if (e.payrollEligible === false) no('Held out of payroll by the Super Admin');
    if (e.employmentStatus === 'on_hold') no('Employment status is On Hold');
    if (FORMER.includes(e.employmentStatus) && !exit) no(`Has left (${e.employmentStatus}) and no exit date is recorded`);
    if (exit && exit < start) no(`Left on ${exit}, before this period starts`);
    const wStart = maxD(start, doj), wEnd = exit ? minD(end, exit) : end;
    if (ok) {
      why.push(`Status ${e.employmentStatus}`, doj >= start ? `Joined on ${doj}, inside this period` : `Joined on ${doj}, before this period`);
      if (exit) why.push(`Exit on ${exit}${exit <= end ? ', inside this period' : ''}`);
    }
    const list = (asgBy.get(k) || []).filter((a) => ymd(a.effectiveFrom) <= wEnd);
    if (!list.length) { flags.push('No salary structure effective in this period'); if (ok) why.push('No salary structure: will be raised as an exception'); }
    else if (ok) why.push(`Salary structure effective from ${ymd(list[0].effectiveFrom)}${list.length > 1 ? ` (${list.length} structures apply: salary changes in the period)` : ''}`);
    return { e, eligible: ok, reasons: why, flags, exit, window: { start: wStart, end: wEnd }, assignments: list,
      view: { id: e._id, code: e.employeeId, name: `${e.firstName} ${e.lastName}`, department: names.get(String(e.departmentId)) || '', designation: names.get(String(e.designationId)) || '', location: names.get(String(e.locationId)) || '', employmentType: names.get(String(e.employeeTypeId)) || '', status: e.employmentStatus, dateOfJoining: doj, dateOfExit: exit || null } };
  });
};

// ---------------------------------------------------------------------------------------------
// Calculation of one employee
// ---------------------------------------------------------------------------------------------
const workingBetween = (env, a, b) => { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (env.workingDays.includes(new Date(d).getUTCDay())) n++; return n; };

const calcEmployee = (env, row) => {
  const { e, window, assignments, view } = row;
  const { period, cfg, ctx, today } = env;
  const pStart = ymd(period.startDate), pEnd = ymd(period.endDate);
  const exc = [];
  const raise = (code, message, severity = 'error') => exc.push({ code, severity, message });
  const rec = { employeeId: e._id, employee: view, status: 'calculated', components: [], inputs: [], earnings: {}, deductions: {}, employerContributions: {}, grossEarnings: 0, totalDeductions: 0, totalEmployerContributions: 0, netPay: 0, employerCost: 0, arrears: 0, recoveries: 0, adjustments: 0, lop: { days: 0, amount: 0, sources: {}, details: [] } };
  const fail = () => { rec.status = 'failed'; return { rec, exc }; };
  const { start: wStart, end: wEnd } = window;

  // employee information
  if (!e.dateOfJoining) raise('missing_employee_info', 'Date of joining is missing');
  for (const [f, label] of [[view.department, 'Department'], [view.designation, 'Designation'], [view.location, 'Location']]) if (!f) raise('missing_employee_info', `${label} is missing`, 'warning');
  if (cfg.requireBankInfo || e.bank?.accountHint || e.bank?.ifsc) if (!e.bank?.accountHint || !e.bank?.ifsc) raise('missing_bank_info', 'Bank account information is missing', cfg.requireBankInfo ? 'error' : 'warning');

  // inputs
  const mine = (env.inputs.get(String(e._id)) || []);
  const money = { bonus: 0, incentive: 0, variable_pay: 0, reimbursement: 0, other_earning: 0, other_deduction: 0, arrears: 0, recovery: 0, manual_adjustment: 0 };
  let lopAdj = 0;
  const statAdj = [];
  for (const i of mine) {
    const signed = i.type === 'manual_adjustment' || i.type === 'lop_adjustment' || i.type === 'statutory_adjustment';
    if (i.type === 'statutory_adjustment' && !STATUTORY_TARGETS.includes(i.target)) { raise('invalid_input', 'Statutory adjustment ignored: no statutory item chosen'); continue; }
    if (!Number.isFinite(i.amount) || (!signed && i.amount <= 0) || (signed && i.amount === 0) || (signed && !i.reason)) { raise('invalid_input', `Invalid ${i.type.replace(/_/g, ' ')} input ignored`); continue; }
    if (i.type === 'lop_adjustment') lopAdj += i.amount; else if (i.type === 'statutory_adjustment') statAdj.push({ target: i.target, amount: i.amount, reason: i.reason, by: i.createdByName, at: i.createdAt }); else money[i.type] += i.amount;
    rec.inputs.push({ id: i._id, type: i.type, target: i.target, amount: i.amount, reason: i.reason, description: i.description, by: i.createdByName, at: i.createdAt });
  }

  // salary segments: one per assignment that applies inside the employee's window
  const asg = assignments;
  if (!asg.length) { raise('no_salary_structure', 'No salary structure is assigned (or effective) for this period'); return fail(); }
  const segs = [];
  asg.forEach((a, i) => {
    const from = maxD(ymd(a.effectiveFrom), wStart);
    const to = minD(i + 1 < asg.length ? addDays(ymd(asg[i + 1].effectiveFrom), -1) : wEnd, wEnd);
    if (from <= to) segs.push({ a, from, to });
  });
  if (!segs.length) { raise('no_salary_structure', 'No salary structure is effective during the days this employee worked'); return fail(); }
  if (segs[0].from > wStart) raise('invalid_salary_structure', `Salary structure starts on ${segs[0].from}; ${daysBetween(wStart, addDays(segs[0].from, -1))} earlier day(s) have no salary`, 'warning');

  // proration: how the month is divided is the organization's choice (PayrollConfig)
  const method = cfg.prorationMethod || 'calendar_days';
  const unit = (a, b) => (method === 'working_days' ? workingBetween(env, a, b) : daysBetween(a, b));
  const D = (method === 'fixed_days' ? cfg.fixedDays : method === 'working_days' ? workingBetween(env, pStart, pEnd) : daysBetween(pStart, pEnd)) || daysBetween(pStart, pEnd);
  const units = segs.map((s) => unit(s.from, s.to)), whole = wStart === pStart && wEnd === pEnd;
  const total = units.reduce((x, y) => x + y, 0) || 1;
  let factors = whole ? units.map((u) => u / total) : units.map((u) => u / D); // someone employed for the whole period is paid the whole month, whatever the divisor
  const sum = factors.reduce((x, y) => x + y, 0);
  if (sum > 1) factors = factors.map((f) => f / sum);
  const employedUnits = Math.min(factors.reduce((x, y) => x + y, 0) * D, D);

  // attendance and leave (read only)
  const entries = (env.days.get(String(e._id)) || []).filter((x) => x.ymd >= wStart && x.ymd <= wEnd);
  const att = { workingDays: 0, present: 0, absent: 0, halfDay: 0, weeklyOff: 0, holiday: 0, leave: 0, wfh: 0, onDuty: 0, missedPunch: 0 };
  const key = { present: 'present', absent: 'absent', half_day: 'halfDay', weekly_off: 'weeklyOff', holiday: 'holiday', leave: 'leave', wfh: 'wfh', on_duty: 'onDuty', missed_punch: 'missedPunch' };
  const lopBy = new Map(); // date -> { days, source }
  const putLop = (d, days, source) => { if (days > (lopBy.get(d)?.days || 0)) lopBy.set(d, { days, source }); };
  for (const x of entries) {
    att[key[x.status]]++;
    if (x.status === 'absent' && !x.pending) putLop(x.ymd, 1, 'Attendance: absent');
    else if (x.status === 'half_day') putLop(x.ymd, 0.5, 'Attendance: half day');
  }
  att.workingDays = entries.length - att.weeklyOff - att.holiday;
  const reqs = env.leaves.get(String(e._id)) || [];
  const lv = { paidLeave: 0, unpaidLeave: 0, leaveAdjustments: lopAdj, requests: [] };
  const leaveDates = new Set();
  for (const r of reqs) {
    let days = 0;
    for (const d of r.dates || []) {
      const dd = ymd(d.date);
      if (dd < wStart || dd > wEnd) continue;
      const w = d.weight ?? (r.halfDay ? 0.5 : 1);
      days += w; leaveDates.add(dd);
      if (r.paid === false) putLop(dd, w, 'Leave: unpaid');
    }
    if (days) { lv[r.paid === false ? 'unpaidLeave' : 'paidLeave'] += days; lv.requests.push({ requestNo: r.requestNo, code: r.leaveCode, paid: r.paid !== false, days }); }
  }
  if (wStart <= today) {
    if (!entries.some((x) => x.att) && !att.leave) raise('missing_attendance', 'No attendance records exist for this period; every working day would count as loss of pay');
    if (att.missedPunch) raise('missing_punch', `${att.missedPunch} day(s) have a missing punch`, 'warning');
    const unmatched = entries.filter((x) => x.status === 'leave' && !leaveDates.has(x.ymd)).length;
    if (unmatched) raise('missing_leave_info', `${unmatched} day(s) show leave in attendance with no approved leave request`, 'warning');
  }
  const details = [...lopBy].sort().map(([date, v]) => ({ date, days: v.days, source: v.source }));
  const srcSum = (s) => r2(details.filter((d) => d.source === s).reduce((t, d) => t + d.days, 0));
  const sources = { attendanceAbsent: srcSum('Attendance: absent'), attendanceHalfDay: srcSum('Attendance: half day'), unpaidLeave: srcSum('Leave: unpaid'), payrollAdjustment: r2(lopAdj) };
  const lopDays = Math.max(0, Math.min(r2(details.reduce((t, d) => t + d.days, 0) + lopAdj), employedUnits));
  const lopRatio = employedUnits > 0 ? Math.min(1, lopDays / employedUnits) : 0;
  rec.attendance = att; rec.leave = lv;
  rec.proration = { method, divisor: D, fixedDays: cfg.fixedDays, employedDays: r2(employedUnits), window: { from: wStart, to: wEnd }, segments: segs.map((s, i) => ({ from: s.from, to: s.to, factor: r2(factors[i] * 1e4) / 1e4 })) };
  rec.lop = { days: lopDays, amount: 0, sources, details: details.slice(0, 62), calculation: `Loss of pay = earnings for the days employed x ${lopDays} LOP day(s) / ${r2(employedUnits)} employed day(s) (divisor ${D}, ${method.replace('_', ' ')})` };

  // components: the CTC engine runs for each segment's assignment as of the segment start
  const lines = new Map();
  let minWage, lastMw;
  for (let i = 0; i < segs.length; i++) {
    const { a, from, to } = segs[i];
    let res;
    try {
      res = C.calculate({ components: env.components, pfConfigs: env.pfConfigs, wageRules: env.wageRules, ctx: { asOf: day(from), inputs: a.inputs || {}, ...(a.context || {}), state: a.context?.state || e.currentState || '' } });
    } catch (x) { if (x instanceof HttpError) { raise('formula_error', `Salary structure from ${ymd(a.effectiveFrom)}: ${x.message}`); return fail(); } throw x; }
    if (!res.components.some((l) => l.type === 'earning' && l.amount > 0)) { raise('invalid_salary_structure', `Salary structure from ${ymd(a.effectiveFrom)} has no earnings`); return fail(); }
    const mw = res.minimumWage; lastMw = mw;
    if (mw?.status && ['Below Minimum Wage', 'Warning'].includes(mw.status)) minWage = { mw, from };
    for (const l of res.components) {
      const full = l.frequency === 'monthly' ? l.monthly : 0; // other frequencies are paid through payroll inputs, not every month
      const scaleLop = l.calculationType === 'statutory';
      const f = factors[i], paid = full * f;
      const t = lines.get(l.code) || { code: l.code, name: l.name, type: l.type, category: l.category || '', calculationType: l.calculationType, statutory: l.statutory, frequency: l.frequency, fullMonthly: 0, amount: 0, payable: 0, notes: [], sources: [] };
      t.fullMonthly = full; t.amount += paid; t.payable += scaleLop ? paid * (1 - lopRatio) : paid;
      t.sources.push(`Structure from ${ymd(a.effectiveFrom)}${full ? ` x ${from} to ${to} (${r2(f * 100)}% of the month)` : ''}`);
      if (!full && l.type !== 'informational') t.notes.push(`${l.frequency} component: not paid monthly; add a payroll input to pay it`);
      if (l.notes?.length) t.notes.push(...l.notes);
      lines.set(l.code, t);
    }
  }
  if (minWage) {
    const { mw } = minWage, blocked = !!mw.blocked, auto = mw.status === 'Below Minimum Wage' && mw.adjustment;
    raise('minimum_wage', auto ? `Below the minimum wage (${mw.calculatedWage} vs ${mw.applicableMinimumWage}); the structure was auto-adjusted by the rule` : `Minimum wage ${mw.status === 'Warning' ? 'warning' : 'violation'}: ${mw.calculatedWage} against ${mw.applicableMinimumWage}`, blocked ? 'error' : 'warning');
  }

  for (const t of lines.values()) {
    t.amount = r2(t.amount); t.payable = r2(t.payable);
    t.source = t.sources.join('; ');
    rec.components.push({ ...t, sources: undefined, source: t.source });
  }
  const tot = { fixed: 0, variable: 0, bonus: 0, incentive: 0, reimb: 0, ded: 0, emp: 0, other: 0 };
  const lopAmount = r2(rec.components.filter((c) => c.type === 'earning').reduce((s, c) => s + c.amount, 0) * lopRatio);
  rec.lop.amount = lopAmount;

  // Statutory step: runs on the earnings and loss of pay above. PF, ESI, Professional Tax and LWF first, then TDS on the taxable income.
  const last = asg[asg.length - 1];
  const sctx = { asOf: day(pStart), state: last.context?.state || e.currentState || '', employeeCategory: last.context?.employeeCategory || '' };
  let sx;
  try {
    sx = S.calcEmployee({ env, e, rec, lopRatio, money, adjustments: statAdj, mw: lastMw, period, exit: row.exit, ctx: sctx, taxDetail: env.taxDetails.get(String(e._id)), prior: env.priorStat.get(String(e._id)) || [] });
  } catch (x) { raise('calculation_error', `Statutory calculation failed: ${x.message}`); return fail(); }
  exc.push(...sx.exc);
  const st = sx.st;
  // a PF line in the salary structure is replaced by the statutory PF calculation (shown separately); it is never counted twice
  for (const t of rec.components) if (t.calculationType === 'statutory' && t.statutory?.kind === 'pf' && (st.pf.applicable || st.pf.exempt)) { t.replacedByStatutory = true; t.notes = [...(t.notes || []), 'Replaced by the statutory PF calculation (see Statutory)']; }
  for (const t of rec.components) {
    if (t.replacedByStatutory) continue;
    const v = t.payable;
    if (t.type === 'earning') tot[['variable', 'bonus', 'incentive'].includes(t.category) ? t.category : 'fixed'] += v;
    else if (t.type === 'reimbursement') tot.reimb += v;
    else if (t.type === 'deduction') tot.ded += v;
    else if (t.type === 'employer_contribution') tot.emp += v;
    else if (t.type === 'benefit' || t.type === 'employer_cost') tot.other += v;
  }
  const structureEarnings = tot.fixed + tot.variable + tot.bonus + tot.incentive;
  const inFor = (t, label) => ({ amount: r2(money[t]), source: money[t] ? `Payroll input: ${label}` : '' });
  rec.earnings = { fixed: r2(tot.fixed), variable: r2(tot.variable + money.variable_pay), bonus: r2(tot.bonus + money.bonus), incentive: r2(tot.incentive + money.incentive), otherEarnings: r2(money.other_earning), reimbursements: r2(tot.reimb + money.reimbursement),
    inputs: { variablePay: inFor('variable_pay', 'variable pay'), bonus: inFor('bonus', 'bonus'), incentive: inFor('incentive', 'incentive'), reimbursement: inFor('reimbursement', 'reimbursement'), otherEarning: inFor('other_earning', 'other earnings') } };
  rec.deductions = { employee: r2(tot.ded), other: r2(money.other_deduction), recoveries: r2(money.recovery), statutory: st.employee };
  rec.employerContributions = { statutoryAndOther: r2(tot.emp), otherEmployerCost: r2(tot.other), statutory: st.employer };
  rec.arrears = r2(money.arrears); rec.recoveries = r2(money.recovery); rec.adjustments = r2(money.manual_adjustment);
  rec.grossEarnings = r2(rec.earnings.fixed + rec.earnings.variable + rec.earnings.bonus + rec.earnings.incentive + rec.earnings.otherEarnings);
  rec.totalDeductions = r2(rec.deductions.employee + st.employee.total + rec.deductions.other + rec.deductions.recoveries);
  rec.totalEmployerContributions = r2(rec.employerContributions.statutoryAndOther + st.employer.total);
  rec.netPay = r2(rec.grossEarnings - lopAmount + rec.earnings.reimbursements + rec.arrears + rec.adjustments - rec.totalDeductions);
  rec.employerCost = r2(rec.grossEarnings - lopAmount + rec.earnings.reimbursements + rec.arrears + rec.adjustments + rec.totalEmployerContributions + rec.employerContributions.otherEmployerCost);
  rec.structure = { assignments: segs.map((s) => ({ id: s.a._id, effectiveFrom: ymd(s.a.effectiveFrom), from: s.from, to: s.to })), structureEarnings: r2(structureEarnings) };
  st.wages.gross = rec.grossEarnings; st.wages.earnedGross = r2(rec.grossEarnings - lopAmount);
  rec.statutoryWage = st.wages.statutoryWage; rec.taxableIncome = st.wages.taxable; rec.statutory = st.summary;
  if (rec.netPay < 0) raise('negative_net_pay', `Net pay is negative (${rec.netPay})`);
  if (exc.length) rec.status = 'with_exceptions';
  return { rec, exc, stat: st };
};

// ---------------------------------------------------------------------------------------------
// Processing a period: (re)calculates every eligible employee and replaces the previous result.
// ---------------------------------------------------------------------------------------------
const processPeriod = async (orgId, period, user, { reason, recalculation }) => {
  const [cfg, ctx] = await Promise.all([getConfig(orgId), A.loadCtx(orgId)]);
  const list = await eligibility(orgId, period, cfg);
  const eligible = list.filter((r) => r.eligible);
  const start = ymd(period.startDate), end = ymd(period.endDate), ids = eligible.map((r) => r.e._id);
  const [components, pfConfigs, wageRules, inputs, leaveReqs, prior, otherPeriods, rules, taxDetails, priorStatRows, org] = await Promise.all([
    CtcComponent.find({ organizationId: orgId }).lean(), PfConfig.find({ organizationId: orgId }).lean(), WageRule.find({ organizationId: orgId, status: 'active' }).lean(),
    PayrollInput.find({ organizationId: orgId, payrollPeriodId: period._id, voided: { $ne: true } }).lean(),
    LeaveRequest.find({ organizationId: orgId, employee: { $in: ids }, status: 'approved', fromDate: { $lte: period.endDate }, toDate: { $gte: period.startDate } }).select('employee requestNo leaveCode paid dates halfDay').lean(),
    PayrollRecord.find({ organizationId: orgId, payrollPeriodId: period._id }).select('employeeId calcVersion').lean(),
    PayrollPeriod.find({ organizationId: orgId, payrollMonth: period.payrollMonth, _id: { $ne: period._id }, status: { $in: ACTIVE_PERIOD } }).select('_id').lean(),
    StatutoryRule.find({ organizationId: orgId, status: 'active' }).lean(),
    EmployeeTaxDetail.find({ organizationId: orgId, financialYear: period.financialYear, employeeId: { $in: ids } }).lean(),
    PayrollStatutoryRecord.find({ organizationId: orgId, financialYear: period.financialYear, employeeId: { $in: ids }, payrollPeriodId: { $ne: period._id }, payrollMonth: { $lt: period.payrollMonth } }).select('employeeId payrollMonth wages.taxable employee.tds').lean(),
    Organization.findById(orgId).select('financialYearStartMonth').lean(),
  ]);
  const dup = new Set((otherPeriods.length ? await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: { $in: otherPeriods.map((p) => p._id) }, employeeId: { $in: ids } }).select('employeeId').lean() : []).map((r) => String(r.employeeId)));
  const group = (arr, f) => arr.reduce((m, x) => (m.get(String(f(x))) || m.set(String(f(x)), []).get(String(f(x)))).push(x) && m, new Map());
  const days = new Map();
  for (let i = 0; i < eligible.length; i += 100) {
    const chunk = eligible.slice(i, i + 100).map((r) => r.e);
    for (const x of await A.daysFor(ctx, chunk, start, end)) (days.get(String(x.emp._id)) || days.set(String(x.emp._id), []).get(String(x.emp._id))).push(x);
  }
  const priorStat = new Map();
  for (const p of priorStatRows) (priorStat.get(String(p.employeeId)) || priorStat.set(String(p.employeeId), []).get(String(p.employeeId))).push({ month: p.payrollMonth, taxable: p.wages?.taxable || 0, tds: p.employee?.tds || 0 });
  const env = { period, cfg, ctx, today: ctx.today, components, pfConfigs, wageRules, rules, taxDetails: new Map(taxDetails.map((t) => [String(t.employeeId), t])), priorStat, fyStartMonth: org?.financialYearStartMonth || 4, inputs: group(inputs, (x) => x.employeeId), leaves: group(leaveReqs, (x) => x.employee), days, workingDays: ctx.rules.workingDays || ctx.org.defaultWorkingDays || [1, 2, 3, 4, 5] };

  const now = new Date(), version = new Map(prior.map((p) => [String(p.employeeId), p.calcVersion || 1]));
  const results = eligible.map((r) => {
    const out = calcEmployee(env, { ...r });
    if (dup.has(String(r.e._id))) out.exc.push({ code: 'duplicate_record', severity: 'error', message: 'This employee already has a payroll record for the same month in another payroll period' });
    if (out.exc.length && out.rec.status === 'calculated') out.rec.status = 'with_exceptions';
    return out;
  });
  // inputs entered for people who are not on this payroll
  const onPayroll = new Set(ids.map(String));
  const stray = [...new Set(inputs.map((i) => String(i.employeeId)).filter((x) => !onPayroll.has(x)))];
  const strayEmps = stray.length ? await Employee.find({ organizationId: orgId, _id: { $in: stray } }).select('employeeId firstName lastName').lean() : [];

  const ops = results.map(({ rec }) => {
    const v = (version.get(String(rec.employeeId)) || 0) + 1;
    const doc = { ...rec, payrollPeriodId: period._id, organizationId: orgId, finalized: false, finalizedAt: null, calcVersion: v, calculatedAt: now, calculatedBy: user._id, calculatedByName: user.name,
      searchText: `${rec.employee.code} ${rec.employee.name} ${rec.employee.department}`.toLowerCase() };
    return { updateOne: { filter: { organizationId: orgId, payrollPeriodId: period._id, employeeId: rec.employeeId, finalized: { $ne: true } }, update: { $set: doc, $push: { calcHistory: { $each: [{ version: v, at: now, byName: user.name, reason: reason || (v > 1 ? 'Recalculated' : 'Calculated'), grossEarnings: rec.grossEarnings, netPay: rec.netPay }], $slice: -25 } } }, upsert: true } };
  });
  if (ops.length) await PayrollRecord.bulkWrite(ops, { ordered: false });
  await PayrollRecord.deleteMany({ organizationId: orgId, payrollPeriodId: period._id, employeeId: { $nin: ids } }); // no longer on payroll

  // statutory detail: one record per employee per period, rebuilt on every calculation; its rule versions are frozen with it
  const sops = results.filter((r) => r.stat).map(({ rec, stat }) => ({ updateOne: { filter: { organizationId: orgId, payrollPeriodId: period._id, employeeId: rec.employeeId, finalized: { $ne: true } },
    update: { $set: { employeeCode: rec.employee.code, payrollMonth: period.payrollMonth, financialYear: period.financialYear, state: stat.state, wages: stat.wages, pf: stat.pf, esi: stat.esi, pt: stat.pt, lwf: stat.lwf, tds: stat.tds, minimumWage: stat.minimumWage,
      adjustments: stat.adjustments, employee: stat.employee, employer: stat.employer, rules: stat.rules, order: stat.order, calcVersion: (version.get(String(rec.employeeId)) || 0) + 1, calculatedAt: now } }, upsert: true } }));
  if (sops.length) await PayrollStatutoryRecord.bulkWrite(sops, { ordered: false });
  await PayrollStatutoryRecord.deleteMany({ organizationId: orgId, payrollPeriodId: period._id, finalized: { $ne: true }, employeeId: { $nin: results.filter((r) => r.stat).map((r) => r.rec.employeeId) } });

  // exceptions are rebuilt; a waiver survives only if the same problem comes back for the same employee
  const old = await PayrollException.find({ organizationId: orgId, payrollPeriodId: period._id, status: 'waived' }).lean();
  const waived = new Map(old.map((x) => [`${x.employeeId}|${x.code}`, x]));
  await PayrollException.deleteMany({ organizationId: orgId, payrollPeriodId: period._id });
  const docs = [];
  const push = (e, x) => {
    const w = waived.get(`${e._id}|${x.code}`);
    docs.push({ organizationId: orgId, payrollPeriodId: period._id, employeeId: e._id, employeeCode: e.employeeId, employeeName: `${e.firstName} ${e.lastName}`, ...x, ...(w && { status: 'waived', handledBy: w.handledBy, handledByName: w.handledByName, handledAt: w.handledAt, note: w.note }) });
  };
  results.forEach(({ exc }, i) => exc.forEach((x) => push(eligible[i].e, x)));
  for (const e of strayEmps) push(e, { code: 'invalid_input', severity: 'warning', message: 'A payroll input exists for an employee who is not on this payroll' });
  if (docs.length) await PayrollException.insertMany(docs);
  await syncStatuses(orgId, period._id);
  const summary = { ...(await summaryOf(orgId, period._id)), eligible: eligible.length, excluded: list.length - eligible.length };
  return { summary, config: { prorationMethod: cfg.prorationMethod, fixedDays: cfg.fixedDays, requireBankInfo: cfg.requireBankInfo }, calculatedAt: now, eligible: eligible.length };
};

// Record status follows its exceptions: a failed record whose blocking problems are all waived is skipped; one with no open problems is clean.
const syncStatuses = async (orgId, periodId) => {
  const open = await PayrollException.find({ organizationId: orgId, payrollPeriodId: periodId, employeeId: { $ne: null } }).select('employeeId code status').lean();
  const by = new Map();
  for (const x of open) (by.get(String(x.employeeId)) || by.set(String(x.employeeId), []).get(String(x.employeeId))).push(x);
  const recs = await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: periodId, finalized: { $ne: true } }).select('employeeId status').lean();
  const ops = [];
  for (const r of recs) {
    const xs = by.get(String(r.employeeId)) || [], blocking = xs.filter((x) => BLOCKING.includes(x.code));
    const next = blocking.length ? (blocking.some((x) => x.status === 'open') ? 'failed' : 'skipped') : xs.some((x) => x.status === 'open') ? 'with_exceptions' : 'calculated';
    if (next !== r.status) ops.push({ updateOne: { filter: { _id: r._id }, update: { $set: { status: next } } } });
  }
  if (ops.length) await PayrollRecord.bulkWrite(ops);
};

// Totals for a period, from the records and exceptions as they stand now.
const summaryOf = async (orgId, periodId) => {
  const [rows, errs, warns] = await Promise.all([
    PayrollRecord.aggregate([{ $match: { payrollPeriodId: periodId } }, { $group: { _id: null, records: { $sum: 1 }, processed: { $sum: { $cond: [{ $in: ['$status', ['calculated', 'with_exceptions']] }, 1, 0] } }, grossEarnings: { $sum: '$grossEarnings' }, deductions: { $sum: '$totalDeductions' }, employerContributions: { $sum: '$totalEmployerContributions' }, netPay: { $sum: '$netPay' }, employerCost: { $sum: '$employerCost' }, lopAmount: { $sum: '$lop.amount' }, pf: { $sum: '$statutory.pf' }, esi: { $sum: '$statutory.esi' }, pt: { $sum: '$statutory.pt' }, tds: { $sum: '$statutory.tds' }, lwf: { $sum: '$statutory.lwf' }, employerPf: { $sum: '$statutory.employerPf' }, employerEsi: { $sum: '$statutory.esiEmployer' }, statutoryWage: { $sum: '$statutoryWage' }, taxableIncome: { $sum: '$taxableIncome' } }, }]),
    PayrollException.distinct('employeeId', { organizationId: orgId, payrollPeriodId: periodId, severity: 'error', status: 'open' }),
    PayrollException.countDocuments({ organizationId: orgId, payrollPeriodId: periodId, severity: 'warning', status: 'open' }),
  ]);
  const t = rows[0] || {};
  const R = (k) => r2(t[k] || 0);
  const STAT = ['missing_pan', 'invalid_tax_config', 'missing_tax_regime', 'missing_statutory_info', 'missing_pf_info', 'missing_esi_info', 'invalid_statutory_rule', 'missing_statutory_rule', 'tax_calculation_error', 'invalid_contribution', 'minimum_wage'];
  const statExc = await PayrollException.countDocuments({ organizationId: orgId, payrollPeriodId: periodId, status: 'open', code: { $in: STAT } });
  return { statutoryExceptions: statExc, statutory: { pf: R('pf'), esi: R('esi'), pt: R('pt'), tds: R('tds'), lwf: R('lwf'), employerPf: R('employerPf'), employerEsi: R('employerEsi'), statutoryWage: R('statutoryWage'), taxableIncome: R('taxableIncome') }, records: t.records || 0, processed: t.processed || 0, employeesWithErrors: errs.filter(Boolean).length, openWarnings: warns, grossEarnings: R('grossEarnings'), deductions: R('deductions'), employerContributions: R('employerContributions'), netPay: R('netPay'), employerCost: R('employerCost'), lopAmount: R('lopAmount') };
};

module.exports = { getConfig, financialYearOf, eligibility, processPeriod, summaryOf, syncStatuses, calcEmployee, ymd, day, r2, BLOCKING };
