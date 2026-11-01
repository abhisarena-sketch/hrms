// Recruitment Phase 4: the HR configuration centre (/api/hiring-config). HR Admin and Super Admin only (hiringConfig permission), tenant-scoped, every change recorded in ConfigHistory.
// Onboarding forms, policies, task templates and offer letters keep their own screens/routes (Phases 2 and 3); this area adds the document-upload policy,
// versioned application forms, screening sets, evaluation criteria, e-mail templates and department pipelines, and the Day-1 settings.
const express = require('express');
const router = express.Router();
const { Master, User, CtcComponent } = require('../models');
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const O = require('../onboardingModels');
const C = require('../configModels');
const H = require('../hiringConfig');
const N = require('../onboarding');
const R = require('../recruitment');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, isId } = require('../lib');

router.use(auth, can('hiringConfig'), (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const { clip } = H;
const snap = (o) => JSON.parse(JSON.stringify(o));

router.get('/options', async (req, res) => {
  const [masters, comps] = await Promise.all([Master.find({ kind: { $in: ['department', 'location'] }, active: true }).sort({ name: 1 }).select('kind name').lean(), CtcComponent.find({ status: 'active' }).sort({ code: 1 }).select('code name calculationType frequency').lean()]);
  const of = (k) => masters.filter((m) => m.kind === k).map((m) => ({ value: m._id, label: m.name }));
  res.json({ departments: of('department'), locations: of('location'), workModes: M.WORK_MODES, roles: H.ROLES, fieldTypes: H.FIELD_TYPES, formats: C.FORMATS, templateKinds: C.TEMPLATE_KINDS, emailTypes: C.EMAIL_TYPES, roundTypes: X.ROUND_TYPES,
    placeholders: H.BASE_PLACEHOLDERS, ctcComponents: comps.filter((c) => ['fixed', 'manual'].includes(c.calculationType)).map((c) => ({ value: c.code, label: `${c.code} - ${c.name}`, frequency: c.frequency })) });
});

// ---------- settings ----------
const settingView = (s) => ({ candidateDocumentUpload: s.candidateDocumentUpload, allowEarlyJoining: s.allowEarlyJoining, ctcMapping: { fixedComponent: s.ctcMapping?.fixedComponent || '', variableComponent: s.ctcMapping?.variableComponent || '' }, updatedAt: s.updatedAt });
router.get('/settings', async (req, res) => res.json(settingView(await H.getSettings(req.org))));
router.put('/settings', async (req, res) => {
  const s = await H.getSettings(req.org), before = settingView(s), b = req.body || {}, e = {};
  if (b.candidateDocumentUpload !== undefined) s.candidateDocumentUpload = !!b.candidateDocumentUpload;
  if (b.allowEarlyJoining !== undefined) s.allowEarlyJoining = !!b.allowEarlyJoining;
  if (b.ctcMapping) {
    const map = {};
    for (const k of ['fixedComponent', 'variableComponent']) {
      const code = clip(b.ctcMapping[k], 30).toUpperCase();
      if (code && !(await CtcComponent.exists({ code, status: 'active', calculationType: { $in: ['fixed', 'manual'] } }))) e[k] = 'Choose an active fixed or manual CTC component';
      map[k] = code;
    }
    if (map.fixedComponent && map.fixedComponent === map.variableComponent) e.variableComponent = 'Fixed and variable pay need different components';
    s.ctcMapping = map;
  }
  if (Object.keys(e).length) throw bad(e);
  await s.save();
  const after = settingView(s);
  if (before.candidateDocumentUpload !== after.candidateDocumentUpload) await H.record(req, 'Document upload', after.candidateDocumentUpload ? 'Candidate document upload enabled' : 'Candidate document upload disabled', 'Master switch', before, after);
  if (before.allowEarlyJoining !== after.allowEarlyJoining || JSON.stringify(before.ctcMapping) !== JSON.stringify(after.ctcMapping)) await H.record(req, 'Day-1 settings', 'Settings changed', undefined, before, after);
  res.json(after);
});

// ---------- document categories ----------
const catView = (c) => ({ id: c._id, key: c.key, label: c.label, uploadEnabled: c.uploadEnabled, mandatory: c.mandatory, formats: c.formats, maxSizeMb: c.maxSizeMb, multiple: c.multiple, replacement: c.replacement, custom: c.custom, active: c.active });
const parseCat = (b, cur) => {
  const e = {}, d = {};
  if (!cur || b.label !== undefined) { d.label = clip(b.label ?? cur?.label, 80); if (d.label.length < 2) e.label = 'Enter a name'; }
  for (const k of ['uploadEnabled', 'mandatory', 'multiple', 'replacement', 'active']) if (b[k] !== undefined) d[k] = !!b[k];
  if (b.formats !== undefined) { const f = [...new Set((Array.isArray(b.formats) ? b.formats : []).map((x) => String(x).toLowerCase().replace(/^\./, '').replace('jpeg', 'jpg')))]; if (!f.length || f.some((x) => !C.FORMATS.includes(x))) e.formats = `Choose from ${C.FORMATS.join(', ')}`; else d.formats = f; }
  if (b.maxSizeMb !== undefined) { const n = +b.maxSizeMb; if (!(n >= 0.1 && n <= 5)) e.maxSizeMb = 'Between 0.1 and 5 MB (the platform limit is 5 MB)'; else d.maxSizeMb = n; }
  if (Object.keys(e).length) throw bad(e);
  return d;
};
router.get('/document-categories', async (req, res) => res.json({ items: (await H.categories(req.org)).map(catView) }));
router.post('/document-categories', async (req, res) => {
  await H.ensureCategories(req.org);
  const d = parseCat(req.body), key = H.slug(d.label);
  if (!key) throw bad({ label: 'Enter a name' });
  try {
    const c = await C.DocumentCategory.create({ ...d, key, custom: true, order: await C.DocumentCategory.countDocuments() });
    await H.record(req, 'Document category', 'Category added', c.label, undefined, catView(c));
    res.status(201).json(catView(c));
  } catch (e) { if (e.code === 11000) throw bad({ label: 'A category with this name already exists' }); throw e; }
});
router.put('/document-categories/:id', async (req, res) => {
  const c = isId(req.params.id) && (await C.DocumentCategory.findById(req.params.id));
  if (!c) throw new HttpError(404, 'Category not found');
  const before = catView(c);
  c.set(parseCat(req.body, c));
  await c.save();
  if (before.mandatory !== c.mandatory) { // joiners already onboarding follow the new rule, except documents HR has already verified
    const keys = [c.key, ...Object.entries(H.LEGACY).filter(([, v]) => v === c.key).map(([k]) => k)];
    await O.OnboardingDocument.updateMany({ category: { $in: keys }, status: { $ne: 'verified' } }, { required: c.mandatory });
  }
  const after = catView(c);
  if (JSON.stringify(before) !== JSON.stringify(after)) await H.record(req, 'Document category', 'Upload rules changed', c.label, before, after);
  res.json(after);
});

// ---------- templates ----------
const tplView = (t, full) => ({ id: t._id, kind: t.kind, subtype: t.subtype, key: t.key, name: t.name, departmentIds: t.departmentIds, status: t.status, publishedVersion: t.publishedVersion, dirty: t.dirty, updatedAt: t.updatedAt, updatedByName: t.updatedByName, ...(full && { content: t.content }) });
const load = async (req) => {
  const t = isId(req.params.id) && (await C.RecruitmentTemplate.findById(req.params.id));
  if (!t) throw new HttpError(404, 'Template not found');
  return t;
};
const deptIds = async (v) => {
  const ids = [...new Set((Array.isArray(v) ? v : []).map(String))];
  if (ids.some((i) => !isId(i)) || (ids.length && (await Master.countDocuments({ _id: { $in: ids }, kind: 'department' })) !== ids.length)) throw bad({ departmentIds: 'Choose departments' });
  return ids;
};
router.get('/templates', async (req, res) => {
  const f = C.TEMPLATE_KINDS.includes(req.query.kind) ? { kind: req.query.kind } : {};
  res.json({ items: (await C.RecruitmentTemplate.find(f).sort({ kind: 1, name: 1 }).lean()).map((t) => tplView(t)) });
});
router.post('/templates', async (req, res) => {
  const b = req.body || {};
  if (!C.TEMPLATE_KINDS.includes(b.kind)) throw bad({ kind: 'Choose a template type' });
  const name = clip(b.name, 100); if (name.length < 2) throw bad({ name: 'Enter a name' });
  const content = H.prepareContent(b.kind, b), departmentIds = await deptIds(b.departmentIds);
  try {
    const t = await C.RecruitmentTemplate.create({ kind: b.kind, subtype: b.kind === 'email' ? b.subtype : undefined, key: H.slug(name), name, departmentIds, content, createdByName: req.user.name, updatedByName: req.user.name });
    await H.record(req, 'Templates', `${b.kind} template created`, t.name, undefined, { status: 'draft' });
    res.status(201).json(tplView(t, true));
  } catch (e) { if (e.code === 11000) throw bad({ name: 'A template with this name already exists' }); throw e; }
});
router.get('/templates/:id', async (req, res) => {
  const t = await load(req);
  const versions = await C.TemplateVersion.find({ kind: t.kind, key: t.key }).sort({ version: -1 }).select('version byName at').lean();
  res.json({ ...tplView(t, true), versions });
});
router.get('/templates/:id/versions/:v', async (req, res) => {
  const t = await load(req);
  const v = await C.TemplateVersion.findOne({ kind: t.kind, key: t.key, version: +req.params.v }).lean();
  if (!v) throw new HttpError(404, 'Version not found');
  res.json(v);
});
router.put('/templates/:id', async (req, res) => {
  const t = await load(req), b = req.body || {};
  const name = clip(b.name ?? t.name, 100); if (name.length < 2) throw bad({ name: 'Enter a name' });
  t.set({ name, content: H.prepareContent(t.kind, { ...b, subtype: t.subtype }), departmentIds: b.departmentIds === undefined ? t.departmentIds : await deptIds(b.departmentIds), updatedByName: req.user.name });
  if (t.kind === 'email' && b.subtype && C.EMAIL_TYPES.includes(b.subtype) && !t.publishedVersion) t.subtype = b.subtype;
  if (t.publishedVersion) t.dirty = true; // what is live does not change until it is published again
  t.markModified('content');
  try { await t.save(); } catch (e) { if (e.code === 11000) throw bad({ name: 'A template with this name already exists' }); throw e; }
  await H.record(req, 'Templates', `${t.kind} template edited`, t.name, undefined, { status: t.status, dirty: t.dirty });
  res.json(tplView(t, true));
});
// Two live templates of the same kind must not claim the same department (or both claim "everyone")
const overlap = async (t) => {
  if (!['application_form', 'pipeline'].includes(t.kind)) return null;
  const others = await C.RecruitmentTemplate.find({ kind: t.kind, status: 'published', _id: { $ne: t._id } }).lean();
  const mine = t.departmentIds.map(String);
  return others.find((o) => (!o.departmentIds.length && !mine.length) || o.departmentIds.some((d) => mine.includes(String(d))));
};
router.post('/templates/:id/publish', async (req, res) => {
  const t = await load(req);
  const problems = H.publishProblems(t);
  if (problems.length) throw bad({ content: problems.join('. ') });
  const clash = await overlap(t);
  if (clash) throw new HttpError(409, `"${clash.name}" is already published for ${clash.departmentIds.length ? 'one of these departments' : 'all departments'}. Deactivate it or change the departments first.`);
  if (t.kind === 'email') { // one live template per kind of e-mail
    const others = await C.RecruitmentTemplate.find({ kind: 'email', subtype: t.subtype, status: 'published', _id: { $ne: t._id } });
    for (const o of others) { o.status = 'inactive'; await o.save(); await H.record(req, 'Templates', 'Replaced by a newer e-mail template', o.name, undefined, { replacedBy: t.name }); }
  }
  t.publishedVersion += 1; t.status = 'published'; t.dirty = false;
  await t.save();
  await C.TemplateVersion.create({ ...H.snapshotOf(t), byName: req.user.name });
  if (t.kind === 'pipeline') await H.syncStages(req.org, t.content.stages);
  await H.record(req, 'Templates', `${t.kind} template published`, `${t.name} v${t.publishedVersion}`, undefined, { version: t.publishedVersion });
  res.json(tplView(t, true));
});
router.post('/templates/:id/deactivate', async (req, res) => {
  const t = await load(req);
  t.status = 'inactive'; await t.save(); // versions stay on record; applications and messages that used them are unchanged
  await H.record(req, 'Templates', `${t.kind} template deactivated`, t.name);
  res.json(tplView(t));
});
router.post('/templates/:id/activate', async (req, res) => {
  const t = await load(req);
  if (!t.publishedVersion) throw new HttpError(409, 'Publish this template first');
  t.status = 'published';
  const clash = await overlap(t);
  if (clash) throw new HttpError(409, `"${clash.name}" is already published for ${clash.departmentIds.length ? 'one of these departments' : 'all departments'}.`);
  await t.save();
  await H.record(req, 'Templates', `${t.kind} template reactivated`, t.name);
  res.json(tplView(t));
});

// What the template would do, without saving anything. Forms: validate sample answers. E-mail: render with sample values.
router.post('/templates/:id/preview', async (req, res) => {
  const t = await load(req), b = req.body || {};
  if (t.kind === 'application_form') {
    const r = H.validateAnswers(t.content.fields, b.answers, { validFile: N.validFile });
    return res.json({ visible: t.content.fields.filter((f) => H.visible(f, b.answers || {})).map((f) => f.key), errors: r.errors });
  }
  if (t.kind === 'email') {
    const vars = { candidateName: 'Asha Verma', jobTitle: 'Associate Counsel', department: 'Legal', designation: 'Associate', joiningDate: '01 January 2027', reportingManager: 'R. Sen', fixedPay: 'INR 6,00,000', variablePay: 'INR 50,000', totalPay: 'INR 6,50,000', organizationName: 'Your organization', organization: 'Your organization', location: 'Kolkata', employmentType: 'Full time', benefits: 'Provident Fund', validUntil: '08 January 2027' };
    return res.json({ subject: H.render(t.content.subject, vars), body: H.render(t.content.body, vars), unknown: [...H.unknownPlaceholders(t.content.subject), ...H.unknownPlaceholders(t.content.body)] });
  }
  res.json({ content: t.content });
});
// The same for a form that is still being built (or an onboarding form): no template needed
router.post('/forms/preview', async (req, res) => {
  const fields = H.cleanFields(req.body.fields);
  const r = H.validateAnswers(fields, req.body.answers, { validFile: N.validFile });
  res.json({ visible: fields.filter((f) => H.visible(f, req.body.answers || {})).map((f) => f.key), errors: r.errors });
});
router.post('/validate-placeholders', async (req, res) => res.json({ unknown: H.unknownPlaceholders(String(req.body.text || '')), used: H.placeholdersIn(String(req.body.text || '')) }));

// Put a published template to work on a job or round (the existing Phase 1 / 2 records are created; nothing new is invented)
router.post('/templates/:id/apply', async (req, res) => {
  const t = await load(req), b = req.body || {};
  if (!t.publishedVersion) throw new HttpError(409, 'Publish this template first');
  const v = await C.TemplateVersion.findOne({ kind: t.kind, key: t.key, version: t.publishedVersion }).lean();
  const job = async () => { const j = isId(b.requisitionId) && (await M.JobRequisition.findById(b.requisitionId)); if (!j) throw bad({ requisitionId: 'Choose a job' }); return j; };
  if (t.kind === 'screening_set') {
    const j = await job();
    if (await M.CandidateApplication.exists({ requisitionId: j._id })) throw new HttpError(409, 'This job already has applications; its questions can no longer be replaced');
    await M.ScreeningQuestion.deleteMany({ requisitionId: j._id });
    await M.ScreeningQuestion.insertMany(v.content.questions.map((q, order) => ({ ...q, order, requisitionId: j._id, organizationId: req.org })));
    await H.record(req, 'Templates', 'Screening set applied', `${t.name} v${v.version} -> ${j.reqId}`);
    return res.json({ applied: v.content.questions.length });
  }
  if (t.kind === 'evaluation_criteria') {
    const r = isId(b.roundId) && (await X.InterviewRound.findById(b.roundId));
    if (!r) throw bad({ roundId: 'Choose an interview round' });
    if (await X.InterviewFeedback.exists({ scheduleId: { $in: await X.InterviewSchedule.find({ roundId: r._id }).distinct('_id') } })) throw new HttpError(409, 'Feedback has been given for this round; its criteria can no longer change');
    await X.InterviewScorecard.findOneAndUpdate({ roundId: r._id }, { scaleMax: v.content.scaleMax, criteria: v.content.criteria, organizationId: req.org }, { upsert: true });
    await H.record(req, 'Templates', 'Evaluation criteria applied', `${t.name} v${v.version} -> ${r.name}`);
    return res.json({ applied: v.content.criteria.length });
  }
  if (t.kind === 'pipeline') {
    const j = await job();
    const have = new Set((await X.InterviewRound.find({ requisitionId: j._id }).select('name').lean()).map((r) => r.name.toLowerCase()));
    let n = await X.InterviewRound.countDocuments({ requisitionId: j._id }), added = 0;
    for (const s of v.content.stages) for (const r of s.rounds) {
      if (have.has(r.name.toLowerCase())) continue;
      const round = await X.InterviewRound.create({ organizationId: req.org, requisitionId: j._id, name: r.name, type: r.type, durationMin: r.durationMin, order: n++, instructions: `Stage: ${s.name}. Interviewers: ${r.roles.map((x) => x.replace(/_/g, ' ')).join(', ') || 'as assigned'}` });
      await X.InterviewScorecard.create({ organizationId: req.org, roundId: round._id, scaleMax: 4, criteria: [{ key: 'overall', label: 'Overall assessment' }] });
      have.add(r.name.toLowerCase()); added++;
    }
    await H.record(req, 'Templates', 'Pipeline rounds applied', `${t.name} v${v.version} -> ${j.reqId}`);
    return res.json({ applied: added });
  }
  throw bad({ kind: 'This kind of template is used automatically' });
});

// The pipeline that governs a department (what the kanban enforces)
router.get('/pipeline-for/:departmentId', async (req, res) => {
  if (!isId(req.params.departmentId)) throw bad({ departmentId: 'Invalid' });
  res.json((await H.published(req.org, 'pipeline', { departmentId: req.params.departmentId })) || null);
});

// ---------- website job feed: push open jobs to the organization's site ----------
const W = require('../website');
router.get('/website-feed', async (req, res) => {
  const [f, log] = await Promise.all([C.WebsiteFeed.findOne({ organizationId: req.org }), C.WebsiteDelivery.find({ organizationId: req.org }).sort({ at: -1 }).limit(20).lean()]);
  res.json({ ...W.view(f), deliveries: log });
});
router.put('/website-feed', async (req, res) => {
  const b = req.body || {};
  const url = clip(b.url, 500);
  if (b.enabled && !url) throw bad({ url: 'Enter the address that should receive the jobs' });
  if (url) await W.checkUrl(url);
  const f = (await C.WebsiteFeed.findOne({ organizationId: req.org })) || new C.WebsiteFeed({ organizationId: req.org });
  const before = W.view(f);
  let secret;
  if (!f.secretEnc || b.rotateSecret === true) { secret = W.newSecret(); f.secretEnc = W.encrypt(secret); }
  f.set({ enabled: !!b.enabled, url, updatedByName: req.user.name });
  await f.save();
  await H.record(req, 'Website job feed', b.rotateSecret ? 'Signing secret rotated' : 'Website feed changed', undefined, before, W.view(f));
  res.json({ ...W.view(f), secret }); // the secret is shown once, here; it is stored encrypted and cannot be read back
});
router.post('/website-feed/test', async (req, res) => {
  const f = await C.WebsiteFeed.findOne({ organizationId: req.org });
  if (!f?.url || !f.secretEnc) throw bad({ url: 'Save the address first' });
  const log = await W.deliver(req.org, f, W.EVENTS.test, [], R.origin(req));
  res.status(log.ok ? 200 : 502).json(log.ok ? { ok: true, httpStatus: log.httpStatus } : { error: log.error });
});
// Sends every job that is open right now in one message (first-time setup, or after the website lost its data)
router.post('/website-feed/sync', async (req, res) => {
  const f = await C.WebsiteFeed.findOne({ organizationId: req.org });
  if (!f?.url || !f.secretEnc) throw bad({ url: 'Save the address first' });
  const jobs = await M.JobRequisition.find({ status: 'published' }).sort({ publishedAt: -1 }).limit(500).lean();
  const log = await W.deliver(req.org, f, W.EVENTS.sync, jobs, R.origin(req));
  res.status(log.ok ? 200 : 502).json(log.ok ? { ok: true, jobs: jobs.length } : { error: log.error });
});

// ---------- history of everything configured here, plus the version trail of offer letters and onboarding forms ----------
router.get('/history', async (req, res) => {
  const f = req.query.area ? { area: String(req.query.area).slice(0, 60) } : {};
  const limit = Math.min(Math.max(+req.query.limit || 50, 1), 200);
  res.json({ items: await C.ConfigHistory.find(f).sort({ at: -1 }).limit(limit).lean() });
});
router.get('/versions', async (req, res) => {
  const kind = String(req.query.kind || ''), key = String(req.query.key || '');
  if (!kind || !key) throw bad({ kind: 'Choose what to look up' });
  res.json({ items: await C.TemplateVersion.find({ kind, key }).sort({ version: -1 }).select('version name byName at content').lean() });
});

module.exports = router;
