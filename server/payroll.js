// Payroll service (Phase 1): eligibility, input loading, calculation, proration, loss of pay, exceptions, persistence.
// It contains no salary formula or rate. Component amounts come from the CTC engine (ctc.js) run against the employee's assignments;
// attendance and leave are read through the existing attendance engine and leave requests and are never written here.
// Phase 2 adds the statutory step (statutory.js): PF, ESI, Professional Tax, LWF, TDS and the minimum-wage record, after earnings and loss of pay.
// Phase 3 adds payroll operations on the same calculation: system-generated inputs (attendance, leave, LOP, joining, exit, salary revision),
// LOP overrides, inputs paid against a CTC component, arrears, recoveries, joiner / leaver / mid-period revision detail, exception history,
// a full calculation history, and the month-on-month comparison. Nothing here adds a salary or statutory formula: arrears are worked out by
// running this same calculation for the earlier period.
// Later phases (payslips, filing, bank files) add to the record/component lines without changing this structure.
const { Employee, Master, Separation, LeaveRequest, CtcAssignment, CtcComponent, PfConfig, WageRule, PayrollConfig, PayrollPeriod, PayrollRecord, PayrollInput, PayrollException, StatutoryRule, EmployeeTaxDetail, PayrollStatutoryRecord, Organization,
  PayrollArrear, PayrollRecovery, PayrollCalculationHistory, STATUTORY_TARGETS, FORMER, ACTIVE_PERIOD, CLOSED_PERIOD } = require('./models');
const C = require('./ctc');
const S = require('./statutory');
const PC = require('./payrollConfig');
const A = require('./attendance');
const { HttpError } = require('./lib');

const r2 = C.r2;
const r4 = (n) => Math.round(n * 1e4) / 1e4;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const day = (s) => new Date(s + 'T00:00:00.000Z');
const addDays = A.addDays;
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1; // inclusive
const maxD = (a, b) => (a > b ? a : b), minD = (a, b) => (a < b ? a : b);
const sum = (xs) => xs.reduce((t, x) => t + (x || 0), 0);
const label = (t) => String(t).replace(/_/g, ' ');
const BLOCKING = ['no_salary_structure', 'invalid_salary_structure', 'formula_error', 'calculation_error', 'invalid_result'];
const LINKABLE = ['bonus', 'incentive', 'variable_pay', 'other_earning', 'arrears']; // input types that may be paid against a CTC component
const BUCKET = { bonus: 'bonus', incentive: 'incentive', variable_pay: 'variable', other_earning: 'other' };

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

const eligibility = async (orgId, period, cfg, only) => {
  const start = ymd(period.startDate), end = ymd(period.endDate);
  const [emps, names] = await Promise.all([Employee.find({ organizationId: orgId, dateOfJoining: { $lte: period.endDate }, ...(only && { _id: { $in: only } }) }).sort({ employeeId: 1 }).lean(), masterNames(orgId)]);
  const ids = emps.map((e) => e._id);
  const [seps, asg] = await Promise.all([
    Separation.find({ organizationId: orgId, employee: { $in: ids }, status: { $in: ['approved', 'completed'] } }).select('employee lastWorkingDay').lean(),
    CtcAssignment.find({ organizationId: orgId, employeeId: { $in: ids }, effectiveFrom: { $lte: period.endDate } }).select('employeeId effectiveFrom inputs context createdAt').sort({ effectiveFrom: 1 }).lean(),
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
    const all = asgBy.get(k) || [];
    const list = all.filter((a) => ymd(a.effectiveFrom) <= wEnd);
    if (!list.length) { flags.push('No salary structure effective in this period'); if (ok) why.push('No salary structure: will be raised as an exception'); }
    else if (ok) why.push(`Salary structure effective from ${ymd(list[0].effectiveFrom)}${list.length > 1 ? ` (${list.length} structures apply: salary changes in the period)` : ''}`);
    return { e, eligible: ok, reasons: why, flags, exit, window: { start: wStart, end: wEnd }, assignments: list, allAssignments: all,
      view: { id: e._id, code: e.employeeId, name: `${e.firstName} ${e.lastName}`, department: names.get(String(e.departmentId)) || '', designation: names.get(String(e.designationId)) || '', location: names.get(String(e.locationId)) || '', employmentType: names.get(String(e.employeeTypeId)) || '', status: e.employmentStatus, dateOfJoining: doj, dateOfExit: exit || null } };
  });
};

// ---------------------------------------------------------------------------------------------
// Recoveries: what one recovery takes from this period. One-time and recurring recoveries start in their start month and catch up if a month
// was missed; a recurring one stops at its end month or when the total is recovered. A leaver's last payroll may take the whole open balance.
// ---------------------------------------------------------------------------------------------
const recoveryDue = (r, period, wholeBalance) => {
  const m = period.payrollMonth;
  if (r.status !== 'active' || m < r.startMonth) return null;
  const elsewhere = sum((r.applied || []).filter((a) => String(a.payrollPeriodId) !== String(period._id)).map((a) => a.amount));
  const total = r.mode === 'one_time' ? (r.totalAmount ?? r.installmentAmount) : r.totalAmount;
  const remaining = total != null ? r2(total - elsewhere) : null;
  if (remaining != null && remaining <= 0) return null;
  if (r.endMonth && m > r.endMonth && !(wholeBalance && remaining > 0)) return null;
  if (wholeBalance && remaining != null) return { amount: remaining, remaining, fullBalance: remaining > r.installmentAmount };
  return { amount: remaining != null ? Math.min(r.installmentAmount, remaining) : r.installmentAmount, remaining, fullBalance: false };
};
const recoveryBalance = (r) => {
  const total = r.mode === 'one_time' ? (r.totalAmount ?? r.installmentAmount) : r.totalAmount;
  const recovered = r2(sum((r.applied || []).filter((a) => a.finalized).map((a) => a.amount)));
  const scheduled = r2(sum((r.applied || []).filter((a) => !a.finalized).map((a) => a.amount)));
  return { total: total ?? null, recovered, inOpenPayroll: scheduled, remaining: total != null ? r2(total - recovered) : null };
};

// ---------------------------------------------------------------------------------------------
// Calculation of one employee
// ---------------------------------------------------------------------------------------------
const workingBetween = (env, a, b) => { let n = 0; for (let d = a; d <= b; d = addDays(d, 1)) if (env.workingDays.includes(new Date(d).getUTCDay())) n++; return n; };
const earningsOf = (res) => res.components.filter((l) => l.type === 'earning' && l.frequency === 'monthly').map((l) => ({ code: l.code, name: l.name, monthly: l.monthly }));

const calcEmployee = (env, row) => {
  const { e, window, assignments, view } = row;
  const { period, cfg, today } = env;
  const pStart = ymd(period.startDate), pEnd = ymd(period.endDate);
  const exc = [];
  const raise = (code, message, severity = 'error') => exc.push({ code, severity, message });
  const rec = { employeeId: e._id, employee: view, status: 'calculated', components: [], inputs: [], earnings: {}, deductions: {}, employerContributions: {}, grossEarnings: 0, totalDeductions: 0, totalEmployerContributions: 0, netPay: 0, employerCost: 0, arrears: 0, recoveries: 0, adjustments: 0,
    lop: { days: 0, amount: 0, sources: {}, details: [] }, arrearLines: [], recoveryLines: [], revision: null, joiner: null, leaver: null };
  const fail = () => { rec.status = 'failed'; return { rec, exc, sys: [] }; };
  const { start: wStart, end: wEnd } = window;
  const isLeaver = !!row.exit && row.exit >= pStart && row.exit <= pEnd;

  // employee information
  if (!e.dateOfJoining) raise('missing_employee_info', 'Date of joining is missing');
  for (const [f, lbl] of [[view.department, 'Department'], [view.designation, 'Designation'], [view.location, 'Location']]) if (!f) raise('missing_employee_info', `${lbl} is missing`, 'warning');
  if (cfg.requireBankInfo || e.bank?.accountHint || e.bank?.ifsc) if (!e.bank?.accountHint || !e.bank?.ifsc) raise('missing_bank_info', 'Bank account information is missing', cfg.requireBankInfo ? 'error' : 'warning');

  // manual inputs (system inputs are an output of this calculation, never an input to it)
  const mine = (env.inputs.get(String(e._id)) || []);
  const money = { bonus: 0, incentive: 0, variable_pay: 0, reimbursement: 0, other_earning: 0, other_deduction: 0, arrears: 0, recovery: 0, manual_adjustment: 0 };
  let lopAdj = 0, lopOverride = null;
  const statAdj = [], linked = [], seen = new Set();
  for (const i of mine) {
    const dup = `${i.type}|${i.componentCode || ''}|${i.target || ''}|${i.useComponentAmount ? 'component' : i.amount}`;
    if (seen.has(dup)) raise('duplicate_input', `More than one ${label(i.type)} input${i.componentCode ? ` for ${i.componentCode}` : ''} with the same ${i.useComponentAmount ? 'component amount' : 'amount'}: check that it was not entered twice`, 'warning');
    seen.add(dup);
    const shown = { id: i._id, type: i.type, source: 'manual', target: i.target, componentCode: i.componentCode, amount: i.amount, effectiveDate: i.effectiveDate ? ymd(i.effectiveDate) : null, reason: i.reason, remarks: i.remarks, description: i.description, by: i.createdByName, at: i.createdAt };
    if (i.type === 'lop_override') {
      if (!Number.isFinite(i.amount) || i.amount < 0 || !i.reason) { raise('invalid_input', 'Invalid LOP override ignored'); continue; }
      if (!lopOverride || i.createdAt > lopOverride.at) lopOverride = { days: i.amount, reason: i.reason, by: i.createdByName, at: i.createdAt };
      rec.inputs.push(shown); continue;
    }
    const signed = i.type === 'manual_adjustment' || i.type === 'lop_adjustment' || i.type === 'statutory_adjustment';
    if (i.type === 'statutory_adjustment' && !STATUTORY_TARGETS.includes(i.target)) { raise('invalid_input', 'Statutory adjustment ignored: no statutory item chosen'); continue; }
    const fromComponent = i.useComponentAmount && i.componentCode;
    if (!fromComponent && (!Number.isFinite(i.amount) || (!signed && i.amount <= 0) || (signed && i.amount === 0) || (signed && !i.reason))) { raise('invalid_input', `Invalid ${label(i.type)} input ignored`); continue; }
    if (i.type === 'arrears' && !i.effectiveDate) raise('missing_effective_date', 'An arrears input has no effective date: record the period it relates to', 'warning');
    if (i.componentCode && LINKABLE.includes(i.type)) { linked.push({ kind: i.type === 'arrears' ? 'arrear' : 'earning', type: i.type, code: i.componentCode, amount: fromComponent ? null : i.amount, ref: rec.inputs.length }); rec.inputs.push(shown); continue; }
    if (i.type === 'lop_adjustment') lopAdj += i.amount; else if (i.type === 'statutory_adjustment') statAdj.push({ target: i.target, amount: i.amount, reason: i.reason, by: i.createdByName, at: i.createdAt }); else money[i.type] += i.amount;
    rec.inputs.push(shown);
  }

  // arrears entered (or calculated) for this period
  for (const a of env.arrears.get(String(e._id)) || []) {
    if (!Number.isFinite(a.amount) || a.amount <= 0) { raise('invalid_input', `Arrear (${label(a.arrearType)}) with an invalid amount ignored`); continue; }
    if (!a.effectiveFrom) raise('missing_effective_date', `An arrear (${label(a.arrearType)}) has no effective period`, 'warning');
    const parts = a.components?.length ? a.components : a.componentCode ? [{ code: a.componentCode, amount: a.amount }] : [];
    for (const p of parts) linked.push({ kind: 'arrear', type: 'arrears', code: p.code, amount: p.amount });
    if (!parts.length) money.arrears += a.amount;
    rec.arrearLines.push({ id: a._id, arrearType: a.arrearType, componentCode: a.componentCode || null, components: a.components || [], amount: a.amount, effectiveFrom: a.effectiveFrom, effectiveTo: a.effectiveTo, reason: a.reason, remarks: a.remarks, source: a.source });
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

  // salary revision conflicts: a revision after the exit date, or one entered after the period it starts in was finalized
  if (row.exit) for (const a of row.allAssignments || []) { const f = ymd(a.effectiveFrom); if (f > row.exit && f <= pEnd) raise('salary_revision_conflict', `A salary revision effective ${f} is after the last working day (${row.exit}) and is not applied`, 'warning'); }
  const late = [];
  for (const c of env.closed.get(String(e._id)) || []) {
    const due = [...asg].reverse().find((a) => ymd(a.effectiveFrom) <= c.end);
    if (due && !c.ids.has(String(due._id)) && !env.arrearFrom.has(`${e._id}|${c.periodId}`)) late.push({ month: c.month, from: ymd(due.effectiveFrom) });
  }
  if (late.length) raise('salary_revision_conflict', `Salary revision effective ${late[0].from} reaches ${late.map((l) => l.month).join(', ')}, already finalized with the earlier structure. Calculate arrears to settle the difference`, 'warning');

  // proration: how the month is divided is the organization's choice (PayrollConfig)
  const method = PC.basisFor(cfg, { joiner: view.dateOfJoining >= pStart && view.dateOfJoining <= pEnd, leaver: isLeaver, revised: segs.length > 1 });
  const unit = (a, b) => (method === 'working_days' ? workingBetween(env, a, b) : daysBetween(a, b));
  const D = (method === 'fixed_days' ? cfg.fixedDays : method === 'working_days' ? workingBetween(env, pStart, pEnd) : daysBetween(pStart, pEnd)) || daysBetween(pStart, pEnd);
  const units = segs.map((s) => unit(s.from, s.to)), whole = wStart === pStart && wEnd === pEnd;
  const total = units.reduce((x, y) => x + y, 0) || 1;
  let factors = whole ? units.map((u) => u / total) : units.map((u) => u / D); // someone employed for the whole period is paid the whole month, whatever the divisor
  const fsum = factors.reduce((x, y) => x + y, 0);
  if (fsum > 1) factors = factors.map((f) => f / fsum);
  const employedUnits = Math.min(factors.reduce((x, y) => x + y, 0) * D, D);

  // attendance and leave (read only)
  const entries = (env.days.get(String(e._id)) || []).filter((x) => x.ymd >= wStart && x.ymd <= wEnd);
  const att = { workingDays: 0, present: 0, absent: 0, halfDay: 0, weeklyOff: 0, holiday: 0, leave: 0, wfh: 0, onDuty: 0, missedPunch: 0 };
  const key = { present: 'present', absent: 'absent', half_day: 'halfDay', weekly_off: 'weeklyOff', holiday: 'holiday', leave: 'leave', wfh: 'wfh', on_duty: 'onDuty', missed_punch: 'missedPunch' };
  const lopBy = new Map(); // date -> { days, source }
  const putLop = (d, days, source) => { if (days > (lopBy.get(d)?.days || 0)) lopBy.set(d, { days, source }); };
  for (const x of entries) {
    att[key[x.status]]++;
    if (e.attendanceExempt) continue;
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
    if (!e.attendanceExempt && !entries.some((x) => x.att) && !att.leave) raise('missing_attendance', 'No attendance records exist for this period; every working day would count as loss of pay');
    if (att.missedPunch) raise('missing_punch', `${att.missedPunch} day(s) have a missing punch`, 'warning');
    const unmatched = entries.filter((x) => x.status === 'leave' && !leaveDates.has(x.ymd)).length;
    if (unmatched) raise('missing_leave_info', `${unmatched} day(s) show leave in attendance with no approved leave request`, 'warning');
  }
  const details = [...lopBy].sort().map(([date, v]) => ({ date, days: v.days, source: v.source }));
  const srcSum = (s) => r2(details.filter((d) => d.source === s).reduce((t, d) => t + d.days, 0));
  const sources = { attendanceAbsent: srcSum('Attendance: absent'), attendanceHalfDay: srcSum('Attendance: half day'), unpaidLeave: srcSum('Leave: unpaid'), payrollAdjustment: r2(lopAdj) };
  const derived = Math.max(0, r2(details.reduce((t, d) => t + d.days, 0) + lopAdj));
  if (lopOverride) sources.override = lopOverride.days;
  const lopDays = Math.max(0, Math.min(lopOverride ? r2(lopOverride.days) : derived, employedUnits));
  if (lopOverride && lopOverride.days > employedUnits) raise('invalid_input', `LOP override of ${lopOverride.days} day(s) is more than the ${r2(employedUnits)} day(s) employed; limited to the days employed`, 'warning');
  const lopRatio = employedUnits > 0 ? Math.min(1, lopDays / employedUnits) : 0;
  rec.attendance = att; rec.leave = lv;
  rec.proration = { method, divisor: D, fixedDays: cfg.fixedDays, employedDays: r2(employedUnits), window: { from: wStart, to: wEnd }, segments: segs.map((s, i) => ({ from: s.from, to: s.to, factor: r2(factors[i] * 1e4) / 1e4 })) };
  rec.lop = { days: lopDays, amount: 0, sources, details: details.slice(0, 62), derivedDays: derived, override: lopOverride ? { days: lopOverride.days, reason: lopOverride.reason, by: lopOverride.by, at: lopOverride.at } : null,
    employedDays: r2(employedUnits), payableDays: r2(employedUnits - lopDays), paidLeaveDays: r2(lv.paidLeave), unpaidLeaveDays: r2(lv.unpaidLeave),
    calculation: `Loss of pay = earnings for the days employed x ${lopDays} LOP day(s) / ${r2(employedUnits)} employed day(s) (divisor ${D}, ${method.replace('_', ' ')})${lopOverride ? `; LOP days overridden by ${lopOverride.by} (calculated ${derived})` : ''}` };

  // components: the CTC engine runs for each segment's assignment as of the segment start
  const lines = new Map(), segGross = [], segInfo = new Map();
  const behavior = new Map(env.components.map((c) => [c.code, PC.behaviorOf(c)])); // Phase 6: payroll treatment kept on the CTC component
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
    const earn = earningsOf(res);
    segGross.push(r2(sum(earn.map((x) => x.monthly))));
    segInfo.set(String(a._id), { monthlyGross: segGross[i], components: earn });
    for (const l of res.components) {
      if (behavior.get(l.code)?.payrollApplicable === false) continue; // configured as not part of payroll
      const full = l.frequency === 'monthly' ? l.monthly : 0; // other frequencies are paid through payroll inputs, not every month
      const scaleLop = l.calculationType === 'statutory';
      const f = behavior.get(l.code)?.prorate === false && segs.length === 1 ? 1 : factors[i], paid = full * f; // not prorated: paid in full for a part month
      const t = lines.get(l.code) || { code: l.code, name: l.name, type: l.type, category: l.category || '', calculationType: l.calculationType, statutory: l.statutory, frequency: l.frequency, fullMonthly: 0, amount: 0, payable: 0, notes: [], sources: [] };
      t.fullMonthly = full; t.amount += paid; t.payable += scaleLop ? paid * (1 - lopRatio) : paid;
      t.occurrence = l.amount; // one payment of the component as configured (its formula, fixed amount or manual value): used for inputs paid against it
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

  // inputs and arrears paid against a component: the amount is the input's, or one payment of the component as its configuration calculates it
  const linkedBy = { bonus: 0, incentive: 0, variable: 0, other: 0 };
  let linkedArrears = 0;
  for (const l of linked) {
    const t = lines.get(l.code);
    if (!t || t.type !== 'earning') { raise('invalid_input', `${label(l.type)} against ${l.code} ignored: it is not an earning component in effect for this employee`); continue; }
    const amt = r2(l.amount ?? t.occurrence ?? 0);
    if (!Number.isFinite(amt) || amt <= 0) { raise('invalid_input', `${label(l.type)} against ${t.name} ignored: the component calculates to 0 for this employee`); continue; }
    if (l.ref != null) Object.assign(rec.inputs[l.ref], { amount: amt, fromComponent: l.amount == null });
    if (l.kind === 'arrear') { t.arrear = r2((t.arrear || 0) + amt); linkedArrears += amt; }
    else { t.extraEarning = r2((t.extraEarning || 0) + amt); linkedBy[['variable', 'bonus', 'incentive'].includes(t.category) ? t.category : BUCKET[l.type]] += amt; }
    t.sources.push(`${l.kind === 'arrear' ? 'Arrear' : `Payroll input (${label(l.type)})`}: ${amt}${l.amount == null ? ' from the component configuration' : ''}`);
  }

  for (const t of lines.values()) {
    t.amount = r2(t.amount); t.payable = r2(t.payable);
    t.source = t.sources.join('; ');
    rec.components.push({ ...t, sources: undefined, source: t.source });
  }
  const tot = { fixed: 0, variable: 0, bonus: 0, incentive: 0, reimb: 0, ded: 0, emp: 0, other: 0 };
  const lopAmount = r2(rec.components.filter((c) => c.type === 'earning' && behavior.get(c.code)?.lopApplicable !== false).reduce((s, c) => s + c.amount, 0) * lopRatio);
  rec.lop.amount = lopAmount;
  const attLop = r2(sources.attendanceAbsent + sources.attendanceHalfDay);
  rec.lop.attendanceDeduction = lopDays > 0 && !lopOverride ? r2(lopAmount * Math.min(1, attLop / lopDays)) : 0;
  rec.lop.dataSource = lopOverride ? 'Payroll override' : details.length || lopAdj ? 'Attendance and leave' : 'No loss of pay';

  // recoveries due in this period
  for (const r of env.recoveries.get(String(e._id)) || []) {
    const d = recoveryDue(r, period, isLeaver && cfg.recoverBalanceOnExit !== false);
    if (!d || d.amount <= 0) continue;
    rec.recoveryLines.push({ id: r._id, recoveryType: r.recoveryType, mode: r.mode, installment: r.installmentAmount, amount: r2(d.amount), balanceBefore: d.remaining, balanceAfter: d.remaining != null ? r2(d.remaining - d.amount) : null, fullBalance: d.fullBalance, reason: r.reason });
  }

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
  const inFor = (t, lbl, extra = 0) => ({ amount: r2(money[t] + extra), source: money[t] || extra ? `Payroll input: ${lbl}` : '' });
  const totals = () => {
    const recov = sum(rec.recoveryLines.filter((l) => l.recoveryType !== 'other_deduction').map((l) => l.amount)), recDed = sum(rec.recoveryLines.filter((l) => l.recoveryType === 'other_deduction').map((l) => l.amount));
    rec.earnings = { fixed: r2(tot.fixed), variable: r2(tot.variable + money.variable_pay + linkedBy.variable), bonus: r2(tot.bonus + money.bonus + linkedBy.bonus), incentive: r2(tot.incentive + money.incentive + linkedBy.incentive), otherEarnings: r2(money.other_earning + linkedBy.other), reimbursements: r2(tot.reimb + money.reimbursement),
      inputs: { variablePay: inFor('variable_pay', 'variable pay', linkedBy.variable), bonus: inFor('bonus', 'bonus', linkedBy.bonus), incentive: inFor('incentive', 'incentive', linkedBy.incentive), reimbursement: inFor('reimbursement', 'reimbursement'), otherEarning: inFor('other_earning', 'other earnings', linkedBy.other) } };
    rec.deductions = { employee: r2(tot.ded), other: r2(money.other_deduction + recDed), recoveries: r2(money.recovery + recov), statutory: st.employee };
    rec.employerContributions = { statutoryAndOther: r2(tot.emp), otherEmployerCost: r2(tot.other), statutory: st.employer };
    rec.arrears = r2(money.arrears + linkedArrears); rec.recoveries = rec.deductions.recoveries; rec.adjustments = r2(money.manual_adjustment);
    rec.grossEarnings = r2(rec.earnings.fixed + rec.earnings.variable + rec.earnings.bonus + rec.earnings.incentive + rec.earnings.otherEarnings);
    rec.totalDeductions = r2(rec.deductions.employee + st.employee.total + rec.deductions.other + rec.deductions.recoveries);
    rec.totalEmployerContributions = r2(rec.employerContributions.statutoryAndOther + st.employer.total);
    rec.netPay = r2(rec.grossEarnings - lopAmount + rec.earnings.reimbursements + rec.arrears + rec.adjustments - rec.totalDeductions);
    rec.employerCost = r2(rec.grossEarnings - lopAmount + rec.earnings.reimbursements + rec.arrears + rec.adjustments + rec.totalEmployerContributions + rec.employerContributions.otherEmployerCost);
  };
  totals();
  // a leaver's open balance is recovered only as far as net pay allows; the rest is left for full and final settlement (not part of this phase)
  for (const l of rec.recoveryLines.filter((x) => x.fullBalance)) {
    if (rec.netPay >= 0) break;
    const cut = r2(Math.min(-rec.netPay, l.amount - Math.min(l.installment, l.balanceBefore)));
    if (cut > 0) { l.amount = r2(l.amount - cut); l.balanceAfter = r2(l.balanceAfter + cut); l.note = `Limited by net pay; ${l.balanceAfter} left for full and final settlement`; totals(); }
  }
  if (cfg.rounding?.payrollLevel) { // payroll-level rounding of the amount paid; the difference is kept so the record still adds up
    const rounded = PC.roundTo(rec.netPay, cfg.rounding.precision, cfg.rounding.method);
    if (rounded !== rec.netPay) { rec.roundingAdjustment = r2(rounded - rec.netPay); rec.netPay = rounded; }
  }
  rec.structure = { assignments: segs.map((s) => ({ id: s.a._id, effectiveFrom: ymd(s.a.effectiveFrom), from: s.from, to: s.to })), structureEarnings: r2(structureEarnings) };
  st.wages.gross = rec.grossEarnings; st.wages.earnedGross = r2(rec.grossEarnings - lopAmount);
  rec.statutoryWage = st.wages.statutoryWage; rec.taxableIncome = st.wages.taxable; rec.statutory = st.summary;
  if (![rec.grossEarnings, rec.totalDeductions, rec.netPay, rec.employerCost].every(Number.isFinite)) {
    raise('invalid_result', 'The calculation produced an invalid amount; check the salary structure, inputs and statutory configuration');
    Object.assign(rec, { grossEarnings: 0, totalDeductions: 0, netPay: 0, employerCost: 0 });
    return fail();
  }
  if (rec.netPay < 0) raise('negative_net_pay', `Net pay is negative (${rec.netPay})`);

  // joining, exit and mid-period salary revision: what they did to this payroll
  const factorSum = r4(sum(factors));
  if (view.dateOfJoining >= pStart && view.dateOfJoining <= pEnd) rec.joiner = { joiningDate: view.dateOfJoining, eligibleDays: r2(employedUnits), divisor: D, method, factor: factorSum, lopDays, note: `Paid from ${wStart}: ${r2(employedUnits)} of ${D} day(s)` };
  if (isLeaver) {
    const pending = rec.inputs.filter((i) => ['bonus', 'incentive', 'variable_pay', 'other_earning', 'reimbursement', 'arrears'].includes(i.type));
    rec.leaver = { lastWorkingDate: row.exit, eligibleDays: r2(employedUnits), divisor: D, method, factor: factorSum, lopDays, recoveries: r2(sum(rec.recoveryLines.map((l) => l.amount))), balanceLeft: r2(sum(rec.recoveryLines.map((l) => l.balanceAfter || 0))),
      pendingEarnings: r2(sum(pending.map((i) => i.amount))), note: `Paid to ${row.exit}: ${r2(employedUnits)} of ${D} day(s). Full and final settlement is not part of this payroll` };
  }
  const revIdx = asg.findIndex((a, i) => i > 0 && ymd(a.effectiveFrom) >= pStart && ymd(a.effectiveFrom) <= wEnd);
  if (revIdx > 0) {
    const prevA = asg[revIdx - 1], curA = segs[segs.length - 1].a, effective = ymd(asg[revIdx].effectiveFrom);
    let prev = segInfo.get(String(prevA._id));
    if (!prev) {
      try {
        const res = C.calculate({ components: env.components, pfConfigs: env.pfConfigs, wageRules: env.wageRules, ctx: { asOf: day(addDays(effective, -1)), inputs: prevA.inputs || {}, ...(prevA.context || {}), state: prevA.context?.state || e.currentState || '' } });
        const earn = earningsOf(res); prev = { monthlyGross: r2(sum(earn.map((x) => x.monthly))), components: earn };
      } catch { prev = { monthlyGross: 0, components: [], note: 'The earlier structure could not be calculated' }; }
    }
    const cur = segInfo.get(String(curA._id));
    const actual = r2(sum(segs.map((s, i) => segGross[i] * factors[i]))), withPrevious = r2(prev.monthlyGross * sum(factors));
    const by = new Map(prev.components.map((x) => [x.code, x.monthly]));
    rec.revision = { effectiveDate: effective, previous: { id: prevA._id, effectiveFrom: ymd(prevA.effectiveFrom), ...prev }, current: { id: curA._id, effectiveFrom: ymd(curA.effectiveFrom), ...cur },
      componentChanges: cur.components.map((x) => ({ code: x.code, name: x.name, previous: by.get(x.code) ?? 0, current: x.monthly, change: r2(x.monthly - (by.get(x.code) ?? 0)) })).filter((x) => x.change),
      segments: segs.map((s, i) => ({ from: s.from, to: s.to, assignmentFrom: ymd(s.a.effectiveFrom), factor: r4(factors[i]), monthlyGross: segGross[i], paid: r2(segGross[i] * factors[i]) })),
      actualGross: actual, grossWithPreviousStructure: withPrevious, difference: r2(actual - withPrevious) };
  }
  if (exc.length) rec.status = 'with_exceptions';

  // the system inputs this calculation used, stored next to the manual ones so the inputs of a payroll can be reviewed in one place
  const sys = [
    { type: 'attendance', amount: rec.lop.payableDays, data: { ...att, employedDays: rec.lop.employedDays, payableDays: rec.lop.payableDays } },
    { type: 'leave', amount: r2(lv.paidLeave), data: { paidLeave: r2(lv.paidLeave), unpaidLeave: r2(lv.unpaidLeave), requests: lv.requests } },
    { type: 'lop', amount: lopDays, data: { sources, derivedDays: derived, override: rec.lop.override, amount: lopAmount } },
  ];
  if (rec.joiner) sys.push({ type: 'joiner', amount: rec.joiner.eligibleDays, effectiveDate: day(rec.joiner.joiningDate), data: rec.joiner });
  if (rec.leaver) sys.push({ type: 'exit', amount: rec.leaver.eligibleDays, effectiveDate: day(rec.leaver.lastWorkingDate), data: rec.leaver });
  if (rec.revision) sys.push({ type: 'salary_revision', amount: rec.revision.current.monthlyGross, effectiveDate: day(rec.revision.effectiveDate), data: { previousMonthlyGross: rec.revision.previous.monthlyGross, currentMonthlyGross: rec.revision.current.monthlyGross, difference: rec.revision.difference } });
  const statRules = ['pf', 'esi', 'pt', 'lwf', 'tds'].map((k) => st[k]?.rule || (k === 'tds' ? st.tds?.rule : null)).filter((r) => r?.id).map((r) => ({ type: r.type, id: r.id, version: r.version }));
  rec.configRefs = { ...PC.refsOf(cfg), ctcAssignments: segs.map((x) => x.a._id), statutoryRules: statRules, minimumWageRule: st.minimumWage?.rule?.id || null, prorationBasis: method };
  return { rec, exc, stat: st, sys };
};

// ---------------------------------------------------------------------------------------------
// Calculating a period (or some of its employees) without saving anything.
// ---------------------------------------------------------------------------------------------
const group = (arr, f) => arr.reduce((m, x) => (m.get(String(f(x))) || m.set(String(f(x)), []).get(String(f(x)))).push(x) && m, new Map());

// Phase 5 (full and final settlement) runs this same calculation for an exit month without saving it. Options: adjustRow(row) may change an
// eligibility row (the settlement's own last working date), extraInputs are payroll-input-shaped items to add, skipRecoveries leaves scheduled recoveries to the caller.
const computePeriod = async (orgId, period, { only, adjustRow, extraInputs, skipRecoveries } = {}) => {
  const [base, ctx] = await Promise.all([getConfig(orgId), A.loadCtx(orgId)]);
  const cfg = await PC.effective(orgId, period, base); // Phase 6: the configuration versions effective for this period
  const list = await eligibility(orgId, period, cfg, only);
  if (adjustRow) list.forEach(adjustRow);
  const eligible = list.filter((r) => r.eligible);
  const start = ymd(period.startDate), end = ymd(period.endDate), ids = eligible.map((r) => r.e._id);
  const [components, pfConfigs, wageRules, inputs, leaveReqs, otherPeriods, rules, taxDetails, priorStatRows, org, arrears, recoveries, closedPeriods, sysArrears] = await Promise.all([
    CtcComponent.find({ organizationId: orgId }).lean(), PfConfig.find({ organizationId: orgId }).lean(), WageRule.find({ organizationId: orgId, status: 'active' }).lean(),
    PayrollInput.find({ organizationId: orgId, payrollPeriodId: period._id, voided: { $ne: true }, source: { $ne: 'system' }, ...(only && { employeeId: { $in: only } }) }).sort({ createdAt: 1 }).lean(),
    LeaveRequest.find({ organizationId: orgId, employee: { $in: ids }, status: 'approved', fromDate: { $lte: period.endDate }, toDate: { $gte: period.startDate } }).select('employee requestNo leaveCode paid dates halfDay').lean(),
    PayrollPeriod.find({ organizationId: orgId, payrollMonth: period.payrollMonth, _id: { $ne: period._id }, status: { $in: ACTIVE_PERIOD } }).select('_id').lean(),
    StatutoryRule.find({ organizationId: orgId, status: 'active' }).lean(),
    EmployeeTaxDetail.find({ organizationId: orgId, financialYear: period.financialYear, employeeId: { $in: ids } }).lean(),
    PayrollStatutoryRecord.find({ organizationId: orgId, financialYear: period.financialYear, employeeId: { $in: ids }, payrollPeriodId: { $ne: period._id }, payrollMonth: { $lt: period.payrollMonth } }).select('employeeId payrollMonth wages.taxable employee.tds').lean(),
    Organization.findById(orgId).select('financialYearStartMonth').lean(),
    PayrollArrear.find({ organizationId: orgId, payrollPeriodId: period._id, employeeId: { $in: ids }, status: { $ne: 'cancelled' } }).sort({ createdAt: 1 }).lean(),
    PayrollRecovery.find({ organizationId: orgId, employeeId: { $in: ids }, status: 'active', startMonth: { $lte: period.payrollMonth } }).sort({ createdAt: 1 }).lean(),
    PayrollPeriod.find({ organizationId: orgId, status: { $in: CLOSED_PERIOD }, payrollMonth: { $lt: period.payrollMonth } }).select('_id payrollMonth endDate').lean(),
    PayrollArrear.find({ organizationId: orgId, employeeId: { $in: ids }, source: 'system', status: { $ne: 'cancelled' } }).select('employeeId sourcePeriodId').lean(),
  ]);
  const dup = new Set((otherPeriods.length ? await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: { $in: otherPeriods.map((p) => p._id) }, employeeId: { $in: ids } }).select('employeeId').lean() : []).map((r) => String(r.employeeId)));
  const closedBy = new Map(closedPeriods.map((p) => [String(p._id), p]));
  const closedRecs = closedPeriods.length ? await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: { $in: closedPeriods.map((p) => p._id) }, employeeId: { $in: ids } }).select('employeeId payrollPeriodId structure.assignments').lean() : [];
  const closed = new Map();
  for (const r of closedRecs) {
    const p = closedBy.get(String(r.payrollPeriodId));
    (closed.get(String(r.employeeId)) || closed.set(String(r.employeeId), []).get(String(r.employeeId))).push({ periodId: String(p._id), month: p.payrollMonth, end: ymd(p.endDate), ids: new Set((r.structure?.assignments || []).map((a) => String(a.id))) });
  }
  const days = new Map();
  for (let i = 0; i < eligible.length; i += 100) {
    const chunk = eligible.slice(i, i + 100).map((r) => r.e);
    for (const x of await A.daysFor(ctx, chunk, start, end)) (days.get(String(x.emp._id)) || days.set(String(x.emp._id), []).get(String(x.emp._id))).push(x);
  }
  const priorStat = new Map();
  for (const p of priorStatRows) (priorStat.get(String(p.employeeId)) || priorStat.set(String(p.employeeId), []).get(String(p.employeeId))).push({ month: p.payrollMonth, taxable: p.wages?.taxable || 0, tds: p.employee?.tds || 0 });
  const env = { period, cfg, ctx, today: ctx.today, components, pfConfigs, wageRules, rules, taxDetails: new Map(taxDetails.map((t) => [String(t.employeeId), t])), priorStat, fyStartMonth: org?.financialYearStartMonth || 4, inputs: group(extraInputs ? [...inputs, ...extraInputs] : inputs, (x) => x.employeeId), leaves: group(leaveReqs, (x) => x.employee), days, workingDays: ctx.rules.workingDays || ctx.org.defaultWorkingDays || [1, 2, 3, 4, 5],
    arrears: group(arrears, (x) => x.employeeId), recoveries: group(skipRecoveries ? [] : recoveries, (x) => x.employeeId), closed, arrearFrom: new Set(sysArrears.map((a) => `${a.employeeId}|${a.sourcePeriodId}`)) };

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
  return { cfg, list, eligible, results, ids, strayEmps };
};

// System inputs are derived data: replaced as a whole from the latest calculation, never edited.
const writeSystemInputs = async (orgId, period, { eligible, results }, now) => {
  await PayrollInput.deleteMany({ organizationId: orgId, payrollPeriodId: period._id, source: 'system' });
  const docs = [];
  results.forEach(({ sys }, i) => {
    const e = eligible[i].e;
    for (const s of sys) docs.push({ organizationId: orgId, payrollPeriodId: period._id, employeeId: e._id, employeeCode: e.employeeId, source: 'system', type: s.type, amount: Number.isFinite(s.amount) ? s.amount : 0, effectiveDate: s.effectiveDate, data: s.data, remarks: 'Derived by payroll', createdByName: 'System', createdAt: now, updatedAt: now });
  });
  if (docs.length) await PayrollInput.insertMany(docs);
  return docs.length;
};

// Exceptions keep their history across recalculations: a problem that is raised again keeps its record (and a waiver), a resolved one that
// comes back is reopened, and one that is no longer raised is marked cleared, never deleted.
const rebuildExceptions = async (orgId, periodId, docs, now) => {
  const old = await PayrollException.find({ organizationId: orgId, payrollPeriodId: periodId }).lean();
  const exact = new Map(), byCode = new Map();
  for (const x of old) { const k = `${x.employeeId}|${x.code}`; if (!exact.has(`${k}|${x.message}`)) exact.set(`${k}|${x.message}`, x); (byCode.get(k) || byCode.set(k, []).get(k)).push(x); }
  const used = new Set(), ops = [];
  const sys = (action) => ({ at: now, action, byName: 'System' });
  for (const d of docs) {
    const k = `${d.employeeId}|${d.code}`, free = (x) => x && !used.has(String(x._id));
    let m = exact.get(`${k}|${d.message}`);
    if (!free(m)) m = (byCode.get(k) || []).find((x) => free(x) && x.status !== 'cleared') || (byCode.get(k) || []).find(free);
    if (m) {
      used.add(String(m._id));
      const back = m.status === 'cleared' || m.status === 'resolved';
      ops.push({ updateOne: { filter: { _id: m._id, organizationId: orgId }, update: { $set: { severity: d.severity, message: d.message, employeeCode: d.employeeCode, employeeName: d.employeeName, ...(back && { status: 'open' }) }, ...(back && { $push: { history: sys(m.status === 'resolved' ? 'Raised again: the recalculation still finds the problem' : 'Raised again') } }) } } });
    } else ops.push({ insertOne: { document: { ...d, status: 'open', history: [sys('Raised')] } } });
  }
  for (const x of old) if (!used.has(String(x._id)) && x.status !== 'cleared') ops.push({ updateOne: { filter: { _id: x._id, organizationId: orgId }, update: { $set: { status: 'cleared' }, $push: { history: sys(x.status === 'resolved' ? 'Confirmed by recalculation: no longer raised' : 'Cleared: no longer raised') } } } });
  if (ops.length) await PayrollException.bulkWrite(ops, { ordered: true });
};

// ---------------------------------------------------------------------------------------------
// Processing a period: (re)calculates every eligible employee and replaces the previous result. History is kept.
// ---------------------------------------------------------------------------------------------
const processPeriod = async (orgId, period, user, { reason, inputsOnly } = {}) => {
  const now = new Date();
  const c = await computePeriod(orgId, period);
  const { cfg, list, eligible, results, ids, strayEmps } = c;
  const systemInputs = await writeSystemInputs(orgId, period, c, now);
  if (inputsOnly) return { eligible: eligible.length, excluded: list.length - eligible.length, systemInputs };

  const prior = await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: period._id }).select('employeeId calcVersion').lean();
  const version = new Map(prior.map((p) => [String(p.employeeId), p.calcVersion || 1]));
  const ops = results.map(({ rec }) => {
    const v = (version.get(String(rec.employeeId)) || 0) + 1;
    const doc = { ...rec, payrollPeriodId: period._id, organizationId: orgId, finalized: false, finalizedAt: null, calcVersion: v, calculatedAt: now, calculatedBy: user._id, calculatedByName: user.name,
      searchText: `${rec.employee.code} ${rec.employee.name} ${rec.employee.department}`.toLowerCase() };
    return { updateOne: { filter: { organizationId: orgId, payrollPeriodId: period._id, employeeId: rec.employeeId, finalized: { $ne: true } }, update: { $set: doc, $push: { calcHistory: { $each: [{ version: v, at: now, byName: user.name, reason: reason || (v > 1 ? 'Recalculated' : 'Calculated'), grossEarnings: rec.grossEarnings, netPay: rec.netPay }], $slice: -25 } } }, upsert: true } };
  });
  if (ops.length) await PayrollRecord.bulkWrite(ops, { ordered: false });
  await PayrollRecord.deleteMany({ organizationId: orgId, payrollPeriodId: period._id, employeeId: { $nin: ids } }); // no longer on payroll
  // every version, in full: recalculation replaces the live record, never this history
  if (results.length) await PayrollCalculationHistory.insertMany(results.map(({ rec }) => ({ organizationId: orgId, payrollPeriodId: period._id, payrollMonth: period.payrollMonth, employeeId: rec.employeeId, employeeCode: rec.employee.code,
    calcVersion: (version.get(String(rec.employeeId)) || 0) + 1, calculatedAt: now, calculatedByName: user.name, reason: reason || undefined, status: rec.status, grossEarnings: rec.grossEarnings, totalDeductions: rec.totalDeductions, netPay: rec.netPay, employerCost: rec.employerCost, snapshot: rec })));

  // statutory detail: one record per employee per period, rebuilt on every calculation; its rule versions are frozen with it
  const sops = results.filter((r) => r.stat).map(({ rec, stat }) => ({ updateOne: { filter: { organizationId: orgId, payrollPeriodId: period._id, employeeId: rec.employeeId, finalized: { $ne: true } },
    update: { $set: { employeeCode: rec.employee.code, payrollMonth: period.payrollMonth, financialYear: period.financialYear, state: stat.state, wages: stat.wages, pf: stat.pf, esi: stat.esi, pt: stat.pt, lwf: stat.lwf, tds: stat.tds, minimumWage: stat.minimumWage,
      adjustments: stat.adjustments, employee: stat.employee, employer: stat.employer, rules: stat.rules, order: stat.order, calcVersion: (version.get(String(rec.employeeId)) || 0) + 1, calculatedAt: now } }, upsert: true } }));
  if (sops.length) await PayrollStatutoryRecord.bulkWrite(sops, { ordered: false });
  await PayrollStatutoryRecord.deleteMany({ organizationId: orgId, payrollPeriodId: period._id, finalized: { $ne: true }, employeeId: { $nin: results.filter((r) => r.stat).map((r) => r.rec.employeeId) } });

  // arrears in this calculation are "included"; recoveries record what this period deducts (replacing its earlier entry)
  const usedArrears = results.flatMap(({ rec }) => rec.arrearLines.map((a) => a.id));
  await PayrollArrear.updateMany({ organizationId: orgId, payrollPeriodId: period._id, status: { $in: ['pending', 'included'] }, _id: { $in: usedArrears } }, { status: 'included' });
  await PayrollArrear.updateMany({ organizationId: orgId, payrollPeriodId: period._id, status: 'included', _id: { $nin: usedArrears } }, { status: 'pending' });
  await PayrollRecovery.updateMany({ organizationId: orgId, 'applied.payrollPeriodId': period._id }, { $pull: { applied: { payrollPeriodId: period._id } } });
  const rops = results.flatMap(({ rec }) => rec.recoveryLines.filter((l) => l.amount > 0).map((l) => ({ updateOne: { filter: { _id: l.id, organizationId: orgId }, update: { $push: { applied: { payrollPeriodId: period._id, payrollMonth: period.payrollMonth, amount: l.amount, finalized: false, note: l.note } } } } })));
  if (rops.length) await PayrollRecovery.bulkWrite(rops, { ordered: false });

  const docs = [];
  const push = (e, x) => docs.push({ organizationId: orgId, payrollPeriodId: period._id, employeeId: e._id, employeeCode: e.employeeId, employeeName: `${e.firstName} ${e.lastName}`, ...x });
  results.forEach(({ exc }, i) => exc.forEach((x) => push(eligible[i].e, x)));
  for (const e of strayEmps) push(e, { code: 'invalid_input', severity: 'warning', message: 'A payroll input exists for an employee who is not on this payroll' });
  await rebuildExceptions(orgId, period._id, docs, now);
  await syncStatuses(orgId, period._id);
  const summary = { ...(await summaryOf(orgId, period._id)), eligible: eligible.length, excluded: list.length - eligible.length };
  return { summary, config: { prorationMethod: cfg.prorationMethod, fixedDays: cfg.fixedDays, requireBankInfo: cfg.requireBankInfo, refs: PC.refsOf(cfg), proration: cfg.proration, rounding: cfg.rounding }, calculatedAt: now, eligible: eligible.length, systemInputs };
};

// Record status follows its exceptions: a failed record whose blocking problems are all waived is skipped; one with no open problems is clean.
const syncStatuses = async (orgId, periodId) => {
  const open = await PayrollException.find({ organizationId: orgId, payrollPeriodId: periodId, employeeId: { $ne: null }, status: { $ne: 'cleared' } }).select('employeeId code status').lean();
  const by = new Map();
  for (const x of open) (by.get(String(x.employeeId)) || by.set(String(x.employeeId), []).get(String(x.employeeId))).push(x);
  const recs = await PayrollRecord.find({ organizationId: orgId, payrollPeriodId: periodId, finalized: { $ne: true } }).select('employeeId status').lean();
  const ops = [];
  for (const r of recs) {
    const xs = by.get(String(r.employeeId)) || [], blocking = xs.filter((x) => BLOCKING.includes(x.code));
    const next = blocking.length ? (blocking.some((x) => x.status === 'open' || x.status === 'resolved') ? 'failed' : 'skipped') : xs.some((x) => x.status === 'open') ? 'with_exceptions' : 'calculated';
    if (next !== r.status) ops.push({ updateOne: { filter: { _id: r._id, organizationId: orgId }, update: { $set: { status: next } } } });
  }
  if (ops.length) await PayrollRecord.bulkWrite(ops);
};

// Totals for a period, from the records and exceptions as they stand now.
const summaryOf = async (orgId, periodId) => {
  const [rows, errs, warns] = await Promise.all([
    PayrollRecord.aggregate([{ $match: { organizationId: orgId, payrollPeriodId: periodId } }, { $group: { _id: null, records: { $sum: 1 }, processed: { $sum: { $cond: [{ $in: ['$status', ['calculated', 'with_exceptions']] }, 1, 0] } }, grossEarnings: { $sum: '$grossEarnings' }, deductions: { $sum: '$totalDeductions' }, employerContributions: { $sum: '$totalEmployerContributions' }, netPay: { $sum: '$netPay' }, employerCost: { $sum: '$employerCost' }, lopAmount: { $sum: '$lop.amount' }, arrears: { $sum: '$arrears' }, recoveries: { $sum: '$recoveries' }, pf: { $sum: '$statutory.pf' }, esi: { $sum: '$statutory.esi' }, pt: { $sum: '$statutory.pt' }, tds: { $sum: '$statutory.tds' }, lwf: { $sum: '$statutory.lwf' }, employerPf: { $sum: '$statutory.employerPf' }, employerEsi: { $sum: '$statutory.esiEmployer' }, statutoryWage: { $sum: '$statutoryWage' }, taxableIncome: { $sum: '$taxableIncome' } }, }]),
    PayrollException.distinct('employeeId', { organizationId: orgId, payrollPeriodId: periodId, severity: 'error', status: 'open' }),
    PayrollException.countDocuments({ organizationId: orgId, payrollPeriodId: periodId, severity: 'warning', status: 'open' }),
  ]);
  const t = rows[0] || {};
  const R = (k) => r2(t[k] || 0);
  const STAT = ['missing_pan', 'invalid_tax_config', 'missing_tax_regime', 'missing_statutory_info', 'missing_pf_info', 'missing_esi_info', 'invalid_statutory_rule', 'missing_statutory_rule', 'tax_calculation_error', 'invalid_contribution', 'minimum_wage'];
  const [statExc, openExc] = await Promise.all([PayrollException.countDocuments({ organizationId: orgId, payrollPeriodId: periodId, status: 'open', code: { $in: STAT } }), PayrollException.countDocuments({ organizationId: orgId, payrollPeriodId: periodId, status: 'open' })]);
  return { statutoryExceptions: statExc, openExceptions: openExc, statutory: { pf: R('pf'), esi: R('esi'), pt: R('pt'), tds: R('tds'), lwf: R('lwf'), employerPf: R('employerPf'), employerEsi: R('employerEsi'), statutoryWage: R('statutoryWage'), taxableIncome: R('taxableIncome') }, records: t.records || 0, processed: t.processed || 0, employeesWithErrors: errs.filter(Boolean).length, openWarnings: warns, grossEarnings: R('grossEarnings'), deductions: R('deductions'), employerContributions: R('employerContributions'), netPay: R('netPay'), employerCost: R('employerCost'), lopAmount: R('lopAmount'), arrears: R('arrears'), recoveries: R('recoveries') };
};

// ---------------------------------------------------------------------------------------------
// Salary arrears: for each finalized period the revision reaches, the same calculation is run again with today's salary structures and
// compared, component by component, with what was paid (at that period's loss of pay). The difference becomes an arrear in this period.
// ---------------------------------------------------------------------------------------------
const salaryArrears = async (orgId, period, employeeId) => {
  const closedPeriods = await PayrollPeriod.find({ organizationId: orgId, status: { $in: CLOSED_PERIOD }, payrollMonth: { $lt: period.payrollMonth } }).sort({ payrollMonth: 1 }).lean();
  const [recs, existing] = await Promise.all([
    PayrollRecord.find({ organizationId: orgId, employeeId, payrollPeriodId: { $in: closedPeriods.map((p) => p._id) } }).lean(),
    PayrollArrear.find({ organizationId: orgId, employeeId, source: 'system', status: { $ne: 'cancelled' } }).select('sourcePeriodId').lean(),
  ]);
  const done = new Set(existing.map((a) => String(a.sourcePeriodId))), byPeriod = new Map(recs.map((r) => [String(r.payrollPeriodId), r]));
  const out = [];
  for (const p of closedPeriods) {
    const old = byPeriod.get(String(p._id));
    if (!old) continue;
    if (done.has(String(p._id))) { out.push({ payrollMonth: p.payrollMonth, skipped: 'Arrears were already calculated for this month' }); continue; }
    const { results } = await computePeriod(orgId, p, { only: [employeeId] });
    const now = results[0]?.rec;
    if (!now || now.status === 'failed') { out.push({ payrollMonth: p.payrollMonth, skipped: 'The salary structure cannot be calculated for this month' }); continue; }
    const lopRatio = old.lop?.days && old.proration?.employedDays ? Math.min(1, old.lop.days / old.proration.employedDays) : 0;
    const paid = new Map((old.components || []).filter((c) => c.type === 'earning').map((c) => [c.code, c.amount]));
    const comps = now.components.filter((c) => c.type === 'earning').map((c) => ({ code: c.code, name: c.name, amount: r2((c.amount - (paid.get(c.code) || 0)) * (1 - lopRatio)) })).filter((c) => c.amount);
    const total = r2(sum(comps.map((c) => c.amount)));
    out.push({ payrollMonth: p.payrollMonth, periodId: p._id, components: comps, amount: total, lopDays: old.lop?.days || 0 });
  }
  return out;
};

// ---------------------------------------------------------------------------------------------
// Month-on-month comparison of each employee's payroll, with the reasons the system can identify.
// ---------------------------------------------------------------------------------------------
const METRICS = [['gross', 'Gross earnings'], ['variable', 'Variable earnings'], ['deductions', 'Deductions'], ['statutory', 'Statutory deductions'], ['netPay', 'Net pay'], ['employerContributions', 'Employer contributions'], ['employerCost', 'Employer cost']];
const metricsOf = (r) => ({ gross: r.grossEarnings || 0, variable: r2((r.earnings?.variable || 0) + (r.earnings?.bonus || 0) + (r.earnings?.incentive || 0)), deductions: r.totalDeductions || 0, statutory: r.statutory?.employeeTotal || 0,
  netPay: r.netPay || 0, employerContributions: r.totalEmployerContributions || 0, employerCost: r.employerCost || 0 });
const inputSum = (r, types) => r2(sum((r.inputs || []).filter((i) => types.includes(i.type)).map((i) => i.amount)));
const reasonsFor = (c, p, period) => {
  if (!p) return [c.joiner ? `Joined on ${c.joiner.joiningDate}` : 'Not on the previous payroll'];
  if (!c) return ['Not on this payroll (left, held out or no salary structure)'];
  const out = [], pStart = ymd(period.startDate), pEnd = ymd(period.endDate);
  if (c.revision) out.push(`Salary revision effective ${c.revision.effectiveDate} (monthly gross ${c.revision.previous.monthlyGross} to ${c.revision.current.monthlyGross})`);
  else if ((c.structure?.assignments || []).map((a) => String(a.id)).join() !== (p.structure?.assignments || []).map((a) => String(a.id)).join()) out.push('Salary revision: a different salary structure applies');
  if (c.joiner || (c.employee?.dateOfJoining >= pStart && c.employee?.dateOfJoining <= pEnd)) out.push(`Joining on ${c.employee.dateOfJoining}: paid for part of the month`);
  if (c.leaver || (c.employee?.dateOfExit && c.employee.dateOfExit >= pStart && c.employee.dateOfExit <= pEnd)) out.push(`Exit on ${c.employee.dateOfExit}: paid to the last working day`);
  if ((c.lop?.days || 0) !== (p.lop?.days || 0)) out.push(`LOP changed from ${p.lop?.days || 0} to ${c.lop?.days || 0} day(s)${c.lop?.override ? ' (overridden)' : ''}`);
  if ((c.earnings?.bonus || 0) !== (p.earnings?.bonus || 0)) out.push(`Bonus changed from ${p.earnings?.bonus || 0} to ${c.earnings?.bonus || 0}`);
  if ((c.earnings?.incentive || 0) !== (p.earnings?.incentive || 0)) out.push(`Incentive changed from ${p.earnings?.incentive || 0} to ${c.earnings?.incentive || 0}`);
  if ((c.earnings?.variable || 0) !== (p.earnings?.variable || 0)) out.push(`Variable pay changed from ${p.earnings?.variable || 0} to ${c.earnings?.variable || 0}`);
  if ((c.arrears || 0) !== (p.arrears || 0)) out.push(`Arrears ${c.arrears ? `of ${c.arrears} paid` : 'not paid this month'}`);
  if ((c.recoveries || 0) !== (p.recoveries || 0)) out.push(`Recovery changed from ${p.recoveries || 0} to ${c.recoveries || 0}`);
  if ((c.statutory?.employeeTotal || 0) !== (p.statutory?.employeeTotal || 0)) out.push(`Statutory deductions changed from ${p.statutory?.employeeTotal || 0} to ${c.statutory?.employeeTotal || 0}`);
  if ((c.adjustments || 0) !== (p.adjustments || 0) || inputSum(c, ['statutory_adjustment']) !== inputSum(p, ['statutory_adjustment'])) out.push(`Manual adjustment${c.adjustments ? ` of ${c.adjustments}` : ' removed'}`);
  if ((c.earnings?.reimbursements || 0) !== (p.earnings?.reimbursements || 0)) out.push(`Reimbursements changed from ${p.earnings?.reimbursements || 0} to ${c.earnings?.reimbursements || 0}`);
  return out;
};
const comparison = async (orgId, period, cfg, { pct, min, only, previousId } = {}) => { // previousId (Phase 8): compare with a chosen earlier period instead of the latest one
  pct = pct ?? cfg.comparisonThresholdPct ?? 10; min = min ?? cfg.comparisonMinAmount ?? 100;
  const prev = await PayrollPeriod.findOne({ organizationId: orgId, ...(previousId && { _id: previousId }), payrollMonth: { $lt: period.payrollMonth }, status: { $in: ['calculated', 'under_review', 'approved', 'finalized', 'locked'] } }).sort({ payrollMonth: -1 }).lean();
  const metrics = METRICS.map(([key, lbl]) => ({ key, label: lbl }));
  if (!prev) return { previous: null, metrics, totals: {}, items: [], thresholds: { pct, min } };
  const sel = '-calcHistory -attendance -leave -components';
  const f = (pid) => ({ organizationId: orgId, payrollPeriodId: pid, ...(only && { employeeId: only }) });
  const [cur, old] = await Promise.all([PayrollRecord.find(f(period._id)).select(sel).lean(), PayrollRecord.find(f(prev._id)).select(sel).lean()]);
  const idx = (a) => new Map(a.map((x) => [String(x.employeeId), x]));
  const Cm = idx(cur), Pm = idx(old);
  const totals = Object.fromEntries(METRICS.map(([k]) => [k, { current: 0, previous: 0 }]));
  const cell = (a, b) => { const d = r2(a - b); return { current: r2(a), previous: r2(b), change: d, pct: b ? r2((d / Math.abs(b)) * 100) : (a ? null : 0), significant: !!d && Math.abs(d) >= min && (b ? Math.abs(d / b) * 100 >= pct : true) }; };
  const items = [];
  for (const k of new Set([...Cm.keys(), ...Pm.keys()])) {
    const c = Cm.get(k), o = Pm.get(k), mc = c ? metricsOf(c) : null, mp = o ? metricsOf(o) : null;
    const cells = {}; let any = false, significant = !c || !o;
    for (const [m] of METRICS) { totals[m].current += mc?.[m] || 0; totals[m].previous += mp?.[m] || 0; cells[m] = cell(mc?.[m] || 0, mp?.[m] || 0); if (cells[m].change) any = true; if (cells[m].significant) significant = true; }
    const e = (c || o).employee || {};
    items.push({ employeeId: c?.employeeId || o.employeeId, code: e.code, name: e.name, department: e.department, state: !o ? 'new' : !c ? 'removed' : any ? 'changed' : 'unchanged', significant, cells, reasons: any || !c || !o ? reasonsFor(c, o, period) : [] });
  }
  items.sort((a, b) => Number(b.significant) - Number(a.significant) || String(a.code).localeCompare(String(b.code)));
  return { previous: { id: prev._id, payrollMonth: prev.payrollMonth, status: prev.status }, metrics, thresholds: { pct, min }, totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, cell(v.current, v.previous)])), items };
};

module.exports = { getConfig, financialYearOf, eligibility, computePeriod, processPeriod, summaryOf, syncStatuses, calcEmployee, salaryArrears, comparison, recoveryDue, recoveryBalance, ymd, day, r2, BLOCKING, LINKABLE };
