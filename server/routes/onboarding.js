// Recruitment Phase 3, HR side: onboarding forms, verification, policies, task templates, welcome guides, the dashboard and the departmental task list.
// Recruiters (onboardingView) see statuses and readiness only; forms, files and sensitive values need onboardingManage, and revealing a value needs onboardingSensitive and is audited.
const express = require('express');
const router = express.Router();
const { Master, User, Organization } = require('../models');
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const O = require('../onboardingModels');
const N = require('../onboarding');
const R = require('../recruitment');
const H = require('../hiringConfig');
const storage = require('../storage');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, PERMISSIONS } = require('../lib');

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const { clip } = N;
const L = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const slug = (s) => clip(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const isHr = (req) => PERMISSIONS.onboardingManage.includes(req.role);
const bigJson = express.json({ limit: '8mb' });

// ---------- pick-lists ----------
router.get('/options', can('onboardingView'), async (req, res) => {
  const [masters, users] = await Promise.all([Master.find({ kind: { $in: ['department', 'location'] }, active: true }).sort({ name: 1 }).select('kind name').lean(), User.find({ status: 'active' }).sort({ name: 1 }).select('name role').lean()]);
  const of = (k) => masters.filter((m) => m.kind === k).map((m) => ({ value: m._id, label: m.name }));
  res.json({ departments: of('department'), locations: of('location'), users: users.map((u) => ({ value: u._id, label: u.name, role: u.role })), ownerTypes: O.OWNER_TYPES, fieldTypes: O.FIELD_TYPES });
});

// ---------- forms (configurable; nothing about their structure is hard-coded) ----------
const parseField = (f, nested) => {
  const label = clip(f?.label, 120), key = slug(f?.key || label), type = f?.type;
  if (!label || !key || !O.FIELD_TYPES.includes(type) || (nested && ['repeat', 'file'].includes(type))) throw bad({ sections: 'Each field needs a label and a valid type' });
  const options = ['select', 'radio', 'multiselect'].includes(type) ? [...new Set((f.options || []).map((o) => clip(o, 100)).filter(Boolean))] : [];
  if (['select', 'radio', 'multiselect'].includes(type) && options.length < 2) throw bad({ sections: `"${label}" needs at least two options` });
  const out = { key, label, type, required: !!f.required, options, help: clip(f.help, 300) };
  if (!nested) { out.rules = H.parseRules(f.rules, type); if (f.showIf?.field) out.showIf = { field: slug(f.showIf.field), op: f.showIf.op, value: f.showIf.value }; } // validated against the whole form below
  if (!nested && O.SENSITIVE.includes(f.sensitive || '')) { if (f.sensitive && type !== 'text') throw bad({ sections: 'Only text fields can be marked sensitive' }); out.sensitive = f.sensitive || ''; }
  if (type === 'file') out.category = slug(f.category) || 'other';
  if (type === 'repeat') { out.fields = (f.fields || []).slice(0, 12).map((c) => parseField(c, true)); if (!out.fields.length) throw bad({ sections: `"${label}" needs at least one column` }); }
  return out;
};
const parseForm = (b) => {
  const e = {}, d = {};
  d.name = clip(b.name, 100); if (d.name.length < 2) e.name = 'Enter a form name';
  d.description = clip(b.description, 500);
  d.kind = b.kind === 'documents' ? 'documents' : 'form';
  const seen = new Set();
  try {
    d.sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 15).map((s) => ({ title: clip(s.title, 100), fields: (Array.isArray(s.fields) ? s.fields : []).slice(0, 60).map((f) => {
      const p = parseField(f); if (seen.has(p.key)) throw bad({ sections: `Two fields share the name "${p.key}"` }); seen.add(p.key);
      if (d.kind === 'documents' && p.type !== 'file') throw bad({ sections: 'A document checklist can only contain file fields' });
      return p; }) }));
    if (!d.sections.some((s) => s.fields.length)) e.sections = 'Add at least one field';
    const keys = d.sections.flatMap((s) => s.fields.map((f) => f.key));
    for (const s of d.sections) for (const f of s.fields) f.showIf = H.parseShowIf(f.showIf, keys, f.key);
  } catch (x) { if (x.fields) Object.assign(e, x.fields); else throw x; }
  if (b.autoAssign !== undefined) d.autoAssign = !!b.autoAssign;
  if (b.active !== undefined) d.active = !!b.active;
  if (Object.keys(e).length) throw bad(e);
  return d;
};
router.get('/forms', can('onboardingManage'), async (req, res) => { await N.ensureDefaults(req.org); res.json({ items: await O.OnboardingForm.find().sort({ order: 1, name: 1 }).lean() }); });
router.post('/forms', can('onboardingManage'), async (req, res) => {
  try {
    const f = await O.OnboardingForm.create({ ...parseForm(req.body), order: await O.OnboardingForm.countDocuments() });
    await H.logVersion(req.org, 'onboarding_form', String(f._id), f.version, f.name, f.toObject(), req);
    res.status(201).json(f);
  } catch (e) { if (e.code === 11000) throw bad({ name: 'A form with this name already exists' }); throw e; }
});
router.put('/forms/:id', can('onboardingManage'), async (req, res) => {
  const f = isId(req.params.id) && (await O.OnboardingForm.findById(req.params.id));
  if (!f) throw new HttpError(404, 'Form not found');
  f.set(parseForm(req.body)); f.version += 1; // joiners who already have this form keep the version they were given
  try { await f.save(); await H.logVersion(req.org, 'onboarding_form', String(f._id), f.version, f.name, f.toObject(), req); } catch (e) { if (e.code === 11000) throw bad({ name: 'A form with this name already exists' }); throw e; }
  res.json(f);
});

// ---------- policies ----------
const policyView = (p) => ({ id: p._id, key: p.key, name: p.name, version: p.version, description: p.description, body: p.body, hasFile: !!p.file?.key, fileName: p.file?.name, departmentIds: p.departmentIds, active: p.active, createdAt: p.createdAt });
const parsePolicy = (b, current) => {
  const e = {}, d = {};
  d.name = clip(b.name ?? current?.name, 120); if (d.name.length < 2) e.name = 'Enter a policy name';
  d.description = clip(b.description ?? current?.description, 500);
  d.body = String(b.body ?? current?.body ?? '').slice(0, 20000);
  if (b.departmentIds !== undefined) { if (!Array.isArray(b.departmentIds) || b.departmentIds.some((i) => !isId(i))) e.departmentIds = 'Choose departments'; else d.departmentIds = b.departmentIds; }
  let file; if (b.file) { try { file = N.validFile(b.file); } catch (x) { Object.assign(e, x.fields); } }
  if (!file && !current?.file?.key && !d.body.trim()) e.file = 'Attach the policy document or write its text';
  if (Object.keys(e).length) throw bad(e);
  return { d, file };
};
const putFile = async (file) => (file ? { file: { key: await storage.put(file.buf), name: file.name, mime: file.mime, size: file.size } } : {});
router.get('/policies', can('onboardingManage'), async (req, res) => res.json({ items: (await O.OnboardingPolicy.find().sort({ name: 1, version: -1 }).lean()).map(policyView) }));
router.post('/policies', can('onboardingManage'), bigJson, async (req, res) => {
  const { d, file } = parsePolicy(req.body);
  const key = slug(d.name);
  if (await O.OnboardingPolicy.exists({ key })) throw bad({ name: 'A policy with this name exists. Revise it to publish a new version.' });
  const p = await O.OnboardingPolicy.create({ ...d, key, version: 1, ...(await putFile(file)), createdBy: req.user._id });
  await audit(req, 'Onboarding Policy Published', { detail: `${p.name} v1` });
  res.status(201).json(policyView(p));
});
// A revision is a new version; the old one stops applying, but acknowledgements of it stay on record
router.post('/policies/:id/revise', can('onboardingManage'), bigJson, async (req, res) => {
  const cur = isId(req.params.id) && (await O.OnboardingPolicy.findById(req.params.id));
  if (!cur) throw new HttpError(404, 'Policy not found');
  if (!cur.active) throw new HttpError(409, 'Only the current version can be revised');
  const { d, file } = parsePolicy(req.body, cur);
  const next = await O.OnboardingPolicy.create({ ...d, departmentIds: d.departmentIds ?? cur.departmentIds, key: cur.key, version: cur.version + 1, file: cur.file, ...(await putFile(file)), createdBy: req.user._id });
  await O.OnboardingPolicy.updateOne({ _id: cur._id }, { active: false });
  await audit(req, 'Onboarding Policy Revised', { detail: `${next.name} v${next.version}` });
  res.status(201).json(policyView(next));
});
router.put('/policies/:id', can('onboardingManage'), async (req, res) => {
  const p = isId(req.params.id) && (await O.OnboardingPolicy.findById(req.params.id));
  if (!p) throw new HttpError(404, 'Policy not found');
  if (req.body.active !== undefined) p.active = !!req.body.active;
  if (req.body.departmentIds !== undefined) { if (!Array.isArray(req.body.departmentIds) || req.body.departmentIds.some((i) => !isId(i))) throw bad({ departmentIds: 'Choose departments' }); p.departmentIds = req.body.departmentIds; }
  await p.save();
  res.json(policyView(p));
});
router.get('/policies/:id/file', can('onboardingManage'), async (req, res) => {
  const p = isId(req.params.id) && (await O.OnboardingPolicy.findById(req.params.id));
  const buf = p?.file?.key && (await storage.get(p.file.key).catch(() => null));
  if (!buf) throw new HttpError(404, 'Policy file not found');
  res.set({ 'Content-Type': p.file.mime, 'Content-Disposition': `attachment; filename="${p.file.name.replace(/"/g, '')}"` }).send(buf);
});

// ---------- task templates ----------
const parseTemplate = async (b, current) => {
  const e = {}, d = {};
  d.name = clip(b.name, 120); if (d.name.length < 2) e.name = 'Enter a task name';
  d.description = clip(b.description, 500);
  if (!O.OWNER_TYPES.includes(b.ownerType)) e.ownerType = 'Choose who owns this task'; else d.ownerType = b.ownerType;
  d.ownerLabel = d.ownerType === 'other' ? clip(b.ownerLabel, 80) : '';
  if (d.ownerType === 'other' && !d.ownerLabel) e.ownerLabel = 'Name the department';
  const off = b.dueOffsetDays === '' || b.dueOffsetDays == null ? 0 : +b.dueOffsetDays;
  if (!Number.isInteger(off) || off < -90 || off > 90) e.dueOffsetDays = 'Enter whole days from -90 to 90 (negative = before joining)'; else d.dueOffsetDays = off;
  const ids = [...new Set((b.assigneeUserIds || []).map(String))];
  if (ids.some((i) => !isId(i)) || (await User.countDocuments({ _id: { $in: ids }, status: 'active' })) !== ids.length) e.assigneeUserIds = 'Choose active users'; else d.assigneeUserIds = ids;
  d.dependsOn = [...new Set((b.dependsOn || []).map(String))];
  const key = current?.key || slug(b.key || d.name);
  if (d.dependsOn.includes(key)) e.dependsOn = 'A task cannot depend on itself';
  else if (d.dependsOn.length && (await O.OnboardingTaskTemplate.countDocuments({ key: { $in: d.dependsOn } })) !== d.dependsOn.length) e.dependsOn = 'Choose existing tasks';
  if (b.active !== undefined) d.active = !!b.active;
  if (b.mandatory !== undefined) d.mandatory = !!b.mandatory;
  d.assignedRoles = [...new Set((b.assignedRoles || []).map(String))];
  if (d.assignedRoles.some((r) => !H.ROLES.includes(r) && r !== 'employee')) e.assignedRoles = 'Choose valid roles';
  for (const k of ['departmentIds', 'locationIds']) {
    const ids = [...new Set((b[k] || []).map(String))];
    if (ids.some((i) => !isId(i)) || (ids.length && (await Master.countDocuments({ _id: { $in: ids }, kind: k === 'departmentIds' ? 'department' : 'location' })) !== ids.length)) e[k] = k === 'departmentIds' ? 'Choose departments' : 'Choose locations'; else d[k] = ids;
  }
  d.workModes = [...new Set((b.workModes || []).map(String))];
  if (d.workModes.some((m) => !M.WORK_MODES.includes(m))) e.workModes = 'Choose valid work modes';
  if (Object.keys(e).length) throw bad(e);
  return { d, key };
};
router.get('/task-templates', can('onboardingManage'), async (req, res) => { await N.ensureDefaults(req.org); res.json({ items: await O.OnboardingTaskTemplate.find().sort({ order: 1, name: 1 }).lean() }); });
router.post('/task-templates', can('onboardingManage'), async (req, res) => {
  const { d, key } = await parseTemplate(req.body);
  try { res.status(201).json(await O.OnboardingTaskTemplate.create({ ...d, key, order: await O.OnboardingTaskTemplate.countDocuments() })); } catch (e) { if (e.code === 11000) throw bad({ name: 'A task with this name already exists' }); throw e; }
});
router.put('/task-templates/:id', can('onboardingManage'), async (req, res) => {
  const t = isId(req.params.id) && (await O.OnboardingTaskTemplate.findById(req.params.id));
  if (!t) throw new HttpError(404, 'Task template not found');
  const { d } = await parseTemplate(req.body, t);
  t.set(d); await t.save(); // takes effect for joiners whose onboarding starts from now on
  res.json(t);
});

// ---------- cases ----------
// Offers accepted before onboarding existed (or whose start failed) get their case here, so the dashboard is never missing anyone
const sync = async (req) => {
  const open = await X.OfferRecord.find({ status: 'accepted' }).select('_id applicationId').lean();
  const have = new Set((await O.OnboardingCase.find({ applicationId: { $in: open.map((o) => o.applicationId) } }).select('applicationId').lean()).map((c) => String(c.applicationId)));
  for (const o of open.filter((x) => !have.has(String(x.applicationId)))) await N.startOnboarding(req, await X.OfferRecord.findById(o._id)).catch((e) => console.error('onboarding sync failed:', e.message));
};
const status = (pr) => (pr.ready ? 'ready' : pr.counts.needsCorrection ? 'action_required' : pr.percent === 0 ? 'not_started' : 'in_progress');

router.get('/dashboard', can('onboardingView'), async (req, res) => {
  await sync(req);
  const f = {};
  for (const k of ['departmentId', 'locationId']) if (req.query[k]) { if (!isId(req.query[k])) return res.json({ items: [], summary: {} }); f[k] = req.query[k]; }
  if (req.query.from || req.query.to) f.joiningDate = { ...(req.query.from && { $gte: new Date(req.query.from) }), ...(req.query.to && { $lte: new Date(req.query.to) }) };
  const cases = await O.OnboardingCase.find(f).sort({ joiningDate: 1 }).limit(200).lean();
  const [names] = await Promise.all([Master.find({ _id: { $in: cases.flatMap((c) => [c.departmentId, c.locationId]).filter(Boolean) } }).select('name').lean()]);
  const nm = new Map(names.map((m) => [String(m._id), m.name]));
  let rows = await Promise.all(cases.map(async (c) => { const pr = await N.progressOf(req.org, c); return { id: c._id, candidate: c.candidateName, job: c.jobTitle, department: nm.get(String(c.departmentId)), departmentId: c.departmentId, location: nm.get(String(c.locationId)), locationId: c.locationId,
    joiningDate: c.joiningDate, daysToJoin: Math.ceil((new Date(c.joiningDate) - new Date()) / 864e5), status: status(pr), percent: pr.percent, readyPercent: pr.readyPercent, ready: pr.ready, verification: pr.verification, ...pr.counts }; }));
  if (['not_started', 'in_progress', 'action_required', 'ready'].includes(req.query.status)) rows = rows.filter((r) => r.status === req.query.status);
  const sum = (k) => rows.reduce((n, r) => n + (r[k] > 0 ? 1 : 0), 0);
  res.json({ items: rows, summary: { total: rows.length, upcoming: rows.filter((r) => r.daysToJoin >= 0 && r.daysToJoin <= 30).length, ready: rows.filter((r) => r.ready).length, pendingForms: sum('pendingForms'), pendingDocuments: sum('pendingDocuments'),
    needsCorrection: sum('needsCorrection'), pendingPolicies: sum('pendingPolicies'), incompleteTasks: sum('openTasks') } });
});

const loadCase = async (req, id = req.params.id) => {
  const c = isId(id) && (await O.OnboardingCase.findById(id));
  if (!c) throw new HttpError(404, 'Onboarding case not found');
  return c;
};
const taskView = (t, byId, names) => ({ id: t._id, title: t.title, description: t.description, ownerType: t.ownerType, ownerLabel: t.ownerLabel, assignees: (t.assigneeUserIds || []).map((u) => names.get(String(u)) || 'Unknown'), dueDate: t.dueDate, status: t.status, blocked: N.blocked(t, byId),
  dependsOn: (t.dependsOn || []).map((d) => byId.get(String(d))?.title).filter(Boolean), overdue: t.status === 'pending' && t.dueDate < new Date(), completedAt: t.completedAt, completedByName: t.completedByName, notes: t.notes });

router.get('/cases/:id', can('onboardingView'), async (req, res) => {
  const c = await loadCase(req);
  const hr = isHr(req);
  const [pr, guide, log, nm] = await Promise.all([N.progressOf(req.org, c), O.OnboardingWelcomeGuide.findOne({ caseId: c._id }).lean(), O.OnboardingVerification.find({ caseId: c._id }).sort({ at: 1 }).lean(), Master.find({ _id: { $in: [c.departmentId, c.locationId].filter(Boolean) } }).select('name').lean()]);
  const users = new Map((await User.find({ _id: { $in: pr.tasks.flatMap((t) => t.assigneeUserIds) } }).select('name').lean()).map((u) => [String(u._id), u.name]));
  const acks = new Map(pr.acks.map((a) => [String(a.policyId), a]));
  const base = { id: c._id, candidate: c.candidateName, email: hr ? c.email : undefined, job: c.jobTitle, applicationId: c.applicationId, department: nm.find((m) => String(m._id) === String(c.departmentId))?.name, location: nm.find((m) => String(m._id) === String(c.locationId))?.name,
    joiningDate: c.joiningDate, acceptedAt: c.acceptedAt, status: status(pr), percent: pr.percent, readyPercent: pr.readyPercent, ready: pr.ready, verification: pr.verification, counts: pr.counts,
    tasks: pr.tasks.sort((a, b) => a.dueDate - b.dueDate).map((t) => taskView(t, pr.byId, users)), policies: pr.policies.map((p) => ({ id: p._id, name: p.name, version: p.version, acknowledged: acks.has(String(p._id)), acknowledgedAt: acks.get(String(p._id))?.acknowledgedAt })) };
  if (!hr) { // recruiters: statuses only. No values, no files, no names of files
    return res.json({ ...base, redacted: true, forms: pr.subs.map((s) => ({ id: s._id, name: s.formName, status: s.status })), documents: pr.docs.map((d) => ({ id: d._id, label: d.label, required: d.required, status: d.status })) });
  }
  res.json({ ...base,
    forms: pr.subs.map((s) => ({ id: s._id, name: s.formName, status: s.status, remarks: s.remarks, submittedAt: s.submittedAt, sections: s.sections, values: N.maskedData(s), sensitiveKeys: Object.keys(s.sensitive || {}) })),
    documents: pr.docs.map((d) => ({ id: d._id, label: d.label, category: d.category, required: d.required, status: d.status, remarks: d.remarks, version: d.version, versions: d.versions.map((v) => ({ version: v.version, name: v.name, size: v.size, uploadedAt: v.uploadedAt, status: v.status, remarks: v.remarks, reviewedByName: v.reviewedByName })) })),
    guide, verificationLog: log.map((l) => ({ itemType: l.itemType, itemName: l.itemName, action: l.action, remarks: l.remarks, version: l.version, byName: l.byName, at: l.at })),
    acknowledgements: pr.acks.map((a) => ({ policy: a.policyName, version: a.version, name: a.candidateName, email: a.email, acknowledgedAt: a.acknowledgedAt, accepted: a.accepted })) });
});

router.post('/cases/:id/forms', can('onboardingManage'), async (req, res) => {
  const c = await loadCase(req);
  const ids = (req.body.formIds || []).filter(isId);
  const forms = await O.OnboardingForm.find({ _id: { $in: ids }, active: true });
  if (!forms.length) throw bad({ formIds: 'Choose one or more forms' });
  for (const f of forms) await N.assignForm(req.org, c, f);
  const app = await M.CandidateApplication.findById(c.applicationId), p = await M.CandidateProfile.findById(c.candidateId);
  await R.emailCandidate(req, app, p, 'onboarding_form_assigned', 'Please complete your onboarding forms', [`New items need your attention: ${forms.map((f) => f.name).join(', ')}.`]);
  res.json({ assigned: forms.length });
});

// Joining date change: pending tasks move with it
router.put('/cases/:id', can('onboardingManage'), async (req, res) => {
  const c = await loadCase(req);
  const d = new Date(req.body.joiningDate);
  if (isNaN(d)) throw bad({ joiningDate: 'Enter a valid date' });
  c.joiningDate = d; await c.save();
  for (const t of await O.OnboardingTask.find({ caseId: c._id, status: 'pending' })) { t.dueDate = N.dueFor(d, t.dueOffsetDays); await t.save(); }
  await audit(req, 'Onboarding Joining Date Changed', { detail: c.candidateName });
  res.json({ joiningDate: c.joiningDate });
});

router.put('/cases/:id/guide', can('onboardingManage'), async (req, res) => {
  const c = await loadCase(req), b = req.body || {};
  const person = (p) => ({ name: clip(p?.name, 100), email: clip(p?.email, 150), phone: clip(p?.phone, 30) });
  const url = clip(b.mapUrl, 500);
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw bad({ mapUrl: 'Enter a full link starting with https://' });
  const set = { reportingTime: clip(b.reportingTime, 60), officeAddress: clip(b.officeAddress, 500), mapUrl: url, workMode: clip(b.workMode, 60), dressCode: clip(b.dressCode, 200), notes: clip(b.notes, 2000),
    schedule: (Array.isArray(b.schedule) ? b.schedule : []).slice(0, 30).map((s) => ({ time: clip(s.time, 30), activity: clip(s.activity, 200) })).filter((s) => s.activity),
    hrContact: person(b.hrContact), buddy: person(b.buddy), reportingManager: person(b.reportingManager), published: !!b.published };
  const g = await O.OnboardingWelcomeGuide.findOneAndUpdate({ caseId: c._id }, { $set: set, $setOnInsert: { organizationId: req.org } }, { upsert: true, returnDocument: 'after' });
  if (set.published && !b.wasPublished) {
    const app = await M.CandidateApplication.findById(c.applicationId), p = await M.CandidateProfile.findById(c.candidateId);
    await R.emailCandidate(req, app, p, 'onboarding_guide', 'Your first-day guide is ready', ['We have shared your first-day instructions: reporting time, where to go, who to meet and what to bring.']);
  }
  res.json(g);
});

// ---------- verification ----------
const review = (Model, type) => async (req, res) => {
  const c = await loadCase(req);
  const item = isId(req.params.iid) && (await Model.findOne({ _id: req.params.iid, caseId: c._id }));
  if (!item) throw new HttpError(404, 'Item not found');
  const action = req.body.action, remarks = clip(req.body.remarks, 1000);
  if (!['under_review', 'verified', 'needs_correction', 'rejected'].includes(action)) throw bad({ action: 'Choose an action' });
  if (['needs_correction', 'rejected'].includes(action) && !remarks) throw bad({ remarks: 'Tell the candidate what to fix' });
  if (item.status === 'pending' || (type === 'document' && !item.version)) throw new HttpError(409, 'The candidate has not submitted this yet');
  item.status = action; item.remarks = action === 'verified' || action === 'under_review' ? undefined : remarks; item.reviewedBy = req.user._id; item.reviewedAt = new Date();
  if (type === 'document') { const v = item.versions[item.versions.length - 1]; Object.assign(v, { status: action, remarks: item.remarks, reviewedByName: req.user.name, reviewedAt: new Date() }); item.markModified('versions'); }
  await item.save();
  const name = type === 'form' ? item.formName : item.label;
  await O.OnboardingVerification.create({ organizationId: req.org, caseId: c._id, itemType: type, itemId: item._id, itemName: name, action, remarks: item.remarks, version: item.version, by: req.user._id, byName: req.user.name });
  if (['needs_correction', 'rejected'].includes(action)) { // the candidate is told what is wrong and can fix just this item
    const [app, p] = await Promise.all([M.CandidateApplication.findById(c.applicationId), M.CandidateProfile.findById(c.candidateId)]);
    await R.emailCandidate(req, app, p, 'onboarding_correction', `Action needed: ${name}`, [`HR reviewed "${name}" and ${action === 'rejected' ? 'could not accept it' : 'needs a correction'}:`, remarks, type === 'document' ? 'Please upload a new file for this document only.' : 'Please update this form and submit it again.']);
  }
  await audit(req, 'Onboarding Item Reviewed', { detail: `${name}: ${action}` });
  res.json({ status: item.status });
};
router.post('/cases/:id/submissions/:iid/review', can('onboardingManage'), review(O.OnboardingSubmission, 'form'));
router.post('/cases/:id/documents/:iid/review', can('onboardingManage'), review(O.OnboardingDocument, 'document'));

// Full Aadhaar / PAN / bank values: Super Admin and HR Admin only, rate limited, and every look is audited
router.get('/cases/:id/submissions/:sid/reveal', can('onboardingSensitive'), limiters.reveal, async (req, res) => {
  const c = await loadCase(req);
  const s = isId(req.params.sid) && (await O.OnboardingSubmission.findOne({ _id: req.params.sid, caseId: c._id }));
  if (!s) throw new HttpError(404, 'Form not found');
  await audit(req, 'Onboarding Sensitive Data Viewed', { detail: `${c.candidateName}: ${s.formName} (${Object.keys(s.sensitive || {}).join(', ')})` });
  res.json({ values: N.revealData(s) });
});
router.get('/cases/:id/documents/:did/download', can('onboardingManage'), limiters.reveal, async (req, res) => {
  const c = await loadCase(req);
  const d = isId(req.params.did) && (await O.OnboardingDocument.findOne({ _id: req.params.did, caseId: c._id }));
  const v = d && d.versions.find((x) => x.version === (+req.query.version || d.version));
  const buf = v && (await storage.get(v.key).catch(() => null));
  if (!buf) throw new HttpError(404, 'Document not found');
  await audit(req, 'Onboarding Document Downloaded', { detail: `${c.candidateName}: ${d.label} v${v.version}` });
  res.set({ 'Content-Type': v.mime, 'Content-Disposition': `attachment; filename="${v.name.replace(/"/g, '')}"` }).send(buf);
});

// ---------- departmental tasks ----------
const canAct = (req, t) => isHr(req) || (t.assigneeUserIds || []).some((u) => String(u) === String(req.user._id));
// Tasks assigned to me (IT desk, facilities, reporting manager...). HR sees all open tasks.
router.get('/my-tasks', async (req, res) => {
  const f = isHr(req) ? { status: 'pending' } : { assigneeUserIds: req.user._id };
  const tasks = await O.OnboardingTask.find(f).sort({ dueDate: 1 }).limit(300).lean();
  const cases = new Map((await O.OnboardingCase.find({ _id: { $in: tasks.map((t) => t.caseId) } }).select('candidateName joiningDate jobTitle').lean()).map((c) => [String(c._id), c]));
  const all = await O.OnboardingTask.find({ caseId: { $in: [...cases.keys()] } }).select('status title dependsOn').lean();
  const byId = new Map(all.map((t) => [String(t._id), t]));
  res.json({ items: tasks.map((t) => ({ id: t._id, caseId: t.caseId, title: t.title, ownerType: t.ownerType, ownerLabel: t.ownerLabel, dueDate: t.dueDate, status: t.status, blocked: N.blocked(t, byId), overdue: t.status === 'pending' && t.dueDate < new Date(),
    candidate: cases.get(String(t.caseId))?.candidateName, joiningDate: cases.get(String(t.caseId))?.joiningDate, job: cases.get(String(t.caseId))?.jobTitle })) });
});
const loadTask = async (req) => {
  const t = isId(req.params.id) && (await O.OnboardingTask.findById(req.params.id));
  if (!t || !canAct(req, t)) throw new HttpError(404, 'Task not found'); // someone else's task looks the same as a missing one
  return t;
};
router.post('/tasks/:id/complete', async (req, res) => {
  const t = await loadTask(req);
  if (t.status === 'completed') throw new HttpError(409, 'This task is already completed');
  const deps = await O.OnboardingTask.find({ _id: { $in: t.dependsOn || [] } }).lean();
  const open = deps.filter((d) => d.status !== 'completed');
  if (open.length) throw new HttpError(409, `Finish first: ${open.map((d) => d.title).join(', ')}`);
  Object.assign(t, { status: 'completed', completedAt: new Date(), completedBy: req.user._id, completedByName: req.user.name, notes: clip(req.body.notes, 500) });
  await t.save();
  await audit(req, 'Onboarding Task Completed', { detail: t.title });
  res.json({ status: t.status });
});
router.post('/tasks/:id/reopen', can('onboardingManage'), async (req, res) => {
  const t = await loadTask(req);
  if (t.status !== 'completed') throw new HttpError(409, 'This task is not completed');
  Object.assign(t, { status: 'pending', completedAt: undefined, completedBy: undefined, completedByName: undefined });
  await t.save();
  res.json({ status: t.status });
});

module.exports = router;
