// Recruitment Phase 4 rules: settings, document-upload policy, template versioning, placeholders, form rules, pipeline transitions, e-mail templates.
// Used by routes/hiringConfig.js (the configuration centre), the candidate portal (upload enforcement) and the existing recruitment routes (hooks).
const { Master, Employee, Organization, AuditLog } = require('./models');
const M = require('./recruitmentModels');
const X = require('./interviewModels');
const C = require('./configModels');
const { HttpError, bad } = require('./lib');

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const slug = (s) => clip(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const money = (n) => `INR ${Number(n || 0).toLocaleString('en-IN')}`;
const date = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }) : '');

// ---------- history ----------
const record = async (req, area, action, refName, before, after) => {
  await C.ConfigHistory.create({ organizationId: req.org, area, action, refName, before, after, by: req.user._id, byName: req.user.name });
  await AuditLog.create({ organizationId: req.org, userId: req.user._id, userName: req.user.name, action: `Config: ${action}`, detail: `${area}${refName ? `: ${refName}` : ''}` });
};

// ---------- settings and document categories ----------
const getSettings = async (orgId) => {
  let s = await C.RecruitmentSetting.findOne({ organizationId: orgId });
  if (!s) s = await C.RecruitmentSetting.create({ organizationId: orgId }).catch(async (e) => { if (e.code !== 11000) throw e; return C.RecruitmentSetting.findOne({ organizationId: orgId }); });
  return s;
};
const DEFAULT_CATEGORIES = [['aadhaar', 'Aadhaar', true], ['pan', 'PAN', false], ['address_proof', 'Address Proof', true], ['education', 'Educational Certificates', true], ['experience', 'Experience Certificates', false],
  ['relieving_letter', 'Relieving Letter', false], ['payslips', 'Previous Payslips', false], ['bank', 'Bank Documents', false], ['other', 'Other Custom Documents', false]];
const LEGACY = { identity: 'aadhaar', address: 'address_proof' }; // category keys used by the default document form before this phase
const ensureCategories = async (orgId) => {
  if (await C.DocumentCategory.exists({ organizationId: orgId })) return;
  await C.DocumentCategory.insertMany(DEFAULT_CATEGORIES.map(([key, label, mandatory], order) => ({ organizationId: orgId, key, label, mandatory, order }))).catch((e) => { if (e.code !== 11000 && !e.writeErrors) throw e; });
};
const categories = async (orgId) => { await ensureCategories(orgId); return C.DocumentCategory.find({ organizationId: orgId }).sort({ order: 1, label: 1 }).lean(); };
const pickCategory = (list, key) => list.find((c) => c.key === key) || list.find((c) => c.key === LEGACY[key]) || list.find((c) => c.key === 'other');
const categoryFor = async (orgId, key) => pickCategory(await categories(orgId), key);

// What the candidate may do with one document slot. `cat` and `settings` are passed in so a whole list is judged against one read.
const uploadState = (settings, cat, d) => {
  const base = { formats: cat?.formats || C.FORMATS, maxMb: cat?.maxSizeMb || 5, multiple: !!cat?.multiple, replace: cat ? !!cat.replacement : true, mandatory: cat ? !!cat.mandatory : !!d.required };
  if (!settings.candidateDocumentUpload) return { ...base, allowed: false, reason: 'Document uploads are currently turned off by HR. Your earlier uploads are safe; HR will contact you if anything is needed.' };
  if (cat && (!cat.uploadEnabled || !cat.active)) return { ...base, allowed: false, reason: `Uploads for ${cat.label} are not enabled. HR will contact you if this is needed.` };
  if (d.version > 0 && !base.replace && !base.multiple) return { ...base, allowed: false, reason: 'Replacing this document is not allowed. Contact HR if it needs to change.' };
  return { ...base, allowed: true };
};
// Server-side gate for an upload. Throws the same messages the portal shows.
const gateUpload = async (orgId, d, { append } = {}) => {
  const [settings, list] = await Promise.all([getSettings(orgId), categories(orgId)]);
  const cat = pickCategory(list, d.category);
  const st = uploadState(settings, cat, d);
  if (!st.allowed) throw new HttpError(403, st.reason);
  if (append) {
    if (!cat.multiple) throw new HttpError(403, `${cat.label} accepts a single file`);
    if (!d.version) throw new HttpError(409, 'Upload the first file before adding more');
  } else if (d.version > 0 && !cat.replacement) throw new HttpError(403, 'Replacing this document is not allowed. Contact HR if it needs to change.');
  return cat;
};
const checkFile = (cat, f) => {
  const ext = f.name.split('.').pop();
  if (cat && !cat.formats.includes(ext)) throw bad({ file: `${cat.label} accepts: ${cat.formats.map((x) => x.toUpperCase()).join(', ')}` });
  if (cat && f.size > cat.maxSizeMb * 1048576) throw bad({ file: `${cat.label} must be ${cat.maxSizeMb} MB or smaller` });
};
// The files that make up the current version of a slot: the last upload plus any "additional" files added after it
const currentSet = (d) => {
  const out = [];
  for (let i = d.versions.length - 1; i >= 0; i--) { out.unshift(d.versions[i]); if (!d.versions[i].additional) break; }
  return out;
};

// ---------- placeholders ----------
const BASE_PLACEHOLDERS = ['candidateName', 'jobTitle', 'department', 'designation', 'joiningDate', 'reportingManager', 'fixedPay', 'variablePay', 'organizationName', 'location', 'employmentType', 'totalPay', 'ctcTable', 'benefits', 'organization', 'validUntil'];
const placeholdersIn = (text) => [...new Set([...String(text || '').matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]))];
const unknownPlaceholders = (text, extra = []) => placeholdersIn(text).filter((p) => !BASE_PLACEHOLDERS.includes(p) && !extra.includes(p));
const render = (text, v) => String(text || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => v[k] ?? '');

// ---------- form fields (shared by application forms and the onboarding form builder) ----------
const FIELD_TYPES = ['text', 'textarea', 'number', 'date', 'select', 'radio', 'checkbox', 'multiselect', 'file'];
const CHOICE = ['select', 'radio', 'multiselect'];
const OPS = ['eq', 'ne', 'in', 'filled'];
const safePattern = (p) => { // HR-written, run against candidate input: keep it short and refuse the classic nested-quantifier shapes
  if (p.length > 100 || /(\+|\*|\{\d*,?\d*\})\)?(\+|\*|\{)/.test(p)) throw bad({ rules: 'That pattern is too complex' });
  try { return new RegExp(p); } catch { throw bad({ rules: 'That pattern is not valid' }); }
};
const parseRules = (r, type) => {
  const out = {};
  for (const k of ['min', 'max', 'minLength', 'maxLength']) if (r?.[k] !== undefined && r[k] !== '' && r[k] !== null) { if (!isFinite(+r[k])) throw bad({ rules: `${k} must be a number` }); out[k] = +r[k]; }
  if (out.min !== undefined && out.max !== undefined && out.min > out.max) throw bad({ rules: 'Minimum is above the maximum' });
  if (r?.pattern) { safePattern(String(r.pattern)); out.pattern = String(r.pattern); out.patternMessage = clip(r.patternMessage, 150); }
  return out;
};
const parseShowIf = (s, keys, self) => {
  if (!s || !s.field) return undefined;
  if (!keys.includes(s.field) || s.field === self) throw bad({ showIf: `"${self}" can only depend on another field of the form` });
  if (!OPS.includes(s.op || 'eq')) throw bad({ showIf: 'Choose a valid condition' });
  return { field: s.field, op: s.op || 'eq', value: s.op === 'in' ? (Array.isArray(s.value) ? s.value.map(String) : String(s.value ?? '').split(',').map((x) => x.trim()).filter(Boolean)) : s.value === undefined ? '' : String(s.value) };
};
const cleanFields = (fields, { allowFiles = true } = {}) => {
  if (!Array.isArray(fields) || !fields.length) throw bad({ fields: 'Add at least one field' });
  if (fields.length > 60) throw bad({ fields: 'A form can have up to 60 fields' });
  const keys = fields.map((f) => slug(f?.key || f?.label));
  const seen = new Set();
  return fields.map((f, i) => {
    const label = clip(f?.label, 120), key = keys[i], type = f?.type;
    if (!label || !key) throw bad({ fields: 'Each field needs a label' });
    if (!FIELD_TYPES.includes(type) || (type === 'file' && !allowFiles)) throw bad({ fields: `"${label}" has an unsupported type` });
    if (seen.has(key)) throw bad({ fields: `Two fields share the name "${key}"` });
    seen.add(key);
    const options = CHOICE.includes(type) ? [...new Set((f.options || []).map((o) => clip(o, 100)).filter(Boolean))] : [];
    if (CHOICE.includes(type) && options.length < 2) throw bad({ fields: `"${label}" needs at least two options` });
    return { key, label, type, required: !!f.required, options, help: clip(f.help, 300), rules: parseRules(f.rules, type), showIf: parseShowIf(f.showIf, keys, key) };
  });
};
const filledVal = (v) => (Array.isArray(v) ? v.length > 0 : v === true || (v !== '' && v != null && v !== false));
// Is this field shown, given the answers so far? A hidden field is neither required nor stored.
const visible = (f, answers) => {
  const s = f.showIf;
  if (!s?.field) return true;
  const v = answers?.[s.field];
  if (s.op === 'filled') return filledVal(v);
  if (s.op === 'in') return (Array.isArray(v) ? v.map(String) : [String(v ?? '')]).some((x) => (s.value || []).includes(x));
  const eq = Array.isArray(v) ? v.map(String).includes(String(s.value)) : String(v ?? '') === String(s.value);
  return s.op === 'ne' ? !eq : eq;
};
// A value against a field's validation rules -> error text or ''
const ruleError = (f, v) => {
  const r = f.rules;
  if (!r || v === '' || v == null) return '';
  if (f.type === 'number' || f.type === 'date') {
    const n = f.type === 'date' ? +new Date(v) : +v;
    const lim = (x) => (f.type === 'date' ? +new Date(x) : +x);
    if (r.min !== undefined && n < lim(r.min)) return `Must be at least ${r.min}`;
    if (r.max !== undefined && n > lim(r.max)) return `Must be at most ${r.max}`;
  } else if (typeof v === 'string') {
    if (r.minLength !== undefined && v.length < r.minLength) return `Enter at least ${r.minLength} characters`;
    if (r.maxLength !== undefined && v.length > r.maxLength) return `Enter at most ${r.maxLength} characters`;
    if (r.pattern && !new RegExp(r.pattern).test(v)) return r.patternMessage || 'That does not match the expected format';
  }
  return '';
};
// Validates answers against a frozen field list. Returns { answers, files } where files are validated uploads for the caller to store.
const validateAnswers = (fields, given, { submit = true, validFile } = {}) => {
  const errors = {}, answers = {}, files = {}, g = given && typeof given === 'object' ? given : {};
  for (const f of fields) {
    if (!visible(f, g)) continue;
    const raw = g[f.key];
    let v;
    if (f.type === 'file') {
      if (raw?.data) { try { files[f.key] = validFile(raw, f.key); v = files[f.key].name; } catch (e) { errors[`f_${f.key}`] = e.fields?.[f.key] || 'Upload a valid file'; continue; } }
    } else if (f.type === 'checkbox') v = raw === true || raw === 'true';
    else if (f.type === 'multiselect') { const a = Array.isArray(raw) ? raw.map(String) : []; if (!a.every((x) => f.options.includes(x))) { errors[`f_${f.key}`] = 'Choose from the options'; continue; } v = a; }
    else {
      const s = clip(raw, f.type === 'textarea' ? 2000 : 300);
      if (s && f.type === 'number' && !isFinite(+s)) { errors[`f_${f.key}`] = 'Enter a number'; continue; }
      if (s && f.type === 'date' && isNaN(new Date(s))) { errors[`f_${f.key}`] = 'Enter a valid date'; continue; }
      if (s && ['select', 'radio'].includes(f.type) && !f.options.includes(s)) { errors[`f_${f.key}`] = 'Choose one of the options'; continue; }
      v = f.type === 'number' ? (s === '' ? null : +s) : s;
    }
    if (submit && f.required && !filledVal(v)) { errors[`f_${f.key}`] = 'This field is required'; continue; }
    const re = ruleError(f, v);
    if (re) { errors[`f_${f.key}`] = re; continue; }
    answers[f.key] = v;
  }
  return { errors, answers, files };
};

// ---------- templates: working copy -> frozen versions ----------
const ROLES = ['super_admin', 'hr_admin', 'hiring_manager', 'recruiter', 'manager'];
const prepareContent = (kind, b) => {
  const c = b.content && typeof b.content === 'object' ? b.content : {};
  if (kind === 'application_form') return { fields: cleanFields(c.fields) };
  if (kind === 'screening_set') {
    if (!Array.isArray(c.questions) || !c.questions.length || c.questions.length > 30) throw bad({ questions: 'Add between 1 and 30 questions' });
    return { questions: c.questions.map((q) => {
      const text = clip(q?.text, 300), type = q?.type;
      if (!text || !M.QUESTION_TYPES.includes(type)) throw bad({ questions: 'Each question needs text and a type' });
      const options = type === 'dropdown' ? [...new Set((q.options || []).map((o) => clip(o, 100)).filter(Boolean))] : [];
      if (type === 'dropdown' && options.length < 2) throw bad({ questions: `"${text}" needs at least two options` });
      const knockout = !!q.knockout, answers = knockout ? [...new Set((q.knockoutAnswers || []).map((a) => clip(a, 100)).filter(Boolean))] : [];
      if (knockout && !answers.length) throw bad({ questions: `Say which answers pass the knockout question "${text}"` });
      return { text, type, options, required: !!q.required, knockout, knockoutAnswers: answers };
    }) };
  }
  if (kind === 'evaluation_criteria') {
    const scaleMax = +c.scaleMax || 4;
    if (![4, 5, 10].includes(scaleMax)) throw bad({ scaleMax: 'The rating scale is 4, 5 or 10' });
    const seen = new Set();
    const criteria = (Array.isArray(c.criteria) ? c.criteria : []).slice(0, 15).map((x) => { const label = clip(x?.label, 100), key = slug(x?.key || label); if (!label || seen.has(key)) throw bad({ criteria: 'Each criterion needs a unique name' }); seen.add(key); return { key, label, description: clip(x.description, 300) }; });
    if (!criteria.length) throw bad({ criteria: 'Add at least one criterion' });
    return { scaleMax, criteria };
  }
  if (kind === 'email') {
    if (!C.EMAIL_TYPES.includes(b.subtype)) throw bad({ subtype: 'Choose the kind of e-mail' });
    const subject = clip(c.subject, 200), body = String(c.body ?? '').slice(0, 10000);
    if (!subject) throw bad({ subject: 'Enter a subject' });
    if (body.trim().length < 10) throw bad({ body: 'Write the message' });
    return { subject, body };
  }
  if (kind === 'pipeline') {
    const stages = Array.isArray(c.stages) ? c.stages.slice(0, 20) : [];
    const names = stages.map((s) => clip(s?.name, 40));
    if (stages.length < 2 || names.some((n) => !n) || new Set(names.map((n) => n.toLowerCase())).size !== names.length) throw bad({ stages: 'A pipeline needs at least two uniquely named stages' });
    const out = stages.map((s, i) => {
      const kindOf = ['open', 'hired', 'rejected'].includes(s.kind) ? s.kind : 'open';
      const rounds = (Array.isArray(s.rounds) ? s.rounds : []).slice(0, 6).map((r) => {
        const name = clip(r?.name, 80);
        if (!name || !X.ROUND_TYPES.includes(r.type)) throw bad({ stages: `Each interview round in "${names[i]}" needs a name and a type` });
        const roles = [...new Set((r.roles || []).map(String))];
        if (roles.some((x) => !ROLES.includes(x))) throw bad({ stages: 'Choose valid interviewer roles' });
        return { name, type: r.type, roles, durationMin: Math.min(Math.max(+r.durationMin || 45, 10), 480) };
      });
      const next = [...new Set((s.allowedNext || []).map((n) => clip(n, 40)))];
      if (next.some((n) => !names.includes(n) || n === names[i])) throw bad({ stages: `"${names[i]}" lists a next stage that does not exist` });
      return { name: names[i], kind: kindOf, order: i, rounds, mandatoryFeedback: !!s.mandatoryFeedback && rounds.length > 0, allowedNext: next };
    });
    if (!out.some((s) => s.kind === 'hired') || !out.some((s) => s.kind === 'rejected')) throw bad({ stages: 'Mark one stage as the selection outcome (Hired) and one as the rejection outcome' });
    return { stages: out };
  }
  throw bad({ kind: 'Unknown template type' });
};
const extraPlaceholders = (t) => []; // e-mail templates use only the shared list
// Everything wrong with a template that would stop it being published
const publishProblems = (t) => {
  const out = [];
  if (t.kind === 'email') for (const f of ['subject', 'body']) { const u = unknownPlaceholders(t.content[f], extraPlaceholders(t)); if (u.length) out.push(`Unknown placeholder in the ${f}: ${u.map((x) => `{{${x}}}`).join(', ')}`); }
  return out;
};
const snapshotOf = (t) => ({ organizationId: t.organizationId, kind: t.kind, key: t.key, refId: t._id, name: t.name, subtype: t.subtype, version: t.publishedVersion, content: JSON.parse(JSON.stringify(t.content)), departmentIds: t.departmentIds });
// Which published template of a kind applies to a department: one naming it, else the all-departments one
const published = async (orgId, kind, { departmentId, subtype } = {}) => {
  const rows = await C.RecruitmentTemplate.find({ organizationId: orgId, kind, status: 'published', ...(subtype && { subtype }) }).sort({ name: 1 }).lean();
  const row = rows.find((r) => departmentId && r.departmentIds.some((d) => String(d) === String(departmentId))) || rows.find((r) => !r.departmentIds.length);
  if (!row) return null;
  const v = await C.TemplateVersion.findOne({ organizationId: orgId, kind, key: row.key, version: row.publishedVersion }).lean();
  return v && { id: row._id, key: row.key, name: row.name, version: v.version, content: v.content };
};
const logVersion = (orgId, kind, key, version, name, content, req) => C.TemplateVersion.create({ organizationId: orgId, kind, key, version, name, content: JSON.parse(JSON.stringify(content)), byName: req?.user?.name }).catch((e) => { if (e.code !== 11000) throw e; });

// ---------- pipelines ----------
// New stage names a pipeline introduces are added to the organization's board, ahead of the closing (Hired / Rejected) stages
const syncStages = async (orgId, stages) => {
  const R = require('./recruitment');
  const have = await R.stages(orgId);
  const add = stages.filter((s) => !have.some((h) => h.name.toLowerCase() === s.name.toLowerCase()));
  if (!add.length) return;
  const firstClosing = have.findIndex((h) => h.kind !== 'open');
  const merged = [...have.slice(0, firstClosing < 0 ? have.length : firstClosing), ...add.map((s) => ({ name: s.name, kind: 'open' })), ...(firstClosing < 0 ? [] : have.slice(firstClosing))];
  for (const [i, s] of merged.entries()) {
    if (s._id) await M.PipelineStage.updateOne({ _id: s._id }, { order: i });
    else await M.PipelineStage.create({ organizationId: orgId, name: s.name, order: i, kind: s.kind });
  }
};
// Enforces the department's pipeline when an application is moved. No pipeline for the department = the board as it was.
const checkTransition = async (orgId, app, to) => {
  const job = await M.JobRequisition.findById(app.requisitionId).select('departmentId').lean();
  const p = job && (await published(orgId, 'pipeline', { departmentId: job.departmentId }));
  if (!p) return null;
  const cur = p.content.stages.find((s) => s.name === app.stage), target = p.content.stages.find((s) => s.name === to.name);
  if (!target && to.kind !== 'rejected') throw new HttpError(409, `"${to.name}" is not part of the ${p.name} pipeline`);
  if (to.kind !== 'rejected' && cur?.allowedNext?.length && !cur.allowedNext.includes(to.name)) throw new HttpError(409, `From "${cur.name}" this pipeline allows: ${cur.allowedNext.join(', ')}`);
  if (cur?.mandatoryFeedback && to.kind !== 'rejected' && !(await X.InterviewFeedback.exists({ applicationId: app._id }))) throw new HttpError(409, `Interview feedback is required before leaving "${cur.name}"`);
  return p;
};

// ---------- e-mail templates ----------
const KIND_TO_TYPE = { submitted: 'application_confirmation', interview_invited: 'interview_invitation', rejected: 'rejection', offer_accepted: 'offer_acceptance', onboarding_started: 'onboarding_notification' };
const emailVars = async (orgId, app, profile) => {
  const job = await M.JobRequisition.findById(app.requisitionId).lean();
  const offer = await X.OfferRecord.findOne({ applicationId: app._id }).sort({ createdAt: -1 }).lean();
  const d = offer?.details || {};
  const [names, mgr, org] = await Promise.all([Master.find({ _id: { $in: [job?.departmentId, job?.designationId, job?.locationId].filter(Boolean) } }).select('name').lean(), job?.reportingManagerId && Employee.findById(job.reportingManagerId).select('firstName lastName').lean(), Organization.findById(orgId).select('name').lean()]);
  const nm = (id) => names.find((n) => String(n._id) === String(id))?.name || '';
  const L = (s) => String(s || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return { candidateName: profile.name, jobTitle: job?.title || d.jobTitle || '', department: nm(job?.departmentId) || d.department || '', designation: nm(job?.designationId) || d.designation || job?.title || '', location: nm(job?.locationId) || d.location || '',
    employmentType: L(job?.employmentType), reportingManager: mgr ? `${mgr.firstName} ${mgr.lastName}` : d.reportingManager || '', joiningDate: date(d.joiningDate), fixedPay: d.fixedPay ? money(d.fixedPay) : '', variablePay: d.fixedPay ? money(d.variablePay) : '',
    totalPay: offer?.totalPay ? money(offer.totalPay) : '', benefits: (d.benefits || []).join(', '), organization: org?.name || '', organizationName: org?.name || '', validUntil: date(offer?.expiresAt) };
};
// A published e-mail template for this kind of message replaces the built-in wording; otherwise null and the caller keeps its own
const emailTemplate = async (orgId, kind, app, profile) => {
  const type = KIND_TO_TYPE[kind];
  const t = type && (await published(orgId, 'email', { subtype: type }));
  if (!t) return null;
  const vars = await emailVars(orgId, app, profile);
  return { subject: render(t.content.subject, vars), lines: render(t.content.body, vars).split(/\n{2,}/).map((x) => x.trim()).filter(Boolean), ref: `${t.key}@v${t.version}` };
};

module.exports = { clip, slug, record, getSettings, categories, categoryFor, pickCategory, uploadState, gateUpload, checkFile, currentSet, ensureCategories, DEFAULT_CATEGORIES, LEGACY,
  parseRules, parseShowIf, BASE_PLACEHOLDERS, placeholdersIn, unknownPlaceholders, render, FIELD_TYPES, cleanFields, visible, ruleError, validateAnswers, filledVal, prepareContent, publishProblems, snapshotOf, published, logVersion,
  syncStages, checkTransition, emailVars, emailTemplate, KIND_TO_TYPE, ROLES };
