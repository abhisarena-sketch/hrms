// Recruitment Phase 3 rules: starting onboarding after a signed offer, form validation, sensitive-field protection, progress and readiness.
const { Master, Employee, User, Organization, AuditLog } = require('./models');
const M = require('./recruitmentModels');
const X = require('./interviewModels');
const O = require('./onboardingModels');
const R = require('./recruitment');
const storage = require('./storage');
const { encrypt, decrypt, maskAadhaar, maskPan } = require('./crypto');
const { HttpError, bad } = require('./lib');
const H = require('./hiringConfig');

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const DAY = 864e5;

// ---------- default configuration (seed data: stored in the database and editable, never baked into the screens) ----------
const F = (key, label, type, o = {}) => ({ key, label, type, required: false, options: [], sensitive: '', ...o });
const DEFAULT_FORMS = [
  { name: 'Personal & Family Details', description: 'Tell us about yourself and your family.', sections: [
    { title: 'Personal', fields: [F('dob', 'Date of birth', 'date', { required: true }), F('gender', 'Gender', 'select', { options: ['Female', 'Male', 'Other', 'Prefer not to say'] }), F('blood_group', 'Blood group', 'select', { options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] }),
      F('marital_status', 'Marital status', 'radio', { options: ['Single', 'Married', 'Other'] })] },
    { title: 'Address', fields: [F('current_address', 'Current address', 'textarea', { required: true }), F('same_address', 'Permanent address is the same as current', 'checkbox'), F('permanent_address', 'Permanent address', 'textarea')] },
    { title: 'Family', fields: [F('family', 'Family members', 'repeat', { fields: [F('name', 'Name', 'text', { required: true }), F('relationship', 'Relationship', 'text', { required: true }), F('dob', 'Date of birth', 'date'), F('dependent', 'Dependent', 'checkbox')] })] },
    { title: 'Emergency contacts', fields: [F('emergency', 'Emergency contacts', 'repeat', { required: true, fields: [F('name', 'Name', 'text', { required: true }), F('relationship', 'Relationship', 'text', { required: true }), F('phone', 'Phone', 'phone', { required: true })] })] }] },
  { name: 'Bank & Statutory Details', description: 'Needed for payroll, PF and tax. Stored encrypted.', sections: [
    { title: 'Bank account', fields: [F('account_holder', 'Account holder name', 'text', { required: true }), F('bank_name', 'Bank name', 'text', { required: true }), F('account_number', 'Account number', 'text', { required: true, sensitive: 'bank' }), F('ifsc', 'IFSC code', 'text', { required: true })] },
    { title: 'Statutory', fields: [F('pan', 'PAN', 'text', { required: true, sensitive: 'pan' }), F('aadhaar', 'Aadhaar number', 'text', { required: true, sensitive: 'aadhaar' }), F('uan', 'UAN (if you have one)', 'text', { sensitive: 'uan' }),
      F('pf_member', 'Existing PF member?', 'radio', { required: true, options: ['Yes', 'No'] }), F('pf_nominee', 'PF nominee name', 'text'), F('pf_nominee_relation', 'Nominee relationship', 'text'), F('pf_nominee_share', 'Nominee share (%)', 'number')] }] },
  { name: 'Previous Employment', description: 'Your work history, most recent first.', sections: [
    { title: 'Last employer', fields: [F('employer', 'Previous employer', 'text'), F('designation', 'Designation', 'text'), F('from', 'From', 'date'), F('last_working_day', 'Last working day', 'date'), F('last_ctc', 'Last drawn annual salary (₹)', 'number'), F('fresher', 'I have no previous employment', 'checkbox')] },
    { title: 'Experience history', fields: [F('history', 'Earlier roles', 'repeat', { fields: [F('employer', 'Employer', 'text', { required: true }), F('designation', 'Designation', 'text', { required: true }), F('from', 'From', 'date'), F('to', 'To', 'date'), F('salary', 'Annual salary (₹)', 'number')] })] }] },
  { name: 'Document Upload Center', kind: 'documents', description: 'Upload clear copies. You can replace a file until it is verified.', sections: [
    { title: 'Documents', fields: [F('identity_proof', 'Identity proof', 'file', { required: true, category: 'identity', help: 'Aadhaar, PAN, passport or driving licence' }), F('address_proof', 'Address proof', 'file', { required: true, category: 'address' }),
      F('education_certificates', 'Educational certificates', 'file', { required: true, category: 'education' }), F('experience_letters', 'Experience letters', 'file', { category: 'experience' }), F('relieving_letter', 'Relieving letter', 'file', { category: 'relieving_letter' }),
      F('previous_payslips', 'Previous payslips (last 3 months)', 'file', { category: 'payslips' })] }] },
];
const T = (key, name, ownerType, dueOffsetDays, o = {}) => ({ key, name, ownerType, dueOffsetDays, dependsOn: [], ...o });
const DEFAULT_TASKS = [
  T('it_laptop', 'Prepare laptop', 'it', -5), T('it_email', 'Create company email', 'it', -3), T('it_access', 'Grant software access', 'it', -2, { dependsOn: ['it_email'] }),
  T('fac_badge', 'Prepare ID badge', 'facilities', -3), T('fac_kit', 'Arrange welcome kit', 'facilities', -2), T('fac_desk', 'Assign desk', 'facilities', -2),
  T('mgr_buddy', 'Assign onboarding buddy', 'reporting_manager', -7), T('mgr_schedule', 'Prepare first-week schedule', 'reporting_manager', -3, { dependsOn: ['mgr_buddy'] }),
  T('hr_verify', 'Complete document verification', 'hr', -1),
];
const ensureDefaults = async (orgId) => {
  const ignoreDup = (e) => { if (e.code !== 11000 && !e.writeErrors) throw e; };
  if (!(await O.OnboardingForm.exists({ organizationId: orgId }))) await O.OnboardingForm.insertMany(DEFAULT_FORMS.map((f, i) => ({ ...f, organizationId: orgId, order: i }))).catch(ignoreDup);
  if (!(await O.OnboardingTaskTemplate.exists({ organizationId: orgId }))) await O.OnboardingTaskTemplate.insertMany(DEFAULT_TASKS.map((t, i) => ({ ...t, organizationId: orgId, order: i }))).catch(ignoreDup);
};

// ---------- files ----------
const validFile = (f, field = 'file') => {
  const buf = typeof f?.data === 'string' ? Buffer.from(f.data, 'base64') : null;
  if (!buf?.length) throw bad({ [field]: 'The file is empty' });
  if (buf.length > storage.MAX_BYTES) throw bad({ [field]: 'File must be 5 MB or smaller' });
  let kind = storage.sniff(buf);
  if (!kind && buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && /\.docx$/i.test(f.name || '')) kind = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'];
  if (!kind) throw bad({ [field]: 'Upload a PDF, Word (.docx), PNG, JPG or WebP file' });
  const base = String(f.name || 'file').replace(/\.[^.]*$/, '').replace(/[^\w -]/g, '_').trim().slice(0, 80) || 'file';
  return { buf, name: `${base}.${kind[1]}`, mime: kind[0], size: buf.length };
};

// ---------- sensitive fields ----------
const SENS = {
  aadhaar: { re: /^[2-9]\d{11}$/, msg: 'Aadhaar must be 12 digits', norm: (v) => v.replace(/[\s-]/g, ''), hint: (v) => maskAadhaar(v.slice(-4)) },
  pan: { re: /^[A-Z]{5}\d{4}[A-Z]$/, msg: 'PAN format: ABCDE1234F', norm: (v) => v.replace(/\s/g, '').toUpperCase(), hint: (v) => maskPan(v.slice(5, 9)) },
  bank: { re: /^\d{6,20}$/, msg: 'Account number must be 6 to 20 digits', norm: (v) => v.replace(/[\s-]/g, ''), hint: (v) => `XXXX${v.slice(-4)}` },
  uan: { re: /^\d{12}$/, msg: 'UAN must be 12 digits', norm: (v) => v.replace(/[\s-]/g, ''), hint: (v) => `XXXX${v.slice(-4)}` },
};
const isMask = (v) => /^[X•*]{2,}/.test(String(v).trim()) || /^XXXX/.test(String(v).trim());

// ---------- form validation ----------
const EMAIL = R.EMAIL;
const one = (f, raw) => { // -> { value } | { error } for a single (non-repeat) field
  const s = typeof raw === 'string' ? raw.trim() : raw;
  switch (f.type) {
    case 'checkbox': return { value: s === true || s === 'true' };
    case 'multiselect': { const a = Array.isArray(s) ? s.map(String) : []; return a.every((x) => f.options.includes(x)) ? { value: a } : { error: 'Choose from the options' }; }
    case 'number': if (s === '' || s == null) return { value: null }; return isFinite(+s) ? { value: +s } : { error: 'Enter a number' };
    case 'date': if (!s) return { value: null }; return isNaN(new Date(s)) ? { error: 'Enter a valid date' } : { value: new Date(s).toISOString().slice(0, 10) };
    case 'email': if (!s) return { value: '' }; return EMAIL.test(s) ? { value: s.slice(0, 200) } : { error: 'Enter a valid email' };
    case 'phone': if (!s) return { value: '' }; return String(s).replace(/\D/g, '').length >= 8 ? { value: clip(s, 20) } : { error: 'Enter a valid phone number' };
    case 'select': case 'radio': if (!s) return { value: '' }; return f.options.includes(s) ? { value: s } : { error: 'Choose one of the options' };
    default: return { value: clip(s, f.type === 'textarea' ? 2000 : 300) };
  }
};
const filled = (f, v) => (f.type === 'checkbox' ? v === true : f.type === 'repeat' || f.type === 'multiselect' ? Array.isArray(v) && v.length > 0 : v !== '' && v != null);
const allFields = (sections) => (sections || []).flatMap((s) => s.fields);

// Checks `input` (any subset of fields) against the form. Returns what to store; on submit every required field must be present.
const validateForm = (sub, input, { submit = false, uploaded = new Set() } = {}) => {
  const errors = {}, data = { ...(sub.data || {}) }, sensitive = { ...(sub.sensitive || {}) }, hints = { ...(sub.hints || {}) };
  const given = input && typeof input === 'object' ? input : {};
  const shown = { ...data, ...given }; // answers so far, for conditional fields
  for (const f of allFields(sub.sections)) {
    if (!H.visible(f, shown)) { delete data[f.key]; continue; } // hidden by its condition: not required, not kept
    if (f.type === 'file') { if (submit && f.required && !uploaded.has(f.key)) errors[f.key] = 'Upload this document'; continue; }
    if (given[f.key] !== undefined) {
      const raw = given[f.key];
      if (f.sensitive) {
        const sp = SENS[f.sensitive], v = String(raw ?? '').trim();
        if (!v) { delete sensitive[f.key]; delete hints[f.key]; }
        else if (!isMask(v)) { const n = sp.norm(v); if (!sp.re.test(n)) errors[f.key] = sp.msg; else { sensitive[f.key] = encrypt(n); hints[f.key] = sp.hint(n); } } // a masked echo means "unchanged"
      } else if (f.type === 'repeat') {
        const rows = Array.isArray(raw) ? raw.slice(0, 10) : [], out = [];
        rows.forEach((row, i) => {
          const r = {}; let any = false;
          for (const c of f.fields) {
            const res = one(c, row?.[c.key]);
            if (res.error) errors[`${f.key}.${i}.${c.key}`] = res.error; else { r[c.key] = res.value; if (filled(c, res.value)) any = true; }
          }
          if (any) out.push(r);
        });
        data[f.key] = out;
      } else { const res = one(f, raw); const re = res.error ? '' : H.ruleError(f, res.value); if (res.error || re) errors[f.key] = res.error || re; else data[f.key] = res.value; }
    }
    if (submit) {
      const has = f.sensitive ? !!sensitive[f.key] : filled(f, data[f.key]);
      if (f.required && !has) errors[f.key] = 'This field is required';
      if (f.type === 'repeat' && Array.isArray(data[f.key])) data[f.key].forEach((row, i) => f.fields.forEach((c) => { if (c.required && !filled(c, row[c.key])) errors[`${f.key}.${i}.${c.key}`] = 'Required'; }));
    }
  }
  if (Object.keys(errors).length) throw bad(errors);
  return { data, sensitive, hints };
};
// What anyone sees of a submission: the values, with every sensitive one replaced by its mask
const maskedData = (sub) => ({ ...(sub.data || {}), ...Object.fromEntries(Object.keys(sub.sensitive || {}).map((k) => [k, (sub.hints || {})[k] || 'XXXX'])) });
const revealData = (sub) => Object.fromEntries(Object.entries(sub.sensitive || {}).map(([k, v]) => [k, decrypt(v)]));

// ---------- starting onboarding ----------
const assignForm = async (orgId, c, form) => {
  const sections = JSON.parse(JSON.stringify(form.sections));
  if (form.kind !== 'documents') await O.OnboardingSubmission.create({ organizationId: orgId, caseId: c._id, formId: form._id, formName: form.name, kind: form.kind, sections }).catch((e) => { if (e.code !== 11000) throw e; });
  const cats = await H.categories(orgId);
  for (const f of allFields(sections).filter((x) => x.type === 'file')) {
    const cat = H.pickCategory(cats, f.category || 'other'); // HR decides per category whether a document is mandatory
    await O.OnboardingDocument.create({ organizationId: orgId, caseId: c._id, formId: form._id, slotKey: f.key, label: f.label, category: f.category || 'other', required: cat ? cat.mandatory : !!f.required }).catch((e) => { if (e.code !== 11000) throw e; });
  }
};
const dueFor = (joining, offset) => new Date(new Date(joining).setUTCHours(0, 0, 0, 0) + (offset || 0) * DAY);

const generateTasks = async (orgId, c, job) => {
  const all = await O.OnboardingTaskTemplate.find({ organizationId: orgId, active: true }).sort({ order: 1 }).lean();
  const has = (list, v) => !list?.length || list.some((x) => String(x) === String(v)); // an empty list means "everyone"
  const templates = all.filter((t) => has(t.departmentIds, c.departmentId) && has(t.locationIds, c.locationId) && has(t.workModes, job?.workMode)); // department / location / work-mode rules
  const mgrUser = job?.reportingManagerId && (await User.findOne({ organizationId: orgId, employeeId: job.reportingManagerId, status: 'active' }).select('_id').lean());
  const byKey = new Map();
  for (const t of templates) {
    const byRole = t.assignedRoles?.length ? (await User.find({ organizationId: orgId, role: { $in: t.assignedRoles }, status: 'active' }).select('_id').lean()).map((u) => u._id) : [];
    const assignees = [...new Map([...(t.ownerType === 'reporting_manager' ? (mgrUser ? [mgrUser._id] : []) : t.assigneeUserIds || []), ...byRole].map((u) => [String(u), u])).values()];
    const doc = await O.OnboardingTask.create({ organizationId: orgId, caseId: c._id, templateId: t._id, key: t.key, title: t.name, description: t.description, ownerType: t.ownerType, ownerLabel: t.ownerLabel, mandatory: t.mandatory !== false, assigneeUserIds: assignees, dueOffsetDays: t.dueOffsetDays, dueDate: dueFor(c.joiningDate, t.dueOffsetDays) });
    byKey.set(t.key, doc);
  }
  for (const t of templates) if (t.dependsOn?.length) await O.OnboardingTask.updateOne({ _id: byKey.get(t.key)._id }, { dependsOn: t.dependsOn.map((k) => byKey.get(k)?._id).filter(Boolean) });
  return [...byKey.values()];
};

// Opens onboarding for an accepted, signed offer. Idempotent: calling it again returns the same case.
const startOnboarding = async (req, offer) => {
  const orgId = offer.organizationId;
  if (offer.status !== 'accepted' || !(await X.OfferSignature.exists({ offerId: offer._id }))) return null;
  const existing = await O.OnboardingCase.findOne({ applicationId: offer.applicationId });
  if (existing) return existing;
  await ensureDefaults(orgId);
  const [job, profile, sig] = await Promise.all([M.JobRequisition.findById(offer.requisitionId).lean(), M.CandidateProfile.findById(offer.candidateId).lean(), X.OfferSignature.findOne({ offerId: offer._id }).lean()]);
  let c;
  try {
    c = await O.OnboardingCase.create({ organizationId: orgId, applicationId: offer.applicationId, offerId: offer._id, candidateId: offer.candidateId, requisitionId: offer.requisitionId, candidateName: profile.name, email: profile.email, jobTitle: offer.details.jobTitle,
      departmentId: job.departmentId, locationId: job.locationId, reportingManagerId: job.reportingManagerId, joiningDate: offer.details.joiningDate, acceptedAt: sig.acceptedAt });
  } catch (e) { if (e.code === 11000) return O.OnboardingCase.findOne({ applicationId: offer.applicationId }); throw e; }
  for (const f of await O.OnboardingForm.find({ organizationId: orgId, active: true, autoAssign: true }).sort({ order: 1 })) await assignForm(orgId, c, f);
  const tasks = await generateTasks(orgId, c, job);
  // a draft welcome guide, prefilled from what is already known
  const [loc, mgr] = await Promise.all([job.locationId && Master.findById(job.locationId).lean(), job.reportingManagerId && Employee.findById(job.reportingManagerId).select('firstName lastName officialEmail').lean()]);
  await O.OnboardingWelcomeGuide.create({ organizationId: orgId, caseId: c._id, officeAddress: [loc?.address, loc?.city, loc?.pincode].filter(Boolean).join(', '), workMode: job.workMode, reportingManager: mgr ? { name: `${mgr.firstName} ${mgr.lastName}`, email: mgr.officialEmail } : undefined });
  // tell the candidate, HR, and the people who now have work to do
  const app = await M.CandidateApplication.findById(offer.applicationId);
  const r = req || (await require('./interviews').asRequest(orgId));
  await R.emailCandidate(r, app, profile, 'onboarding_started', `Welcome! Start your onboarding: ${offer.details.jobTitle}`, [`Congratulations and welcome to the team. Your offer for ${offer.details.jobTitle} is signed, and your onboarding is now open.`, 'Please complete your forms, upload your documents and read our policies before your joining date.']);
  await R.notifyApprover(orgId, { role: 'hr_admin' }, 'New joiner onboarding started', `${profile.name} accepted the offer for ${offer.details.jobTitle}; joining ${new Date(c.joiningDate).toDateString()}.`);
  const who = new Set(tasks.flatMap((t) => t.assigneeUserIds.map(String)));
  for (const u of who) await R.notifyUser(orgId, u, 'Onboarding tasks assigned', `New joiner ${profile.name} (${new Date(c.joiningDate).toDateString()}): tasks are waiting for you.`);
  return c;
};

// ---------- progress and readiness ----------
const applicablePolicies = async (orgId, c) => (await O.OnboardingPolicy.find({ organizationId: orgId, active: true }).sort({ name: 1 }).lean()).filter((p) => !p.departmentIds?.length || p.departmentIds.some((d) => String(d) === String(c.departmentId)));
const DONE = ['submitted', 'under_review', 'verified'];
const blocked = (t, byId) => t.status === 'pending' && (t.dependsOn || []).some((d) => byId.get(String(d))?.status !== 'completed');

// Everything about one case, computed fresh. `candidate` totals count only what the candidate does; `readiness` also needs HR verification and the department tasks.
const progressOf = async (orgId, c) => {
  const [subs, docs, acks, tasks, policies] = await Promise.all([O.OnboardingSubmission.find({ caseId: c._id }), O.OnboardingDocument.find({ caseId: c._id }), O.OnboardingAcknowledgement.find({ caseId: c._id }).lean(), O.OnboardingTask.find({ caseId: c._id }).lean(), applicablePolicies(orgId, c)]);
  const reqDocs = docs.filter((d) => d.required);
  const ackedIds = new Set(acks.filter((a) => a.accepted).map((a) => String(a.policyId)));
  const byId = new Map(tasks.map((t) => [String(t._id), t]));
  const total = subs.length + reqDocs.length + policies.length;
  const done = subs.filter((s) => DONE.includes(s.status)).length + reqDocs.filter((d) => DONE.includes(d.status)).length + policies.filter((p) => ackedIds.has(String(p._id))).length;
  const items = [...subs, ...docs];
  const verifiable = [...subs, ...reqDocs];
  const verifiedAll = verifiable.length > 0 && verifiable.every((i) => i.status === 'verified');
  const verification = items.some((i) => ['needs_correction', 'rejected'].includes(i.status)) ? 'action_required' : verifiedAll ? 'verified' : items.some((i) => ['submitted', 'under_review', 'verified'].includes(i.status)) ? 'in_review' : 'not_started';
  const openTasks = tasks.filter((t) => t.status === 'pending');
  const pendingPolicies = policies.filter((p) => !ackedIds.has(String(p._id)));
  const readyParts = [verifiedAll, pendingPolicies.length === 0, openTasks.length === 0];
  const readyTotal = verifiable.length + policies.length + tasks.length;
  const readyDone = verifiable.filter((i) => i.status === 'verified').length + (policies.length - pendingPolicies.length) + (tasks.length - openTasks.length);
  return { subs, docs, acks, tasks, policies, pendingPolicies, byId, verification,
    counts: { pendingForms: subs.filter((s) => !DONE.includes(s.status)).length, pendingDocuments: reqDocs.filter((d) => !DONE.includes(d.status)).length, needsCorrection: items.filter((i) => ['needs_correction', 'rejected'].includes(i.status)).length,
      pendingPolicies: pendingPolicies.length, openTasks: openTasks.length, overdueTasks: openTasks.filter((t) => t.dueDate < new Date()).length },
    percent: total ? Math.round((done / total) * 100) : 0, readyPercent: readyTotal ? Math.round((readyDone / readyTotal) * 100) : 0, ready: readyParts.every(Boolean) };
};

const log = (req, action, detail, user) => AuditLog.create({ organizationId: req.org, userId: (user || req.user)?._id, userName: (user || req.user)?.name || user?.name, action, detail });
const candidateActor = (email) => ({ name: `Candidate ${email}` });

module.exports = { clip, ensureDefaults, validFile, validateForm, maskedData, revealData, assignForm, dueFor, startOnboarding, applicablePolicies, progressOf, blocked, log, candidateActor, allFields, DEFAULT_FORMS, DONE, SENS };
