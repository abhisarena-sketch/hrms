// Public career portal + passwordless candidate access. Reached on the organization's own host (tenant from the hostname, as everywhere);
// there is no staff login here. A candidate proves control of an email address with a single-use emailed link, which is exchanged for a
// short httpOnly session. Everything a candidate can read or change is looked up by that session's email, never by an id they send.
const express = require('express');
const router = express.Router();
const { Master, User } = require('../models');
const M = require('../recruitmentModels');
const R = require('../recruitment');
const H = require('../hiringConfig');
const storage = require('../storage');
const X = require('../interviewModels');
const I = require('../interviews');
const bcrypt = require('bcryptjs');
const SEC = require('../security');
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
  const [n, qs, form] = await Promise.all([names([j.departmentId, j.designationId, j.locationId]), M.ScreeningQuestion.find({ requisitionId: j._id }).sort({ order: 1 }).lean(), H.published(req.org, 'application_form', { departmentId: j.departmentId })]);
  res.json({ ...jobView(j, n), additionalFields: j.additionalFields, applicationForm: form && { key: form.key, version: form.version, fields: form.content.fields },
    // knockout answers stay on the server: the candidate sees the question and, for dropdowns, the choices
    questions: qs.map((q) => ({ id: q._id, text: q.text, type: q.type, options: q.type === 'yes_no' ? ['Yes', 'No'] : q.options, required: q.required })) });
});

// ---------- sign-up and sign-in ----------
// A candidate signs up once (name, email, password) and proves the address with an emailed link. The same login then covers applying,
// the offer and onboarding. The emailed link also signs in, so it doubles as "forgot password" (set a new one under My applications).
// Every answer below is the same whether or not the address is known, so none of it can be used to discover who has an account.
const DUMMY = bcrypt.hashSync('not-a-real-password', 10); // keeps timing similar for unknown emails
const emailOf = (v) => { const e = String(v || '').trim().toLowerCase(); if (!R.EMAIL.test(e) || e.length > 200) throw bad({ email: 'Enter a valid email address' }); return e; };
const passwordOf = async (req, v) => { const why = SEC.problem(v, await SEC.get(req.org)); if (why) throw bad({ password: why }); return bcrypt.hash(v, 10); };
const jobOf = async (v) => (isId(v) && (await published(v)) ? v : undefined);
const signedIn = (res, s) => { res.cookie(CSID, s.sid, { ...cookieOpts(), maxAge: R.SESSION_MS, path: '/api/careers' }); return res.json({ email: s.email, jobId: s.requisitionId }); };
// At most 5 links per address per hour
const mailLink = async (req, email, requisitionId, subject, intro) => {
  if ((await M.CandidateAccess.countDocuments({ email, purpose: 'link', createdAt: { $gt: new Date(Date.now() - 3600e3) } })) >= 5) return;
  const t = await R.issueLink(req.org, email, { requisitionId });
  await R.sendMail(email, subject, `${intro}: ${R.origin(req)}/careers/access?token=${t}\n\nIt works once and expires in 24 hours. If you did not ask for it, ignore this email.`);
};

router.post('/signup', limiters.careersAccess, async (req, res) => {
  const email = emailOf(req.body.email), name = clip(req.body.name, 100);
  if (!name) throw bad({ name: 'Enter your name' });
  const passwordHash = await passwordOf(req, req.body.password), requisitionId = await jobOf(req.body.jobId);
  if (await M.CandidateAccount.exists({ organizationId: req.org, email })) await mailLink(req, email, requisitionId, 'Your secure sign-in link', 'You already have an account. Sign in with this link, then set a new password under My applications if you forgot it');
  else {
    await M.CandidateAccount.create({ organizationId: req.org, email, name, passwordHash });
    await mailLink(req, email, requisitionId, 'Confirm your email', `Welcome, ${name}. Confirm your email address and sign in with this link`);
  }
  res.json({ ok: true, message: 'Check your email. Open the link we sent to confirm your address and sign in.' });
});

router.post('/login', limiters.login, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase(), pw = String(req.body.password || '');
  const a = await M.CandidateAccount.findOne({ organizationId: req.org, email });
  const sec = await SEC.get(req.org);
  const locked = a?.lockedUntil && a.lockedUntil > new Date();
  const ok = await bcrypt.compare(pw, a?.passwordHash || DUMMY);
  if (!a || locked || !ok) {
    if (a && !locked) { a.failedLogins += 1; if (a.failedLogins >= sec.maxFailedAttempts) { a.lockedUntil = new Date(Date.now() + sec.lockMinutes * 60e3); a.failedLogins = 0; } await a.save(); }
    throw new HttpError(401, 'Invalid email or password');
  }
  if (!a.verifiedAt) throw new HttpError(403, 'Confirm your email first. Use the link we sent when you signed up.');
  a.failedLogins = 0; await a.save();
  signedIn(res, await R.startSession(req.org, email));
});

// Emailed sign-in link: only for an address that has an account or has applied. The answer never says which.
router.post('/access', limiters.careersAccess, async (req, res) => {
  const email = emailOf(req.body.email);
  if ((await M.CandidateAccount.exists({ organizationId: req.org, email })) || (await M.CandidateProfile.exists({ organizationId: req.org, email }))) await mailLink(req, email, await jobOf(req.body.jobId), 'Your secure access link', 'Here is your secure link');
  res.json({ ok: true, message: 'If that address has an account, a secure link is on its way. It works once and expires in 24 hours.' });
});

router.post('/access/verify', limiters.careersAccess, async (req, res) => signedIn(res, await R.redeemLink(req.org, req.body.token)));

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

// Sets (or resets) the password for the signed-in address. Signing in by emailed link is the proof, so this is also "forgot password".
router.put('/me/password', candidate, async (req, res) => {
  const passwordHash = await passwordOf(req, req.body.password), email = req.candidate.email;
  const p = await M.CandidateProfile.findOne({ organizationId: req.org, email }).select('name').lean();
  await M.CandidateAccount.updateOne({ organizationId: req.org, email }, { $set: { passwordHash, verifiedAt: new Date(), failedLogins: 0, lockedUntil: null }, $setOnInsert: { name: p?.name || email } }, { upsert: true });
  res.json({ ok: true });
});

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
  const form = await H.published(req.org, 'application_form', { departmentId: job.departmentId }); // the department's published application form, frozen at its version
  const fr = form && H.validateAnswers(form.content.fields, b.formAnswers, { validFile: require('../onboarding').validFile });
  if (fr) Object.assign(errors, fr.errors);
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
  if (form) { // uploads in the form are stored like any document; the answers keep the fields as they were when submitted
    for (const [k, f] of Object.entries(fr.files)) fr.answers[k] = { key: await storage.put(f.buf), name: f.name, mime: f.mime, size: f.size };
    await M.CandidateApplication.updateOne({ _id: app._id }, { formResponse: { key: form.key, version: form.version, fields: form.content.fields, answers: fr.answers } });
  }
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
  const { profile, apps: all } = await mine(req);
  const apps = (await require('../modules').isEnabled(req.org, 'recruitment')) ? all : []; // sign-in is shared with onboarding; applications are Recruitment's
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

// ---------- interviews (self-service scheduling) ----------
// Only the signed-in candidate's own interviews; internal notes, interviewer contact details and feedback are never included.
const myProfile = async (req) => M.CandidateProfile.findOne({ organizationId: req.org, email: req.candidate.email });
const interviewView = async (req, s) => {
  const [job, ass] = await Promise.all([M.JobRequisition.findById(s.requisitionId).select('title').lean(), X.InterviewerAssignment.find({ scheduleId: s._id }).lean()]);
  const open = ['pending', 'rescheduled'].includes(s.status);
  const people = await User.find({ _id: { $in: ass.map((a) => a.userId) } }).select('name').lean();
  return { id: s._id, applicationId: s.applicationId, job: job?.title, round: s.roundName, type: s.type, status: s.status, durationMin: s.durationMin, platform: s.platform,
    start: ['scheduled', 'completed', 'feedback_pending'].includes(s.status) ? s.start : undefined, meetingLink: s.status === 'scheduled' ? s.meetingLink : undefined, instructions: s.instructions,
    slots: open ? await I.freeSlots(req.org, s) : [], preferredSlot: open ? s.preferredSlot : undefined, rescheduleRequested: !!s.rescheduleRequest?.at && s.status === 'rescheduled', interviewers: people.map((u) => u.name) };
};
const ownInterview = async (req) => {
  const p = await myProfile(req);
  const s = p && isId(req.params.id) && (await X.InterviewSchedule.findOne({ _id: req.params.id, candidateId: p._id }));
  if (!s) throw new HttpError(404, 'Interview not found');
  return { s, p };
};
const tellRecruiter = async (req, s, title, text) => {
  if (!s.createdBy) return;
  await R.notifyUser(req.org, s.createdBy, title, text);
  const u = await User.findById(s.createdBy).select('email').lean();
  if (u) await R.sendMail(u.email, title, text);
};

router.get('/me/interviews', candidate, async (req, res) => {
  const p = await myProfile(req);
  if (p) await I.settle(req.org);
  const list = p ? await X.InterviewSchedule.find({ candidateId: p._id }).sort({ createdAt: -1 }) : [];
  res.json({ items: await Promise.all(list.map((s) => interviewView(req, s))) });
});
router.get('/me/interviews/:id', candidate, async (req, res) => { const { s } = await ownInterview(req); res.json(await interviewView(req, s)); });

const pickSlot = async (req, s, start) => {
  const t = new Date(start);
  const free = await I.freeSlots(req.org, s);
  if (isNaN(t) || !free.some((f) => +new Date(f.start) === +t)) throw new HttpError(409, 'That time is no longer available. Please choose another.');
  return t;
};
router.post('/me/interviews/:id/select', candidate, async (req, res) => {
  const { s } = await ownInterview(req);
  if (!['pending', 'rescheduled'].includes(s.status)) throw new HttpError(409, 'This interview is not waiting for a time');
  s.preferredSlot = await pickSlot(req, s, req.body.start);
  I.log(s, 'Candidate', 'slot_selected', s.preferredSlot.toISOString());
  await s.save();
  res.json(await interviewView(req, s));
});
router.post('/me/interviews/:id/confirm', candidate, async (req, res) => {
  const { s } = await ownInterview(req);
  if (!['pending', 'rescheduled'].includes(s.status)) throw new HttpError(409, 'This interview is not waiting for a time');
  const t = await pickSlot(req, s, req.body.start || s.preferredSlot);
  await I.book(req.org, s, t); // conflict-checked again, and the unique index stops a simultaneous double booking
  s.rescheduleRequest = undefined;
  I.log(s, 'Candidate', 'confirmed', t.toISOString());
  await s.save();
  await I.sendInvites(req, s, 'REQUEST');
  res.json(await interviewView(req, s));
});
router.post('/me/interviews/:id/reschedule', candidate, async (req, res) => {
  const { s, p } = await ownInterview(req);
  if (!['pending', 'scheduled'].includes(s.status)) throw new HttpError(409, 'This interview cannot be rescheduled now');
  const reason = clip(req.body.reason, 500);
  if (reason.length < 3) throw bad({ reason: 'Tell us why you need a different time' });
  const wasBooked = s.status === 'scheduled';
  Object.assign(s, { status: 'rescheduled', preferredSlot: undefined, rescheduleRequest: { reason, preferred: clip(req.body.preferred, 300), at: new Date() }, sequence: s.sequence + 1 });
  I.log(s, 'Candidate', 'reschedule_requested', reason);
  await Promise.all([s.save(), I.release(s._id)]);
  if (wasBooked) await I.sendInvites(req, s, 'CANCEL'); // the old calendar entry is withdrawn until a new time is agreed
  await tellRecruiter(req, s, 'Candidate asked to reschedule', `${p.name} asked to reschedule the ${s.roundName} interview: ${reason}`);
  res.json(await interviewView(req, s));
});
router.post('/me/interviews/:id/withdraw', candidate, async (req, res) => {
  const { s, p } = await ownInterview(req);
  if (!['pending', 'scheduled', 'rescheduled'].includes(s.status)) throw new HttpError(409, 'This interview cannot be withdrawn now');
  const wasBooked = s.status === 'scheduled';
  Object.assign(s, { status: 'cancelled', cancelledBy: 'Candidate', cancelReason: clip(req.body.reason, 500) || 'Withdrawn by the candidate', sequence: s.sequence + 1 });
  I.log(s, 'Candidate', 'withdrawn', s.cancelReason);
  await Promise.all([s.save(), I.release(s._id)]);
  if (wasBooked) await I.sendInvites(req, s, 'CANCEL');
  await tellRecruiter(req, s, 'Candidate withdrew from an interview', `${p.name} withdrew from the ${s.roundName} interview. ${s.cancelReason}`);
  res.json(await interviewView(req, s));
});

// ---------- offers ----------
// A candidate sees an offer only after it has been sent to them, never while it is a draft or in approval. Budget and approval details never leave the server.
const offerFor = async (req) => {
  const p = await myProfile(req);
  await I.expireOffers(req.org, req);
  const o = p && isId(req.params.id) && (await X.OfferRecord.findOne({ _id: req.params.id, candidateId: p._id, sentAt: { $ne: null } }));
  if (!o) throw new HttpError(404, 'Offer not found');
  return { o, p };
};
const candOffer = async (o) => {
  const [sig, job] = await Promise.all([X.OfferSignature.findOne({ offerId: o._id }).lean(), M.JobRequisition.findById(o.requisitionId).select('title').lean()]);
  const d = o.details;
  return { id: o._id, applicationId: o.applicationId, job: job?.title, version: o.version, status: o.status, sentAt: o.sentAt, expiresAt: o.expiresAt, canAct: X.OFFER_OPEN.includes(o.status),
    details: { jobTitle: d.jobTitle, designation: d.designation, department: d.department, location: d.location, employmentType: d.employmentType, reportingManager: d.reportingManager, joiningDate: d.joiningDate, fixedPay: d.fixedPay, variablePay: d.variablePay, benefits: d.benefits, terms: d.terms },
    totalPay: o.totalPay, requests: o.requests.map((r) => ({ kind: r.kind, message: r.message, proposedJoiningDate: r.proposedJoiningDate, at: r.at })), declineReason: o.declineReason,
    signature: sig && { method: sig.method, name: sig.typedName || sig.candidateName, acceptedAt: sig.acceptedAt, version: sig.version } };
};
const cOffer = (o, p, action, detail) => X.OfferHistory.create({ organizationId: o.organizationId, offerId: o._id, version: o.version, action, by: `Candidate (${p.email})`, detail });

router.get('/me/offers', candidate, async (req, res) => {
  const p = await myProfile(req);
  if (p) await I.expireOffers(req.org, req);
  const list = p ? await X.OfferRecord.find({ candidateId: p._id, sentAt: { $ne: null } }).sort({ sentAt: -1 }) : [];
  res.json({ items: await Promise.all(list.map(candOffer)) });
});
router.get('/me/offers/:id', candidate, async (req, res) => {
  const { o, p } = await offerFor(req);
  if (o.status === 'sent') { // first time opened
    const hit = await X.OfferRecord.findOneAndUpdate({ _id: o._id, status: 'sent' }, { status: 'viewed', viewedAt: new Date() }, { returnDocument: 'after' });
    if (hit) { await cOffer(hit, p, 'viewed'); return res.json(await candOffer(hit)); }
  }
  res.json(await candOffer(await X.OfferRecord.findById(o._id)));
});
router.get('/me/offers/:id/letter', candidate, async (req, res) => {
  const { o } = await offerFor(req);
  const pdf = await I.letterPdf(o, await X.OfferSignature.findOne({ offerId: o._id }).lean());
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="offer-letter-v${o.version}.pdf"` }).send(pdf);
});

// The version the candidate was looking at must still be the current one, so nobody accepts terms that were revised under them
const guard = (o, version) => {
  if (!X.OFFER_OPEN.includes(o.status)) throw new HttpError(409, o.status === 'expired' ? 'This offer has expired' : 'This offer is no longer open');
  if (+version !== o.version) throw new HttpError(409, 'The offer was updated. Please reload and review the latest version.');
};
const SIG_IMG = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
router.post('/me/offers/:id/accept', candidate, async (req, res) => {
  const { o, p } = await offerFor(req);
  guard(o, req.body.version);
  const b = req.body, e = {};
  if (b.agree !== true) e.agree = 'Confirm that you accept the offer';
  if (!['typed', 'drawn'].includes(b.method)) e.method = 'Sign by typing or drawing your signature';
  const typedName = clip(b.typedName, 100);
  if (b.method === 'typed' && typedName.length < 2) e.typedName = 'Type your full name to sign';
  if (b.method === 'drawn' && (typeof b.image !== 'string' || !SIG_IMG.test(b.image) || b.image.length > 400000 || Buffer.from(b.image.split(',')[1], 'base64').subarray(0, 4).toString('hex') !== '89504e47')) e.image = 'Draw your signature in the box';
  if (Object.keys(e).length) throw bad(e);
  const hit = await X.OfferRecord.findOneAndUpdate({ _id: o._id, version: o.version, status: { $in: X.OFFER_OPEN }, expiresAt: { $gt: new Date() } }, { status: 'accepted', decidedAt: new Date() }, { returnDocument: 'after' }); // atomic: one winner
  if (!hit) throw new HttpError(409, 'This offer is no longer open');
  await X.OfferSignature.create({ offerId: o._id, version: o.version, candidateId: p._id, candidateName: p.name, email: p.email, method: b.method, typedName: b.method === 'typed' ? typedName : undefined,
    image: b.method === 'drawn' ? b.image : undefined, ip: req.ip, userAgent: clip(req.get('user-agent'), 300) });
  await cOffer(hit, p, 'accepted', `Signed (${b.method}) as ${b.method === 'typed' ? typedName : p.name}`);
  const app = await M.CandidateApplication.findById(o.applicationId);
  await R.moveStage(req.org, app, 'Hired', { note: 'Offer accepted by the candidate' });
  await R.emailCandidate(req, app, p, 'offer_accepted', `Offer accepted: ${o.details.jobTitle}`, [`Thank you. We have recorded your acceptance of the offer for ${o.details.jobTitle} (version ${o.version}). A copy of the signed letter is available in your portal.`]);
  await I.notifyOwner(hit, 'Offer accepted', `${p.name} accepted the offer for ${o.details.jobTitle}.`);
  try { await require('../onboarding').startOnboarding(req, hit); } catch (e) { console.error('onboarding start failed:', e.message); } // never undoes the acceptance; it is retried when the candidate opens the hub
  res.json(await candOffer(hit));
});
router.post('/me/offers/:id/decline', candidate, async (req, res) => {
  const { o, p } = await offerFor(req);
  guard(o, req.body.version);
  const reason = clip(req.body.reason, 1000);
  const hit = await X.OfferRecord.findOneAndUpdate({ _id: o._id, version: o.version, status: { $in: X.OFFER_OPEN } }, { status: 'declined', decidedAt: new Date(), declineReason: reason || undefined }, { returnDocument: 'after' });
  if (!hit) throw new HttpError(409, 'This offer is no longer open');
  await cOffer(hit, p, 'declined', reason);
  const app = await M.CandidateApplication.findById(o.applicationId);
  await R.moveStage(req.org, app, 'Rejected', { note: 'Offer declined by the candidate' });
  await I.notifyOwner(hit, 'Offer declined', `${p.name} declined the offer for ${o.details.jobTitle}.${reason ? ` Reason: ${reason}` : ''}`);
  await R.emailCandidate(req, app, p, 'offer_declined', `We received your response: ${o.details.jobTitle}`, [`We have recorded that you declined the offer for ${o.details.jobTitle}. Thank you for letting us know, and we wish you well.`]);
  res.json(await candOffer(hit));
});
// Asking a question, negotiating or asking for another joining date is NOT acceptance: the offer stays open and unsigned.
router.post('/me/offers/:id/negotiate', candidate, async (req, res) => {
  const { o, p } = await offerFor(req);
  guard(o, req.body.version);
  const kind = req.body.kind, message = clip(req.body.message, 2000), e = {};
  if (!['negotiation', 'clarification', 'joining_date'].includes(kind)) e.kind = 'Choose the type of request';
  if (message.length < 5) e.message = 'Tell us what you would like to discuss';
  let proposed;
  if (kind === 'joining_date') { proposed = new Date(req.body.proposedJoiningDate); if (isNaN(proposed) || proposed <= new Date()) e.proposedJoiningDate = 'Choose a future joining date'; }
  if (Object.keys(e).length) throw bad(e);
  const hit = await X.OfferRecord.findOneAndUpdate({ _id: o._id, version: o.version, status: { $in: X.OFFER_OPEN } },
    { $push: { requests: { kind, message, proposedJoiningDate: proposed, version: o.version } }, ...(kind === 'clarification' ? {} : { status: 'negotiation_requested' }) }, { returnDocument: 'after' });
  if (!hit) throw new HttpError(409, 'This offer is no longer open');
  await cOffer(hit, p, `${kind}_requested`, message);
  await I.notifyOwner(hit, kind === 'clarification' ? 'Offer: candidate asked a question' : 'Offer: negotiation requested', `${p.name} (${o.details.jobTitle}): ${message}${proposed ? ` Proposed joining date: ${proposed.toDateString()}.` : ''}`);
  res.json(await candOffer(hit));
});

router.candidate = candidate; // reused by the onboarding hub, which mounts beside this router
module.exports = router;
