// Recruitment Phase 4: Day-1 conversion. One accepted offer + one onboarding case becomes one employee, through the existing services only:
//   Employee Core (createEmployee, ID counter, encrypted Aadhaar / PAN), the document store (storage + EmployeeDocument), the CTC service (assignSalary, Super Admin only).
// The unique conversion row per case is the guard against a second "Mark as Joined"; every step is recorded, and a retry resumes after the last step that worked.
const { User, Master, Employee, PreviousEmployment, EmployeeDocument, Organization, CtcComponent, AuditLog, Notification } = require('./models');
const M = require('./recruitmentModels');
const X = require('./interviewModels');
const O = require('./onboardingModels');
const C = require('./configModels');
const R = require('./recruitment');
const N = require('./onboarding');
const H = require('./hiringConfig');
const storage = require('./storage');
const CTC = require('./ctc');
const { encrypt, token, hash } = require('./crypto');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { HttpError, bad, PERMISSIONS } = require('./lib');

const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const utcDay = (d) => new Date(ymd(d));
const STALE_MS = 2 * 60 * 1000; // an "in progress" conversion older than this is treated as abandoned and may be retried

// ---------- eligibility ----------
// Everything that must be true before someone can be marked as joined. Returns the pending items; empty = go ahead.
const eligibility = async (orgId, c, { actualJoiningDate, earlyJoining } = {}) => {
  const pending = [], add = (code, label, detail) => pending.push({ code, label, detail });
  const [offer, sig, settings, pr] = await Promise.all([X.OfferRecord.findById(c.offerId).lean(), X.OfferSignature.findOne({ offerId: c.offerId }).lean(), H.getSettings(orgId), N.progressOf(orgId, c)]);
  if (c.employeeId) add('already_joined', 'Already marked as joined');
  if (!offer || offer.status !== 'accepted' || !sig) add('offer', 'The offer is not digitally accepted and signed');
  const today = utcDay(new Date()), scheduled = utcDay(c.joiningDate), actual = utcDay(actualJoiningDate || c.joiningDate);
  if (actualJoiningDate && actual > today) add('actual_date', 'The actual joining date cannot be in the future');
  if (scheduled > today || actual < scheduled) { // joining before the scheduled date needs an authorised early joining
    if (!earlyJoining) add('joining_date', `Joining date is ${scheduled.toDateString()}; it has not been reached`, 'Authorise early joining to continue');
    else if (!settings.allowEarlyJoining) add('early_joining', 'Early joining is not enabled for this organization', 'Turn it on in the hiring configuration');
  }
  for (const s of pr.subs) if (!N.DONE.includes(s.status)) add('form', `Form not submitted: ${s.formName}`);
  const cats = await H.categories(orgId);
  for (const d of pr.docs.filter((x) => x.required)) {
    const cat = H.pickCategory(cats, d.category);
    if (d.version === 0 && cat && !cat.uploadEnabled) continue; // HR switched uploads off for this category: it cannot be required of the candidate
    if (d.status !== 'verified') add('document', `Document not verified: ${d.label}`, d.version ? `Status: ${d.status.replace(/_/g, ' ')}` : 'Not uploaded');
  }
  for (const p of pr.pendingPolicies) add('policy', `Policy not acknowledged: ${p.name}`);
  // HR checks: submitted forms are verified, and every mandatory task owned by HR is done
  for (const s of pr.subs.filter((x) => N.DONE.includes(x.status) && x.status !== 'verified')) add('hr_check', `HR has not verified the form: ${s.formName}`);
  for (const t of pr.tasks.filter((x) => x.mandatory !== false && x.ownerType === 'hr' && x.status !== 'completed')) add('hr_check', `HR task not completed: ${t.title}`);
  return { pending, offer, settings, pr };
};

// ---------- mapping the submitted forms onto the employee ----------
const GENDER = { female: 'female', male: 'male', other: 'other' };
const MARITAL = { single: 'single', married: 'married', other: 'other', divorced: 'divorced', widowed: 'widowed' };
const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const dt = (v) => (v && !isNaN(new Date(v)) ? new Date(v) : undefined);
const merged = (subs, fn) => Object.assign({}, ...subs.filter((s) => N.DONE.includes(s.status)).map(fn));
const employeeData = async (orgId, c, pr, job, officialEmail, actual, org) => {
  const v = merged(pr.subs, (s) => s.data || {}); // plain answers only; encrypted ones (Aadhaar, PAN, bank account, UAN) are read from the encrypted copy below
  const sens = merged(pr.subs, N.revealData);
  const profile = await M.CandidateProfile.findById(c.candidateId).lean();
  const parts = String(profile.name).trim().split(/\s+/);
  const typeName = String(job.employmentType || '').replace(/_/g, '').toLowerCase();
  const types = await Master.find({ organizationId: orgId, kind: 'employeeType' }).select('name').lean();
  const etype = types.find((t) => t.name.replace(/[\s_-]/g, '').toLowerCase() === typeName);
  const same = v.same_address === true;
  const data = { firstName: parts[0], middleName: parts.length > 2 ? parts.slice(1, -1).join(' ') : undefined, lastName: parts.length > 1 ? parts.at(-1) : '-', officialEmail, personalEmail: profile.email, mobile: profile.phone,
    dateOfJoining: actual, dateOfBirth: dt(v.dob), gender: GENDER[String(v.gender || '').toLowerCase()], maritalStatus: MARITAL[String(v.marital_status || '').toLowerCase()], bloodGroup: BLOOD.includes(v.blood_group) ? v.blood_group : undefined,
    currentAddress: v.current_address || undefined, permanentAddress: same ? v.current_address || undefined : v.permanent_address || undefined, permanentSameAsCurrent: same,
    emergencyContacts: (Array.isArray(v.emergency) ? v.emergency : []).filter((e) => e.name && e.phone).map((e) => ({ name: e.name, relationship: e.relationship, phone: e.phone })),
    employmentStatus: 'active', departmentId: c.departmentId, locationId: c.locationId, designationId: job.designationId, reportingManagerId: c.reportingManagerId, employeeTypeId: etype?._id, holidayCalendarId: org.defaultHolidayCalendarId || undefined,
    recruitment: { candidateId: c.candidateId, applicationId: c.applicationId, offerId: c.offerId, requisitionId: c.requisitionId, onboardingCaseId: c._id } };
  if (sens.account_number) data.bank = { name: v.bank_name || undefined, ifsc: v.ifsc ? String(v.ifsc).toUpperCase() : undefined, accountHint: sens.account_number.slice(-4), accountEnc: encrypt(sens.account_number) };
  if (sens.uan) data.statutoryInfo = { uan: sens.uan };
  return { data, sensitive: { aadhaar: sens.aadhaar, pan: sens.pan }, values: v };
};

// ---------- the CTC hand-off ----------
// Offer fixed / variable pay -> the CTC components HR mapped them to, through the CTC service. Nothing is calculated here except the unit change
// (the offer states yearly pay; a component takes an amount per its own payment frequency).
const hand = async (req, emp, conv, offer, settings, actual) => {
  const m = settings.ctcMapping || {};
  const set = (status, message, assignmentId) => { conv.ctc = { status, message, assignmentId }; };
  const d = offer.details;
  conv.offerComp = { fixedPay: d.fixedPay, variablePay: d.variablePay || 0, totalPay: offer.totalPay, offerVersion: offer.version };
  if (!m.fixedComponent) return set('mapping_required', 'Map the offer fixed pay to a CTC component in the hiring configuration, then assign the salary structure.');
  if (!PERMISSIONS.ctcAssign.includes(req.role)) return set('pending_super_admin', 'Salary structure assignment is restricted to Super Admin. The offer compensation is recorded and ready to assign.');
  const codes = [m.fixedComponent, m.variableComponent].filter(Boolean);
  const comps = await CtcComponent.find({ organizationId: req.org, code: { $in: codes }, status: 'active' }).lean();
  const inputs = {};
  for (const [code, annual] of [[m.fixedComponent, d.fixedPay], [m.variableComponent, d.variablePay]]) {
    if (!code || !(annual > 0)) continue;
    const comp = comps.find((x) => x.code === code);
    if (!comp) return set('failed', `CTC component ${code} is not active`);
    inputs[code] = Math.round((annual / (comp.annualPeriods ?? CTC.PERIODS[comp.frequency] ?? 1)) * 100) / 100;
  }
  try {
    const { assignSalary } = require('./routes/compensation');
    const { assignment } = await assignSalary(req, emp, { effectiveFrom: ymd(actual), inputs });
    set('assigned', undefined, assignment._id);
  } catch (e) { set('failed', e.fields ? Object.values(e.fields).join('; ') : e.message); }
};

// ---------- running it ----------
const log = (req, action, detail, emp) => AuditLog.create({ organizationId: req.org, userId: req.user._id, userName: req.user.name, employeeId: emp?._id, employeeCode: emp?.employeeId, employeeName: emp ? `${emp.firstName} ${emp.lastName}` : undefined, action, detail });

const convert = async (req, c, body) => {
  const orgId = req.org;
  const officialEmail = String(body.officialEmail || '').trim().toLowerCase();
  if (!R.EMAIL.test(officialEmail)) throw bad({ officialEmail: 'Enter the official e-mail address for the new employee' });
  const earlyJoining = body.earlyJoining === true, earlyReason = N.clip(body.earlyReason, 300);
  if (body.actualJoiningDate && isNaN(new Date(body.actualJoiningDate))) throw bad({ actualJoiningDate: 'Enter a valid date' });
  if (earlyJoining && !earlyReason) throw bad({ earlyReason: 'Give a reason for the early joining' });
  const actual = utcDay(body.actualJoiningDate || c.joiningDate);

  let conv = await C.OnboardingConversion.findOne({ caseId: c._id });
  if (conv?.status === 'completed') throw new HttpError(409, `Already marked as joined (${conv.employeeCode})`);
  const resuming = !!conv?.done?.employee; // the employee exists already: the conditions were met then, and are not asked again
  const elig = await eligibility(orgId, c, { actualJoiningDate: actual, earlyJoining });
  if (!resuming && elig.pending.length) return { blocked: elig.pending };
  const app = await M.CandidateApplication.findById(c.applicationId), job = await M.JobRequisition.findById(c.requisitionId);
  if (!app || !job) throw new HttpError(409, 'The application or the job behind this onboarding no longer exists');
  if (!resuming && (await Employee.exists({ organizationId: orgId, officialEmail }))) throw bad({ officialEmail: 'Already in use' });

  // claim: only one request can hold the conversion. A second submit, a double click or a retry race all stop here.
  const stamp = { by: req.user._id, byName: req.user.name, officialEmail: resuming ? conv.officialEmail : officialEmail, actualJoiningDate: actual, earlyJoining, earlyReason: earlyReason || undefined };
  if (!conv) { // first attempt: the unique case index lets exactly one request create the row
    try { conv = await C.OnboardingConversion.create({ organizationId: orgId, caseId: c._id, applicationId: c.applicationId, candidateId: c.candidateId, offerId: c.offerId, requisitionId: c.requisitionId, ...stamp }); }
    catch (e) { if (e.code === 11000) throw new HttpError(409, 'This joining is already being processed or has been completed'); throw e; }
    await log(req, 'Candidate Conversion Started', `${c.candidateName}`);
  } else { // a failed (or abandoned) attempt exists: retrying takes it over atomically, so two retries cannot both run
    conv = await C.OnboardingConversion.findOneAndUpdate({ caseId: c._id, attempts: conv.attempts, $or: [{ status: 'failed' }, { status: 'in_progress', updatedAt: { $lt: new Date(Date.now() - STALE_MS) } }] }, { $set: { status: 'in_progress', attempts: conv.attempts + 1, ...stamp } }, { returnDocument: 'after' });
    if (!conv) throw new HttpError(409, 'This joining is already being processed or has been completed');
    await log(req, 'Candidate Conversion Retried', `${c.candidateName}; attempt ${conv.attempts}`);
  }

  let emp = conv.employeeId && (await Employee.findById(conv.employeeId));
  const step = async (name, fn) => {
    if (conv.done[name]) return;
    try {
      const detail = await fn();
      conv.done = { ...conv.done, [name]: true }; conv.markModified('done');
      conv.steps.push({ step: name, ok: true, detail: detail || undefined }); await conv.save();
    } catch (e) {
      const message = e.fields ? Object.values(e.fields).join('; ') : e.message;
      conv.status = 'failed'; conv.failures.push({ step: name, message: String(message).slice(0, 300), attempt: conv.attempts }); conv.steps.push({ step: name, ok: false, detail: String(message).slice(0, 300) });
      await conv.save().catch(() => {});
      await log(req, 'Candidate Conversion Failed', `${c.candidateName}: ${name}`, emp).catch(() => {});
      throw new HttpError(502, `Joining stopped at "${name}": ${message}. Nothing was lost; you can retry.`);
    }
  };

  const org = await Organization.findById(orgId);
  const pr = elig.pr;
  const build = () => employeeData(orgId, c, pr, job, conv.officialEmail, actual, org);
  let built;
  await step('employee', async () => {
    built = await build();
    const E = require('./routes/employees');
    await E.shared.checkUnique(req, built.sensitive); // a clear message before anything is created
    emp = await E.createEmployee(orgId, built.data, built.sensitive);
    conv.employeeId = emp._id; conv.employeeCode = emp.employeeId; await conv.save();
    await log(req, 'Employee ID Generated', emp.employeeId, emp);
    await log(req, 'Candidate Data Transferred', `Personal, bank and statutory details of ${c.candidateName}`, emp);
    return emp.employeeId;
  });
  if (!emp) emp = await Employee.findById(conv.employeeId);
  if (!built) built = await build();

  await step('previous_employment', async () => {
    const v = built.values, rows = [];
    if (v.employer && v.fresher !== true) rows.push({ employer: v.employer, designation: v.designation, dateOfJoining: dt(v.from), dateOfLeaving: dt(v.last_working_day), lastDrawnSalary: +v.last_ctc || undefined });
    for (const h of Array.isArray(v.history) ? v.history : []) if (h.employer) rows.push({ employer: h.employer, designation: h.designation, dateOfJoining: dt(h.from), dateOfLeaving: dt(h.to), lastDrawnSalary: +h.salary || undefined });
    await PreviousEmployment.deleteMany({ organizationId: orgId, employee: emp._id, notes: 'From onboarding' }); // a retry replaces, never duplicates
    if (rows.length) await PreviousEmployment.insertMany(rows.map((r) => ({ ...r, organizationId: orgId, employee: emp._id, employeeCode: emp.employeeId, notes: 'From onboarding' })));
    return `${rows.length} record(s)`;
  });

  await step('documents', async () => {
    const cats = await H.categories(orgId);
    let n = 0;
    for (const d of pr.docs.filter((x) => x.status === 'verified' && x.version > 0)) for (const f of H.currentSet(d)) {
      const note = `From onboarding: ${d.label} (${d.slotKey} v${f.version})`;
      if (await EmployeeDocument.exists({ organizationId: orgId, employee: emp._id, notes: note })) continue;
      const key = await storage.put(await storage.get(f.key)); // copied, so the candidate's verified original is never touched by changes to the employee copy
      const cat = H.pickCategory(cats, d.category);
      await EmployeeDocument.create({ organizationId: orgId, employee: emp._id, employeeCode: emp.employeeId, type: ['aadhaar', 'pan'].includes(cat?.key) ? cat.key : 'other', notes: note, employeeVisible: true, file: { key, name: f.name, mime: f.mime, size: f.size } });
      n++;
    }
    return `${n} file(s)`;
  });

  await step('salary', async () => { await hand(req, emp, conv, elig.offer, elig.settings, actual); return conv.ctc?.status; });

  await step('requisition', async () => {
    const hit = await M.JobRequisition.findOneAndUpdate({ _id: job._id, 'hires.applicationId': { $ne: c.applicationId } }, { $inc: { filled: 1 }, $push: { hires: { employeeId: emp._id, applicationId: c.applicationId, joinedOn: actual } } }, { returnDocument: 'after' });
    const j = hit || (await M.JobRequisition.findById(job._id));
    const remaining = Math.max(0, j.vacancies - j.filled);
    let status = j.status;
    if (remaining === 0 && j.status === 'published') { status = 'closed'; await M.JobRequisition.updateOne({ _id: j._id }, { status, closedAt: new Date() }); require('./website').notify(req, { ...j.toObject(), status }, 'closed'); } // only when every vacancy is filled
    conv.requisition = { filled: j.filled, remaining, status };
    return `${j.filled}/${j.vacancies} filled`;
  });

  await step('application', async () => {
    const hired = (await R.stages(orgId)).find((s) => s.kind === 'hired');
    if (hired) await R.moveStage(orgId, app, hired.name, { by: req.user._id, byName: req.user.name, note: 'Joined the organization' });
    await M.CandidateApplication.updateOne({ _id: app._id }, { employeeId: emp._id });
  });

  await step('case', async () => { await O.OnboardingCase.updateOne({ _id: c._id }, { employeeId: emp._id, joinedOn: actual, convertedAt: new Date() }); });

  // a login for the new employee: no password is chosen or sent; both addresses get a one-time link to set their own (valid 7 days)
  await step('login', async () => {
    let u = await User.findOne({ organizationId: orgId, employeeId: emp._id });
    if (!u) {
      if (await User.exists({ organizationId: orgId, email: emp.officialEmail })) throw new Error('A login with this e-mail already exists');
      u = new User({ organizationId: orgId, email: emp.officialEmail, name: `${emp.firstName} ${emp.lastName}`.trim(), role: 'employee', employeeId: emp._id, passwordHash: await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10) });
    }
    const t = token();
    u.resetTokenHash = hash(t); u.resetExpires = new Date(Date.now() + 7 * 864e5);
    await u.save();
    const link = `${R.origin(req)}/#/reset?token=${t}`;
    const text = `Hello ${emp.firstName},

Welcome to ${org.name}. Your employee ID is ${emp.employeeId} and your login is ${emp.officialEmail}.

Set your password here (the link works once and expires in 7 days):
${link}

${org.name}`;
    const sentTo = [];
    for (const to of new Set([emp.officialEmail, emp.personalEmail].filter(Boolean))) sentTo.push(`${to}: ${await R.sendMail(to, `Welcome to ${org.name}: set up your login`, text)}`);
    await log(req, 'Employee Login Created', `${emp.employeeId}`, emp);
    return sentTo.join('; ');
  });

  conv.status = 'completed'; conv.completedAt = new Date(); await conv.save();
  await log(req, 'Requisition Headcount Updated', `${job.reqId}: ${conv.requisition?.filled}/${job.vacancies} filled`, emp);
  await log(req, 'Candidate Converted to Employee', `${c.candidateName} -> ${emp.employeeId}${conv.earlyJoining ? ' (early joining)' : ''}`, emp);
  await Notification.create({ organizationId: orgId, audience: 'admins', title: 'New joiner converted', message: `${c.candidateName} joined as ${emp.employeeId}.` });
  return { conversion: conv, employee: emp };
};

// Salary structure after the fact: when the mapping was missing, a non-Super-Admin did the joining, or the CTC service refused
const assignCtc = async (req, c) => {
  const conv = await C.OnboardingConversion.findOne({ caseId: c._id });
  if (!conv || conv.status !== 'completed') throw new HttpError(409, 'Mark the candidate as joined first');
  if (conv.ctc?.status === 'assigned') throw new HttpError(409, 'The salary structure is already assigned');
  const [offer, settings, emp] = await Promise.all([X.OfferRecord.findById(c.offerId).lean(), H.getSettings(req.org), Employee.findById(conv.employeeId)]);
  await hand(req, emp, conv, offer, settings, conv.actualJoiningDate);
  await conv.save();
  await log(req, conv.ctc.status === 'assigned' ? 'Salary Structure Assigned From Offer' : 'Salary Structure Hand-off Not Completed', `${c.candidateName}: ${conv.ctc.status}`, emp);
  return conv;
};

module.exports = { eligibility, convert, assignCtc };
