// Public career portal + passwordless candidate access. Reached on the organization's own host (tenant from the hostname, as everywhere);
// there is no staff login here. A candidate proves control of an email address with a single-use emailed link, which is exchanged for a
// short httpOnly session. Everything a candidate can read or change is looked up by that session's email, never by an id they send.
const express = require('express');
const router = express.Router();
const { Master } = require('../models');
const M = require('../recruitmentModels');
const R = require('../recruitment');
const storage = require('../storage');
const { hash } = require('../crypto');
const { limiters } = require('../ratelimit');
const { HttpError, bad, cookieOpts, readCookie, isId, esc, paging } = require('../lib');

const CSID = 'csid';
const big = express.json({ limit: '8mb' });
const names = async (ids) => new Map((await Master.find({ _id: { $in: ids.filter(Boolean) } }).select('name').lean()).map((m) => [String(m._id), m.name]));

const jobView = (j, n) => ({
  id: j._id, title: j.title, department: n.get(String(j.departmentId)), designation: n.get(String(j.designationId)), location: n.get(String(j.locationId)),
  workMode: j.workMode, employmentType: j.employmentType, description: j.description, skills: j.skills, qualifications: j.qualifications,
  expMin: j.expMin, expMax: j.expMax, vacancies: j.vacancies, publishedAt: j.publishedAt, // salary budget is internal and never leaves the server
});
const published = (id) => M.JobRequisition.findOne({ _id: id, status: 'published' }).lean();

// ---------- browse (no sign-in) ----------
router.get('/jobs', async (req, res) => {
  const f = { organizationId: req.org, status: 'published' };
  for (const k of ['departmentId', 'locationId']) if (req.query[k]) { if (!isId(req.query[k])) return res.json({ items: [], total: 0, page: 1, pages: 1 }); f[k] = req.query[k]; }
  for (const k of ['workMode', 'employmentType']) if (req.query[k]) f[k] = String(req.query[k]);
  if (req.query.q) { const r = { $regex: esc(String(req.query.q).slice(0, 100)), $options: 'i' }; f.$or = [{ title: r }, { description: r }, { skills: r }, { qualifications: r }]; }
  const { limit, page, skip } = paging(req.query, 50);
  const [items, total] = await Promise.all([M.JobRequisition.find(f).sort({ publishedAt: -1 }).skip(skip).limit(limit).lean(), M.JobRequisition.countDocuments(f)]);
  const n = await names(items.flatMap((j) => [j.departmentId, j.designationId, j.locationId]));
  res.json({ items: items.map((j) => jobView(j, n)), total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

// Filter choices come only from jobs that are actually published
router.get('/filters', async (req, res) => {
  const [d, l] = await Promise.all([M.JobRequisition.distinct('departmentId', { status: 'published' }), M.JobRequisition.distinct('locationId', { status: 'published' })]);
  const n = await names([...d, ...l]);
  const list = (ids) => ids.filter(Boolean).map((i) => ({ value: i, label: n.get(String(i)) })).sort((a, b) => String(a.label).localeCompare(String(b.label)));
  res.json({ departments: list(d), locations: list(l), workModes: M.WORK_MODES, employmentTypes: M.EMPLOYMENT_TYPES });
});

router.get('/jobs/:id', async (req, res) => {
  const j = isId(req.params.id) && (await published(req.params.id));
  if (!j) throw new HttpError(404, 'This job is no longer open');
  const [n, qs] = await Promise.all([names([j.departmentId, j.designationId, j.locationId]), M.ScreeningQuestion.find({ requisitionId: j._id }).sort({ order: 1 }).lean()]);
  res.json({ ...jobView(j, n), additionalFields: j.additionalFields,
    // knockout answers stay on the server: the candidate sees the question and, for dropdowns, the choices
    questions: qs.map((q) => ({ id: q._id, text: q.text, type: q.type, options: q.type === 'yes_no' ? ['Yes', 'No'] : q.options, required: q.required })) });
});

// ---------- passwordless access ----------
// Always answers the same way, so it cannot be used to discover who has applied. At most 5 links per address per hour.
router.post('/access', limiters.careersAccess, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!R.EMAIL.test(email) || email.length > 200) throw bad({ email: 'Enter a valid email address' });
  const requisitionId = isId(req.body.jobId) && (await published(req.body.jobId)) ? req.body.jobId : undefined;
  const recent = await M.CandidateAccess.countDocuments({ email, purpose: 'link', createdAt: { $gt: new Date(Date.now() - 3600e3) } });
  if (recent < 5) {
    const t = await R.issueLink(req.org, email, { requisitionId });
    await R.sendMail(email, 'Your secure access link', `Here is your secure link: ${R.origin(req)}/careers/access?token=${t}\n\nIt works once and expires in 24 hours. If you did not ask for it, ignore this email.`);
  }
  res.json({ ok: true, message: 'If that address is valid, a secure link is on its way. It works once and expires in 24 hours.' });
});

router.post('/access/verify', limiters.careersAccess, async (req, res) => {
  const s = await R.redeemLink(req.org, req.body.token);
  res.cookie(CSID, s.sid, { ...cookieOpts(), maxAge: R.SESSION_MS, path: '/api/careers' });
  res.json({ email: s.email, jobId: s.requisitionId });
});

router.post('/access/logout', async (req, res) => {
  const sid = readCookie(req, CSID);
  if (sid) await M.CandidateAccess.deleteOne({ tokenHash: hash(sid), purpose: 'session' });
  res.clearCookie(CSID, { ...cookieOpts(), maxAge: undefined, path: '/api/careers' }).json({ ok: true });
});

// req.candidate = { email } from a live session of THIS organization
const candidate = async (req, _res, next) => {
  const sid = readCookie(req, CSID);
  const s = sid && (await M.CandidateAccess.findOne({ organizationId: req.org, purpose: 'session', tokenHash: hash(sid), expiresAt: { $gt: new Date() } }).lean());
  if (!s) throw new HttpError(401, 'Your session has ended. Request a new access link.');
  req.candidate = { email: s.email };
  next();
};

// ---------- applying ----------
const URL_RE = /^https?:\/\/[^\s]{3,300}$/i;
const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const list = (v, max, pick) => (Array.isArray(v) ? v.slice(0, max).map(pick).filter((x) => Object.values(x).some(Boolean)) : []);
const education = (v) => list(v, 10, (e) => ({ degree: clip(e?.degree, 100), institution: clip(e?.institution, 150), year: +e?.year >= 1950 && +e?.year <= 2100 ? +e.year : undefined }));
const experience = (v) => list(v, 15, (e) => ({ company: clip(e?.company, 150), title: clip(e?.title, 100), from: clip(e?.from, 10), to: clip(e?.to, 10), summary: clip(e?.summary, 1000) }));

// A resume must be a PDF, Word (.docx) or image, judged by its bytes. Returns { buf, name, mime, size }.
const resumeFile = (f) => {
  const buf = typeof f?.data === 'string' ? Buffer.from(f.data, 'base64') : null;
  if (!buf?.length) throw bad({ resume: 'The file is empty' });
  if (buf.length > storage.MAX_BYTES) throw bad({ resume: 'File must be 5 MB or smaller' });
  let kind = storage.sniff(buf);
  if (!kind && buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && /\.docx$/i.test(f.name || '')) kind = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'];
  if (!kind) throw bad({ resume: 'Upload a PDF, Word (.docx), PNG or JPG file' });
  const base = String(f.name || 'resume').replace(/\.[^.]*$/, '').replace(/[^\w -]/g, '_').trim().slice(0, 80) || 'resume';
  return { buf, name: `${base}.${kind[1]}`, mime: kind[0], size: buf.length };
};
const storeResume = async (orgId, candidateId, applicationId, f) => {
  await M.CandidateDocument.updateMany({ candidateId, applicationId, kind: 'resume', replacedAt: null }, { replacedAt: new Date() });
  const key = await storage.put(f.buf);
  return M.CandidateDocument.create({ organizationId: orgId, candidateId, applicationId, kind: 'resume', file: { key, name: f.name, mime: f.mime, size: f.size } });
};

router.post('/jobs/:id/apply', limiters.careersApply, big, candidate, async (req, res) => {
  const job = isId(req.params.id) && (await published(req.params.id));
  if (!job) throw new HttpError(404, 'This job is no longer open');
  const b = req.body || {}, errors = {};
  const name = clip(b.name, 100), phone = clip(b.phone, 20), location = clip(b.location, 100), portfolioUrl = clip(b.portfolioUrl, 300);
  if (name.length < 2) errors.name = 'Enter your full name';
  if (phone.replace(/\D/g, '').length < 8) errors.phone = 'Enter a valid phone number';
  if (!location) errors.location = 'Enter your current location';
  if (portfolioUrl && !URL_RE.test(portfolioUrl)) errors.portfolioUrl = 'Enter a full link starting with http:// or https://';
  if (!b.resume && !portfolioUrl) errors.resume = 'Upload your resume or add a portfolio link';
  let file;
  if (b.resume) try { file = resumeFile(b.resume); } catch (e) { if (e.fields) Object.assign(errors, e.fields); else throw e; }
  const questions = await M.ScreeningQuestion.find({ requisitionId: job._id }).sort({ order: 1 });
  const ev = R.evaluate(questions, b.answers);
  Object.assign(errors, ev.errors);
  const additional = {};
  for (const f of job.additionalFields || []) {
    const v = clip(b.additional?.[f.key], 2000);
    if (!v) { if (f.required) errors[`f_${f.key}`] = 'This field is required'; continue; }
    if (f.type === 'select' && !f.options.includes(v)) errors[`f_${f.key}`] = 'Choose one of the options';
    else if (f.type === 'number' && !isFinite(+v)) errors[`f_${f.key}`] = 'Enter a number';
    else if (f.type === 'date' && isNaN(new Date(v))) errors[`f_${f.key}`] = 'Enter a valid date';
    else additional[f.key] = v;
  }
  if (Object.keys(errors).length) throw bad(errors);

  const email = req.candidate.email, key = R.phoneKey(phone);
  const fields = { name, phone, phoneKey: key, location, education: education(b.education), experience: experience(b.experience) };
  let profile = await M.CandidateProfile.findOne({ email }); // same email = same person: reuse the profile and keep their history
  if (profile && (await M.CandidateApplication.exists({ requisitionId: job._id, candidateId: profile._id }))) throw new HttpError(409, 'You have already applied for this job');
  if (profile) profile.set(fields); else profile = new M.CandidateProfile({ email, source: clip(b.source, 40) || 'career_portal', ...fields });
  // same phone under another email: keep both profiles, but flag each for the recruiter instead of merging people automatically
  const twins = await M.CandidateProfile.find({ phoneKey: key, _id: { $ne: profile._id } }).select('_id').lean();
  for (const t of twins) if (!profile.possibleDuplicates.some((d) => String(d.profileId) === String(t._id))) profile.possibleDuplicates.push({ profileId: t._id, reason: 'Same phone number' });
  await profile.save();
  for (const t of twins) await M.CandidateProfile.updateOne({ _id: t._id, 'possibleDuplicates.profileId': { $ne: profile._id } }, { $push: { possibleDuplicates: { profileId: profile._id, reason: 'Same phone number' } } });

  const first = (await R.stages(req.org))[0].name;
  let app;
  try {
    app = await M.CandidateApplication.create({ requisitionId: job._id, candidateId: profile._id, stage: first, source: profile.source, answers: ev.answers, additional, education: fields.education, experience: fields.experience,
      portfolioUrl, coverNote: clip(b.coverNote, 2000), knockoutFailed: ev.reasons.length > 0, knockoutReasons: ev.reasons });
  } catch (e) { if (e.code === 11000) throw new HttpError(409, 'You have already applied for this job'); throw e; }
  await M.ApplicationStageHistory.create({ applicationId: app._id, to: first, note: 'Application received' });
  if (file) await storeResume(req.org, profile._id, app._id, file);
  await R.emailCandidate(req, app, profile, 'submitted', `We received your application: ${job.title}`, [`Thank you for applying for ${job.title}. Your application has been received and our team will review it.`, 'You can follow its progress at any time using the secure link below.']);
  res.status(201).json({ id: app._id, stage: first });
});

// ---------- the candidate's own portal ----------
// Applications of the signed-in email only. The profile is found by that email; an application id from the URL is ignored unless it belongs to it.
const mine = async (req) => {
  const profile = await M.CandidateProfile.findOne({ organizationId: req.org, email: req.candidate.email });
  return { profile, apps: profile ? await M.CandidateApplication.find({ candidateId: profile._id }).sort({ appliedAt: -1 }) : [] };
};
const stageKind = async (orgId, name) => (await R.stages(orgId)).find((s) => s.name === name)?.kind || 'open';

router.get('/me', candidate, async (req, res) => {
  const { profile, apps } = await mine(req);
  const jobs = new Map((await M.JobRequisition.find({ _id: { $in: apps.map((a) => a.requisitionId) } }).select('title').lean()).map((j) => [String(j._id), j.title]));
  res.json({ email: req.candidate.email, profile: profile && { name: profile.name, phone: profile.phone, location: profile.location },
    applications: apps.map((a) => ({ id: a._id, job: jobs.get(String(a.requisitionId)), stage: a.stage, appliedAt: a.appliedAt, updatedAt: a.stageChangedAt })) });
});

const detail = async (req, a, profile) => {
  const [job, history, resume] = await Promise.all([M.JobRequisition.findById(a.requisitionId).select('title departmentId locationId').lean(),
    M.ApplicationStageHistory.find({ applicationId: a._id }).sort({ at: 1 }).lean(), M.CandidateDocument.findOne({ applicationId: a._id, kind: 'resume', replacedAt: null }).lean()]);
  const n = await names([job?.departmentId, job?.locationId]);
  // Deliberately omitted: knockout flags, recruiter notes and who moved the application. Those are for staff.
  return { id: a._id, job: job?.title, department: n.get(String(job?.departmentId)), location: n.get(String(job?.locationId)), stage: a.stage, appliedAt: a.appliedAt,
    profile: { name: profile.name, email: profile.email, phone: profile.phone, location: profile.location }, education: a.education, experience: a.experience, portfolioUrl: a.portfolioUrl, coverNote: a.coverNote,
    answers: a.answers.map((x) => ({ question: x.question, answer: x.answer })), resume: resume ? { name: resume.file.name, size: resume.file.size } : null,
    timeline: history.map((h) => ({ stage: h.to, at: h.at })), messages: a.communications.map((c) => ({ subject: c.subject, body: c.body, at: c.at })),
    editable: (await stageKind(req.org, a.stage)) === 'open' };
};
const own = async (req) => {
  const { profile, apps } = await mine(req);
  const a = isId(req.params.id) && apps.find((x) => String(x._id) === req.params.id);
  if (!a) throw new HttpError(404, 'Application not found');
  return { profile, a };
};

router.get('/me/applications/:id', candidate, async (req, res) => { const { profile, a } = await own(req); res.json(await detail(req, a, profile)); });

// Candidates may correct their own details while the application is still open; the answers, the email and the stage are not theirs to change.
router.put('/me/applications/:id', big, candidate, async (req, res) => {
  const { profile, a } = await own(req);
  if ((await stageKind(req.org, a.stage)) !== 'open') throw new HttpError(409, 'This application is closed and can no longer be edited');
  const b = req.body || {}, errors = {};
  if (b.name !== undefined) { if (clip(b.name, 100).length < 2) errors.name = 'Enter your full name'; else profile.name = clip(b.name, 100); }
  if (b.phone !== undefined) { if (clip(b.phone, 20).replace(/\D/g, '').length < 8) errors.phone = 'Enter a valid phone number'; else { profile.phone = clip(b.phone, 20); profile.phoneKey = R.phoneKey(b.phone); } }
  if (b.location !== undefined) { if (!clip(b.location, 100)) errors.location = 'Enter your current location'; else profile.location = clip(b.location, 100); }
  if (b.portfolioUrl !== undefined) { const u = clip(b.portfolioUrl, 300); if (u && !URL_RE.test(u)) errors.portfolioUrl = 'Enter a full link starting with http:// or https://'; else a.portfolioUrl = u; }
  if (b.coverNote !== undefined) a.coverNote = clip(b.coverNote, 2000);
  if (b.education !== undefined) a.education = profile.education = education(b.education);
  if (b.experience !== undefined) a.experience = profile.experience = experience(b.experience);
  let file;
  if (b.resume) try { file = resumeFile(b.resume); } catch (e) { if (e.fields) Object.assign(errors, e.fields); else throw e; }
  if (Object.keys(errors).length) throw bad(errors);
  await Promise.all([profile.save(), a.save()]);
  if (file) await storeResume(req.org, profile._id, a._id, file);
  res.json(await detail(req, a, profile));
});

module.exports = router;
