// Payroll Phase 7: validation of bulk and manual payroll inputs. One function (analyse) checks a row the same way whether it came from an upload,
// the manual form or an adjustment, so the three can never disagree. Nothing here writes: the routes persist what analyse accepts.
// The payroll engine is untouched; accepted rows become ordinary payroll_inputs that payroll.js already reads.
const { Employee, CtcComponent, PayrollPeriod, PayrollInput, ACTIVE_PERIOD, CLOSED_PERIOD } = require('./models');
const P = require('./payroll');
const PC = require('./payrollConfig');
const { toDate } = require('./routes/bulk').sheet;

// Column key -> header shown in the template. The template carries no organization, name, pay or statutory columns (and an upload that has one is refused).
const COLS = { employeeId: 'Employee ID', payrollMonth: 'Payroll Month', componentCode: 'Component Code', inputType: 'Input Type', amount: 'Amount', effectiveDate: 'Effective Date', remarks: 'Remarks', referenceId: 'Reference ID' };
const REQUIRED = ['employeeId', 'payrollMonth', 'componentCode', 'inputType', 'amount', 'effectiveDate', 'remarks'];
const HEADER_OF = Object.fromEntries(Object.keys(COLS).map((k) => [COLS[k].toLowerCase().replace(/[^a-z0-9]/g, ''), k]));
const FORBIDDEN = /^(organi[sz]ation(id)?|orgid|employeename|fullname|name|gross(pay)?|net(pay)?|pf|esi|tds|salary)$/;

// What the engine understands (payroll.js: PAYROLL_INPUT_TYPES) and how each one is treated. An upload may use the first seven; the manual form also takes variable pay.
const TYPE_OF = { bonus: 'bonus', incentive: 'incentive', reimbursement: 'reimbursement', arrear: 'arrears', arrears: 'arrears', recovery: 'recovery', otherearning: 'other_earning', otherdeduction: 'other_deduction' };
const UPLOAD_LABEL = { bonus: 'Bonus', incentive: 'Incentive', reimbursement: 'Reimbursement', arrears: 'Arrear', recovery: 'Recovery', other_earning: 'Other Earning', other_deduction: 'Other Deduction' };
const LABEL = { ...UPLOAD_LABEL, variable_pay: 'Variable Pay' };
const DEDUCTIONS = ['recovery', 'other_deduction'];
const MANAGED = Object.keys(LABEL); // the input types this module lists and manages
const typeOf = (v, manual) => { const k = String(v ?? '').toLowerCase().replace(/[^a-z]/g, ''); return TYPE_OF[k] || (manual && k === 'variablepay' ? 'variable_pay' : undefined); };
// The treatment comes from the component master, never from the file: a deduction component is a deduction, everything else pays the employee.
const treatmentOf = (c) => (c.type === 'deduction' ? 'deduction' : 'earning');
const EDITABLE = ['draft', 'failed', 'calculated', 'under_review']; // same as routes/payroll.js: a period in any other status takes no input changes

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const num = (v) => { if (typeof v === 'number') return v; const s = String(v ?? '').replace(/[,\s₹]/g, ''); return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN; };
const monthOf = (v) => { const s = v instanceof Date ? v.toISOString().slice(0, 7) : str(v, 7); return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : undefined; };

// Why a period cannot take inputs, or '' when it can.
const periodBlock = (p) => (!p ? '' : EDITABLE.includes(p.status) ? '' : CLOSED_PERIOD.includes(p.status) ? `Payroll for ${p.payrollMonth} is ${p.status} and read-only. Apply a controlled adjustment to an open payroll period instead` : `Payroll for ${p.payrollMonth} is ${p.status.replace('_', ' ')}; inputs cannot be changed now`);

// -> [{ row, status: ok | error | duplicate, fields, messages, warnings, data, view }]
// items: [{ row, raw }] with raw keyed by COLS. Options: manual (allows variable pay), requireComponent, anyComponent (adjustments: any non-statutory component, whatever its direction),
// excludeInputId (an input being edited is not a duplicate of itself).
const analyse = async (orgId, items, { manual = false, requireComponent = true, anyComponent = false, excludeInputId, override = null } = {}) => {
  const clean = (v) => (v instanceof Date ? v : str(v, 120));
  const raws = items.map((x) => Object.fromEntries(Object.keys(COLS).map((k) => [k, clean(x.raw?.[k])])));
  const codes = [...new Set(raws.map((r) => String(r.employeeId).toUpperCase()).filter(Boolean))];
  const compCodes = [...new Set(raws.map((r) => String(r.componentCode).toUpperCase()).filter(Boolean))];
  const months = [...new Set(raws.map((r) => monthOf(r.payrollMonth)).filter(Boolean))];
  const [emps, comps, periods, cfg] = await Promise.all([
    Employee.find({ organizationId: orgId, employeeId: { $in: codes } }).select('employeeId firstName lastName').lean(),
    CtcComponent.find({ organizationId: orgId, code: { $in: compCodes } }).lean(),
    PayrollPeriod.find({ organizationId: orgId, payrollMonth: { $in: months }, status: { $in: ACTIVE_PERIOD } }).lean(),
    P.getConfig(orgId),
  ]);
  const empBy = new Map(emps.map((e) => [e.employeeId.toUpperCase(), e])), compBy = new Map(comps.map((c) => [c.code.toUpperCase(), c])), perBy = new Map(periods.map((p) => [p.payrollMonth, p]));
  // eligibility (joining, exit, hold, employee type) is decided once per period by the payroll engine's own rule
  const elig = new Map();
  await Promise.all(periods.map(async (p) => {
    const ids = emps.map((e) => e._id);
    const rows = ids.length ? await P.eligibility(orgId, p, cfg, ids) : [];
    elig.set(String(p._id), new Map(rows.map((r) => [String(r.e._id), r])));
  }));
  const existing = periods.length && emps.length ? await PayrollInput.find({ organizationId: orgId, payrollPeriodId: { $in: periods.map((p) => p._id) }, employeeId: { $in: emps.map((e) => e._id) }, voided: { $ne: true }, source: { $ne: 'system' }, type: { $in: MANAGED }, ...(excludeInputId && { _id: { $ne: excludeInputId } }) }).select('employeeId payrollPeriodId type componentCode amount effectiveDate referenceId').lean() : [];
  const key = (e, p, t, c, a, d) => [e, p, t, c || '', a, d].join('|');
  const inDb = new Map(), refDb = new Map();
  for (const i of existing) {
    inDb.set(key(i.employeeId, i.payrollPeriodId, i.type, i.componentCode, i.amount, i.effectiveDate && ymd(i.effectiveDate)), i);
    if (i.referenceId) refDb.set(`${i.employeeId}|${i.type}|${i.referenceId}`, i);
  }
  const cut = new Map();
  const cutoff = async (p, category) => { const k = `${p._id}|${category}`; if (!cut.has(k)) cut.set(k, await PC.checkCutoff(orgId, p, category)); return cut.get(k); };
  const seen = new Map(), seenRef = new Map();

  const out = [];
  for (const [n, { row }] of items.entries()) {
    const v = raws[n], fields = {}, dupes = [], warnings = [], data = {}, late = [];
    const err = (k, msg) => { fields[k] ??= msg; };
    for (const k of REQUIRED) if (v[k] === '' && !(k === 'componentCode' && !requireComponent)) err(k, 'Required');
    // employee: the organization is the session's; an ID that belongs to another organization is simply "not found"
    const e = v.employeeId ? empBy.get(String(v.employeeId).toUpperCase()) : undefined;
    if (v.employeeId && !e) err('employeeId', `${v.employeeId} is not an employee of this organization`);
    // period
    const month = v.payrollMonth === '' ? undefined : monthOf(v.payrollMonth);
    if (v.payrollMonth !== '' && !month) err('payrollMonth', 'Use YYYY-MM');
    const period = month ? perBy.get(month) : undefined;
    if (month && !period) err('payrollMonth', `There is no payroll period for ${month}. Create it in Payroll Periods first`);
    const blocked = periodBlock(period);
    if (blocked) err('payrollMonth', blocked);
    if (e && period && !blocked) {
      const r = elig.get(String(period._id))?.get(String(e._id));
      if (!r) err('employeeId', `${e.employeeId} joined after ${month} ended and is not part of that payroll`);
      else if (!r.eligible) err('employeeId', `${e.employeeId} is not eligible for the ${month} payroll: ${r.reasons.join('; ')}`);
    }
    // type and component: the component master decides what the money is
    const type = v.inputType === '' ? undefined : typeOf(v.inputType, manual);
    if (v.inputType !== '' && !type) err('inputType', `Use one of: ${Object.values(manual ? LABEL : UPLOAD_LABEL).join(', ')}`);
    const comp = v.componentCode ? compBy.get(String(v.componentCode).toUpperCase()) : undefined;
    let treatment;
    if (v.componentCode && !comp) err('componentCode', `${v.componentCode} is not a component in the payroll component master`);
    else if (comp) {
      treatment = treatmentOf(comp);
      if (comp.status !== 'active') err('componentCode', `${comp.code} is inactive`);
      else if (period && (ymd(comp.effectiveFrom) > ymd(period.endDate) || (comp.effectiveTo && ymd(comp.effectiveTo) < ymd(period.startDate)))) err('componentCode', `${comp.code} is not in effect for ${month}`);
      if (!fields.componentCode && type) {
        const statutory = comp.calculationType === 'statutory' || comp.statutory?.kind;
        if (['employer_contribution', 'benefit', 'employer_cost', 'informational'].includes(comp.type)) err('componentCode', `${comp.code} is a ${comp.type.replace('_', ' ')} component and cannot take a payroll input`);
        else if (statutory && comp.type === 'deduction') err('componentCode', `${comp.code} is a statutory deduction; payroll calculates it`);
        else if (!anyComponent) {
          const wantsDeduction = DEDUCTIONS.includes(type);
          if (wantsDeduction !== (treatment === 'deduction')) err('componentCode', `${comp.code} is ${treatment === 'deduction' ? 'a deduction' : 'an earning'} component and cannot be used for ${LABEL[type]}`);
          else if (type === 'reimbursement' ? !['reimbursement', 'earning'].includes(comp.type) : !wantsDeduction && comp.type !== 'earning') err('componentCode', `${LABEL[type]} needs an earning component; ${comp.code} is ${comp.type}`);
        }
      }
    }
    // amount, within the component's own limits when it has them
    let amount;
    if (v.amount !== '') {
      const a = num(v.amount);
      if (!Number.isFinite(a) || a <= 0) err('amount', 'Enter an amount greater than 0');
      else if (a > 1e9) err('amount', 'Amount is too large');
      else {
        amount = Math.round(a * 100) / 100;
        if (comp && comp.minValue != null && amount < comp.minValue) err('amount', `Below the minimum of ${comp.minValue} set for ${comp.code}`);
        if (comp && comp.maxValue != null && amount > comp.maxValue) err('amount', `Above the maximum of ${comp.maxValue} set for ${comp.code}`);
      }
    }
    // effective date: inside the period; an arrear relates to earlier work, so it only has to be on or before the period end
    const eff = v.effectiveDate === '' ? undefined : toDate(v.effectiveDate);
    if (v.effectiveDate !== '' && !eff) err('effectiveDate', 'Use YYYY-MM-DD or DD/MM/YYYY');
    else if (eff && period) {
      const d = ymd(eff);
      if (type === 'arrears' ? d > ymd(period.endDate) : d < ymd(period.startDate) || d > ymd(period.endDate)) err('effectiveDate', type === 'arrears' ? `Must be on or before ${ymd(period.endDate)}, the end of the payroll period` : `Must fall inside the ${month} payroll period (${ymd(period.startDate)} to ${ymd(period.endDate)})`);
    }
    if (v.remarks !== '' && String(v.remarks).length < 3) err('remarks', 'Give a reason of at least 3 characters');
    // cut-off for this kind of input
    if (period && type && !blocked) {
      const category = PC.categoryOf(type), c = await cutoff(period, category), kind = c.status === 'block' && override ? 'override' : c.status; // a Super Admin override turns a block into a recorded warning
      if (kind === 'block') err('payrollMonth', c.message); else if (kind !== 'ok') warnings.push(kind === 'override' ? `${c.message}; allowed by Super Admin override` : c.message);
      if (kind !== 'ok') late.push({ month, category, date: c.date, kind });
    }
    // duplicates: inside the file, and against what is already entered
    if (e && period && type && amount && eff) {
      const k = key(e._id, period._id, type, comp?.code, amount, ymd(eff));
      if (seen.has(k)) dupes.push(`Same entry as row ${seen.get(k)} in this file`); else seen.set(k, row);
      const d = inDb.get(k);
      if (d) dupes.push('The same input is already entered for this employee and period');
      if (v.referenceId) {
        const rk = `${e._id}|${type}|${v.referenceId}`;
        if (seenRef.has(rk)) dupes.push(`Reference ${v.referenceId} is already used by row ${seenRef.get(rk)} in this file`); else seenRef.set(rk, row);
        if (refDb.has(rk)) dupes.push(`Reference ${v.referenceId} is already used for this employee and input type`);
      }
    }
    treatment ??= type && (DEDUCTIONS.includes(type) ? 'deduction' : 'earning');
    const messages = Object.entries(fields).map(([k, m]) => `${COLS[k]}: ${m}`);
    const status = messages.length ? 'error' : dupes.length ? 'duplicate' : 'ok';
    if (status === 'ok') Object.assign(data, { employeeId: e._id, employeeCode: e.employeeId, payrollPeriodId: period._id, payrollMonth: month, type, componentCode: comp?.code, componentType: comp?.type, treatment, amount, effectiveDate: eff, remarks: str(v.remarks), referenceId: v.referenceId || undefined });
    out.push({ row, status, fields, messages: [...dupes, ...messages], warnings, late, data,
      view: { row, employeeId: str(v.employeeId), employeeName: e && `${e.firstName} ${e.lastName}`, payrollMonth: month || str(v.payrollMonth), componentCode: comp?.code || str(v.componentCode), inputType: type ? LABEL[type] : str(v.inputType), treatment, amount: amount ?? str(v.amount), effectiveDate: eff ? ymd(eff) : str(v.effectiveDate), remarks: str(v.remarks), referenceId: str(v.referenceId) } });
  }
  return out;
};

const summaryOf = (rows) => { const n = (s) => rows.filter((r) => r.status === s).length; return { total: rows.length, valid: n('ok'), errors: n('error'), duplicates: n('duplicate'), warnings: rows.filter((r) => r.warnings?.length).length }; };

// The fields of a payroll_inputs document for an accepted row. The component is passed to the engine (so statutory wages follow it) only where the engine
// can use it: an earning component on an earning-type input. Anything else keeps it as a reference in `data`.
const inputDoc = (orgId, d, extra = {}) => ({ organizationId: orgId, payrollPeriodId: d.payrollPeriodId, employeeId: d.employeeId, employeeCode: d.employeeCode, type: d.type, source: 'manual', amount: d.amount, effectiveDate: d.effectiveDate,
  componentCode: P.LINKABLE.includes(d.type) && d.componentType !== 'earning' ? undefined : d.componentCode, data: { component: d.componentCode, treatment: d.treatment }, remarks: d.remarks, reason: d.reason ?? d.remarks, referenceId: d.referenceId, ...extra });

module.exports = { COLS, REQUIRED, HEADER_OF, FORBIDDEN, LABEL, UPLOAD_LABEL, MANAGED, DEDUCTIONS, EDITABLE, typeOf, treatmentOf, periodBlock, analyse, summaryOf, inputDoc, monthOf, str, ymd };
