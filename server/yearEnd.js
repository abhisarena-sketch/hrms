// Year-End Payroll & Tax Closure (Phase 10). Reads the finalized payroll of one financial year, reconciles each employee's annual tax liability with the TDS
// that payroll deducted, and keeps its own results (YearEndClosure, YearEndTaxRecord). It contains no slab, rate, rebate or formula: the liability comes from
// statutory.annualTaxOf, the same function the monthly TDS projection uses, applied to the tax rule version each payroll record froze when it was calculated.
// Nothing here ever writes to a payroll period, payroll record, statutory record or employee tax declaration. Every query carries organizationId.
const crypto = require('crypto');
const mongoose = require('mongoose');
const { Organization, PayrollPeriod, PayrollRecord, PayrollStatutoryRecord, PayrollException, EmployeeTaxDetail, Employee, YearEndClosure, YearEndTaxRecord, CLOSED_PERIOD } = require('./models');
const S = require('./statutory');
const P = require('./payroll');
const { HttpError } = require('./lib');

const r2 = P.r2;
const sum = (xs) => xs.reduce((t, x) => t + (x || 0), 0);
const TOL = 1; // payroll deducts whole periods of rounded amounts: a difference under one rupee is rounding, not a shortfall
const FY = /^\d{4}(-\d{2})?$/;
const STAGES = [['review', 'Review'], ['reconciliation', 'Reconciliation'], ['exception_resolution', 'Exception Resolution'], ['final_approval', 'Final Approval'], ['closed', 'Year-End Closed']];
const KIND_SIGN = { recovery: 1, write_off: 1, refund: -1 }; // recovery and write-off settle a shortfall, a refund settles an excess
const fyOk = (fy) => { if (!FY.test(String(fy))) throw new HttpError(400, 'Choose a financial year such as 2026-27'); return String(fy); };
const scrub = (v) => (typeof v === 'string' ? v.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN]').replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[ID]') : v);
const SETTLED = (r) => r.status === 'reconciled';

// ---------------------------------------------------------------------------------------------
// The year as payroll recorded it: one row per employee who had tax deducted (or due) through payroll. Pure read.
// ---------------------------------------------------------------------------------------------
const latest = (xs) => xs.reduce((m, x) => Math.max(m, +new Date(x.updatedAt || 0)), 0);
const compute = async (org, fy) => {
  const periods = await PayrollPeriod.find({ organizationId: org, financialYear: fy, status: { $ne: 'cancelled' } }).select('payrollMonth status calcCount updatedAt').sort({ payrollMonth: 1 }).lean();
  const closed = periods.filter((p) => CLOSED_PERIOD.includes(p.status)), closedIds = closed.map((p) => p._id);
  const [stat, gross, details] = await Promise.all([
    PayrollStatutoryRecord.find({ organizationId: org, payrollPeriodId: { $in: closedIds } }).select('employeeId employeeCode payrollMonth payrollPeriodId updatedAt tds.inUse tds.applicable tds.regime tds.taxableIncome tds.rule tds.reason tds.invalidConfig tds.invalidRule tds.error tds.noRegime employee employer').sort({ payrollMonth: 1 }).lean(),
    PayrollRecord.aggregate([{ $match: { organizationId: org, payrollPeriodId: { $in: closedIds }, status: { $in: ['calculated', 'with_exceptions'] } } },
      { $group: { _id: '$employeeId', periods: { $sum: 1 }, gross: { $sum: '$grossEarnings' }, deductions: { $sum: '$totalDeductions' }, netPay: { $sum: '$netPay' } } }]),
    EmployeeTaxDetail.find({ organizationId: org, financialYear: fy }).lean()]);
  const grossBy = new Map(gross.map((g) => [String(g._id), g])), detailBy = new Map(details.map((d) => [String(d.employeeId), d]));
  const byEmp = new Map();
  for (const s of stat) (byEmp.get(String(s.employeeId)) || byEmp.set(String(s.employeeId), []).get(String(s.employeeId))).push(s);
  const taxed = [...byEmp.entries()].filter(([, rows]) => rows.some((r) => r.tds?.inUse));
  // whether a PAN is on file is read inside the database; the encrypted PAN itself is never loaded
  const people = await Employee.aggregate([{ $match: { organizationId: org, _id: { $in: taxed.map(([k]) => new mongoose.Types.ObjectId(k)) } } },
    { $project: { employeeId: 1, firstName: 1, lastName: 1, hasPan: { $gt: [{ $strLenCP: { $ifNull: ['$panEnc', ''] } }, 0] } } }]);
  const personBy = new Map(people.map((e) => [String(e._id), e]));

  const rows = taxed.map(([k, recs]) => {
    const e = personBy.get(k) || {}, d = detailBy.get(k) || {}, g = grossBy.get(k) || {}, prev = d.previousEmployment || {};
    const tdsRows = recs.filter((r) => r.tds?.inUse), live = tdsRows.filter((r) => r.tds.applicable), last = live[live.length - 1];
    const problems = [];
    const panOnFile = !!e.hasPan;
    if (!panOnFile && !['applied_for', 'not_available'].includes(d.panStatus)) problems.push('PAN is missing');
    if (!d.regime) problems.push('No tax regime is set for this financial year');
    for (const r of tdsRows.filter((x) => !x.tds.applicable)) problems.push(`Tax was not calculated in ${r.payrollMonth}: ${r.tds.reason || r.tds.invalidConfig || r.tds.invalidRule || r.tds.error || 'not applicable'}`);
    if (g.periods && g.periods !== recs.length) problems.push(`Statutory record missing for ${g.periods - recs.length} finalized period(s)`);
    const regimes = [...new Set(live.map((r) => r.tds.regime))];
    if (regimes.length > 1) problems.push(`The tax regime changed during the year (${regimes.join(', ')})`);
    const pending = (d.declarations || []).filter((x) => x.status === 'declared').length;
    if (pending) problems.push(`${pending} tax declaration(s) not yet accepted or rejected`);
    if ((prev.tds || 0) > 0 && !(prev.income > 0)) problems.push('Previous employer TDS is recorded without previous employer income');
    if ((prev.tds || 0) > (prev.income || 0) && prev.income > 0) problems.push('Previous employer TDS is more than previous employer income');
    const frozenRule = last?.tds.rule, rule = frozenRule?.params && { ...frozenRule.params, id: frozenRule.id, version: frozenRule.version };
    const ruleProblems = rule ? S.ruleProblems(rule) : [];
    if (rule && ruleProblems.length) problems.push(`Tax rule is not usable: ${ruleProblems.join('; ')}`);

    const taxableIncome = r2(sum(tdsRows.map((r) => r.tds.taxableIncome))), tdsDeducted = r2(sum(recs.map((r) => r.employee?.tds)));
    const incomeAdj = sum((d.adjustments || []).filter((a) => a.kind === 'income').map((a) => a.amount));
    const annualIncome = r2(taxableIncome + (prev.income || 0) + (d.otherIncome || 0) + incomeAdj);
    const totalDeducted = r2(tdsDeducted + (prev.tds || 0) + (d.taxDeductedElsewhere || 0));
    let T = null;
    if (rule && !ruleProblems.length) T = S.annualTaxOf(rule, d, annualIncome);
    const difference = T ? r2(T.annualTax - totalDeducted) : null;
    const stN = (side, key) => r2(sum(recs.map((r) => r[side]?.[key])));
    return { employeeId: k, code: e.employeeId || recs[0].employeeCode, name: `${e.firstName || ''} ${e.lastName || ''}`.trim(), regime: d.regime || last?.tds.regime || '', panOnFile, panStatus: panOnFile ? 'on_file' : d.panStatus || 'missing',
      periodsCounted: recs.length, annualEarnings: r2(g.gross), totalDeductions: r2(g.deductions), netPay: r2(g.netPay), taxableIncome, annualIncome, annualTaxableIncome: T?.annualTaxableIncome ?? null, annualTax: T?.annualTax ?? null, standardDeduction: T?.standardDeduction ?? null,
      declarations: T?.declarations ?? 0, tdsDeducted, previousEmployerIncome: r2(prev.income), previousEmployerTds: r2(prev.tds), otherIncome: r2(d.otherIncome), taxDeductedElsewhere: r2(d.taxDeductedElsewhere), incomeAdjustments: r2(incomeAdj), totalDeducted, difference, problems,
      statutory: { employee: { pf: stN('employee', 'pf'), esi: stN('employee', 'esi'), pt: stN('employee', 'pt'), lwf: stN('employee', 'lwf') }, employer: { pf: stN('employer', 'pf'), esi: stN('employer', 'esi'), lwf: stN('employer', 'lwf') } },
      refs: { rule: rule ? { id: rule.id, version: rule.version, name: frozenRule.name, regime: rule.regime, effectiveFrom: frozenRule.effectiveFrom } : null, periodIds: [...new Set(recs.map((r) => String(r.payrollPeriodId)))], taxDetailUpdatedAt: d.updatedAt || null } };
  }).sort((a, b) => String(a.code).localeCompare(String(b.code)));

  const fingerprint = crypto.createHash('sha1').update(JSON.stringify({ p: periods.map((p) => [String(p._id), p.status, p.calcCount]), s: [stat.length, latest(stat)], d: [details.length, latest(details)] })).digest('hex').slice(0, 24);
  const rules = new Map(); for (const r of rows) if (r.refs.rule) rules.set(`${r.refs.rule.id}`, r.refs.rule);
  const total = (f) => r2(sum(rows.map(f)));
  const totals = { employees: rows.length, annualEarnings: total((r) => r.annualEarnings), taxableIncome: total((r) => r.taxableIncome), annualTax: total((r) => r.annualTax), tdsDeducted: total((r) => r.tdsDeducted), difference: total((r) => r.difference),
    statutoryEmployee: total((r) => sum(Object.values(r.statutory.employee))), statutoryEmployer: total((r) => sum(Object.values(r.statutory.employer))), incompleteEmployees: rows.filter((r) => r.problems.length).length };
  const startMonth = (await Organization.findById(org).select('financialYearStartMonth').lean())?.financialYearStartMonth || 4, y0 = +fy.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => { const m = startMonth - 1 + i; return `${y0 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`; });
  const missingMonths = months.filter((m) => !periods.some((p) => p.payrollMonth === m));
  return { fy, missingMonths, periods, closedIds, pendingPeriods: periods.filter((p) => !CLOSED_PERIOD.includes(p.status)), rows, totals, fingerprint,
    refs: { rules: [...rules.values()], periods: closed.map((p) => ({ id: p._id, payrollMonth: p.payrollMonth, status: p.status, calcCount: p.calcCount })) } };
};

const openExceptions = (org, c) => PayrollException.find({ organizationId: org, payrollPeriodId: { $in: c.periods.map((p) => p._id) }, status: 'open' }).sort({ severity: 1 }).limit(2000).lean();

// ---------------------------------------------------------------------------------------------
// Mandatory checks and the stage they imply.
// ---------------------------------------------------------------------------------------------
const closureOf = (org, fy) => YearEndClosure.findOne({ organizationId: org, financialYear: fy });
const isFresh = (closure, c) => !!closure && closure.runNo > 0 && closure.fingerprint === c.fingerprint;
const checksOf = async (org, c, closure, exc) => {
  const fresh = isFresh(closure, c);
  const recs = fresh ? await YearEndTaxRecord.find({ organizationId: org, financialYear: c.fy }).select('status').lean() : [];
  const errors = exc.filter((x) => x.severity === 'error').length, bad = c.rows.filter((r) => r.problems.length).length, unsettled = recs.filter((r) => !SETTLED(r)).length;
  const items = [
    { key: 'periods', label: 'Every payroll period of the year is finalized', passed: c.closedIds.length > 0 && !c.pendingPeriods.length, detail: !c.closedIds.length ? 'No finalized payroll period in this financial year' : c.pendingPeriods.length ? `Pending: ${c.pendingPeriods.map((p) => `${p.payrollMonth} (${p.status.replace('_', ' ')})`).join(', ')}` : `${c.closedIds.length} period(s) finalized` },
    { key: 'coverage', label: 'Months of the year with payroll', passed: true, warning: !!c.missingMonths.length, detail: c.missingMonths.length ? `No payroll period for ${c.missingMonths.join(', ')}. Tax is reconciled on the payroll that exists (earlier employment is entered as previous employer income)` : 'Payroll exists for all 12 months' },
    { key: 'payroll_exceptions', label: 'No open payroll exception that needs a fix', passed: !errors, detail: errors ? `${errors} open exception(s) with errors` : exc.length ? `${exc.length} warning(s) open; they do not block closure` : 'None open' },
    { key: 'tax_information', label: 'Tax information is complete and consistent for every employee', passed: !bad, detail: bad ? `${bad} employee(s) with missing or inconsistent data` : 'Complete' },
    { key: 'reconciliation', label: 'Annual tax reconciliation was run on the current data', passed: fresh, detail: !closure?.runNo ? 'Not run' : fresh ? `Run ${closure.runNo}` : 'Payroll or tax data changed since the last run. Run it again' },
    { key: 'settlement', label: 'Every shortfall and excess is settled by an approved adjustment', passed: fresh && !unsettled, detail: !fresh ? 'Run the reconciliation first' : unsettled ? `${unsettled} employee(s) unsettled` : 'Settled' },
  ];
  return { fresh, items, ready: items.every((i) => i.passed), failing: items.filter((i) => !i.passed).map((i) => i.key) };
};
// Review -> Reconciliation -> Exception Resolution -> Final Approval -> Year-End Closed
const stageOf = (closure, ck) => {
  if (closure?.stage === 'closed') return 'closed';
  if (!closure?.runNo) return 'review';
  if (!ck.fresh) return 'reconciliation';
  return ck.ready ? 'final_approval' : 'exception_resolution';
};

// Reads the year: everything the Super Admin needs on one screen.
const review = async (org, fy) => {
  const c = await compute(org, fy), closure = await closureOf(org, fy), exc = await openExceptions(org, c), ck = await checksOf(org, c, closure, exc);
  return { c, closure, exc, ck, stage: stageOf(closure, ck) };
};

// ---------------------------------------------------------------------------------------------
// Reconciliation: stores each employee's annual tax summary. Approved adjustments survive a re-run; the difference they settle is recomputed.
// ---------------------------------------------------------------------------------------------
const settle = (difference, adjustments) => {
  const total = (k) => r2(sum((adjustments || []).filter((a) => a.kind === k).map((a) => a.amount)));
  const adjustmentsTotal = r2(total('recovery') + total('write_off') + total('refund'));
  return { adjustmentsTotal, balance: difference == null ? null : r2(difference - total('recovery') - total('write_off') + total('refund')) };
};
const statusOf = (r) => (r.problems.length ? 'incomplete' : Math.abs(r.balance) <= TOL ? 'reconciled' : r.balance > 0 ? 'shortfall' : 'excess');

const reconcile = async (org, fy, user) => {
  const c = await compute(org, fy);
  if (!c.closedIds.length) throw new HttpError(409, 'This financial year has no finalized payroll to reconcile');
  const existing = new Map((await YearEndTaxRecord.find({ organizationId: org, financialYear: fy }).lean()).map((r) => [String(r.employeeId), r]));
  const closure = (await closureOf(org, fy)) || new YearEndClosure({ organizationId: org, financialYear: fy });
  if (closure.stage === 'closed') throw new HttpError(423, `${fy} is closed. Reopen the year-end before reconciling again`);
  const runNo = (closure.runNo || 0) + 1, ops = [];
  for (const r of c.rows) {
    const old = existing.get(r.employeeId), adjustments = old?.adjustments || [], s = settle(r.difference, adjustments), problems = [...r.problems];
    if (r.difference != null && ((r.difference > 0 && s.balance < -TOL) || (r.difference < 0 && s.balance > TOL))) problems.push('Approved adjustments are now more than the difference. Review them');
    const rec = { ...r, ...s, problems, adjustments, runNo };
    rec.status = statusOf({ problems, balance: s.balance ?? 0 });
    const { employeeId, statutory: _s, ...rest } = rec;
    ops.push({ updateOne: { filter: { organizationId: org, financialYear: fy, employeeId }, update: { $set: { ...rest, employeeCode: r.code, employeeName: r.name, annualTax: r.annualTax } }, upsert: true } });
  }
  const gone = [...existing.values()].filter((o) => !c.rows.some((r) => r.employeeId === String(o.employeeId)));
  for (const o of gone) {
    if (o.adjustments?.length) ops.push({ updateOne: { filter: { _id: o._id, organizationId: org }, update: { $set: { status: 'incomplete', problems: ['This employee has no finalized payroll in the year any more; approved adjustments are kept for review'], runNo } } } });
    else ops.push({ deleteOne: { filter: { _id: o._id, organizationId: org } } });
  }
  if (ops.length) await YearEndTaxRecord.bulkWrite(ops, { ordered: false });
  const now = new Date();
  closure.set({ runNo, runAt: now, runByName: user.name, fingerprint: c.fingerprint, configRefs: c.refs, totals: c.totals });
  closure.approvedAt = undefined; closure.approvedByName = undefined; // new numbers need a new approval
  closure.history.push({ at: now, byName: user.name, action: `Reconciliation run ${runNo}`, from: closure.stage, to: closure.stage });
  const exc = await openExceptions(org, c), ck = await checksOf(org, c, closure, exc), to = stageOf(closure, ck);
  if (to !== closure.stage) { closure.history.push({ at: now, byName: user.name, action: 'Stage changed', from: closure.stage, to }); closure.stage = to; }
  await closure.save();
  return { runNo, c, ck, stage: closure.stage };
};

// An approved adjustment (recorded by the Super Admin with a reason) settles part of an employee's shortfall or excess. It never touches payroll.
const addAdjustment = async (org, fy, employeeId, { kind, amount, reason }, user) => {
  const closure = await closureOf(org, fy);
  if (closure?.stage === 'closed') throw new HttpError(423, `${fy} is closed. Reopen the year-end to record adjustments`);
  const c = await compute(org, fy);
  if (!isFresh(closure, c)) throw new HttpError(409, 'Payroll or tax data changed since the last reconciliation. Run it again first');
  const rec = await YearEndTaxRecord.findOne({ organizationId: org, financialYear: fy, employeeId });
  if (!rec) throw new HttpError(404, 'No annual tax record for this employee in this financial year');
  if (rec.problems.length) throw new HttpError(409, 'Complete the missing tax information before recording an adjustment', { problems: rec.problems.join('; ') });
  if (!KIND_SIGN[kind]) throw new HttpError(400, 'Choose recovery, refund or write-off', { kind: 'Choose recovery, refund or write-off' });
  const sign = Math.sign(rec.balance);
  if (!sign || Math.abs(rec.balance) <= TOL) throw new HttpError(409, 'This employee is already settled');
  if (sign !== KIND_SIGN[kind]) throw new HttpError(409, rec.balance > 0 ? 'A shortfall can be settled by a recovery or a write-off' : 'An excess can be settled by a refund');
  amount = r2(amount);
  if (!(amount > 0)) throw new HttpError(400, 'Enter an amount above 0', { amount: 'Enter an amount above 0' });
  if (amount > Math.abs(rec.balance) + 0.005) throw new HttpError(409, `The adjustment is more than the remaining difference of ${Math.abs(rec.balance)}`, { amount: `At most ${Math.abs(rec.balance)}` });
  const adj = { kind, amount, reason, byName: user.name, at: new Date() }, s = settle(rec.difference, [...rec.adjustments, adj]);
  const u = await YearEndTaxRecord.findOneAndUpdate({ _id: rec._id, organizationId: org, adjustmentsTotal: rec.adjustmentsTotal || 0 },
    { $push: { adjustments: adj }, $set: { ...s, status: statusOf({ problems: [], balance: s.balance }) } }, { new: true });
  if (!u) throw new HttpError(409, 'This record just changed. Reload and try again');
  // an adjustment after approval withdraws the approval; the stage follows the data
  const exc = await openExceptions(org, c), ck = await checksOf(org, c, closure, exc), to = stageOf(closure, ck), now = new Date();
  const set = { stage: to }; let withdrawn = false;
  if (closure.approvedAt) { set.approvedAt = null; set.approvedByName = null; withdrawn = true; }
  await YearEndClosure.updateOne({ _id: closure._id, organizationId: org }, { $set: set, $push: { history: { at: now, byName: user.name, action: withdrawn ? 'Approval withdrawn: adjustment recorded' : 'Adjustment recorded', from: closure.stage, to } } });
  return u;
};

// ---------------------------------------------------------------------------------------------
// Closure controls
// ---------------------------------------------------------------------------------------------
const isClosed = async (org, fy) => !!fy && !!(await YearEndClosure.exists({ organizationId: org, financialYear: fy, stage: 'closed' }));
// Used by the payroll and tax-information routes: a closed year is changed only after the Super Admin reopens it, so the closed numbers never move silently.
const assertOpen = async (org, fy) => { if (await isClosed(org, fy)) throw new HttpError(423, `The ${fy} year-end is closed. Reopen the year-end first (Payroll > Year-End)`); };
const assertOpenOn = async (org, ymd, startMonth = 4) => assertOpen(org, P.financialYearOf(ymd, startMonth));

const transition = async (org, fy, user, { action, from, to, set = {}, reason }) => {
  const now = new Date();
  const u = await YearEndClosure.findOneAndUpdate({ organizationId: org, financialYear: fy, stage: { $in: from } },
    { $set: { ...set, stage: to }, $push: { history: { at: now, byName: user.name, action, from: from[0], to, reason } } }, { new: false });
  if (!u) throw new HttpError(409, 'The year-end changed. Reload and try again');
  return u;
};

// ---------------------------------------------------------------------------------------------
// Reports: built on request from the data above and streamed to the response; no file is kept.
// ---------------------------------------------------------------------------------------------
const col = (key, label, w = 12, num = false) => ({ key, label, w, ...(num && { num: true }) });
const EMP = [col('code', 'Emp ID', 9), col('name', 'Employee', 18)];
const money = (key, label) => col(key, label, 12, true);
const REPORTS = {
  'annual-earnings': { title: 'Annual Salary and Earnings', columns: [...EMP, col('regime', 'Regime', 9), col('periodsCounted', 'Periods', 7, true), money('annualEarnings', 'Annual Gross Earnings'), money('totalDeductions', 'Total Deductions'), money('netPay', 'Net Pay'), money('taxableIncome', 'Taxable Income (payroll)')], rows: ({ c }) => c.rows },
  'employee-tds': { title: 'Employee-wise TDS', columns: [...EMP, col('regime', 'Regime', 9), money('tdsDeducted', 'TDS Deducted'), money('previousEmployerTds', 'Previous Employer TDS'), money('taxDeductedElsewhere', 'Tax Deducted Elsewhere'), money('totalDeducted', 'Total Tax Deducted')], rows: ({ c }) => c.rows },
  'tax-reconciliation': { title: 'Annual Tax Reconciliation', needsRun: true, columns: [...EMP, col('regime', 'Regime', 9), money('annualEarnings', 'Annual Earnings'), money('annualTaxableIncome', 'Taxable Income'), money('annualTax', 'Annual Tax'), money('tdsDeducted', 'TDS Deducted'), money('previousEmployerTds', 'Prev. Employer TDS'), money('difference', 'Shortfall (+) / Excess (-)'), money('adjustmentsTotal', 'Adjustments'), money('balance', 'Balance'), col('status', 'Status', 11), col('problemText', 'Issues', 30)], rows: ({ recs }) => recs.map((r) => ({ ...r, code: r.employeeCode, name: r.employeeName, problemText: r.problems.join('; ') })) },
  'statutory-summary': { title: 'Statutory Contribution Summary', columns: [...EMP, money('epf', 'PF (Employee)'), money('eesi', 'ESI (Employee)'), money('ept', 'Professional Tax'), money('elwf', 'LWF (Employee)'), money('rpf', 'PF (Employer)'), money('resi', 'ESI (Employer)'), money('rlwf', 'LWF (Employer)')],
    rows: ({ c }) => c.rows.map((r) => ({ ...r, epf: r.statutory.employee.pf, eesi: r.statutory.employee.esi, ept: r.statutory.employee.pt, elwf: r.statutory.employee.lwf, rpf: r.statutory.employer.pf, resi: r.statutory.employer.esi, rlwf: r.statutory.employer.lwf })) },
  'outstanding-declarations': { title: 'Outstanding Tax Declarations', columns: [...EMP, col('item', 'Item', 22), money('amount', 'Amount'), col('detail', 'Detail', 30)], rows: ({ c, decl }) => [
    ...decl.flatMap((d) => (d.declarations || []).filter((x) => x.status === 'declared').map((x) => { const r = c.rows.find((y) => y.employeeId === String(d.employeeId)); return { code: d.employeeCode, name: r?.name || '', item: `Declaration ${x.section || ''}`.trim(), amount: x.amount, detail: 'Not yet accepted or rejected' }; })),
    ...c.rows.flatMap((r) => r.problems.filter((p) => !/declaration/.test(p)).map((p) => ({ code: r.code, name: r.name, item: 'Missing or inconsistent data', amount: '', detail: p })))] },
  'payroll-exceptions': { title: 'Outstanding Payroll Exceptions', columns: [col('month', 'Month', 9), ...EMP, col('type', 'Type', 20), col('severity', 'Severity', 9), col('message', 'Description', 40)], rows: ({ c, exc }) => exc.map((x) => ({ month: c.periods.find((p) => String(p._id) === String(x.payrollPeriodId))?.payrollMonth, code: x.employeeCode, name: x.employeeName, type: x.code, severity: x.severity, message: x.message })) },
  'closure-status': { title: 'Financial Year Closure Status', columns: [col('check', 'Check', 40), col('result', 'Result', 10), col('detail', 'Detail', 50)], rows: ({ ck, closure, stage }) => [
    { check: 'Stage', result: STAGES.find((s) => s[0] === stage)?.[1], detail: closure?.stage === 'closed' ? `Closed ${new Date(closure.closedAt).toISOString().slice(0, 10)} by ${closure.closedByName}` : '' },
    ...ck.items.map((i) => ({ check: i.label, result: i.passed ? 'Passed' : 'Open', detail: i.detail })),
    ...(closure?.history || []).map((h) => ({ check: `${new Date(h.at).toISOString().slice(0, 10)} ${h.byName}`, result: 'History', detail: `${h.action}${h.reason ? `: ${h.reason}` : ''}` }))] },
};
const reportOf = async (org, fy, key) => {
  const def = REPORTS[key];
  if (!def) throw new HttpError(404, 'Unknown report');
  const { c, closure, exc, ck, stage } = await review(org, fy);
  let recs = [];
  if (def.needsRun) {
    if (!isFresh(closure, c)) throw new HttpError(409, closure?.runNo ? 'Payroll or tax data changed since the last reconciliation. Run it again' : 'Run the annual tax reconciliation first');
    recs = await YearEndTaxRecord.find({ organizationId: org, financialYear: fy }).sort({ employeeCode: 1 }).lean();
  }
  const decl = key === 'outstanding-declarations' ? await EmployeeTaxDetail.find({ organizationId: org, financialYear: fy, 'declarations.status': 'declared' }).lean() : [];
  const rows = def.rows({ c, closure, exc, ck, stage, recs, decl }).map((r) => Object.fromEntries(def.columns.map((x) => [x.key, scrub(r[x.key] ?? '')])));
  return { key, title: def.title, columns: def.columns, rows, financialYear: fy, stage, closed: stage === 'closed' };
};

module.exports = { fyOk, compute, review, reconcile, addAdjustment, transition, isClosed, assertOpen, assertOpenOn, checksOf, stageOf, closureOf, isFresh, openExceptions, reportOf, scrub, REPORTS, STAGES, TOL };
