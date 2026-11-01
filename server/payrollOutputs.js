// Payroll Phase 4: payslips, reports, statutory and bank exports, disbursement tracking, accounting export and reconciliation.
// Every figure is read from the stored payroll records; nothing is recalculated here. Only metadata is stored (output history: what was made,
// its parameters, row count and a fingerprint; disbursement: status and totals). Payslip PDFs are rendered in memory per request and never written.
// Formats and account codes are configuration (PayrollConfig.outputs); this file holds only the starting layouts and the catalogs they may use.
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const { PayrollPeriod, PayrollRecord, PayrollStatutoryRecord, PayrollException, PayrollConfig, PayrollOutput, BankDisbursement, Employee, Organization, EmployeeTaxDetail, CLOSED_PERIOD } = require('./models');
const { decrypt } = require('./crypto');
const { HttpError } = require('./lib');

const FINAL = CLOSED_PERIOD; // finalized or locked: the only payrolls that produce outputs
const LIVE = ['draft', 'processing', 'calculated', 'under_review', 'approved', 'finalized', 'locked', 'failed'];
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const str = (v, max = 100) => String(v ?? '').trim().slice(0, max);

// ---------------------------------------------------------------- configuration
const BANK_COLS = { code: 'Employee ID', name: 'Employee Name', accountNumber: 'Bank Account', ifsc: 'IFSC', bankName: 'Bank', netPay: 'Net Salary', paymentDate: 'Payment Date', reference: 'Reference' };
const PF_COLS = { uan: 'UAN', name: 'Member Name', code: 'Employee ID', statutoryWage: 'Gross Wages', pfWage: 'PF Wages', employee: 'Employee Share', eps: 'EPS Share', employerPf: 'Employer PF Share', employer: 'Employer Total', adminCharge: 'EPF Admin Charge', edli: 'EDLI Contribution', edliAdminCharge: 'EDLI Admin Charge' };
const ESI_COLS = { esiNumber: 'IP Number', code: 'Employee ID', name: 'Name', wage: 'ESI Wages', employee: 'Employee Share', employer: 'Employer Share' };
const STAT_COLS = { pf: PF_COLS, esi: ESI_COLS };
const DELIMS = [',', ';', '|', '\t', '#~#'];
const DEFAULTS = {
  bank: { delimiter: ',', header: true, columns: ['code', 'name', 'accountNumber', 'ifsc', 'netPay', 'paymentDate', 'reference'] },
  statutory: {
    pf: { delimiter: ',', header: true, columns: ['uan', 'name', 'statutoryWage', 'pfWage', 'employee', 'eps', 'employerPf'] },
    esi: { delimiter: ',', header: true, columns: ['esiNumber', 'code', 'name', 'wage', 'employee', 'employer'] },
  },
  accounting: { accounts: {} }, // no account codes by default: an accounting export cannot run until they are configured
};
// Account keys a payroll amount posts to. 'component:CODE' overrides the key for one salary component.
const ACCOUNT_KEYS = { salary: 'Salary expense', bonus: 'Bonus', incentive: 'Incentive', reimbursements: 'Reimbursements', arrears: 'Arrears', adjustments: 'Adjustments',
  employerContributions: 'Employer contributions (expense)', employerContributionsPayable: 'Employer contributions (payable)', employee_statutory: 'Employee statutory deductions',
  recoveries: 'Recoveries', other_deductions: 'Other deductions', net_pay: 'Net pay (payable)' };
const COMPONENT_KEY = /^component:[A-Za-z0-9_]{1,30}$/;

const outputsOf = (cfg) => {
  const o = cfg?.outputs || {};
  return { bank: { ...DEFAULTS.bank, ...o.bank }, statutory: { pf: { ...DEFAULTS.statutory.pf, ...o.statutory?.pf }, esi: { ...DEFAULTS.statutory.esi, ...o.statutory?.esi } },
    accounting: { accounts: { ...(o.accounting?.accounts || {}) } } };
};
// Validates a configuration change: unknown columns, delimiters and account keys are refused rather than silently dropped.
const checkOutputs = (body) => {
  const errors = {};
  const cols = (path, list, catalog) => {
    if (!Array.isArray(list) || !list.length || list.some((c) => !Object.hasOwn(catalog, c))) errors[path] = `Columns must be chosen from: ${Object.keys(catalog).join(', ')}`;
  };
  const delim = (path, d) => { if (d !== undefined && !DELIMS.includes(d)) errors[path] = 'Delimiter must be one of the allowed separators'; };
  if (body.bank) { cols('bank.columns', body.bank.columns, BANK_COLS); delim('bank.delimiter', body.bank.delimiter); }
  for (const k of ['pf', 'esi']) if (body.statutory?.[k]) { cols(`statutory.${k}.columns`, body.statutory[k].columns, STAT_COLS[k]); delim(`statutory.${k}.delimiter`, body.statutory[k].delimiter); }
  if (body.accounting?.accounts) {
    for (const [k, v] of Object.entries(body.accounting.accounts)) {
      if (!(Object.hasOwn(ACCOUNT_KEYS, k) || COMPONENT_KEY.test(k))) errors[`accounting.accounts.${k}`] = 'Unknown account key';
      else if (v !== '' && (typeof v !== 'string' || v.length > 30)) errors[`accounting.accounts.${k}`] = 'Account code must be text of up to 30 characters';
    }
  }
  return errors;
};

// ---------------------------------------------------------------- files (in memory only)
const cellOf = (v, delim) => {
  let s = v == null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formula guard
  return s.includes(delim) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toFile = (cols, rows, { delimiter = ',', header = true } = {}, labels) => {
  const lines = [];
  if (header) lines.push(cols.map((c) => cellOf(labels[c], delimiter)).join(delimiter));
  for (const r of rows) lines.push(r.map((v) => cellOf(v, delimiter)).join(delimiter));
  return lines.join('\r\n') + '\r\n';
};

// ---------------------------------------------------------------- scope: which periods and records a request covers
const scope = async (org, q = {}, { statuses = LIVE } = {}) => {
  const pf = { organizationId: org, status: { $in: q.status && LIVE.includes(q.status) ? [q.status] : statuses } };
  if (q.periodId) pf._id = q.periodId;
  if (q.financialYear) pf.financialYear = str(q.financialYear, 9);
  const periods = await PayrollPeriod.find(pf).sort({ payrollMonth: 1 }).lean();
  const pmap = new Map(periods.map((p) => [String(p._id), p]));
  const rf = { organizationId: org, payrollPeriodId: { $in: periods.map((p) => p._id) } };
  if (q.employeeId) rf.employeeId = q.employeeId;
  for (const [k, path] of [['department', 'employee.department'], ['designation', 'employee.designation'], ['location', 'employee.location']]) if (q[k]) rf[path] = str(q[k]);
  const recs = periods.length ? await PayrollRecord.find(rf).lean() : [];
  recs.sort((a, b) => pmap.get(String(a.payrollPeriodId)).payrollMonth.localeCompare(pmap.get(String(b.payrollPeriodId)).payrollMonth) || String(a.employee?.code).localeCompare(String(b.employee?.code)));
  const stat = periods.length ? await PayrollStatutoryRecord.find({ organizationId: org, payrollPeriodId: { $in: periods.map((p) => p._id) }, ...(q.employeeId && { employeeId: q.employeeId }) }).lean() : [];
  const sIdx = new Map(stat.map((s) => [`${s.payrollPeriodId}|${s.employeeId}`, s]));
  return { periods, pmap, recs, sIdx, stat };
};

// ---------------------------------------------------------------- validation shared by every output
// Returns the problems that stop an output; the same checks run as a dry run from the validation endpoint.
const prepare = async (org, p) => {
  const problems = [];
  const add = (code, message, extra) => problems.push({ code, message, ...extra });
  const cfg = await PayrollConfig.findOne({ organizationId: org }).lean();
  if (!FINAL.includes(p.status)) add('not_finalized', `Payroll is ${p.status.replace('_', ' ')}. Outputs can only be generated from a finalized payroll`);
  const [recs, stat, blocking] = await Promise.all([
    PayrollRecord.find({ organizationId: org, payrollPeriodId: p._id }).lean(),
    PayrollStatutoryRecord.find({ organizationId: org, payrollPeriodId: p._id }).lean(),
    PayrollException.countDocuments({ organizationId: org, payrollPeriodId: p._id, severity: 'error', status: 'open' }),
  ]);
  const people = await Employee.find({ organizationId: org, _id: { $in: recs.map((r) => r.employeeId) } }).select('employeeId firstName lastName bank statutoryInfo').lean();
  const emp = new Map(people.map((e) => [String(e._id), e]));
  const sIdx = new Map(stat.map((s) => [`${s.payrollPeriodId}|${s.employeeId}`, s]));
  if (!recs.length) add('no_records', 'There is no payroll to generate outputs from');
  if (p.summary?.eligible != null && recs.length < p.summary.eligible) add('not_all_processed', `${p.summary.eligible - recs.length} eligible employee(s) have not been processed`);
  const failed = recs.filter((r) => r.status === 'failed').length; if (failed) add('failed_records', `${failed} employee(s) failed in the calculation`);
  if (blocking) add('open_exceptions', `${blocking} blocking payroll exception(s) are open`);
  const sIds = new Set(stat.map((s) => String(s.employeeId)));
  const noStat = recs.filter((r) => !sIds.has(String(r.employeeId))).length; if (noStat) add('statutory_incomplete', `Statutory calculation is missing for ${noStat} employee(s)`);
  const noInfo = recs.filter((r) => !r.employee?.code || !r.employee?.name).length; if (noInfo) add('missing_employee_info', `Employee ID or name is missing for ${noInfo} record(s)`);
  if (recs.some((r) => !Number.isFinite(r.netPay))) add('net_pay_missing', 'Net pay is not calculated for some records');
  return { problems, recs, stat, sIdx, emp, fmt: outputsOf(cfg), p, add };
};

const fail = (problems) => { if (problems.length) throw new HttpError(409, problems[0].message, { problems: problems.map(({ code, message, employeeCode }) => ({ code, message, employeeCode })) }); };

// ---------------------------------------------------------------- bank file
const safeDecrypt = (blob) => { try { return decrypt(blob); } catch { return null; } }; // an unreadable account is reported, never printed
const bankRows = (ctx) => {
  const rows = []; let total = 0;
  for (const r of ctx.recs.filter((x) => (x.netPay || 0) > 0)) {
    const e = ctx.emp.get(String(r.employeeId)) || {};
    const acct = e.bank?.accountEnc ? safeDecrypt(e.bank.accountEnc) : null;
    const missing = [!acct && 'bank account', !e.bank?.ifsc && 'IFSC'].filter(Boolean);
    if (missing.length) { ctx.add('missing_bank_info', `${missing.join(' and ')} missing`, { employeeCode: r.employee?.code }); continue; }
    total += r.netPay;
    rows.push({ code: r.employee.code, name: r.employee.name, accountNumber: acct, ifsc: e.bank.ifsc, bankName: e.bank.name || '', netPay: r2(r.netPay), paymentDate: ymd(ctx.p.paymentDate), reference: `${ctx.p.payrollMonth} salary` });
  }
  return { rows, total: r2(total) };
};
const bankFile = (ctx) => {
  const { rows, total } = bankRows(ctx), f = ctx.fmt.bank;
  return { text: toFile(f.columns, rows.map((r) => f.columns.map((c) => r[c])), f, BANK_COLS), count: rows.length, total };
};

// ---------------------------------------------------------------- statutory files (PF, ESI)
const statRows = (ctx, kind) => {
  const rows = [];
  for (const r of ctx.recs) {
    const sc = ctx.sIdx.get(`${ctx.p._id}|${r.employeeId}`)?.[kind];
    if (!sc?.applicable || sc.deducted === false) continue;
    const info = ctx.emp.get(String(r.employeeId))?.statutoryInfo || {};
    const id = kind === 'pf' ? info.uan : info.esiNumber;
    if (!id) { ctx.add(kind === 'pf' ? 'missing_uan' : 'missing_esi_number', `${kind === 'pf' ? 'UAN' : 'ESI number'} missing`, { employeeCode: r.employee?.code }); continue; }
    if (!/^\d+$/.test(id) || id.length !== (kind === 'pf' ? 12 : 10)) { ctx.add(kind === 'pf' ? 'invalid_uan' : 'invalid_esi_number', `${kind === 'pf' ? 'UAN must be 12 digits' : 'ESI IP number must be 10 digits'}`, { employeeCode: r.employee?.code }); continue; }
    const ncp = r.lop?.days || 0;
    const v = kind === 'pf'
      ? { uan: id, name: r.employee.name, code: r.employee.code, statutoryWage: sc.statutoryWage, pfWage: sc.pfWage, employee: sc.employee, eps: sc.eps, employerPf: sc.employerPf, employer: sc.employer, epsWageCeiling: sc.epsWageCeiling ?? sc.wageCeiling ?? null, edliWage: sc.edliWage, adminCharge: sc.adminCharge ?? 0, edli: sc.edli ?? 0, edliAdminCharge: sc.edliAdminCharge ?? 0, adminChargeMin: sc.adminChargeMin ?? 0, ncp }
      : { esiNumber: id, code: r.employee.code, name: r.employee.name, wage: sc.wage ?? sc.statutoryWage, grossWage: sc.statutoryWage, employee: sc.employee, employer: sc.employer, ncp };
    if (Object.values(v).some((x) => typeof x === 'number' && !Number.isFinite(x))) { ctx.add('invalid_contribution', 'A contribution is not a valid number', { employeeCode: r.employee?.code }); continue; }
    rows.push(v);
  }
  return rows;
};
// Portal formats. Both are fixed layouts, so they ignore the configurable columns / delimiter.
const EPS_WAGE_CEILING = 25000; // used only when the PF configuration sets no ceiling of its own
// EPFO ECR 2.0 text: UAN#~#Name#~#Gross#~#EPF wages#~#EPS wages#~#EDLI wages#~#EPF contri#~#EPS contri#~#Diff#~#NCP days#~#Refund; no header
// EPF contri = the employee's 12%, all of it to EPF. EPS contri = 8.33% of the employer's share. Diff = the rest of the employer's share (3.67%) that goes to EPF.
const ecrFile = (rows) => ({
  text: rows.map((v) => {
    const gross = Math.round(v.statutoryWage), epfWage = Math.min(Math.round(v.pfWage), gross), epsWage = Math.min(epfWage, v.epsWageCeiling ?? EPS_WAGE_CEILING); // EPF wages never above gross
    return [v.uan, String(v.name).replace(/#~#/g, ' '), gross, epfWage, epsWage, Math.min(epfWage, Math.round(v.edliWage ?? epsWage)), Math.round(v.employee), Math.round(v.eps), Math.round(v.employer) - Math.round(v.eps), Math.round(v.ncp), 0].join('#~#');
  }).join('\r\n') + '\r\n', count: rows.length });
const ESIC_HEAD = ['IP Number', 'IP Name', 'No of Days for which wages paid/payable during the month', 'Total Monthly Wages', 'Reason Code for Zero workings days(numeric only; provide 0 for all other reasons- Click on the link for reasons)', 'Last Working Day'];
const esicFile = (ctx, rows) => {
  const [y, m] = ctx.p.payrollMonth.split('-').map(Number), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const f = { delimiter: ',' };
  const lines = [ESIC_HEAD.map((h) => cellOf(h, ',')).join(','), ...rows.map((v) => {
    const days = Math.max(0, Math.ceil(dim - v.ncp - 1e-9)); // ESIC: whole days, fractions rounded up
    // IP name: letters and spaces only. Reason 0 = no special reason. A zero-day member needs ESIC's own reason code (and a last working day for some), left blank to fill in
    return [v.esiNumber, String(v.name).replace(/[^A-Za-z ]+/g, ' ').replace(/\s+/g, ' ').trim(), days, Math.round(v.grossWage), days ? 0 : '', ''].map((x) => cellOf(x, f.delimiter)).join(',');
  })];
  return { text: lines.join('\r\n') + '\r\n', count: rows.length };
};
// EPF challan: the amount payable per EPFO account, each rounded to the rupee. The admin-charge minimum applies to the establishment's total, not to each member.
const pfChallan = (rows) => {
  const sum = (k) => rows.reduce((s, v) => s + (v[k] || 0), 0), R = (n) => Math.round(r2(n));
  const adminMin = Math.max(0, ...rows.map((v) => v.adminChargeMin || 0)), admin = sum('adminCharge');
  const accounts = [
    ['A/c 01', 'EPF: employee share', R(sum('employee'))], ['A/c 01', 'EPF: employer share (3.67%)', R(sum('employer')) - R(sum('eps'))],
    ['A/c 10', 'EPS: employer pension share (8.33%)', R(sum('eps'))],
    ['A/c 02', 'EPF administration charges', rows.length && admin > 0 ? Math.max(R(admin), adminMin) : 0],
    ['A/c 21', 'EDLI contribution', R(sum('edli'))], ['A/c 22', 'EDLI administration charges', R(sum('edliAdminCharge'))],
  ];
  const total = accounts.reduce((s, a) => s + a[2], 0);
  return { text: [['Account', 'Description', 'Amount'], ...accounts, ['', 'Total payable', total]].map((l) => l.map((x) => cellOf(x, ',')).join(',')).join('\r\n') + '\r\n', count: rows.length, accounts, total };
};
const statFile = (ctx, kind, format) => {
  const f = ctx.fmt.statutory[kind], rows = statRows(ctx, kind);
  if (format === 'challan' && kind === 'pf') return pfChallan(rows);
  if (format === 'portal') return kind === 'pf' ? ecrFile(rows) : esicFile(ctx, rows);
  return { text: toFile(f.columns, rows.map((v) => f.columns.map((c) => v[c])), f, STAT_COLS[kind]), count: rows.length };
};

// ---------------------------------------------------------------- accounting export
// Every amount posts once: salary (gross less loss of pay, less amounts carved out for mapped / bonus / incentive components),
// reimbursements, arrears, adjustments and employer contributions are debits; deductions, employer contributions payable and net pay are credits.
// For each record debits equal its employer cost and credits equal its employer cost, so an unbalanced export means a record is wrong.
const accountingLines = (ctx) => {
  const acc = ctx.fmt.accounting.accounts, sums = new Map();
  const add = (side, key, amt) => { const a = r2(amt); if (a) sums.set(`${side}|${key}`, r2((sums.get(`${side}|${key}`) || 0) + a)); };
  const dr = (key, amt) => (amt >= 0 ? add('debit', key, amt) : add('credit', key, -amt));
  const cr = (key, amt) => (amt >= 0 ? add('credit', key, amt) : add('debit', key, -amt));
  for (const r of ctx.recs) {
    let carved = 0;
    for (const c of r.components || []) {
      if (c.type !== 'earning' || !c.payable) continue;
      const key = acc[`component:${c.code}`] !== undefined ? `component:${c.code}` : c.category === 'bonus' || c.category === 'incentive' ? c.category : null;
      if (key) { carved += c.payable; dr(key, c.payable); }
    }
    dr('salary', (r.grossEarnings || 0) - carved - (r.lop?.amount || 0));
    dr('reimbursements', r.earnings?.reimbursements || 0);
    dr('arrears', r.arrears || 0);
    dr('adjustments', r.adjustments || 0);
    dr('employerContributions', r.totalEmployerContributions || 0);
    cr('employerContributionsPayable', r.totalEmployerContributions || 0);
    cr('employee_statutory', r.deductions?.statutory?.total || 0);
    cr('recoveries', r.deductions?.recoveries || 0);
    cr('other_deductions', (r.deductions?.employee || 0) + (r.deductions?.other || 0));
    cr('net_pay', r.netPay || 0);
  }
  const lines = [];
  for (const [k, amount] of sums) {
    const [side, key] = k.split('|');
    const account = acc[key] || '';
    const label = ACCOUNT_KEYS[key] || key.replace('component:', 'Component ');
    if (!account) ctx.add('unmapped_account', `No account code is set for "${label}"`);
    lines.push({ account, description: label, side, amount });
  }
  const debit = r2(lines.filter((l) => l.side === 'debit').reduce((s, l) => s + l.amount, 0));
  const credit = r2(lines.filter((l) => l.side === 'credit').reduce((s, l) => s + l.amount, 0));
  return { lines, debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
};
const accountingFile = (ctx, p) => {
  const a = accountingLines(ctx);
  if (!a.balanced) ctx.add('unbalanced', 'The accounting entries do not balance; check the records before exporting');
  const rows = a.lines.map((l) => [l.account, l.description, p.payrollMonth, l.side === 'debit' ? l.amount : '', l.side === 'credit' ? l.amount : '']);
  return { text: toFile(["account", "description", "month", "debit", "credit"], rows, { delimiter: ",", header: true }, { account: "Account Code", description: "Description", month: "Payroll Month", debit: "Debit", credit: "Credit" }), lines: a.lines, debit: a.debit, credit: a.credit, balanced: a.balanced };
};

// ---------------------------------------------------------------- reconciliation
const reconcile = async (ctx, org, p) => {
  const sum = (f) => r2(ctx.recs.reduce((s, r) => s + (Number(f(r)) || 0), 0));
  const totals = { gross: sum((r) => r.grossEarnings), deductions: sum((r) => r.totalDeductions), netPay: sum((r) => r.netPay), employerContributions: sum((r) => r.totalEmployerContributions), employerCost: sum((r) => r.employerCost) };
  const disb = await BankDisbursement.findOne({ organizationId: org, payrollPeriodId: p._id }).lean();
  const bank = disb?.fileGeneratedAt ? disb.totalAmount : null;
  const acc = accountingLines(ctx);
  const flags = [];
  if (bank == null) flags.push('No bank file has been generated yet, so the disbursement amount is not available');
  else if (Math.abs(bank - totals.netPay) >= 0.01) flags.push(`Bank file total differs from net pay by ${r2(bank - totals.netPay)}`);
  if (Math.abs(acc.debit - totals.employerCost) >= 0.01) flags.push(`Accounting debits differ from employer cost by ${r2(acc.debit - totals.employerCost)}`);
  if (!acc.balanced) flags.push(`Accounting entries do not balance (debits ${acc.debit}, credits ${acc.credit})`);
  return { totals, bankAmount: bank, accountingAmount: acc.debit, differences: { bank: bank == null ? null : r2(bank - totals.netPay), accounting: r2(acc.debit - totals.employerCost), balance: r2(acc.debit - acc.credit) }, flags, status: flags.length ? 'discrepancies' : 'reconciled' };
};

// ---------------------------------------------------------------- payslip (generated on request, never stored)
const LOGO = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/; // PDF can only embed PNG and JPEG
const money = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// The earning and deduction lines of one payroll record. The payslip and its year-to-date column are both built from these.
const linesOf = (r, s) => {
  const comps = r.components || [];
  const earnings = comps.filter((c) => c.type === 'earning' && c.payable).map((c) => ({ name: c.name, amount: r2(c.payable) }));
  if (r.lop?.amount) earnings.push({ name: 'Loss of pay', amount: -r2(r.lop.amount) });
  if (r.earnings?.reimbursements) earnings.push({ name: 'Reimbursements', amount: r2(r.earnings.reimbursements) });
  if (r.arrears) earnings.push({ name: 'Arrears', amount: r2(r.arrears) });
  if (r.adjustments) earnings.push({ name: 'Adjustments', amount: r2(r.adjustments) });
  const deductions = comps.filter((c) => c.type === 'deduction' && !c.statutory && c.payable).map((c) => ({ name: c.name, amount: r2(c.payable) }));
  if (r.deductions?.other) deductions.push({ name: 'Other deductions', amount: r2(r.deductions.other) });
  if (r.deductions?.recoveries) deductions.push({ name: 'Recoveries', amount: r2(r.deductions.recoveries) });
  const statutory = [['pf', 'Provident Fund'], ['esi', 'ESI'], ['pt', 'Professional Tax'], ['lwf', 'Labour Welfare Fund'], ['tds', 'Income Tax (TDS)']]
    .map(([k, label]) => ({ name: label, amount: r2(s?.employee?.[k]) })).filter((x) => x.amount);
  const employer = [...comps.filter((c) => c.type === 'employer_contribution' && c.payable).map((c) => ({ name: c.name, amount: r2(c.payable) })),
    ...[['pf', 'Employer PF (incl. EPS)'], ['esi', 'Employer ESI'], ['lwf', 'Employer LWF']].map(([k, label]) => ({ name: label, amount: r2(s?.employer?.[k]) }))].filter((x) => x.amount);
  return { earnings, deductions, statutory, employer };
};

const payslipOf = async (org, p, employeeId) => {
  const [r, s, e, o, fyPeriods] = await Promise.all([ // read-only: the payslip never recalculates or writes anything
    PayrollRecord.findOne({ organizationId: org, payrollPeriodId: p._id, employeeId }).lean(),
    PayrollStatutoryRecord.findOne({ organizationId: org, payrollPeriodId: p._id, employeeId }).lean(),
    Employee.findOne({ organizationId: org, _id: employeeId }).select('bank statutoryInfo').lean(),
    Organization.findById(org).select('name legalName logo').lean(),
    PayrollPeriod.find({ organizationId: org, financialYear: p.financialYear, payrollMonth: { $lte: p.payrollMonth }, status: { $in: FINAL } }).select('_id').lean(),
  ]);
  if (!r) throw new HttpError(404, 'Payslip not found for this payroll');
  const { earnings, deductions, statutory, employer } = linesOf(r, s);
  // year to date: this payslip plus the finalized months of the same financial year before it
  const ids = [...new Set([...fyPeriods.map((x) => String(x._id)), String(p._id)])];
  const [recs, stats] = await Promise.all([PayrollRecord.find({ organizationId: org, employeeId, payrollPeriodId: { $in: ids } }).lean(), PayrollStatutoryRecord.find({ organizationId: org, employeeId, payrollPeriodId: { $in: ids } }).lean()]);
  const earned = new Map(), deducted = new Map(), ytdTotals = { gross: 0, deductions: 0, netPay: 0 };
  const add = (m, it) => m.set(it.name, r2((m.get(it.name) || 0) + it.amount));
  for (const x of recs) {
    const l = linesOf(x, stats.find((y) => String(y.payrollPeriodId) === String(x.payrollPeriodId)));
    l.earnings.forEach((it) => add(earned, it)); [...l.deductions, ...l.statutory].forEach((it) => add(deducted, it));
    ytdTotals.gross = r2(ytdTotals.gross + x.grossEarnings); ytdTotals.deductions = r2(ytdTotals.deductions + x.totalDeductions); ytdTotals.netPay = r2(ytdTotals.netPay + x.netPay);
  }
  // a line that was nil this month but had an amount earlier in the year still shows, so the year-to-date column adds up
  const withYtd = (items, m) => [...items.map((it) => ({ ...it, ytd: m.get(it.name) ?? it.amount })), ...[...m].filter(([name]) => !items.some((it) => it.name === name)).map(([name, ytd]) => ({ name, amount: 0, ytd }))];
  const logo = o?.logo && LOGO.exec(o.logo);
  const lopDays = Number(r.lop?.days) || 0;
  return {
    company: { name: o?.legalName || o?.name || '', logo: logo ? Buffer.from(logo[2], 'base64') : null },
    employee: { code: r.employee?.code, name: r.employee?.name, designation: r.employee?.designation || '', department: r.employee?.department || '', location: r.employee?.location || '',
      dateOfJoining: ymd(r.employee?.dateOfJoining), bankName: e?.bank?.name || '', account: e?.bank?.accountHint ? `XXXXXX${e.bank.accountHint}` : '', ifsc: e?.bank?.ifsc || '',
      pfNumber: e?.statutoryInfo?.pfNumber || '', uan: e?.statutoryInfo?.uan || '' },
    period: { payrollMonth: p.payrollMonth, financialYear: p.financialYear, startDate: ymd(p.startDate), endDate: ymd(p.endDate), paymentDate: ymd(p.paymentDate),
      lopDays, paidDays: Math.max(0, r2((r.proration?.employedDays ?? r.proration?.fixedDays ?? 30) - lopDays)) },
    earnings: withYtd(earnings, earned), ...(() => { const left = new Map(deducted); const take = (items) => { const out = items.map((it) => ({ ...it, ytd: left.get(it.name) ?? it.amount })); items.forEach((it) => left.delete(it.name)); return out; }; const d1 = take(deductions), st = take(statutory); return { deductions: d1, statutory: [...st, ...[...left].map(([name, ytd]) => ({ name, amount: 0, ytd }))] }; })(), employer, ytdTotals,
    totals: { gross: r2(r.grossEarnings), lop: r2(r.lop?.amount), deductions: r2(r.totalDeductions), netPay: r2(r.netPay), employerContributions: r2(r.totalEmployerContributions), employerCost: r2(r.employerCost) },
  };
};

// Amount in words, Indian grouping: "Indian Rupee Seventy Seven Thousand Only"
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const words = (n) => {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`;
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${words(n % 100)}` : ''}`;
  const [unit, name] = [[1e7, 'Crore'], [1e5, 'Lakh'], [1e3, 'Thousand']].find(([u]) => n >= u);
  return `${words(Math.floor(n / unit))} ${name}${n % unit ? ` ${words(n % unit)}` : ''}`;
};
const inWords = (v) => {
  const a = Math.abs(Number(v) || 0), rs = Math.floor(a), ps = Math.round((a - rs) * 100);
  return `Indian Rupee ${words(rs) || 'Zero'}${ps ? ` and ${words(ps)} Paise` : ''} Only`;
};

// PDF's built-in fonts have no rupee sign, so it is drawn: two bars, a bowl and a leg.
const rupee = (doc, x, y, h, color) => {
  const w = h * 0.62;
  doc.save().lineWidth(h * 0.11).lineCap('butt').strokeColor(color)
    .moveTo(x, y).lineTo(x + w, y).stroke()
    .moveTo(x, y + h * 0.2).lineTo(x + w, y + h * 0.2).stroke()
    .moveTo(x + w * 0.12, y).lineTo(x + w * 0.4, y).bezierCurveTo(x + w * 1.0, y, x + w * 1.0, y + h * 0.5, x + w * 0.4, y + h * 0.5).lineTo(x + w * 0.05, y + h * 0.5).stroke()
    .moveTo(x + w * 0.2, y + h * 0.46).lineTo(x + w * 0.9, y + h).stroke().restore();
};
// An amount with the rupee sign, its right edge at `right`.
const amount = (doc, v, right, y, { size = 9, bold = false, color = '#111827' } = {}) => {
  const t = money(Math.abs(v)), h = size * 0.7;
  doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color);
  const w = doc.widthOfString(t);
  doc.text(t, right - w, y, { lineBreak: false });
  const x = right - w - h * 0.62 - size * 0.25;
  rupee(doc, x, y + size * 0.14, h, color);
  if (v < 0) doc.text('-', x - size * 0.5, y, { lineBreak: false });
};

const renderPayslip = (d) => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Payslip', Author: 'Roy Legal HRMS' } });
  const out = [];
  doc.on('data', (c) => out.push(c)); doc.on('end', () => resolve(Buffer.concat(out))); doc.on('error', reject);
  const L = 40, R = doc.page.width - 40, CW = R - L, INK = '#111827', MUTED = '#6B7280', LINE = '#E5E7EB', GREEN = '#1F7A4D', TINT = '#EAF6EE', EDGE = '#BFE3CB';
  const text = (t, x, y, o = {}) => doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size || 9).fillColor(o.color || INK).text(String(t), x, y, { lineBreak: false, ...o.opts });
  const dmy = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');
  const month = new Date(`${d.period.payrollMonth}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const rule = (y, dash) => { doc.save().lineWidth(0.6).strokeColor(LINE); if (dash) doc.dash(2, { space: 2 }); doc.moveTo(L, y).lineTo(R, y).stroke().restore(); };

  // header: company on the left, the month on the right
  let nameX = L;
  if (d.company.logo) { try { doc.image(d.company.logo, L, 34, { fit: [80, 40] }); nameX = L + 90; } catch { /* an unreadable logo is left out; the payslip is still complete */ } }
  text(d.company.name, nameX, 42, { bold: true, size: 15, opts: { width: 320 } });
  text('Payslip For the Month', R - 180, 36, { size: 8, color: MUTED, opts: { width: 180, align: 'right' } });
  text(month, R - 180, 48, { bold: true, size: 13, opts: { width: 180, align: 'right' } });
  rule(82);

  // employee summary on the left, net pay and days on the right
  const e = d.employee;
  text('EMPLOYEE SUMMARY', L, 96, { bold: true, size: 7.5, color: MUTED, opts: { characterSpacing: 0.6 } });
  const row = (k, v, y) => { text(k, L, y, { color: MUTED }); text(`:  ${v || '—'}`, L + 100, y, { opts: { width: 200 } }); };
  [['Employee Name', e.name], ['Designation', e.designation], ['Employee ID', e.code], ['Date of Joining', dmy(e.dateOfJoining)], ['Pay Period', month], ['Pay Date', dmy(d.period.paymentDate)]].forEach(([k, v], i) => row(k, v, 114 + i * 17));
  const bx = 335, bw = R - bx;
  doc.save().roundedRect(bx, 94, bw, 100, 5).lineWidth(0.8).fillAndStroke(TINT, EDGE).restore();
  amount(doc, d.totals.netPay, R - 16, 106, { size: 19, bold: true, color: INK });
  text('Employee Net Pay', bx + 16, 134, { size: 8, color: MUTED });
  doc.save().lineWidth(0.6).strokeColor(EDGE).dash(2, { space: 2 }).moveTo(bx + 12, 154).lineTo(R - 12, 154).stroke().restore();
  text('Paid Days', bx + 16, 166, { color: MUTED }); text(`:  ${d.period.paidDays}`, bx + 70, 166, { bold: true });
  text('LOP Days', bx + 118, 166, { color: MUTED }); text(`:  ${d.period.lopDays}`, bx + 166, 166, { bold: true });
  rule(222, true);
  row('PF A/C Number', e.pfNumber, 232); row('UAN', e.uan, 249);

  // earnings and deductions side by side, each with amount and year to date
  const earn = d.earnings, ded = [...d.deductions, ...d.statutory];
  const n = Math.max(earn.length, ded.length, 1), HEAD = 24, RH = 21, TOP = 282, GAP = 14, TW = (CW - GAP) / 2;
  const table = (x, title, items, total, ytdTotal) => {
    doc.save().rect(x, TOP, TW, HEAD).fill('#F3F4F6').restore();
    text(title, x + 10, TOP + 8, { bold: true, size: 7.5, color: MUTED, opts: { characterSpacing: 0.6 } });
    text('AMOUNT', x + TW * 0.4, TOP + 8, { bold: true, size: 7.5, color: MUTED, opts: { width: TW * 0.23, align: 'right', characterSpacing: 0.6 } });
    text('YTD', x + TW * 0.76, TOP + 8, { bold: true, size: 7.5, color: MUTED, opts: { width: TW * 0.24 - 10, align: 'right', characterSpacing: 0.6 } });
    items.forEach((it, i) => {
      const y = TOP + HEAD + i * RH + 6;
      text(it.name, x + 10, y, { opts: { width: TW * 0.32 } });
      amount(doc, it.amount, x + TW * 0.63, y); amount(doc, it.ytd, x + TW - 10, y, { color: MUTED });
    });
    const ty = TOP + HEAD + n * RH;
    doc.save().rect(x, ty, TW, RH + 2).fill('#F9FAFB').restore();
    text(title === 'EARNINGS' ? 'Gross Earnings' : 'Total Deductions', x + 10, ty + 7, { bold: true });
    amount(doc, total, x + TW * 0.63, ty + 7, { bold: true }); amount(doc, ytdTotal, x + TW - 10, ty + 7, { bold: true, color: MUTED });
    doc.save().roundedRect(x, TOP, TW, HEAD + n * RH + RH + 2, 4).lineWidth(0.8).strokeColor(LINE).stroke().restore();
  };
  const sum = (items, k) => items.reduce((t, x) => t + x[k], 0);
  table(L, 'EARNINGS', earn, sum(earn, 'amount'), sum(earn, 'ytd'));
  table(L + TW + GAP, 'DEDUCTIONS', ded, sum(ded, 'amount'), sum(ded, 'ytd'));

  // net payable and amount in words
  const ny = TOP + HEAD + n * RH + RH + 2 + 18;
  doc.save().roundedRect(L, ny, CW, 44, 5).lineWidth(0.8).fillAndStroke(TINT, EDGE).restore();
  text('TOTAL NET PAYABLE', L + 16, ny + 10, { bold: true, size: 10 });
  text('Gross Earnings - Total Deductions', L + 16, ny + 26, { size: 8, color: MUTED });
  amount(doc, d.totals.netPay, R - 16, ny + 14, { size: 14, bold: true, color: GREEN });
  text(`Amount In Words : ${inWords(d.totals.netPay)}`, L, ny + 62, { opts: { width: CW, align: 'center' } });
  text('-- This document is system generated, hence signature is not required. --', L, doc.page.height - 62, { size: 7.5, color: MUTED, opts: { width: CW, align: 'center' } });
  doc.end();
});

// ---------------------------------------------------------------- reports
const BASE = ['Month', 'Employee ID', 'Name', 'Department', 'Designation', 'Location', 'Payroll Status'];
const base = (r, p) => [p.payrollMonth, r.employee?.code, r.employee?.name, r.employee?.department || '', r.employee?.designation || '', r.employee?.location || '', p.status];
const compRows = (r, p, type, pred = () => true) => (r.components || []).filter((c) => c.type === type && c.payable && pred(c)).map((c) => [...base(r, p), c.name, c.code, c.category || '', r2(c.payable)]);
const residual = (r, p, label, amount) => (r2(amount) ? [[...base(r, p), label, '', '', r2(amount)]] : []);
const COMP_COLS = [...BASE, 'Component', 'Code', 'Category', 'Amount'];
const SUMMARY_COLS = [...BASE, 'Gross Earnings', 'Loss of Pay', 'Reimbursements', 'Arrears', 'Adjustments', 'Deductions', 'Employer Contributions', 'Net Pay', 'Employer Cost'];
const summaryRow = (r, p) => [...base(r, p), r2(r.grossEarnings), r2(r.lop?.amount), r2(r.earnings?.reimbursements), r2(r.arrears), r2(r.adjustments), r2(r.totalDeductions), r2(r.totalEmployerContributions), r2(r.netPay), r2(r.employerCost)];
const statRep = (kind, cols) => ({ title: `Statutory Deductions: ${kind.toUpperCase()}`, columns: [...BASE, 'State', ...cols.map((c) => c[0])], rows: (ctx) => ctx.recs.flatMap((r) => {
  const p = ctx.pmap.get(String(r.payrollPeriodId)), s = ctx.sIdx.get(`${r.payrollPeriodId}|${r.employeeId}`), sc = s?.[kind];
  return sc?.applicable && sc.deducted !== false ? [[...base(r, p), s.state || '', ...cols.map((c) => c[1](sc, s))]] : []; }) });
const REPORTS = {
  register: { title: 'Payroll Register', columns: SUMMARY_COLS, rows: (ctx) => ctx.recs.map((r) => summaryRow(r, ctx.pmap.get(String(r.payrollPeriodId)))) },
  employee: { title: 'Employee-wise Payroll', columns: SUMMARY_COLS, rows: (ctx) => ctx.recs.slice().sort((a, b) => String(a.employee?.code).localeCompare(String(b.employee?.code)) || ctx.pmap.get(String(a.payrollPeriodId)).payrollMonth.localeCompare(ctx.pmap.get(String(b.payrollPeriodId)).payrollMonth)).map((r) => summaryRow(r, ctx.pmap.get(String(r.payrollPeriodId)))) },
  earnings: { title: 'Earnings Report', columns: COMP_COLS, rows: (ctx) => ctx.recs.flatMap((r) => compRows(r, ctx.pmap.get(String(r.payrollPeriodId)), 'earning')) },
  deductions: { title: 'Deduction Report', columns: COMP_COLS, rows: (ctx) => ctx.recs.flatMap((r) => { const p = ctx.pmap.get(String(r.payrollPeriodId)); const st = (r.components || []).filter((c) => c.type === 'deduction' && c.statutory && c.payable).reduce((s, c) => s + c.payable, 0);
    return [...compRows(r, p, 'deduction'), ...residual(r, p, 'Statutory deductions (not in components)', (r.deductions?.statutory?.total || 0) - st), ...residual(r, p, 'Other deductions', r.deductions?.other), ...residual(r, p, 'Recoveries', r.deductions?.recoveries)]; }) },
  'net-pay': { title: 'Net Pay Report', columns: [...BASE, 'Gross Earnings', 'Total Deductions', 'Net Pay'], rows: (ctx) => ctx.recs.map((r) => [...base(r, ctx.pmap.get(String(r.payrollPeriodId))), r2(r.grossEarnings), r2(r.totalDeductions), r2(r.netPay)]) },
  'employer-contributions': { title: 'Employer Contribution Report', columns: COMP_COLS, rows: (ctx) => ctx.recs.flatMap((r) => { const p = ctx.pmap.get(String(r.payrollPeriodId)); const st = (r.components || []).filter((c) => c.type === 'employer_contribution' && c.payable).reduce((s, c) => s + c.payable, 0);
    return [...compRows(r, p, 'employer_contribution'), ...residual(r, p, 'Statutory employer contributions (not in components)', (r.totalEmployerContributions || 0) - st)]; }) },
  'employer-cost': { title: 'Employer Cost Report', columns: [...BASE, 'Gross Earnings', 'Employer Contributions', 'Employer Cost'], rows: (ctx) => ctx.recs.map((r) => [...base(r, ctx.pmap.get(String(r.payrollPeriodId))), r2(r.grossEarnings), r2(r.totalEmployerContributions), r2(r.employerCost)]) },
  bonus: { title: 'Bonus Report', columns: COMP_COLS, rows: (ctx) => ctx.recs.flatMap((r) => compRows(r, ctx.pmap.get(String(r.payrollPeriodId)), 'earning', (c) => c.category === 'bonus')) },
  incentive: { title: 'Incentive Report', columns: COMP_COLS, rows: (ctx) => ctx.recs.flatMap((r) => compRows(r, ctx.pmap.get(String(r.payrollPeriodId)), 'earning', (c) => c.category === 'incentive')) },
  arrears: { title: 'Arrears Report', columns: [...BASE, 'Arrear Type', 'Component', 'Amount', 'Reason'], rows: (ctx) => ctx.recs.flatMap((r) => (r.arrearLines || []).map((a) => [...base(r, ctx.pmap.get(String(r.payrollPeriodId))), a.arrearType, a.componentCode || '', r2(a.amount), a.reason || ''])) },
  recovery: { title: 'Recovery Report', columns: [...BASE, 'Recovery Type', 'Mode', 'Deducted', 'Balance After'], rows: (ctx) => ctx.recs.flatMap((r) => (r.recoveryLines || []).map((l) => [...base(r, ctx.pmap.get(String(r.payrollPeriodId))), l.recoveryType, l.mode, r2(l.amount), l.balanceAfter ?? ''])) },
  lop: { title: 'Loss of Pay Report', columns: [...BASE, 'LOP Days', 'LOP Amount', 'Absent Days', 'Unpaid Leave Days'], rows: (ctx) => ctx.recs.filter((r) => r.lop?.days > 0).map((r) => [...base(r, ctx.pmap.get(String(r.payrollPeriodId))), r.lop.days, r2(r.lop.amount), r.lop.sources?.attendanceAbsent ?? 0, r.lop.sources?.unpaidLeave ?? 0]) },
  'statutory-pf': statRep('pf', [['Wage', (sc) => sc.statutoryWage], ['Employee Share', (sc) => sc.employee], ['Employer Share', (sc) => sc.employer], ['EPS Share', (sc) => sc.eps], ['Employer EPF Share', (sc) => sc.employerPf], ['EPF Admin Charge', (sc) => sc.adminCharge ?? 0], ['EDLI', (sc) => sc.edli ?? 0], ['EDLI Admin Charge', (sc) => sc.edliAdminCharge ?? 0]]),
  'statutory-esi': statRep('esi', [['Wage', (sc) => sc.wage ?? sc.statutoryWage], ['Employee Share', (sc) => sc.employee], ['Employer Share', (sc) => sc.employer]]),
  'statutory-pt': statRep('pt', [['Amount', (sc) => sc.amount]]),
  'statutory-lwf': statRep('lwf', [['Employee Share', (sc) => sc.employee], ['Employer Share', (sc) => sc.employer]]),
  'statutory-tds': statRep('tds', [['Regime', (sc) => sc.regime || ''], ['Taxable Income', (sc) => sc.taxableIncome ?? ''], ['Tax Deducted', (sc) => sc.current ?? ''], ['Remaining Tax', (sc) => sc.remainingTax ?? '']]),
};
// Reports are long-form: one row per component / arrear / recovery, so the columns never depend on which components exist.
const reportKeys = () => Object.keys(REPORTS);
const reportOf = async (org, key, q) => {
  const def = REPORTS[key];
  const ctx = await scope(org, q);
  return { key, title: def.title, columns: def.columns, rows: def.rows(ctx), periodIds: ctx.periods.map((p) => p._id), periods: ctx.periods.map((p) => ({ id: p._id, payrollMonth: p.payrollMonth, status: p.status })) };
};

// ---------------------------------------------------------------- tax and employee summaries
const taxSummary = async (org, fy, employeeId) => {
  const f = { organizationId: org, financialYear: fy, finalized: true, ...(employeeId && { employeeId }) };
  const stat = await PayrollStatutoryRecord.find(f).sort({ payrollMonth: 1 }).lean();
  const by = new Map();
  for (const s of stat) { if (!s.tds?.inUse) continue; const k = String(s.employeeId); const o = by.get(k) || { employeeId: s.employeeId, employeeCode: s.employeeCode, taxableIncome: 0, taxDeducted: 0, periods: 0, latest: null }; o.taxableIncome = r2(o.taxableIncome + (s.tds.taxableIncome || 0)); o.taxDeducted = r2(o.taxDeducted + (s.tds.current || 0)); o.periods++; o.latest = s.tds; by.set(k, o); }
  const people = await Employee.find({ organizationId: org, _id: { $in: [...by.values()].map((o) => o.employeeId) } }).select('employeeId firstName lastName').lean();
  const names = new Map(people.map((e) => [String(e._id), `${e.firstName} ${e.lastName}`]));
  const decl = await EmployeeTaxDetail.find({ organizationId: org, financialYear: fy, employeeId: { $in: [...by.keys()] } }).lean();
  const dIdx = new Map(decl.map((d) => [String(d.employeeId), d]));
  return [...by.entries()].map(([k, o]) => { const t = o.latest, d = dIdx.get(k); return { employeeId: o.employeeId, code: o.employeeCode, name: names.get(k) || '', financialYear: fy, regime: t.regime || d?.regime || '', periodsCounted: o.periods,
    taxableIncome: o.taxableIncome, taxDeducted: o.taxDeducted, remainingTax: t.remainingTax ?? null, estimatedAnnualTax: t.estimatedAnnualTax ?? null, annualTaxableIncome: t.annualTaxableIncome ?? null,
    previousEmployer: t.incomeBreakdown?.previousEmployer ?? 0, previousEmployerTds: t.previousEmployerTds ?? 0, otherIncome: t.incomeBreakdown?.otherIncome ?? 0, declarations: t.declarations ?? 0,
    declared: (d?.declarations || []).filter((x) => x.status !== 'rejected').reduce((s, x) => s + (x.amount || 0), 0), }; });
};
const employeeSummary = async (org, employeeId, fy) => {
  const { periods, recs } = await scope(org, { employeeId, financialYear: fy }, { statuses: FINAL });
  const pmap = new Map(periods.map((p) => [String(p._id), p]));
  const history = recs.map((r) => ({ periodId: r.payrollPeriodId, payrollMonth: pmap.get(String(r.payrollPeriodId)).payrollMonth, status: pmap.get(String(r.payrollPeriodId)).status, netPay: r2(r.netPay) }));
  const sum = (f) => r2(recs.reduce((s, r) => s + (Number(f(r)) || 0), 0));
  const annual = { gross: sum((r) => r.grossEarnings), deductions: sum((r) => r.totalDeductions), netPay: sum((r) => r.netPay), employerContributions: sum((r) => r.totalEmployerContributions), periods: recs.length };
  const tax = (await taxSummary(org, fy, employeeId))[0] || null;
  return { financialYear: fy, latest: history.length ? history[history.length - 1] : null, history, annual, tax };
};

// ---------------------------------------------------------------- disbursement tracking
const BANK_FLOW = {
  file_generated: { from: ['ready', 'failed'], needs: [] },
  submitted: { from: ['file_generated', 'failed'], needs: ['bankFileReference'] },
  processing: { from: ['submitted'], needs: [] },
  paid: { from: ['submitted', 'processing'], needs: ['paymentDate', 'paymentReference'] },
  failed: { from: ['submitted', 'processing'], needs: ['remarks'] },
  cancelled: { from: ['ready', 'file_generated', 'failed'], needs: ['remarks'] },
};
const disbursementFor = async (org, p) => BankDisbursement.findOneAndUpdate({ organizationId: org, payrollPeriodId: p._id },
  { $setOnInsert: { payrollMonth: p.payrollMonth, financialYear: p.financialYear, status: 'ready' } }, { upsert: true, returnDocument: 'after' }).lean();
const disbursementView = (d) => d && ({ id: d._id, status: d.status, outdated: !!d.outdated, employeeCount: d.employeeCount ?? null, totalAmount: d.totalAmount ?? null, fileFormat: d.fileFormat || null, fileGeneratedAt: d.fileGeneratedAt || null,
  fileGeneratedByName: d.fileGeneratedByName || null, paymentDate: d.paymentDate || null, paymentReference: d.paymentReference || null, bankFileReference: d.bankFileReference || null, remarks: d.remarks || null, history: d.history || [] });

// A reopened payroll changes what the outputs say: reports and exports made before are outdated, and a bank file not yet acted on must be made again.
const outdate = async (org, periodId, reason) => {
  await PayrollOutput.updateMany({ organizationId: org, periodIds: periodId, status: 'current' }, { status: 'outdated', outdatedAt: new Date(), outdatedReason: reason });
  await BankDisbursement.updateOne({ organizationId: org, payrollPeriodId: periodId, status: { $in: ['ready', 'file_generated', 'failed'] } },
    { status: 'ready', outdated: true, $push: { history: { to: 'ready', at: new Date(), note: reason } } });
  await BankDisbursement.updateOne({ organizationId: org, payrollPeriodId: periodId, status: { $nin: ['ready', 'file_generated', 'failed'] } }, { outdated: true });
};

const outputRecord = (req, p, { kind, key, label, parameters = {}, rowCount = 0, fingerprint, periodIds }) => PayrollOutput.create({
  organizationId: req.org, periodIds: periodIds || [p._id], payrollMonth: p?.payrollMonth, financialYear: p?.financialYear, kind, key, label, parameters, rowCount, fingerprint, generatedAt: new Date(), generatedBy: req.user._id, generatedByName: req.user.name,
});

module.exports = { LIVE, FINAL, r2, ymd, sha, str, outputsOf, checkOutputs, toFile, scope, prepare, fail, bankRows, bankFile, statFile, statRows, accountingLines, accountingFile, reconcile,
  payslipOf, renderPayslip, reportKeys, reportOf, REPORTS, taxSummary, employeeSummary, disbursementFor, disbursementView, BANK_FLOW, outdate, outputRecord, BANK_COLS, STAT_COLS, ACCOUNT_KEYS };
