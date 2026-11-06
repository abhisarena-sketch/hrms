// Recruitment Phase 2, staff side: offer templates, the offer builder, budget check, approvals, dispatch and withdrawal.
// Preparing needs `offerManage`; only `offerSend` roles dispatch; approving needs a pending approval row that names the caller (or the Super Admin).
const router = require('express').Router();
const { Employee, Master } = require('../models');
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const R = require('../recruitment');
const I = require('../interviews');
const H = require('../hiringConfig');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, PERMISSIONS } = require('../lib');

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const { clip } = I;
const DEFAULT_BODY = `Dear {{candidateName}},

We are delighted to offer you the position of {{designation}} in the {{department}} department at {{organization}}, based at {{location}}, on a {{employmentType}} basis. You will report to {{reportingManager}}.

Your expected joining date is {{joiningDate}}. Your annual fixed pay will be {{fixedPay}} and variable pay {{variablePay}}, for a total of {{totalPay}} per year. Benefits: {{benefits}}.

Please confirm your acceptance by {{validUntil}}. We look forward to welcoming you.

Yours sincerely,
Human Resources, {{organization}}`;

// ---------- templates ----------
const parseTemplate = (b) => {
  const e = {}, d = {};
  d.name = clip(b.name, 100); if (d.name.length < 2) e.name = 'Enter a template name';
  d.subject = clip(b.subject, 200) || 'Offer of employment: {{jobTitle}}';
  d.body = String(b.body || '').trim().slice(0, 20000); if (d.body.length < 20) e.body = 'Write the offer letter text';
  d.defaultBenefits = (Array.isArray(b.defaultBenefits) ? b.defaultBenefits : []).map((x) => clip(x, 120)).filter(Boolean).slice(0, 30);
  const seen = new Set(), terms = [];
  for (const t of (Array.isArray(b.terms) ? b.terms : []).slice(0, 20)) {
    const label = clip(t.label, 100), key = clip(t.key || label, 40).replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!label || !key || seen.has(key)) { e.terms = 'Each term needs a unique label'; break; }
    seen.add(key); terms.push({ key, label, default: clip(t.default, 300) });
  }
  d.terms = terms;
  const unknown = [...new Set([...H.unknownPlaceholders(d.body, terms.map((t) => t.key)), ...H.unknownPlaceholders(d.subject, terms.map((t) => t.key))])];
  if (unknown.length) e.body = `Unknown placeholder: ${unknown.map((x) => `{{${x}}}`).join(', ')}`; // checked before the template can be used
  const v = b.validityDays === undefined ? 7 : +b.validityDays; if (!Number.isInteger(v) || v < 1 || v > 90) e.validityDays = 'Validity must be 1 to 90 days'; else d.validityDays = v;
  if (b.active !== undefined) d.active = !!b.active;
  if (Object.keys(e).length) throw bad(e);
  return d;
};
router.get('/templates', can('offerManage'), async (req, res) => {
  if (!(await X.OfferTemplate.exists({}))) await X.OfferTemplate.create({ name: 'Standard offer letter', body: DEFAULT_BODY, defaultBenefits: ['Paid leave as per policy', 'Provident Fund'], terms: [{ key: 'probation', label: 'Probation period', default: '3 months' }] }).catch((e) => { if (e.code !== 11000) throw e; });
  res.json({ items: await X.OfferTemplate.find().sort({ name: 1 }).lean() });
});
router.post('/templates', can('offerManage'), async (req, res) => {
  try {
    const t = await X.OfferTemplate.create(parseTemplate(req.body));
    await H.logVersion(req.org, 'offer', String(t._id), t.version, t.name, t.toObject(), req);
    res.status(201).json(t);
  } catch (e) { if (e.code === 11000) throw bad({ name: 'A template with this name already exists' }); throw e; }
});
router.put('/templates/:id', can('offerManage'), async (req, res) => {
  const t = isId(req.params.id) && (await X.OfferTemplate.findById(req.params.id));
  if (!t) throw new HttpError(404, 'Template not found');
  t.set(parseTemplate(req.body)); t.version += 1;
  try { await t.save(); await H.logVersion(req.org, 'offer', String(t._id), t.version, t.name, t.toObject(), req); } catch (e) { if (e.code === 11000) throw bad({ name: 'A template with this name already exists' }); throw e; }
  res.json(t); // offers already drafted keep the wording they were created with
});

// ---------- helpers ----------
const sigOf = (o) => X.OfferSignature.findOne({ offerId: o._id }).lean();
const loadOffer = async (req, id = req.params.id, { approver = false } = {}) => {
  const o = isId(id) && (await X.OfferRecord.findById(id));
  if (!o) throw new HttpError(404, 'Offer not found');
  const s = await R.requisitionScope(req);
  const inScope = PERMISSIONS.offerManage.includes(req.role) && (!Object.keys(s).length || (await M.JobRequisition.exists({ $and: [{ _id: o.requisitionId }, s] })));
  const asApprover = approver && (await X.OfferApproval.find({ offerId: o._id }).lean()).some((a) => R.canDecide(req, { ...a, status: 'pending' }));
  if (!inScope && !asApprover) throw new HttpError(404, 'Offer not found');
  return o;
};
const manage = (req) => { if (!PERMISSIONS.offerManage.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this'); };

const parseDetails = (b, base) => {
  const e = {}, d = { ...base };
  if (b.joiningDate !== undefined) { const t = new Date(b.joiningDate); if (isNaN(t) || t <= new Date()) e.joiningDate = 'Choose a future joining date'; else d.joiningDate = t; }
  if (!d.joiningDate && !e.joiningDate) e.joiningDate = 'Choose a joining date';
  for (const [k, label] of [['fixedPay', 'Fixed pay'], ['variablePay', 'Variable pay']]) {
    if (b[k] !== undefined) { const v = +b[k]; if (!(v >= 0) || !isFinite(v)) e[k] = `${label} must be a number, zero or more`; else d[k] = v; }
  }
  if (!(d.fixedPay > 0) && !e.fixedPay) e.fixedPay = 'Enter the fixed pay';
  if (b.benefits !== undefined) d.benefits = (Array.isArray(b.benefits) ? b.benefits : String(b.benefits).split('\n')).map((x) => clip(x, 120)).filter(Boolean).slice(0, 30);
  if (b.terms && typeof b.terms === 'object') d.terms = d.terms.map((t) => ({ ...t, value: b.terms[t.key] !== undefined ? clip(b.terms[t.key], 300) : t.value }));
  for (const k of ['location', 'designation', 'reportingManager']) if (b[k] !== undefined) d[k] = clip(b[k], 150);
  if (Object.keys(e).length) throw bad(e);
  return d;
};
const withBudget = async (o) => {
  const job = await M.JobRequisition.findById(o.requisitionId).lean();
  Object.assign(o, I.budgetOf(job, o.details));
};

const offerView = async (o, { full = false } = {}) => {
  const base = { id: o._id, applicationId: o.applicationId, candidate: o.details.candidateName, jobTitle: o.details.jobTitle, department: o.details.department, version: o.version, status: o.status, totalPay: o.totalPay, exceedsBudget: o.budget?.exceeds, expiresAt: o.expiresAt, sentAt: o.sentAt, viewedAt: o.viewedAt, createdAt: o.createdAt, updatedAt: o.updatedAt };
  if (!full) return base;
  const [approvals, history, sig, job] = await Promise.all([X.OfferApproval.find({ offerId: o._id }).sort({ version: 1, sequence: 1 }).lean(), X.OfferHistory.find({ offerId: o._id }).sort({ at: 1 }).lean(), sigOf(o), M.JobRequisition.findById(o.requisitionId).select('title reqId').lean()]);
  return { ...base, reqId: job?.reqId, details: o.details, budget: o.budget, validityDays: o.validityDays, templateId: o.templateId, requests: o.requests, declineReason: o.declineReason,
    approvals: approvals.map((a) => ({ id: a._id, version: a.version, sequence: a.sequence, stage: a.stage, reason: a.reason, status: a.status, decidedByName: a.decidedByName, decidedAt: a.decidedAt, comments: a.comments })),
    history: history.map((h) => ({ version: h.version, action: h.action, by: h.by, detail: h.detail, at: h.at, snapshot: h.snapshot })),
    signature: sig && { method: sig.method, typedName: sig.typedName, candidateName: sig.candidateName, email: sig.email, acceptedAt: sig.acceptedAt, version: sig.version } };
};

// ---------- lists ----------
router.get('/', can('offerManage'), async (req, res) => {
  await I.expireOffers(req.org, req);
  const f = {};
  if (isId(req.query.applicationId)) f.applicationId = req.query.applicationId;
  if (isId(req.query.requisitionId)) f.requisitionId = req.query.requisitionId;
  if (X.OFFER_STATUSES.includes(req.query.status)) f.status = req.query.status;
  const s = await R.requisitionScope(req);
  if (Object.keys(s).length) f.requisitionId = { $in: await M.JobRequisition.find(s).distinct('_id') };
  res.json({ items: await Promise.all((await X.OfferRecord.find(f).sort({ createdAt: -1 }).limit(200)).map((o) => offerView(o))) });
});
router.get('/approvals/pending', async (req, res) => {
  const rows = await X.OfferApproval.find({ status: 'pending' }).sort({ createdAt: 1 }).lean();
  const out = [];
  for (const a of rows) {
    if (!R.canDecide(req, a)) continue;
    const o = await X.OfferRecord.findById(a.offerId).lean();
    const first = await X.OfferApproval.findOne({ offerId: a.offerId, version: a.version, status: 'pending' }).sort({ sequence: 1 }).lean();
    if (o?.status === 'pending_approval' && o.version === a.version && String(first._id) === String(a._id)) out.push({ id: a._id, offerId: o._id, candidate: o.details.candidateName, jobTitle: o.details.jobTitle, stage: a.stage, reason: a.reason, totalPay: o.totalPay });
  }
  res.json({ items: out });
});

// ---------- create / revise ----------
router.post('/', can('offerManage'), async (req, res) => {
  const app = await R.loadApplication(req, req.body.applicationId);
  if (app.selection?.decision !== 'select') throw new HttpError(409, 'Record a "Select" decision for this candidate before preparing an offer');
  if (!/offer/i.test(app.stage)) throw new HttpError(409, `An offer can only be prepared once the candidate reaches the Offer stage (currently ${app.stage})`); // selecting after the interviews moves them there
  if (await X.OfferRecord.exists({ applicationId: app._id, status: { $in: X.OFFER_LIVE } })) throw new HttpError(409, 'This application already has an offer in progress');
  const t = isId(req.body.templateId) && (await X.OfferTemplate.findOne({ _id: req.body.templateId, active: true }));
  if (!t) throw bad({ templateId: 'Choose an offer template' });
  const [profile, job] = await Promise.all([M.CandidateProfile.findById(app.candidateId).lean(), M.JobRequisition.findById(app.requisitionId).lean()]);
  const [dept, desg, loc, mgr] = await Promise.all([Master.findById(job.departmentId).lean(), job.designationId && Master.findById(job.designationId).lean(), job.locationId && Master.findById(job.locationId).lean(), job.reportingManagerId && Employee.findById(job.reportingManagerId).lean()]);
  const base = { candidateName: profile.name, email: profile.email, jobTitle: job.title, designation: desg?.name || job.title, department: dept?.name, location: loc?.name, employmentType: job.employmentType,
    reportingManager: mgr ? `${mgr.firstName} ${mgr.lastName}` : undefined, joiningDate: job.targetJoiningDate && job.targetJoiningDate > new Date() ? job.targetJoiningDate : undefined, fixedPay: 0, variablePay: 0,
    benefits: t.defaultBenefits, terms: t.terms.map((x) => ({ key: x.key, label: x.label, value: x.default })) };
  const details = parseDetails(req.body, base);
  details.salary = await I.ctcBreakup(req.org, details.fixedPay);
  const o = new X.OfferRecord({ applicationId: app._id, candidateId: app.candidateId, requisitionId: app.requisitionId, templateId: t._id, templateBody: t.body, templateSubject: t.subject, details,
    validityDays: Math.min(Math.max(+req.body.validityDays || t.validityDays, 1), 90), createdBy: req.user._id, createdByName: req.user.name });
  await withBudget(o);
  await o.save();
  await I.offerLog(req.org, o, req.user, 'created', o.budget.exceeds ? 'Total pay is above (or cannot be checked against) the requisition budget' : 'Within budget');
  await audit(req, 'Offer Drafted', { detail: o.details.jobTitle });
  res.status(201).json(await offerView(o, { full: true }));
});

router.get('/:id', async (req, res) => { const o = await loadOffer(req, req.params.id, { approver: true }); await I.expireOffers(req.org, req); res.json(await offerView(await X.OfferRecord.findById(o._id), { full: true })); });

// Revising terms never edits history: the previous terms are stored with the history entry and the version number goes up.
router.put('/:id', can('offerManage'), async (req, res) => {
  const o = await loadOffer(req);
  if (['accepted', 'declined', 'expired', 'withdrawn'].includes(o.status)) throw new HttpError(409, 'This offer is closed. Prepare a new offer instead.');
  const before = JSON.parse(JSON.stringify(o.details));
  o.details = parseDetails(req.body, o.toObject().details);
  o.details.salary = await I.ctcBreakup(req.org, o.details.fixedPay);
  if (req.body.validityDays !== undefined) o.validityDays = Math.min(Math.max(+req.body.validityDays || o.validityDays, 1), 90);
  const everSubmitted = await X.OfferApproval.exists({ offerId: o._id });
  if (everSubmitted) o.version += 1; // a draft that has never gone for approval is just edited in place
  const wasLive = o.status !== 'draft';
  o.status = 'draft'; o.expiresAt = undefined; o.sentAt = undefined;
  o.requests.forEach((r) => { r.resolved = true; });
  await withBudget(o);
  await o.save();
  await I.offerLog(req.org, o, req.user, 'revised', wasLive ? 'Terms revised; the offer must be approved again before it is sent' : 'Draft edited', { previous: before, version: everSubmitted ? o.version - 1 : o.version });
  res.json(await offerView(o, { full: true }));
});

// ---------- preview / letter ----------
const renderOffer = async (o) => {
  const name = await R.orgName(o.organizationId);
  const exp = o.expiresAt || new Date(Date.now() + (o.validityDays || 7) * 864e5);
  const v = I.offerVars({ ...o.toObject(), expiresAt: exp }, name);
  return { subject: I.render(o.templateSubject, v), body: I.render(o.templateBody, v), details: o.details, totalPay: o.totalPay };
};
router.get('/:id/preview', can('offerManage'), async (req, res) => res.json(await renderOffer(await loadOffer(req))));
router.get('/:id/letter', async (req, res) => {
  const o = await loadOffer(req, req.params.id, { approver: true });
  const pdf = await I.letterPdf(o, await sigOf(o));
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="offer-letter-${String(o._id).slice(-6)}-v${o.version}.pdf"` }).send(pdf);
});

// ---------- approval ----------
const nextPending = (rows) => rows.filter((a) => a.status === 'pending').sort((a, b) => a.sequence - b.sequence)[0];
router.post('/:id/submit', can('offerManage'), async (req, res) => {
  const o = await loadOffer(req);
  if (o.status !== 'draft') throw new HttpError(409, 'Only a draft offer can be submitted for approval');
  await withBudget(o);
  if (!o.details.joiningDate || !(o.details.fixedPay > 0)) throw bad({ fixedPay: 'Complete the offer details first' });
  const chain = await I.offerChain(req.org, o.budget.exceeds);
  await X.OfferApproval.deleteMany({ offerId: o._id, version: o.version });
  const rows = await X.OfferApproval.insertMany(chain.map((c, i) => ({ ...c, offerId: o._id, version: o.version, sequence: i + 1 })));
  o.status = 'pending_approval'; await o.save();
  await R.notifyApprover(req.org, rows[0], 'Offer awaiting approval', `${o.details.candidateName} - ${o.details.jobTitle} (${rows[0].stage})${o.budget.exceeds ? ' - OVER BUDGET' : ''}`);
  await I.offerLog(req.org, o, req.user, 'submitted', `${rows.length} approval level(s)${o.budget.exceeds ? '; over budget, Finance and Leadership required' : ''}`);
  res.json(await offerView(o, { full: true }));
});

const decide = (verdict) => async (req, res) => {
  const o = await loadOffer(req, req.params.id, { approver: true });
  if (o.status !== 'pending_approval') throw new HttpError(409, 'This offer is not awaiting approval');
  const rows = await X.OfferApproval.find({ offerId: o._id, version: o.version }).sort({ sequence: 1 });
  const a = rows.find((x) => isId(req.params.aid) && String(x._id) === req.params.aid);
  if (!a) throw new HttpError(404, 'Approval not found');
  if (String(nextPending(rows)?._id) !== String(a._id)) throw new HttpError(409, 'An earlier approval is still pending');
  if (!R.canDecide(req, a) || (req.role !== 'super_admin' && String(o.createdBy) === String(req.user._id))) throw new HttpError(403, 'You do not have permission to do this');
  const comments = clip(req.body.comments, 1000);
  if (verdict === 'rejected' && !comments) throw bad({ comments: 'Say why you are rejecting this offer' });
  a.set({ status: verdict, decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), comments });
  await a.save();
  if (verdict === 'rejected') o.status = 'draft'; // back to the preparer to revise
  else if (rows.every((x) => x.status === 'approved')) o.status = 'approved';
  await o.save();
  await I.offerLog(req.org, o, req.user, verdict === 'approved' ? 'approved' : 'approval_rejected', `${a.stage}${comments ? `: ${comments}` : ''}`);
  const next = verdict === 'approved' && o.status === 'pending_approval' && nextPending(rows);
  if (next) await R.notifyApprover(req.org, next, 'Offer awaiting approval', `${o.details.candidateName} - ${o.details.jobTitle} (${next.stage})`);
  else await I.notifyOwner(o, `Offer ${o.status === 'approved' ? 'approved' : 'rejected'}`, `The offer to ${o.details.candidateName} for ${o.details.jobTitle} was ${o.status === 'approved' ? 'fully approved' : `rejected at ${a.stage}: ${comments}`}.`);
  res.json({ status: o.status });
};
router.post('/:id/approvals/:aid/approve', decide('approved'));
router.post('/:id/approvals/:aid/reject', decide('rejected'));

// ---------- dispatch ----------
router.post('/:id/send', can('offerSend'), async (req, res) => {
  const o = await loadOffer(req);
  if (o.status !== 'approved') throw new HttpError(409, 'Only an approved offer can be sent');
  const rows = await X.OfferApproval.find({ offerId: o._id, version: o.version }).lean();
  await withBudget(o); // the requisition budget may have changed since approval
  const needed = await I.offerChain(req.org, o.budget.exceeds);
  if (!rows.length || rows.some((a) => a.status !== 'approved') || needed.some((n) => !rows.some((a) => a.stage === n.stage && a.status === 'approved')))
    throw new HttpError(409, o.budget.exceeds ? 'This offer is over the requisition budget. Finance and Leadership approval must be completed before it is sent.' : 'All approvals must be completed before the offer is sent');
  const dup = await X.OfferRecord.exists({ applicationId: o.applicationId, status: { $in: X.OFFER_OPEN }, _id: { $ne: o._id } });
  if (dup) throw new HttpError(409, 'Another offer is already with this candidate');
  o.status = 'sent'; o.sentAt = new Date(); o.sentBy = req.user._id; o.expiresAt = new Date(Date.now() + o.validityDays * 864e5); o.expiryNotified = false;
  await o.save();
  const [app, profile] = await Promise.all([M.CandidateApplication.findById(o.applicationId), M.CandidateProfile.findById(o.candidateId)]);
  await I.offerLog(req.org, o, req.user, 'sent', `Valid until ${o.expiresAt.toISOString().slice(0, 10)}`);
  const letter = await I.letterPdf(o);
  await R.emailCandidate(req, app, profile, 'offer_sent', `Your offer: ${o.details.jobTitle}`, [`We are pleased to share your offer for ${o.details.jobTitle}. It is valid until ${o.expiresAt.toDateString()}.`, 'Open your application to read the offer, download the letter, and accept, ask a question or decline.'],
    { attachments: [{ filename: 'offer-letter.pdf', content: letter, contentType: 'application/pdf' }] });
  await R.moveStage(req.org, app, 'Offered', { by: req.user._id, byName: req.user.name, note: 'Offer sent' });
  await audit(req, 'Offer Sent', { detail: o.details.jobTitle });
  res.json(await offerView(o, { full: true }));
});

router.post('/:id/withdraw', can('offerManage'), async (req, res) => {
  const o = await loadOffer(req);
  if (!X.OFFER_LIVE.includes(o.status)) throw new HttpError(409, 'Only an offer in progress can be withdrawn');
  const wasOut = X.OFFER_OPEN.includes(o.status);
  o.status = 'withdrawn'; o.decidedAt = new Date(); await o.save();
  await I.offerLog(req.org, o, req.user, 'withdrawn', clip(req.body.reason, 500));
  if (wasOut) {
    const [app, profile] = await Promise.all([M.CandidateApplication.findById(o.applicationId), M.CandidateProfile.findById(o.candidateId)]);
    await R.emailCandidate(req, app, profile, 'offer_withdrawn', `Offer withdrawn: ${o.details.jobTitle}`, [`We are sorry to let you know that the offer for ${o.details.jobTitle} has been withdrawn.`]);
  }
  res.json(await offerView(o, { full: true }));
});

module.exports = router;
