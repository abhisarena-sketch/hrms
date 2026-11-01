// Payroll Phase 4: payslips, reports, statutory and bank exports, disbursement tracking, accounting export, reconciliation and tax summaries.
// Super Admin holds every output (payrollManage). An employee may download only their own payslip, and only of a finalized payroll.
// Nothing generated here is stored: payslip PDFs and export files are built per request and sent back; only metadata is kept (output history, disbursement status).
const crypto = require('crypto');
const router = require('express').Router();
const { PayrollPeriod, PayrollConfig, BankDisbursement, Employee, PayrollOutput } = require('../models');
const { encrypt } = require('../crypto');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId } = require('../lib');
const P = require('../payroll');
const O = require('../payrollOutputs');
const PC = require('../payrollConfig');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const manage = can('payrollManage');
const { str } = O;

const loadPeriod = async (req, id = req.params.id) => {
  const p = isId(id) && (await PayrollPeriod.findOne({ _id: id, organizationId: req.org }).lean());
  if (!p) throw new HttpError(404, 'Payroll period not found');
  return p;
};
const finalOnly = (p) => { if (!O.FINAL.includes(p.status)) throw new HttpError(409, `Outputs can only be generated from a finalized payroll; this payroll is ${p.status.replace('_', ' ')}`); };
const fileReply = (res, name, text) => {
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.send(text);
};
const problemsOf = (ctx) => ctx.problems.map(({ code, message, employeeCode }) => ({ code, message, employeeCode }));

// Payslips: Super Admin for any employee; every other role (employee, manager, HR Admin...) for their own record only (req.user.employeeId).
const payslipAccess = (req, _res, next) => {
  if (req.role !== 'super_admin' && !req.user.employeeId) throw new HttpError(403, 'You do not have permission to do this');
  next();
};
const selfOnly = (req, employeeId) => {
  if (req.role !== 'super_admin' && String(req.user.employeeId || '') !== String(employeeId)) throw new HttpError(403, 'You can only access your own payroll information');
};

// ---------------------------------------------------------------- configuration (formats and account codes; Super Admin)
router.get('/config', manage, async (req, res) => {
  const cfg = await PayrollConfig.findOne({ organizationId: req.org }).lean();
  res.json({ outputs: O.outputsOf(cfg), catalogs: { bankColumns: O.BANK_COLS, statutoryColumns: O.STAT_COLS, accountKeys: O.ACCOUNT_KEYS, delimiters: [',', ';', '|', '\t', '#~#'] } });
});
router.put('/config', manage, async (req, res) => {
  const b = req.body || {};
  const errors = O.checkOutputs(b);
  if (Object.keys(errors).length) throw bad(errors);
  await P.getConfig(req.org); // makes sure the payroll configuration exists
  const cur = O.outputsOf(await PayrollConfig.findOne({ organizationId: req.org }).lean());
  const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  const accounts = { ...cur.accounting.accounts, ...(b.accounting?.accounts || {}) };
  for (const k of Object.keys(accounts)) if (accounts[k] === '' || accounts[k] == null) delete accounts[k];
  const next = {
    bank: { ...cur.bank, ...pick(b.bank || {}, ['delimiter', 'header', 'columns']) },
    statutory: { pf: { ...cur.statutory.pf, ...pick(b.statutory?.pf || {}, ['delimiter', 'header', 'columns']) }, esi: { ...cur.statutory.esi, ...pick(b.statutory?.esi || {}, ['delimiter', 'header', 'columns']) } },
    accounting: { accounts },
  };
  await PayrollConfig.updateOne({ organizationId: req.org }, { $set: { outputs: next } });
  await audit(req, 'Payroll Output Configuration Changed', { detail: `Changed: ${['bank', 'statutory', 'accounting'].filter((k) => b[k]).join(', ') || 'nothing'}` });
  res.json({ outputs: next });
});

// Bank account of an employee. Stored encrypted; only the last digits are shown anywhere else. The number is never written to the audit log.
router.put('/employees/:id/bank-account', manage, async (req, res) => {
  const e = isId(req.params.id) && (await Employee.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!e) throw new HttpError(404, 'Employee not found');
  const account = String(req.body?.accountNumber ?? '').replace(/\s/g, '');
  const ifsc = str(req.body?.ifsc, 11).toUpperCase(), name = str(req.body?.bankName, 80);
  const errors = {};
  if (!/^\d{6,20}$/.test(account)) errors.accountNumber = 'Account number must be 6 to 20 digits';
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) errors.ifsc = 'IFSC must look like ABCD0123456';
  if (Object.keys(errors).length) throw bad(errors);
  await Employee.updateOne({ _id: e._id, organizationId: req.org }, { $set: { 'bank.accountEnc': encrypt(account), 'bank.accountHint': account.slice(-4), 'bank.ifsc': ifsc, 'bank.name': name } });
  await audit(req, 'Bank Account Updated', { employee: e });
  res.json({ ok: true, accountHint: account.slice(-4), ifsc });
});

// ---------------------------------------------------------------- validation and reconciliation
// Dry run: the same checks an output runs, without making anything.
router.get('/periods/:id/validation', manage, async (req, res) => {
  const p = await loadPeriod(req), output = req.query.output;
  if (!['bank', 'pf', 'esi', 'accounting', 'reports'].includes(output)) throw bad({ output: 'Choose bank, pf, esi, accounting or reports' });
  const ctx = await O.prepare(req.org, p);
  if (output === 'bank') O.bankRows(ctx);
  else if (output === 'pf' || output === 'esi') O.statRows(ctx, output);
  else if (output === 'accounting') O.accountingLines(ctx);
  res.json({ ok: !ctx.problems.length, output, problems: problemsOf(ctx) });
});

router.get('/periods/:id/reconciliation', manage, async (req, res) => {
  const p = await loadPeriod(req);
  const ctx = await O.prepare(req.org, p);
  const rec = await O.reconcile(ctx, req.org, p);
  await O.outputRecord(req, p, { kind: 'reconciliation', key: 'reconciliation', label: 'Payroll reconciliation', rowCount: rec.flags.length, fingerprint: O.sha(JSON.stringify(rec.totals)) });
  await audit(req, 'Payroll Reconciliation', { payrollMonth: p.payrollMonth, detail: `Status: ${rec.status}; flags: ${rec.flags.length}` });
  res.json({ period: { id: p._id, payrollMonth: p.payrollMonth, status: p.status }, ...rec, problems: problemsOf(ctx) });
});

// ---------------------------------------------------------------- payslips (generated on request; never stored)
router.get('/payslips/summary', payslipAccess, async (req, res) => {
  const employeeId = String((req.role !== 'super_admin' ? req.user.employeeId : req.query.employeeId || req.user.employeeId) ?? ''); // an ObjectId, as a string for isId
  if (!isId(employeeId)) throw bad({ employeeId: 'An employee is required' });
  selfOnly(req, employeeId);
  let fy = str(req.query.financialYear, 9);
  if (!fy) fy = (await PayrollPeriod.findOne({ organizationId: req.org, status: { $in: O.FINAL } }).sort({ payrollMonth: -1 }).lean())?.financialYear || '';
  res.json(fy ? await O.employeeSummary(req.org, employeeId, fy) : { financialYear: null, latest: null, history: [], annual: null, tax: null });
});

router.get('/payslips/periods/:id/employees/:employeeId/download', payslipAccess, async (req, res) => {
  const { employeeId } = req.params;
  if (!isId(employeeId)) throw new HttpError(404, 'Payslip not found');
  selfOnly(req, employeeId);
  const p = await loadPeriod(req);
  finalOnly(p);
  const emp = await Employee.findOne({ _id: employeeId, organizationId: req.org }).select('employeeId firstName lastName').lean();
  if (!emp) throw new HttpError(404, 'Payslip not found');
  const reference = crypto.randomUUID(); // request reference: ties the audit entries to this one download
  const pdf = await O.renderPayslip(await O.payslipOf(req.org, p, employeeId)); // built in memory, returned, then dropped
  await audit(req, 'Payslip Generated', { employee: emp, payrollMonth: p.payrollMonth, detail: `Reference ${reference}` });
  await audit(req, 'Payslip Downloaded', { employee: emp, payrollMonth: p.payrollMonth, detail: `Reference ${reference}` });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="payslip-${emp.employeeId}-${p.payrollMonth}.pdf"`, 'Content-Length': pdf.length,
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Request-Reference': reference });
  res.end(pdf);
});

// ---------------------------------------------------------------- reports (Super Admin)
router.get('/reports', manage, (_req, res) => res.json({ reports: O.reportKeys().map((k) => ({ key: k, title: O.REPORTS[k].title, columns: O.REPORTS[k].columns })) }));
router.get('/reports/:key', manage, async (req, res) => {
  if (!O.REPORTS[req.params.key]) throw new HttpError(404, 'Unknown report');
  for (const k of ['periodId', 'employeeId']) if (req.query[k] && !isId(req.query[k])) throw bad({ [k]: 'Not a valid id' });
  if (req.query.financialYear && !/^\d{4}-\d{2}$/.test(req.query.financialYear)) throw bad({ financialYear: 'Use the form 2026-27' });
  const rep = await O.reportOf(req.org, req.params.key, req.query);
  const filters = Object.fromEntries(['financialYear', 'status', 'department', 'designation', 'location'].filter((k) => req.query[k]).map((k) => [k, str(req.query[k])]));
  const single = rep.periods.length === 1 ? rep.periods[0] : null;
  await O.outputRecord(req, null, { kind: 'report', key: req.params.key, label: rep.title, parameters: { ...filters, periods: rep.periods.length }, rowCount: rep.rows.length,
    fingerprint: O.sha(JSON.stringify(rep.rows)), periodIds: rep.periodIds, financialYear: filters.financialYear });
  await audit(req, 'Payroll Report Generated', { payrollMonth: single?.payrollMonth, detail: `Report: ${req.params.key}; rows: ${rep.rows.length}` });
  if (req.query.format === 'csv') return fileReply(res, `payroll-${req.params.key}.csv`, O.toFile(rep.columns, rep.rows, { delimiter: ',', header: true }, Object.fromEntries(rep.columns.map((c) => [c, c]))));
  res.json({ title: rep.title, columns: rep.columns, rows: rep.rows, periods: rep.periods, count: rep.rows.length });
});

// ---------------------------------------------------------------- statutory exports (PF, ESI)
router.get('/exports/statutory/:kind', manage, async (req, res) => {
  const kind = req.params.kind;
  if (!['pf', 'esi'].includes(kind)) throw new HttpError(404, 'Unknown statutory export');
  const p = await loadPeriod(req, req.query.periodId);
  const ctx = await O.prepare(req.org, p);
  const challan = kind === 'pf' && req.query.format === 'challan'; // ?format=challan: EPF challan, the amount payable per EPFO account including admin and EDLI charges
  const portal = req.query.format === 'portal'; // ?format=portal: EPFO ECR text (pf) / ESIC monthly contribution template (esi)
  const file = O.statFile(ctx, kind, challan ? 'challan' : portal && 'portal');
  O.fail(ctx.problems); // nothing is generated while a record is incomplete or invalid
  const label = challan ? 'EPF challan' : portal ? (kind === 'pf' ? 'EPFO ECR file' : 'ESIC contribution file') : `${kind.toUpperCase()} export`;
  await O.outputRecord(req, p, { kind: 'statutory_export', key: kind, label, rowCount: file.count, fingerprint: O.sha(file.text) });
  await audit(req, 'Statutory Export Generated', { payrollMonth: p.payrollMonth, detail: `${label}; ${file.count} employee(s)` });
  fileReply(res, challan ? `epf-challan-${p.payrollMonth}.csv` : `${portal && kind === 'pf' ? `ecr-${p.payrollMonth}.txt` : `${kind}-${portal ? 'portal-' : ''}${p.payrollMonth}.csv`}`, file.text);
});

// ---------------------------------------------------------------- bank salary file and disbursement tracking
router.get('/exports/bank', manage, async (req, res) => {
  const p = await loadPeriod(req, req.query.periodId);
  finalOnly(p);
  const ctx = await O.prepare(req.org, p);
  const d = await O.disbursementFor(req.org, p);
  if (!['ready', 'file_generated', 'failed'].includes(d.status)) throw new HttpError(409, `A bank file cannot be generated while the disbursement is ${d.status.replace('_', ' ')}`);
  const file = O.bankFile(ctx);
  O.fail(ctx.problems);
  if (!file.count) throw new HttpError(409, 'No employee has net pay to pay in this payroll');
  const now = new Date();
  const u = await BankDisbursement.updateOne({ _id: d._id, status: { $in: ['ready', 'file_generated', 'failed'] } }, {
    status: 'file_generated', outdated: false, employeeCount: file.count, totalAmount: file.total, fileFormat: 'csv', fileGeneratedAt: now, fileGeneratedByName: req.user.name,
    $push: { history: { from: d.status, to: 'file_generated', at: now, byName: req.user.name, note: `Bank file made for ${file.count} payment(s); not a payment confirmation` } } });
  if (!u.matchedCount) throw new HttpError(409, 'The disbursement changed while the file was being made. Reload and try again');
  await O.outputRecord(req, p, { kind: 'bank_file', key: 'bank', label: 'Bank salary file', rowCount: file.count, fingerprint: O.sha(file.text) });
  await audit(req, 'Bank File Generated', { payrollMonth: p.payrollMonth, detail: `Bank file; ${file.count} payment(s)` });
  fileReply(res, `bank-salary-${p.payrollMonth}.csv`, file.text);
});

router.get('/periods/:id/disbursement', manage, async (req, res) => {
  const p = await loadPeriod(req);
  if (!O.FINAL.includes(p.status)) return res.json({ disbursement: null });
  res.json({ disbursement: O.disbursementView(await O.disbursementFor(req.org, p)) });
});
router.post('/periods/:id/disbursement/status', manage, async (req, res) => {
  const p = await loadPeriod(req);
  finalOnly(p);
  const to = str(req.body?.to, 20), flow = O.BANK_FLOW[to];
  if (!flow || to === 'file_generated') throw bad({ to: 'Choose a disbursement status to move to (the bank file itself is made by Generate Bank File)' });
  const values = { paymentDate: req.body?.paymentDate, paymentReference: str(req.body?.paymentReference, 60), bankFileReference: str(req.body?.bankFileReference, 60), remarks: str(req.body?.remarks, 300) };
  const labels = { bankFileReference: 'Bank file reference', paymentDate: 'Payment date', paymentReference: 'Payment reference', remarks: 'Remarks' };
  const errors = {};
  for (const k of flow.needs) if (!values[k]) errors[k] = `${labels[k]} is required`;
  if (values.paymentDate && !/^\d{4}-\d{2}-\d{2}$/.test(String(values.paymentDate))) errors.paymentDate = 'Use the form 2026-07-01';
  if (Object.keys(errors).length) throw bad(errors);
  const d = await O.disbursementFor(req.org, p);
  if (d.outdated && to === 'submitted') throw new HttpError(409, 'The payroll was reopened after this bank file was made. Generate the file again before submitting it');
  const set = { status: to, ...(values.paymentDate && { paymentDate: new Date(values.paymentDate + 'T00:00:00.000Z') }), ...(values.paymentReference && { paymentReference: values.paymentReference }),
    ...(values.bankFileReference && { bankFileReference: values.bankFileReference }), ...(values.remarks && { remarks: values.remarks }) };
  const now = new Date();
  const u = await BankDisbursement.findOneAndUpdate({ _id: d._id, status: { $in: flow.from } },
    { $set: set, $push: { history: { from: d.status, to, at: now, byName: req.user.name, note: values.remarks || undefined } } }, { returnDocument: 'after' }).lean();
  if (!u) throw new HttpError(409, `This disbursement is ${d.status.replace('_', ' ')} and cannot move to ${to.replace('_', ' ')} from here. Reload and try again`);
  await audit(req, 'Disbursement Status Changed', { payrollMonth: p.payrollMonth, detail: `${d.status} -> ${to}`, reason: values.remarks || undefined });
  if (to === 'paid' && p.status === 'finalized' && (await PC.resolve(req.org, 'lock', p.startDate)).data.lockAfterPayment) { // Phase 6 lock configuration
    await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org, status: 'finalized' }, { status: 'locked', $push: { statusHistory: { from: 'finalized', to: 'locked', at: now, by: req.user._id, byName: req.user.name, reason: 'Locked automatically after payment (payroll configuration)' } } });
    await audit(req, 'Payroll Locked', { payrollMonth: p.payrollMonth, reason: 'Automatic: lock after payment' });
  }
  res.json({ disbursement: O.disbursementView(u) });
});

// ---------------------------------------------------------------- accounting export
router.get('/exports/accounting', manage, async (req, res) => {
  const p = await loadPeriod(req, req.query.periodId);
  finalOnly(p);
  const ctx = await O.prepare(req.org, p);
  const file = O.accountingFile(ctx, p);
  O.fail(ctx.problems); // unmapped components and unbalanced entries stop the export
  await O.outputRecord(req, p, { kind: 'accounting_export', key: 'accounting', label: 'Accounting export', rowCount: file.lines.length, fingerprint: O.sha(file.text) });
  await audit(req, 'Accounting Export Generated', { payrollMonth: p.payrollMonth, detail: `Accounting export; ${file.lines.length} line(s)` });
  if (req.query.format === 'json') return res.json({ balanced: file.balanced, debit: file.debit, credit: file.credit, lines: file.lines });
  fileReply(res, `accounting-${p.payrollMonth}.csv`, file.text);
});

// ---------------------------------------------------------------- tax (annual, per employee)
router.get('/tax/annual', manage, async (req, res) => {
  const fy = str(req.query.financialYear, 9);
  if (!/^\d{4}-\d{2}$/.test(fy)) throw bad({ financialYear: 'Use the form 2026-27' });
  if (req.query.employeeId && !isId(req.query.employeeId)) throw bad({ employeeId: 'Not a valid id' });
  const rows = await O.taxSummary(req.org, fy, req.query.employeeId);
  await audit(req, 'Tax Report Generated', { detail: `Annual tax summary ${fy}; rows: ${rows.length}` });
  res.json({ financialYear: fy, rows });
});

// ---------------------------------------------------------------- output history (metadata only)
router.get('/history', manage, async (req, res) => {
  const f = { organizationId: req.org };
  if (req.query.periodId) { if (!isId(req.query.periodId)) throw bad({ periodId: 'Not a valid id' }); f.periodIds = req.query.periodId; }
  const items = await PayrollOutput.find(f).sort({ generatedAt: -1 }).limit(200).lean();
  res.json({ items: items.map((o) => ({ id: o._id, kind: o.kind, key: o.key, label: o.label, status: o.status, rowCount: o.rowCount, generatedAt: o.generatedAt, generatedByName: o.generatedByName, outdatedAt: o.outdatedAt, outdatedReason: o.outdatedReason, payrollMonth: o.payrollMonth, financialYear: o.financialYear })) });
});

module.exports = router;
