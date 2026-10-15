// Year-End Payroll & Tax Closure (Phase 10). Super Admin only (PERMISSIONS.yearEnd, checked on the server for every route, reports included).
// Reads finalized payroll and tax information, records the annual tax reconciliation and the Super Admin's approved adjustments, and runs the closure workflow
// Review -> Reconciliation -> Exception Resolution -> Final Approval -> Year-End Closed. It never changes a payroll period, payroll record or tax declaration.
// Every query carries organizationId from the session. Audit entries name counts and types, never amounts or identity numbers; PAN is never read here.
const router = require('express').Router();
const { YearEndTaxRecord, YearEndClosure, PayrollPeriod, Employee, Organization } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging } = require('../lib');
const YE = require('../yearEnd');
const X = require('../reportExport');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
router.use(can('yearEnd'));

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const reasonOf = (req, min = 5) => { const r = str(req.body?.reason); if (r.length < min) throw bad({ reason: `A reason of at least ${min} characters is required` }); return r; };
const fyOf = (req) => YE.fyOk(req.params.fy);

const view = async (org, fy) => {
  const { c, closure, exc, ck, stage } = await YE.review(org, fy);
  const recs = ck.fresh ? await YearEndTaxRecord.aggregate([{ $match: { organizationId: org, financialYear: fy } }, { $group: { _id: '$status', n: { $sum: 1 } } }]) : [];
  return { financialYear: fy, stage, stages: YE.STAGES.map(([key, label]) => ({ key, label })), closed: stage === 'closed',
    periods: c.periods.map((p) => ({ id: p._id, payrollMonth: p.payrollMonth, status: p.status, processed: ['finalized', 'locked'].includes(p.status) })), pending: c.pendingPeriods.map((p) => p.payrollMonth),
    totals: c.totals, checks: ck.items, ready: ck.ready,
    exceptions: { open: exc.length, errors: exc.filter((x) => x.severity === 'error').length },
    incomplete: c.rows.filter((r) => r.problems.length).map((r) => ({ employeeId: r.employeeId, code: r.code, name: r.name, problems: r.problems })),
    reconciliation: { runNo: closure?.runNo || 0, runAt: closure?.runAt, runByName: closure?.runByName, fresh: ck.fresh, byStatus: Object.fromEntries(recs.map((x) => [x._id, x.n])), refs: closure?.configRefs || null },
    approvedAt: closure?.approvedAt || null, approvedByName: closure?.approvedByName || null, closedAt: closure?.closedAt || null, closedByName: closure?.closedByName || null, reopenCount: closure?.reopenCount || 0, history: closure?.history || [],
    actions: { reconcile: stage !== 'closed' && c.closedIds.length > 0, approve: stage === 'final_approval' && !closure?.approvedAt, close: stage === 'final_approval' && !!closure?.approvedAt, reopen: stage === 'closed' } };
};

// ---------------------------------------------------------------- financial years: the ones payroll has periods in, plus any already closed
router.get('/years', async (req, res) => {
  const [fys, closures] = await Promise.all([PayrollPeriod.distinct('financialYear', { organizationId: req.org, status: { $ne: 'cancelled' } }), YearEndClosure.find({ organizationId: req.org }).select('financialYear stage runNo').lean()]);
  const by = new Map(closures.map((c) => [c.financialYear, c]));
  const all = [...new Set([...fys, ...closures.map((c) => c.financialYear)])].filter(Boolean).sort().reverse();
  res.json({ items: all.map((fy) => ({ financialYear: fy, stage: by.get(fy)?.stage || 'review', reconciled: (by.get(fy)?.runNo || 0) > 0 })) });
});
router.get('/years/:fy', async (req, res) => res.json(await view(req.org, fyOf(req))));

// ---------------------------------------------------------------- annual tax reconciliation
router.post('/years/:fy/reconcile', async (req, res) => {
  const fy = fyOf(req), out = await YE.reconcile(req.org, fy, req.user);
  await audit(req, 'Year-End Reconciliation Run', { detail: `Financial year: ${fy}; Run: ${out.runNo}; Employees: ${out.c.rows.length}; Incomplete: ${out.c.totals.incompleteEmployees}` });
  res.json(await view(req.org, fy));
});

// ---------------------------------------------------------------- employee tax records (no PAN; only whether one is on file)
const recView = (r) => ({ id: r._id, employeeId: r.employeeId, employeeCode: r.employeeCode, employeeName: r.employeeName, financialYear: r.financialYear, regime: r.regime, panOnFile: !!r.panOnFile, panStatus: r.panStatus,
  annualEarnings: r.annualEarnings, taxableIncome: r.taxableIncome, annualTaxableIncome: r.annualTaxableIncome, annualTax: r.annualTax, tdsDeducted: r.tdsDeducted, previousEmployerIncome: r.previousEmployerIncome, previousEmployerTds: r.previousEmployerTds,
  otherIncome: r.otherIncome, taxDeductedElsewhere: r.taxDeductedElsewhere, declarations: r.declarations, standardDeduction: r.standardDeduction, difference: r.difference, adjustmentsTotal: r.adjustmentsTotal, balance: r.balance,
  status: r.status, problems: r.problems || [], adjustments: r.adjustments || [], refs: r.refs, runNo: r.runNo });
router.get('/years/:fy/employees', async (req, res) => {
  const fy = fyOf(req), f = { organizationId: req.org, financialYear: fy };
  if (req.query.status) f.status = str(req.query.status, 20);
  if (req.query.q) { const re = { $regex: esc(str(req.query.q, 60)), $options: 'i' }; f.$or = [{ employeeCode: re }, { employeeName: re }]; }
  const { limit, page, skip } = paging(req.query, 100);
  const [items, total] = await Promise.all([YearEndTaxRecord.find(f).sort({ employeeCode: 1 }).skip(skip).limit(limit).lean(), YearEndTaxRecord.countDocuments(f)]);
  res.json({ total, page, pages: Math.max(1, Math.ceil(total / limit)), items: items.map(recView) });
});
router.get('/years/:fy/employees/:employeeId', async (req, res) => {
  const fy = fyOf(req), r = isId(req.params.employeeId) && (await YearEndTaxRecord.findOne({ organizationId: req.org, financialYear: fy, employeeId: req.params.employeeId }).lean());
  if (!r) throw new HttpError(404, 'No annual tax record for this employee. Run the reconciliation first');
  res.json(recView(r));
});

// An approved adjustment: recovery or write-off settles a shortfall, refund settles an excess. Reason required; the payroll is not touched.
router.post('/years/:fy/employees/:employeeId/adjustments', async (req, res) => {
  const fy = fyOf(req), reason = reasonOf(req);
  if (!isId(req.params.employeeId)) throw new HttpError(404, 'Employee not found');
  const e = await Employee.findOne({ _id: req.params.employeeId, organizationId: req.org }).select('employeeId firstName lastName');
  if (!e) throw new HttpError(404, 'Employee not found');
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount > 1e10) throw bad({ amount: 'Enter an amount above 0' });
  const u = await YE.addAdjustment(req.org, fy, e._id, { kind: str(req.body?.kind, 20), amount, reason }, req.user);
  await audit(req, 'Year-End Adjustment Approved', { employee: e, detail: `Financial year: ${fy}; Kind: ${req.body.kind}`, reason });
  res.status(201).json(recView(u.toObject()));
});

// ---------------------------------------------------------------- closure workflow
const blocked = (ck, what) => new HttpError(409, `${what}: ${ck.items.filter((i) => !i.passed).map((i) => i.label).join('; ')}`, { checks: ck.failing.join(',') });
router.post('/years/:fy/approve', async (req, res) => {
  const fy = fyOf(req), { closure, ck, stage } = await YE.review(req.org, fy);
  if (stage === 'closed') throw new HttpError(423, `${fy} is already closed`);
  if (!ck.ready) throw blocked(ck, 'Year-end approval is blocked');
  if (closure.approvedAt) throw new HttpError(409, 'This year-end is already approved');
  await YE.transition(req.org, fy, req.user, { action: 'Final approval', from: ['final_approval'], to: 'final_approval', set: { approvedAt: new Date(), approvedByName: req.user.name } });
  await audit(req, 'Year-End Approved', { detail: `Financial year: ${fy}`, reason: str(req.body?.reason) || undefined });
  res.json(await view(req.org, fy));
});
router.post('/years/:fy/close', async (req, res) => {
  const fy = fyOf(req), { closure, ck, stage } = await YE.review(req.org, fy);
  if (stage === 'closed') throw new HttpError(409, `${fy} is already closed`);
  if (!ck.ready) throw blocked(ck, 'Year-end cannot be closed');
  if (!closure.approvedAt) throw new HttpError(409, 'Approve the year-end before closing it');
  await YE.transition(req.org, fy, req.user, { action: 'Year-end closed', from: ['final_approval'], to: 'closed', set: { closedAt: new Date(), closedByName: req.user.name } });
  await audit(req, 'Year-End Closed', { detail: `Financial year: ${fy}`, reason: str(req.body?.reason) || undefined });
  res.json(await view(req.org, fy));
});
router.post('/years/:fy/reopen', async (req, res) => {
  const fy = fyOf(req), reason = reasonOf(req, 10), closure = await YE.closureOf(req.org, fy);
  if (closure?.stage !== 'closed') throw new HttpError(409, `${fy} is not closed`);
  await YE.transition(req.org, fy, req.user, { action: 'Year-end reopened', from: ['closed'], to: 'reconciliation', set: { approvedAt: null, approvedByName: null, closedAt: null, closedByName: null, fingerprint: null }, reason });
  await YearEndClosure.updateOne({ organizationId: req.org, financialYear: fy }, { $inc: { reopenCount: 1 } });
  await audit(req, 'Year-End Reopened', { detail: `Financial year: ${fy}`, reason });
  res.json(await view(req.org, fy));
});

// ---------------------------------------------------------------- reports: built on request and streamed; nothing is written to disk or kept
router.get('/years/:fy/reports', async (req, res) => res.json({ items: Object.entries(YE.REPORTS).map(([key, d]) => ({ key, title: d.title })) }));
router.get('/years/:fy/reports/:key', async (req, res) => {
  const fy = fyOf(req), format = str(req.query.format, 6) || 'json';
  if (!['json', 'csv', 'xlsx', 'pdf'].includes(format)) throw bad({ format: 'Choose CSV, Excel or PDF' });
  const rep = await YE.reportOf(req.org, fy, str(req.params.key, 40));
  await audit(req, 'Year-End Report Generated', { detail: `Financial year: ${fy}; Report: ${rep.key}; Format: ${format}; Rows: ${rep.rows.length}` });
  if (format === 'json') return res.json(rep);
  const org = await Organization.findById(req.org).select('name').lean();
  res.set({ 'Content-Type': X.MIME[format], 'Content-Disposition': `attachment; filename="year-end-${rep.key}-${fy}.${format}"`, 'Cache-Control': 'no-store' });
  const w = await X.writerFor(format, res, rep.columns, { title: `${rep.title} ${fy}`, sheet: rep.title.slice(0, 30), lines: [org?.name, 'Confidential: restricted payroll tax report', `Generated by ${req.user.name} on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`].filter(Boolean) });
  try { for (const row of rep.rows) if (!(await w.row(row))) break; } catch (e) { res.destroy(e); throw e; }
  await w.end();
});

module.exports = router;
