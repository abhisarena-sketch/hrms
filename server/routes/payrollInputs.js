// Payroll Phase 7: bulk payroll inputs, manual inputs, controlled adjustments, corrections and reversals.
// Super Admin only (payrollView / payrollManage), checked here on the server. The organization always comes from the session. Confirmed rows are written as ordinary
// payroll_inputs, which the payroll engine already reads, so CTC, proration, LOP, statutory, tax and net-pay calculation are reused, not repeated.
// Finalized or locked payroll is never written: it is corrected by an adjustment (or the reversal of an entry) applied to an open period.
// Every change is recorded in payroll_input_history (value before and after) and in the audit log. Audit entries name ids and types, never amounts.
const express = require('express');
const ExcelJS = require('exceljs');
const router = express.Router();
const { PayrollImport, PayrollAdjustment, PayrollInputHistory, PayrollInput, PayrollPeriod, PayrollRecord, CtcComponent, Employee, CLOSED_PERIOD } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const PC = require('../payrollConfig');
const P = require('../payroll');
const I = require('../payrollInputs');
const { readFile, csv } = require('./bulk').sheet;
const { COLS, LABEL, UPLOAD_LABEL, MANAGED, analyse, summaryOf, inputDoc, str, ymd, monthOf } = I;

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
router.use(express.json({ limit: '8mb' })); // the upload is base64 inside JSON; the app-level parser leaves this route to us
const view = can('payrollView'), manage = can('payrollManage');
const who = (req) => ({ by: req.user._id, byName: req.user.name });
const reasonOf = (req, min = 3) => { const r = str(req.body?.reason); if (r.length < min) throw bad({ reason: min > 3 ? `A reason of at least ${min} characters is required` : 'A reason is required' }); return r; };

// ---------------------------------------------------------------- shared helpers
const loadInput = async (req, id = req.params.id) => {
  const i = isId(id) && (await PayrollInput.findOne({ _id: id, organizationId: req.org, source: { $ne: 'system' }, type: { $in: MANAGED } }));
  if (!i) throw new HttpError(404, 'Payroll input not found');
  return i;
};
const periodOf = async (req, id) => PayrollPeriod.findOne({ _id: id, organizationId: req.org });
const openPeriod = async (req, month) => {
  const p = await PayrollPeriod.findOne({ organizationId: req.org, payrollMonth: monthOf(month) || '-', status: { $ne: 'cancelled' } });
  if (!p) throw bad({ payrollMonth: `There is no payroll period for ${str(month, 7)}` });
  const why = I.periodBlock(p); if (why) throw bad({ payrollMonth: why });
  return p;
};
// A change after the last calculation means the calculated payroll no longer matches its inputs.
const touched = (req, ids) => PayrollPeriod.updateMany({ organizationId: req.org, _id: { $in: ids }, status: { $in: ['calculated', 'under_review'] } }, { needsRecalc: true });
const hist = (req, h) => PayrollInputHistory.create({ organizationId: req.org, ...who(req), at: new Date(), ...h });
const snap = (i) => ({ type: i.type, amount: i.amount, componentCode: i.componentCode || i.data?.component, effectiveDate: i.effectiveDate ? ymd(i.effectiveDate) : null, remarks: i.remarks, referenceId: i.referenceId });
// Audit, and while a reopened payroll is being corrected the entry is also listed under that reopen (as the other payroll screens do).
const audited = async (req, action, extra = {}, p) => {
  await audit(req, action, { ...extra, payrollMonth: extra.payrollMonth || p?.payrollMonth });
  if (p?.reopenActive) await PayrollPeriod.updateOne({ _id: p._id, organizationId: req.org }, { $push: { reopenChanges: { reopenNo: (p.reopened || []).length, at: new Date(), byName: req.user.name, action, detail: extra.detail, employeeCode: extra.employee?.employeeId, reason: extra.reason } } });
};
const fieldsOf = (r) => (Object.keys(r.fields).length ? r.fields : { _: r.messages.join('; ') });
const inputView = (i, extra = {}) => ({ id: i._id, employeeId: i.employeeCode, employeeKey: i.employeeId, type: i.type, typeLabel: LABEL[i.type], componentCode: i.componentCode || i.data?.component || '', treatment: i.data?.treatment, amount: i.amount, effectiveDate: i.effectiveDate ? ymd(i.effectiveDate) : null,
  remarks: i.remarks, referenceId: i.referenceId, origin: i.origin || 'manual', batchId: i.batchId, adjustmentId: i.adjustmentId, reversalOf: i.reversalOf, reversedBy: i.reversedBy, voided: !!i.voided, voidReason: i.voidReason, createdByName: i.createdByName, createdAt: i.createdAt, updatedByName: i.updatedByName, updatedAt: i.updatedAt, ...extra });

// Writes accepted rows (analyse results) as payroll inputs and their history. One place for manual entry, import and adjustments.
const createInputs = async (req, rows, { origin, batchId, adjustmentIds = [], reason } = {}) => {
  const docs = await PayrollInput.insertMany(rows.map((r, n) => new PayrollInput(inputDoc(req.org, r.data, { origin, batchId, adjustmentId: adjustmentIds[n], createdBy: req.user._id, createdByName: req.user.name }))));
  await PayrollInputHistory.insertMany(docs.map((d, n) => ({ organizationId: req.org, inputId: d._id, adjustmentId: d.adjustmentId, batchId, employeeId: d.employeeId, employeeCode: d.employeeCode, payrollMonth: rows[n].data.payrollMonth,
    action: origin === 'import' ? 'imported' : 'created', source: origin, revised: snap(d), reason, ...who(req), at: new Date() })));
  await touched(req, [...new Set(rows.map((r) => r.data.payrollPeriodId))]);
  return docs;
};

// ---------------------------------------------------------------- template and reference data
const INSTRUCTIONS = [
  [COLS.employeeId, 'Yes', "The employee's unique ID, for example the ID shown on the employee profile"],
  [COLS.payrollMonth, 'Yes', 'Payroll period, YYYY-MM. The period must exist and still accept input changes'],
  [COLS.componentCode, 'Yes', 'A code from the Components sheet (the payroll / CTC component master). Whether it is an earning or a deduction comes from the master'],
  [COLS.inputType, 'Yes', `One of: ${Object.values(UPLOAD_LABEL).join(', ')}. It must suit the component: earnings for Bonus, Incentive, Reimbursement, Arrear and Other Earning; deductions for Recovery and Other Deduction`],
  [COLS.amount, 'Yes', 'A positive amount. Components with a minimum or maximum limit are checked against it'],
  [COLS.effectiveDate, 'Yes', 'YYYY-MM-DD. Inside the payroll period; an Arrear may be dated earlier (on or before the period end)'],
  [COLS.remarks, 'Yes', 'The reason or explanation'],
  [COLS.referenceId, 'No', 'A supporting transaction or approval reference. The same reference cannot be used twice for an employee and input type'],
];
router.get('/template', view, async (req, res) => {
  const format = req.query.format === 'csv' ? 'csv' : 'xlsx', head = Object.values(COLS);
  res.set('Content-Disposition', `attachment; filename="payroll-input-template.${format}"`);
  if (format === 'csv') { res.set('Content-Type', 'text/csv; charset=utf-8'); return res.send(csv([head])); }
  const comps = await CtcComponent.find({ organizationId: req.org, status: 'active', type: { $in: ['earning', 'deduction', 'reimbursement'] } }).sort({ displayOrder: 1, code: 1 }).lean();
  const wb = new ExcelJS.Workbook();
  const add = (name, rows, widths) => { const ws = wb.addWorksheet(name); rows.forEach((r) => ws.addRow(r)); ws.getRow(1).font = { bold: true }; widths.forEach((w, n) => { ws.getColumn(n + 1).width = w; }); return ws; };
  const ws = add('Payroll Inputs', [head], [14, 16, 18, 18, 12, 16, 40, 20]);
  ws.getColumn(2).numFmt = '@'; ws.getColumn(6).numFmt = '@'; // keep YYYY-MM and YYYY-MM-DD as typed
  add('Instructions', [['Field', 'Required', 'Description'], ...INSTRUCTIONS], [18, 10, 110]);
  add('Components', [['Component Code', 'Component Name', 'Type', 'Treatment'], ...comps.filter((c) => !(c.calculationType === 'statutory' && c.type === 'deduction')).map((c) => [c.code, c.name, c.type, I.treatmentOf(c)])], [18, 34, 16, 12]);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
});

// Dropdown data for the screens. Only what the server will accept.
router.get('/meta', view, async (req, res) => {
  const [comps, periods] = await Promise.all([CtcComponent.find({ organizationId: req.org, status: 'active', type: { $in: ['earning', 'deduction', 'reimbursement'] } }).sort({ displayOrder: 1, code: 1 }).select('code name type calculationType statutory minValue maxValue').lean(),
    PayrollPeriod.find({ organizationId: req.org, status: { $ne: 'cancelled' } }).sort({ startDate: -1 }).limit(36).select('payrollMonth status').lean()]);
  res.json({ inputTypes: Object.entries(UPLOAD_LABEL).map(([value, label]) => ({ value, label })), manualTypes: Object.entries(LABEL).map(([value, label]) => ({ value, label })),
    components: comps.filter((c) => !(c.calculationType === 'statutory' && c.type === 'deduction')).map((c) => ({ code: c.code, name: c.name, type: c.type, treatment: I.treatmentOf(c), min: c.minValue, max: c.maxValue })),
    periods: periods.map((p) => ({ month: p.payrollMonth, status: p.status, open: I.EDITABLE.includes(p.status), closed: CLOSED_PERIOD.includes(p.status) })) });
});

// ---------------------------------------------------------------- bulk import: upload -> validate -> preview -> confirm -> import
const FILE_SPEC = { headerOf: I.HEADER_OF, required: I.REQUIRED, labels: COLS, noRows: 'The file has no payroll input rows', forbidden: I.FORBIDDEN };
const batchView = (b, withRows = true) => ({ id: b._id, fileName: b.fileName, status: b.status, summary: b.summary, createdByName: b.createdByName, createdAt: b.createdAt, confirmedByName: b.confirmedByName, confirmedAt: b.confirmedAt,
  ...(withRows && { rows: (b.rows || []).map((r) => ({ ...r.view, row: r.row, status: r.status, messages: r.messages, warnings: r.warnings, inputId: r.inputId })) }) });
const stored = (results, raws) => results.map((r, n) => ({ row: r.row, raw: raws[n], status: r.status, messages: r.messages, warnings: r.warnings, view: r.view }));

// Reads and checks the file and keeps the result as a batch. Nothing is written to payroll inputs.
router.post('/imports/validate', manage, async (req, res) => {
  const { rows, ignored } = await readFile(req.body?.file, FILE_SPEC);
  const results = await analyse(req.org, rows.map((r) => ({ row: r.row, raw: r.values })));
  await PC.auditLateRows(req, results);
  const summary = summaryOf(results);
  const b = await PayrollImport.create({ organizationId: req.org, fileName: str(req.body.file.name, 120), rows: stored(results, rows.map((r) => r.values)), summary, ...{ createdBy: req.user._id, createdByName: req.user.name } });
  await audit(req, 'Payroll Input Import Validated', { detail: `Batch: ${b._id}; Source: bulk import; Rows: ${summary.total}; Valid: ${summary.valid}; Invalid: ${summary.errors}; Duplicate: ${summary.duplicates}` });
  res.status(201).json({ ...batchView(b), ignoredColumns: ignored });
});
router.get('/imports', view, async (req, res) => {
  const { limit, page, skip } = paging(req.query, 50), f = { organizationId: req.org };
  const [items, total] = await Promise.all([PayrollImport.find(f).select('-rows').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), PayrollImport.countDocuments(f)]);
  res.json({ items: items.map((b) => batchView(b, false)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
});
const loadBatch = async (req) => {
  const b = isId(req.params.id) && (await PayrollImport.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!b) throw new HttpError(404, 'Import batch not found');
  return b;
};
router.get('/imports/:id', view, async (req, res) => res.json(batchView(await loadBatch(req))));

// Row-level errors as a file the Super Admin can correct and upload again.
router.get('/imports/:id/errors', view, async (req, res) => {
  const b = await loadBatch(req), format = req.query.format === 'csv' ? 'csv' : 'xlsx';
  const head = ['Row', ...Object.values(COLS), 'Status', 'Problems'];
  const rows = [head, ...b.rows.filter((r) => r.status !== 'ok').map((r) => [r.row, ...Object.keys(COLS).map((k) => (r.raw?.[k] instanceof Date ? ymd(r.raw[k]) : r.raw?.[k] ?? '')), r.status === 'duplicate' ? 'Duplicate' : 'Error', r.messages.join(' | ')])];
  res.set('Content-Disposition', `attachment; filename="payroll-input-errors.${format}"`);
  if (format === 'csv') { res.set('Content-Type', 'text/csv; charset=utf-8'); return res.send(csv(rows)); }
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Errors');
  rows.forEach((r) => ws.addRow(r.map((c) => (typeof c === 'string' && /^[=+\-@\t\r]/.test(c) ? `'${c}` : c)))); ws.getRow(1).font = { bold: true };
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
});

// Confirms a previewed batch. Everything is checked again against today's data (a period may have been finalized since the preview); rows with
// problems are never imported on their own: the caller must say skipInvalid to import the valid ones and leave the rest.
router.post('/imports/:id/confirm', manage, async (req, res) => {
  const b0 = await loadBatch(req), ov = PC.overrideOf(req); // an invalid override is refused before the batch is claimed
  const claimed = await PayrollImport.findOneAndUpdate({ _id: b0._id, organizationId: req.org, status: 'previewed' }, { status: 'confirming' }, { new: true }); // one confirmation per batch, even with two clicks
  if (!claimed) throw new HttpError(409, `This batch is ${b0.status}; only a previewed batch can be confirmed`);
  try {
    const raws = claimed.rows.map((r) => r.raw), results = await analyse(req.org, claimed.rows.map((r) => ({ row: r.row, raw: r.raw })), { override: ov });
    const summary = summaryOf(results), problems = summary.errors + summary.duplicates;
    if ((problems && req.body?.skipInvalid !== true) || !summary.valid) {
      await PayrollImport.updateOne({ _id: b0._id, organizationId: req.org }, { status: 'previewed', rows: stored(results, raws), summary });
      throw new HttpError(409, summary.valid ? `${problems} row${problems === 1 ? '' : 's'} cannot be imported. Fix them, or choose to skip them. Nothing was imported` : 'There is no valid row to import. Nothing was imported', { summary: JSON.stringify(summary) });
    }
    const ok = results.filter((r) => r.status === 'ok'); await PC.auditLateRows(req, ok, ov);
    const docs = await createInputs(req, ok, { origin: 'import', batchId: b0._id, reason: `Bulk import ${b0.fileName || ''}`.trim() });
    const idOf = new Map(ok.map((r, n) => [r.row, docs[n]._id]));
    const final = { ...summary, imported: ok.length, skipped: results.length - ok.length };
    await PayrollImport.updateOne({ _id: b0._id, organizationId: req.org }, { status: 'confirmed', confirmedBy: req.user._id, confirmedByName: req.user.name, confirmedAt: new Date(), summary: final, rows: stored(results, raws).map((r) => ({ ...r, inputId: idOf.get(r.row) })) });
    await audit(req, 'Payroll Input Import Confirmed', { detail: `Batch: ${b0._id}; Source: bulk import; Imported: ${ok.length}; Skipped: ${final.skipped}; Months: ${[...new Set(ok.map((r) => r.data.payrollMonth))].join(', ')}` });
    res.status(201).json(batchView(await PayrollImport.findById(b0._id)));
  } catch (e) {
    if (!(e instanceof HttpError)) await PayrollImport.updateOne({ _id: b0._id, organizationId: req.org, status: 'confirming' }, { status: 'previewed' }); // nothing is half-confirmed: it can be tried again
    throw e;
  }
});
router.post('/imports/:id/discard', manage, async (req, res) => {
  const b = await loadBatch(req);
  const u = await PayrollImport.findOneAndUpdate({ _id: b._id, organizationId: req.org, status: 'previewed' }, { status: 'discarded' }, { new: true });
  if (!u) throw new HttpError(409, `This batch is ${b.status}; only a previewed batch can be discarded`);
  await audit(req, 'Payroll Input Import Discarded', { detail: `Batch: ${b._id}; Source: bulk import` });
  res.json(batchView(u, false));
});

// ---------------------------------------------------------------- manual inputs
const BODY = Object.keys(COLS);
const rawOf = (b) => Object.fromEntries(BODY.map((k) => [k, b?.[k] ?? '']));
router.get('/inputs', view, async (req, res) => {
  const f = { organizationId: req.org, source: { $ne: 'system' }, type: { $in: MANAGED } };
  const month = monthOf(req.query.month);
  if (month) { const p = await PayrollPeriod.find({ organizationId: req.org, payrollMonth: month }).select('_id').lean(); f.payrollPeriodId = { $in: p.map((x) => x._id) }; }
  if (MANAGED.includes(req.query.type)) f.type = req.query.type;
  if (['manual', 'import', 'adjustment', 'reversal'].includes(req.query.origin)) f.origin = req.query.origin === 'manual' ? { $in: ['manual', null] } : req.query.origin;
  if (isId(req.query.batchId)) f.batchId = req.query.batchId;
  if (req.query.employee) f.employeeCode = { $regex: esc(str(req.query.employee, 30)), $options: 'i' };
  if (req.query.status !== 'all') f.voided = req.query.status === 'removed' ? true : { $ne: true };
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([PayrollInput.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), PayrollInput.countDocuments(f)]);
  const [periods, emps] = await Promise.all([PayrollPeriod.find({ organizationId: req.org, _id: { $in: items.map((i) => i.payrollPeriodId) } }).select('payrollMonth status').lean(), Employee.find({ organizationId: req.org, _id: { $in: items.map((i) => i.employeeId) } }).select('firstName lastName').lean()]);
  const pBy = new Map(periods.map((p) => [String(p._id), p])), eBy = new Map(emps.map((e) => [String(e._id), `${e.firstName} ${e.lastName}`]));
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), items: items.map((i) => { const p = pBy.get(String(i.payrollPeriodId)); return inputView(i, { employeeName: eBy.get(String(i.employeeId)), payrollMonth: p?.payrollMonth, periodStatus: p?.status, editable: !!p && I.EDITABLE.includes(p.status) && !i.voided && !i.reversedBy && ['manual', 'import', undefined].includes(i.origin) }); }) });
});

router.post('/inputs', manage, async (req, res) => {
  const ov = PC.overrideOf(req), [r] = await analyse(req.org, [{ row: 1, raw: rawOf(req.body) }], { manual: true, requireComponent: false, override: ov });
  if (r.status !== 'ok') { await PC.auditLateRows(req, [r]); throw r.status === 'duplicate' ? new HttpError(409, r.messages[0]) : bad(fieldsOf(r)); }
  await PC.auditLateRows(req, [r], ov);
  const [i] = await createInputs(req, [r], { origin: 'manual' });
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org }), p = await periodOf(req, i.payrollPeriodId);
  await audited(req, 'Payroll Input Added', { employee: e, detail: `Input: ${i._id}; Type: ${i.type}; Source: manual${i.componentCode || i.data?.component ? `; Component: ${i.componentCode || i.data.component}` : ''}` }, p);
  res.status(201).json({ ...inputView(i), warnings: r.warnings });
});

// Corrects an unprocessed input. The period, employee and type cannot change (remove it and enter a new one); the value before is kept in the history.
const editInput = async (req, i, patch, reason) => {
  const p = await periodOf(req, i.payrollPeriodId);
  const base = { employeeId: i.employeeCode, payrollMonth: p.payrollMonth, inputType: i.type, componentCode: i.data?.component || i.componentCode || '', amount: i.amount, effectiveDate: i.effectiveDate ? ymd(i.effectiveDate) : '', remarks: i.remarks || '', referenceId: i.referenceId || '' };
  const merged = { ...base, ...Object.fromEntries(['componentCode', 'amount', 'effectiveDate', 'remarks', 'referenceId'].filter((k) => patch?.[k] !== undefined).map((k) => [k, patch[k]])) };
  const anyComponent = i.origin === 'adjustment';
  const ov = PC.overrideOf(req), [r] = await analyse(req.org, [{ row: 1, raw: merged }], { manual: true, requireComponent: !!base.componentCode, anyComponent, excludeInputId: i._id, override: ov });
  if (r.status !== 'ok') { await PC.auditLateRows(req, [r]); throw r.status === 'duplicate' ? new HttpError(409, r.messages[0]) : bad(fieldsOf(r)); }
  await PC.auditLateRows(req, [r], ov);
  const before = snap(i), doc = inputDoc(req.org, r.data);
  i.history.push({ at: new Date(), byName: req.user.name, amount: i.amount, remarks: i.remarks, reason, effectiveDate: i.effectiveDate }); // the older per-period history stays in step
  Object.assign(i, { amount: doc.amount, effectiveDate: doc.effectiveDate, componentCode: doc.componentCode, data: doc.data, remarks: doc.remarks, referenceId: doc.referenceId, reason: i.origin === 'adjustment' ? i.reason : doc.remarks, updatedBy: req.user._id, updatedByName: req.user.name });
  await i.save();
  const after = snap(i), changed = Object.keys(after).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
  if (!changed.length) throw new HttpError(409, 'Nothing was changed');
  await hist(req, { inputId: i._id, adjustmentId: i.adjustmentId, batchId: i.batchId, employeeId: i.employeeId, employeeCode: i.employeeCode, payrollMonth: p.payrollMonth, action: 'edited', source: i.origin || 'manual', original: before, revised: after, reason });
  await touched(req, [p._id]);
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  await audited(req, i.origin === 'adjustment' ? 'Payroll Adjustment Changed' : 'Payroll Input Changed', { employee: e, reason, detail: `Input: ${i._id}; Source: ${i.origin || 'manual'}${i.batchId ? `; Batch: ${i.batchId}` : ''}; Fields: ${changed.join(', ')}` }, p);
  return { warnings: r.warnings };
};
const guardEntry = async (req, i, what) => {
  const p = await periodOf(req, i.payrollPeriodId);
  if (i.voided) throw new HttpError(409, 'This input was already removed');
  if (i.reversedBy) throw new HttpError(409, 'This input was already reversed');
  const why = I.periodBlock(p);
  if (why) throw new HttpError(423, CLOSED_PERIOD.includes(p.status) ? `Payroll for ${p.payrollMonth} is ${p.status} and read-only. ${what === 'reverse' ? 'Reverse it into an open period instead' : 'Reverse it into an open period, or apply an adjustment'}` : why);
  return p;
};
router.put('/inputs/:id', manage, async (req, res) => {
  const i = await loadInput(req), reason = reasonOf(req);
  if (i.origin === 'adjustment' || i.origin === 'reversal') throw new HttpError(409, i.origin === 'adjustment' ? 'This input belongs to an adjustment; correct it under Adjustments' : 'A reversal entry cannot be edited');
  await guardEntry(req, i, 'edit');
  const { warnings } = await editInput(req, i, req.body, reason);
  res.json({ ...inputView(i), warnings });
});
router.delete('/inputs/:id', manage, async (req, res) => {
  const i = await loadInput(req), reason = reasonOf(req);
  if (i.origin === 'adjustment') throw new HttpError(409, 'This input belongs to an adjustment; reverse the adjustment instead');
  const p = await guardEntry(req, i, 'remove');
  await PC.lateChange(req, p, PC.categoryOf(i.type), { employee: await Employee.findOne({ _id: i.employeeId, organizationId: req.org }) });
  Object.assign(i, { voided: true, voidedAt: new Date(), voidedByName: req.user.name, voidReason: reason, updatedBy: req.user._id, updatedByName: req.user.name }); await i.save(); // kept, never deleted
  if (i.reversalOf) await PayrollInput.updateOne({ _id: i.reversalOf, organizationId: req.org }, { $unset: { reversedBy: 1, reversedAt: 1 } }); // removing a reversal reopens the original for reversal
  await hist(req, { inputId: i._id, batchId: i.batchId, employeeId: i.employeeId, employeeCode: i.employeeCode, payrollMonth: p.payrollMonth, action: 'removed', source: i.origin || 'manual', original: snap(i), reason });
  await touched(req, [p._id]);
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  await audited(req, 'Payroll Input Removed', { employee: e, reason, detail: `Input: ${i._id}; Type: ${i.type}; Source: ${i.origin || 'manual'}${i.batchId ? `; Batch: ${i.batchId}` : ''}` }, p);
  res.json({ ok: true });
});

// ---------------------------------------------------------------- reversal
// An entry in an open period is cancelled where it stands (kept, marked reversed). An entry in a finalized or locked period is never touched: its
// reversal is a new, opposite entry in an open period the caller names.
const OPPOSITE = { recovery: 'other_earning', other_deduction: 'other_earning' }; // everything else is money paid, so it reverses as a deduction
const reverseInput = async (req, i, reason) => {
  const orig = await periodOf(req, i.payrollPeriodId);
  if (i.voided) throw new HttpError(409, 'This entry was removed; there is nothing to reverse');
  if (i.reversedBy) throw new HttpError(409, 'This entry was already reversed');
  if (i.origin === 'reversal') throw new HttpError(409, 'A reversal cannot be reversed; remove it while its period is open');
  const e = await Employee.findOne({ _id: i.employeeId, organizationId: req.org });
  const now = new Date();
  if (I.EDITABLE.includes(orig.status)) {
    Object.assign(i, { voided: true, voidedAt: now, voidedByName: req.user.name, voidReason: `Reversed: ${reason}`, reversedAt: now, updatedBy: req.user._id, updatedByName: req.user.name }); await i.save();
    await hist(req, { inputId: i._id, adjustmentId: i.adjustmentId, batchId: i.batchId, employeeId: i.employeeId, employeeCode: i.employeeCode, payrollMonth: orig.payrollMonth, action: 'reversed', source: i.origin || 'manual', original: snap(i), revised: { reversed: true, in: orig.payrollMonth }, reason });
    await touched(req, [orig._id]);
    await audited(req, 'Payroll Input Reversed', { employee: e, reason, detail: `Input: ${i._id}; Source: ${i.origin || 'manual'}${i.batchId ? `; Batch: ${i.batchId}` : ''}; Applied in: ${orig.payrollMonth}` }, orig);
    return { applied: orig.payrollMonth, counter: null };
  }
  if (!CLOSED_PERIOD.includes(orig.status)) throw new HttpError(409, `Payroll for ${orig.payrollMonth} is ${orig.status.replace('_', ' ')}; return it to review before reversing entries in it`);
  const target = await openPeriod(req, req.body?.targetMonth);
  if (target.payrollMonth <= orig.payrollMonth) throw bad({ payrollMonth: `Choose an open payroll period after ${orig.payrollMonth}` });
  const r = (await P.eligibility(req.org, target, await P.getConfig(req.org), [i.employeeId]))[0];
  if (!r?.eligible) throw bad({ payrollMonth: `${i.employeeCode} is not part of the ${target.payrollMonth} payroll${r ? `: ${r.reasons.join('; ')}` : ''}` });
  await PC.lateChange(req, target, 'payrollInputs', { employee: e });
  const type = OPPOSITE[i.type] || 'other_deduction';
  const counter = await PayrollInput.create({ organizationId: req.org, payrollPeriodId: target._id, employeeId: i.employeeId, employeeCode: i.employeeCode, type, source: 'manual', origin: 'reversal', amount: i.amount, effectiveDate: target.startDate,
    componentCode: P.LINKABLE.includes(type) ? undefined : i.componentCode, data: { component: i.data?.component || i.componentCode, treatment: OPPOSITE[i.type] ? 'earning' : 'deduction', reverses: { month: orig.payrollMonth, type: i.type } },
    remarks: `Reversal of ${LABEL[i.type]} for ${orig.payrollMonth}: ${reason}`.slice(0, 300), reason, referenceId: i.referenceId, reversalOf: i._id, batchId: i.batchId, adjustmentId: i.adjustmentId, createdBy: req.user._id, createdByName: req.user.name });
  i.reversedBy = counter._id; i.reversedAt = now; await i.save(); // the original is left exactly as it was paid; it only points at its reversal
  const base = { employeeId: i.employeeId, employeeCode: i.employeeCode, batchId: i.batchId, adjustmentId: i.adjustmentId, source: 'reversal' };
  await hist(req, { ...base, inputId: i._id, payrollMonth: orig.payrollMonth, action: 'reversed', original: snap(i), revised: { reversedInto: target.payrollMonth, reversalInputId: counter._id }, reason });
  await hist(req, { ...base, inputId: counter._id, payrollMonth: target.payrollMonth, action: 'reversal_created', original: snap(i), revised: snap(counter), reason });
  await touched(req, [target._id]);
  await audited(req, 'Payroll Input Reversed', { employee: e, reason, detail: `Input: ${i._id}; Reversal: ${counter._id}; Source: ${i.origin || 'manual'}${i.batchId ? `; Batch: ${i.batchId}` : ''}; Original period: ${orig.payrollMonth}; Applied in: ${target.payrollMonth}` }, target);
  return { applied: target.payrollMonth, counter };
};
router.post('/inputs/:id/reverse', manage, async (req, res) => {
  const i = await loadInput(req), reason = reasonOf(req);
  if (i.origin === 'adjustment') throw new HttpError(409, 'This input belongs to an adjustment; reverse the adjustment instead');
  const out = await reverseInput(req, i, reason);
  res.json({ ok: true, appliedIn: out.applied, reversal: out.counter && inputView(out.counter) });
});

// ---------------------------------------------------------------- adjustments
const adjView = (a) => ({ id: a._id, employeeId: a.employeeCode, payrollMonth: a.payrollMonth, correctsMonth: a.correctsMonth, componentCode: a.componentCode, adjustmentType: a.adjustmentType, amount: a.amount, effectiveDate: a.effectiveDate ? ymd(a.effectiveDate) : null, reason: a.reason, remarks: a.remarks, referenceId: a.referenceId,
  status: a.status, reversedAt: a.reversedAt, reversedByName: a.reversedByName, reverseReason: a.reverseReason, createdByName: a.createdByName, createdAt: a.createdAt, updatedByName: a.updatedByName, updatedAt: a.updatedAt });
router.get('/adjustments', view, async (req, res) => {
  const f = { organizationId: req.org }, month = monthOf(req.query.month);
  if (month) f.payrollMonth = month;
  if (['active', 'reversed'].includes(req.query.status)) f.status = req.query.status;
  if (req.query.employee) f.employeeCode = { $regex: esc(str(req.query.employee, 30)), $options: 'i' };
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([PayrollAdjustment.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), PayrollAdjustment.countDocuments(f)]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), items: items.map(adjView) });
});
// A controlled one-time adjustment: always against an open period. correctsMonth links it to the finalized payroll it corrects; that payroll is not changed.
router.post('/adjustments', manage, async (req, res) => {
  const b = req.body || {}, errors = {};
  if (!['addition', 'deduction'].includes(b.adjustmentType)) errors.adjustmentType = 'Choose addition or deduction';
  const reason = str(b.reason);
  if (reason.length < 5) errors.reason = 'A reason of at least 5 characters is required';
  const comp = b.componentCode ? await CtcComponent.findOne({ organizationId: req.org, code: str(b.componentCode, 30).toUpperCase() }).lean() : null;
  if (!comp) errors.componentCode = b.componentCode ? `${str(b.componentCode, 30)} is not a component in the payroll component master` : 'Required';
  if (Object.keys(errors).length) throw bad(errors);
  // the direction is the caller's choice; how the money is treated (earning, reimbursement, deduction) comes from the component master
  const type = b.adjustmentType === 'deduction' ? 'other_deduction' : comp.type === 'reimbursement' ? 'reimbursement' : 'other_earning';
  const ov = PC.overrideOf(req), [r] = await analyse(req.org, [{ row: 1, raw: { ...rawOf(b), inputType: LABEL[type], remarks: b.remarks || reason } }], { manual: true, anyComponent: true, override: ov });
  if (r.status !== 'ok') { await PC.auditLateRows(req, [r]); throw r.status === 'duplicate' ? new HttpError(409, r.messages[0]) : bad(fieldsOf(r)); }
  await PC.auditLateRows(req, [r], ov);
  let corrects;
  if (b.correctsMonth) {
    corrects = await PayrollPeriod.findOne({ organizationId: req.org, payrollMonth: monthOf(b.correctsMonth) || '-', status: { $in: CLOSED_PERIOD } }).lean();
    if (!corrects) throw bad({ correctsMonth: 'Choose a finalized or locked payroll period to correct' });
    if (corrects.payrollMonth >= r.data.payrollMonth) throw bad({ correctsMonth: `Must be earlier than ${r.data.payrollMonth}` });
    if (!(await PayrollRecord.countDocuments({ organizationId: req.org, payrollPeriodId: corrects._id, employeeId: r.data.employeeId }))) throw bad({ correctsMonth: `${r.data.employeeCode} has no payroll in ${corrects.payrollMonth}` });
  }
  const a = await PayrollAdjustment.create({ organizationId: req.org, employeeId: r.data.employeeId, employeeCode: r.data.employeeCode, payrollPeriodId: r.data.payrollPeriodId, payrollMonth: r.data.payrollMonth, correctsPeriodId: corrects?._id, correctsMonth: corrects?.payrollMonth,
    componentCode: comp.code, adjustmentType: b.adjustmentType, amount: r.data.amount, effectiveDate: r.data.effectiveDate, reason, remarks: str(b.remarks) || undefined, referenceId: r.data.referenceId, createdBy: req.user._id, createdByName: req.user.name });
  const [i] = await createInputs(req, [{ ...r, data: { ...r.data, reason, remarks: `${reason}${b.remarks ? ` — ${str(b.remarks)}` : ''}`.slice(0, 300) } }], { origin: 'adjustment', adjustmentIds: [a._id], reason });
  await PayrollAdjustment.updateOne({ _id: a._id, organizationId: req.org }, { inputId: i._id });
  await hist(req, { adjustmentId: a._id, inputId: i._id, employeeId: a.employeeId, employeeCode: a.employeeCode, payrollMonth: a.payrollMonth, action: 'created', source: 'adjustment', revised: adjView(a), reason });
  const e = await Employee.findOne({ _id: a.employeeId, organizationId: req.org }), p = await periodOf(req, a.payrollPeriodId);
  await audited(req, 'Payroll Adjustment Created', { employee: e, reason, detail: `Adjustment: ${a._id}; Type: ${a.adjustmentType}; Component: ${a.componentCode}; Source: manual${a.correctsMonth ? `; Corrects: ${a.correctsMonth}` : ''}` }, p);
  res.status(201).json({ ...adjView((await PayrollAdjustment.findById(a._id)).toObject()), warnings: r.warnings });
});
const loadAdj = async (req) => {
  const a = isId(req.params.id) && (await PayrollAdjustment.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!a) throw new HttpError(404, 'Adjustment not found');
  return a;
};
router.put('/adjustments/:id', manage, async (req, res) => {
  const a = await loadAdj(req), reason = reasonOf(req, 5);
  if (a.status !== 'active') throw new HttpError(409, 'A reversed adjustment cannot be changed');
  const i = await loadInput(req, String(a.inputId));
  await guardEntry(req, i, 'edit');
  const patch = Object.fromEntries(['amount', 'effectiveDate', 'referenceId'].filter((k) => req.body?.[k] !== undefined).map((k) => [k, req.body[k]]));
  if (req.body?.remarks !== undefined || req.body?.newReason !== undefined) patch.remarks = `${str(req.body.newReason ?? a.reason)}${str(req.body.remarks ?? a.remarks) ? ` — ${str(req.body.remarks ?? a.remarks)}` : ''}`.slice(0, 300);
  const { warnings } = await editInput(req, i, patch, reason);
  Object.assign(a, { amount: i.amount, effectiveDate: i.effectiveDate, referenceId: i.referenceId, updatedByName: req.user.name });
  if (req.body?.remarks !== undefined) a.remarks = str(req.body.remarks) || undefined;
  if (req.body?.newReason !== undefined && str(req.body.newReason).length >= 5) a.reason = str(req.body.newReason);
  await a.save();
  res.json({ ...adjView(a.toObject()), warnings });
});
router.post('/adjustments/:id/reverse', manage, async (req, res) => {
  const a = await loadAdj(req), reason = reasonOf(req, 5);
  if (a.status !== 'active') throw new HttpError(409, 'This adjustment was already reversed');
  const out = await reverseInput(req, await loadInput(req, String(a.inputId)), reason);
  Object.assign(a, { status: 'reversed', reversedAt: new Date(), reversedByName: req.user.name, reverseReason: reason, reversalInputId: out.counter?._id }); await a.save();
  await hist(req, { adjustmentId: a._id, inputId: a.inputId, employeeId: a.employeeId, employeeCode: a.employeeCode, payrollMonth: a.payrollMonth, action: 'reversed', source: 'adjustment', original: { status: 'active', amount: a.amount }, revised: { status: 'reversed', appliedIn: out.applied }, reason });
  await audit(req, 'Payroll Adjustment Reversed', { employee: await Employee.findOne({ _id: a.employeeId, organizationId: req.org }), reason, payrollMonth: out.applied, detail: `Adjustment: ${a._id}; Applied in: ${out.applied}` });
  res.json({ ...adjView(a.toObject()), appliedIn: out.applied });
});

// ---------------------------------------------------------------- history
router.get('/history', view, async (req, res) => {
  const f = { organizationId: req.org };
  for (const k of ['inputId', 'adjustmentId', 'batchId']) if (isId(req.query[k])) f[k] = req.query[k];
  if (monthOf(req.query.month)) f.payrollMonth = req.query.month;
  if (req.query.employee) f.employeeCode = { $regex: esc(str(req.query.employee, 30)), $options: 'i' };
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([PayrollInputHistory.find(f).sort({ at: -1 }).skip(skip).limit(limit).lean(), PayrollInputHistory.countDocuments(f)]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), items: items.map((h) => ({ id: h._id, at: h.at, action: h.action, source: h.source, employeeId: h.employeeCode, payrollMonth: h.payrollMonth, inputId: h.inputId, adjustmentId: h.adjustmentId, batchId: h.batchId, original: h.original, revised: h.revised, reason: h.reason, byName: h.byName })) });
});

module.exports = router;
