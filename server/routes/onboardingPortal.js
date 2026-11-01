// The new-hire onboarding hub, inside the candidate portal (/api/careers/me/onboarding). Same passwordless candidate session as the rest of the portal,
// plus one more gate: the candidate must have ACCEPTED AND SIGNED an offer. Everything is looked up through that offer's case; no id from the
// client reaches another candidate's data.
const express = require('express');
const router = express.Router();
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const O = require('../onboardingModels');
const N = require('../onboarding');
const R = require('../recruitment');
const H = require('../hiringConfig');
const storage = require('../storage');
const careers = require('./careers');
const { limiters } = require('../ratelimit');
const { HttpError, bad, isId } = require('../lib');

const big = express.json({ limit: '8mb' });
router.use(big); // app.js leaves this path's bodies to the router (uploads are large)
router.use(careers.candidate);

const gate = async (req, _res, next) => {
  const p = await M.CandidateProfile.findOne({ organizationId: req.org, email: req.candidate.email });
  const offer = p && (await X.OfferRecord.findOne({ candidateId: p._id, status: 'accepted' }).sort({ decidedAt: -1 }));
  if (!offer || !(await X.OfferSignature.exists({ offerId: offer._id }))) throw new HttpError(403, 'Onboarding opens after you accept and sign your offer.');
  const c = await N.startOnboarding(req, offer); // normally already started on acceptance; this covers a start that failed or an older acceptance
  if (!c) throw new HttpError(403, 'Onboarding opens after you accept and sign your offer.');
  Object.assign(req, { profile: p, offer, case: c });
  next();
};
router.use(gate);

const EDITABLE_FORM = ['pending', 'needs_correction', 'rejected'];
const EDITABLE_DOC = ['pending', 'submitted', 'needs_correction', 'rejected'];
const actor = (req) => N.candidateActor(req.candidate.email);
const mine = async (Model, req, id) => {
  const x = isId(id) && (await Model.findOne({ _id: id, caseId: req.case._id }));
  if (!x) throw new HttpError(404, 'Not found');
  return x;
};
// cfg = { settings, cats }: what HR currently allows. The view says what the candidate may do; the upload route enforces it again.
const docView = (d, cfg) => {
  const cat = cfg && H.pickCategory(cfg.cats, d.category), up = cfg && H.uploadState(cfg.settings, cat, d);
  const editable = EDITABLE_DOC.includes(d.status);
  return { id: d._id, label: d.label, category: d.category, categoryLabel: cat?.label, slotKey: d.slotKey, formId: d.formId, required: d.required, status: d.status, remarks: ['needs_correction', 'rejected'].includes(d.status) ? d.remarks : undefined,
    version: d.version, current: d.version ? (({ name, size, uploadedAt }) => ({ name, size, uploadedAt }))(d.versions[d.versions.length - 1]) : null, files: H.currentSet(d).map((v) => ({ version: v.version, name: v.name, size: v.size, uploadedAt: v.uploadedAt })),
    editable, upload: up && { ...up, allowed: up.allowed && editable }, history: d.versions.map((v) => ({ version: v.version, name: v.name, uploadedAt: v.uploadedAt, status: v.status, remarks: v.remarks })) };
};
const uploadConfig = async (orgId) => ({ settings: await H.getSettings(orgId), cats: await H.categories(orgId) });
// Only the slots HR has switched on, plus anything already uploaded (that stays visible, read-only if uploads were switched off since)
const shownDocs = (docs, cfg) => docs.filter((d) => d.version > 0 || H.uploadState(cfg.settings, H.pickCategory(cfg.cats, d.category), d).allowed || !cfg.settings.candidateDocumentUpload);
const formView = (s) => ({ id: s._id, name: s.formName, status: s.status, remarks: ['needs_correction', 'rejected'].includes(s.status) ? s.remarks : undefined, editable: EDITABLE_FORM.includes(s.status), savedAt: s.savedAt, submittedAt: s.submittedAt });

router.get('/', async (req, res) => {
  const c = req.case;
  const [pr, sig, guide] = await Promise.all([N.progressOf(req.org, c), X.OfferSignature.findOne({ offerId: req.offer._id }).lean(), O.OnboardingWelcomeGuide.findOne({ caseId: c._id, published: true }).lean()]);
  const acks = new Map(pr.acks.map((a) => [String(a.policyId), a]));
  const cfg = await uploadConfig(req.org);
  const reqDocs = pr.docs.filter((d) => d.required);
  const days = Math.ceil((new Date(c.joiningDate) - new Date()) / 864e5);
  res.json({
    offer: { status: req.offer.status, acceptedAt: c.acceptedAt, signedAt: sig?.acceptedAt, signedBy: sig?.candidateName, version: sig?.version, job: c.jobTitle },
    joiningDate: c.joiningDate, daysToJoin: days,
    progress: { percent: pr.percent, forms: { done: pr.subs.filter((s) => N.DONE.includes(s.status)).length, total: pr.subs.length }, documents: { done: reqDocs.filter((d) => N.DONE.includes(d.status)).length, total: reqDocs.length },
      policies: { done: pr.policies.length - pr.pendingPolicies.length, total: pr.policies.length } },
    verification: pr.verification, pending: { forms: pr.counts.pendingForms, documents: pr.counts.pendingDocuments, policies: pr.counts.pendingPolicies, corrections: pr.counts.needsCorrection },
    uploads: { enabled: cfg.settings.candidateDocumentUpload, message: cfg.settings.candidateDocumentUpload ? undefined : 'Document uploads are currently turned off by HR. Documents you uploaded earlier remain on file.' },
    forms: pr.subs.map(formView), documents: shownDocs(pr.docs, cfg).map((d) => docView(d, cfg)),
    policies: pr.policies.map((p) => ({ id: p._id, name: p.name, version: p.version, description: p.description, body: p.body, hasFile: !!p.file?.key, acknowledged: acks.has(String(p._id)), acknowledgedAt: acks.get(String(p._id))?.acknowledgedAt })),
    firstDay: guide && { reportingTime: guide.reportingTime, officeAddress: guide.officeAddress, mapUrl: guide.mapUrl, workMode: guide.workMode, dressCode: guide.dressCode, schedule: guide.schedule, hrContact: guide.hrContact, buddy: guide.buddy, reportingManager: guide.reportingManager, notes: guide.notes },
  });
});

// ---------- forms: save and resume, then submit ----------
router.get('/forms/:id', async (req, res) => {
  const s = await mine(O.OnboardingSubmission, req, req.params.id);
  const docs = await O.OnboardingDocument.find({ caseId: req.case._id, formId: s.formId });
  const cfg = await uploadConfig(req.org);
  res.json({ ...formView(s), sections: s.sections, values: N.maskedData(s), uploads: Object.fromEntries(shownDocs(docs, cfg).map((d) => [d.slotKey, docView(d, cfg)])) });
});
router.put('/forms/:id', big, async (req, res) => {
  const s = await mine(O.OnboardingSubmission, req, req.params.id);
  if (!EDITABLE_FORM.includes(s.status)) throw new HttpError(409, 'This form has been submitted and can no longer be changed');
  Object.assign(s, N.validateForm(s, req.body.data), { savedAt: new Date() }); // a draft: required fields are enforced on submit, not on save
  s.markModified('data'); s.markModified('sensitive'); s.markModified('hints');
  await s.save();
  res.json(formView(s));
});
router.post('/forms/:id/submit', big, async (req, res) => {
  const s = await mine(O.OnboardingSubmission, req, req.params.id);
  if (!EDITABLE_FORM.includes(s.status)) throw new HttpError(409, 'This form has already been submitted');
  const uploaded = new Set((await O.OnboardingDocument.find({ caseId: req.case._id, formId: s.formId, version: { $gt: 0 } })).map((d) => d.slotKey));
  Object.assign(s, N.validateForm(s, req.body.data, { submit: true, uploaded }), { status: 'submitted', submittedAt: new Date(), savedAt: new Date(), remarks: undefined });
  s.markModified('data'); s.markModified('sensitive'); s.markModified('hints');
  await s.save();
  await R.notifyApprover(req.org, { role: 'hr_admin' }, 'Onboarding form submitted', `${req.case.candidateName} submitted "${s.formName}".`);
  res.json(formView(s));
});

// ---------- documents ----------
router.post('/documents/:id', big, async (req, res) => {
  const d = await mine(O.OnboardingDocument, req, req.params.id);
  if (!EDITABLE_DOC.includes(d.status)) throw new HttpError(409, d.status === 'verified' ? 'This document has been verified and cannot be replaced' : 'This document is under review');
  const append = req.body.append === true; // another file for the same document (only where HR allows several)
  const cat = await H.gateUpload(req.org, d, { append }); // master switch, category switch, replacement rule: enforced here, whatever the screen shows
  const f = N.validFile(req.body.file);
  H.checkFile(cat, f);
  const key = await storage.put(f.buf);
  d.version += 1;
  d.versions.push({ version: d.version, key, name: f.name, mime: f.mime, size: f.size, uploadedAt: new Date(), status: 'submitted', additional: append || undefined }); // earlier versions stay on record
  Object.assign(d, { status: 'submitted', remarks: undefined });
  await d.save();
  await R.notifyApprover(req.org, { role: 'hr_admin' }, d.version > 1 ? 'Onboarding document re-uploaded' : 'Onboarding document uploaded', `${req.case.candidateName}: ${d.label}`);
  res.status(201).json(docView(d, await uploadConfig(req.org)));
});
router.get('/documents/:id/download', limiters.reveal, async (req, res) => {
  const d = await mine(O.OnboardingDocument, req, req.params.id);
  const v = d.versions.find((x) => x.version === (+req.query.version || d.version));
  const buf = v && (await storage.get(v.key).catch(() => null));
  if (!buf) throw new HttpError(404, 'Document not found');
  await N.log(req, 'Onboarding Document Downloaded', `${d.label} v${v.version} (by the candidate)`, actor(req));
  res.set({ 'Content-Type': v.mime, 'Content-Disposition': `attachment; filename="${v.name.replace(/"/g, '')}"` }).send(buf);
});

// ---------- policies ----------
const policyOf = async (req) => {
  const p = isId(req.params.id) && (await N.applicablePolicies(req.org, req.case)).find((x) => String(x._id) === req.params.id);
  if (!p) throw new HttpError(404, 'Policy not found');
  return p;
};
router.get('/policies/:id/file', async (req, res) => {
  const p = await policyOf(req);
  const buf = p.file?.key && (await storage.get(p.file.key).catch(() => null));
  if (!buf) throw new HttpError(404, 'This policy has no attached file');
  res.set({ 'Content-Type': p.file.mime, 'Content-Disposition': `attachment; filename="${p.file.name.replace(/"/g, '')}"` }).send(buf);
});
router.post('/policies/:id/acknowledge', async (req, res) => {
  const p = await policyOf(req);
  if (req.body.agree !== true) throw bad({ agree: 'Confirm that you have read and accept this policy' });
  try {
    await O.OnboardingAcknowledgement.create({ caseId: req.case._id, candidateId: req.profile._id, policyId: p._id, policyName: p.name, version: p.version, candidateName: req.profile.name, email: req.profile.email, accepted: true, ip: req.ip, userAgent: N.clip(req.get('user-agent'), 300) });
  } catch (e) { if (e.code !== 11000) throw e; } // acknowledging twice changes nothing
  res.json({ acknowledged: true });
});

module.exports = router;
