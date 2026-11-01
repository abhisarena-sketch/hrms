// DEV ONLY: `npm run seed:random-recruitment` adds 15 requisitions (12 published) and 51 candidates spread over the pipeline, offers, and onboarding cases.
// Offer / onboarding mix: 5 at Offered, 4 offer accepted (signed, onboarding not opened yet), 5 onboarding pending with the candidate,
// 4 onboarding pending admin approval, 3 offer rejected. Onboarding goes through startOnboarding, so forms, documents and tasks are the real ones.
const { Organization, Master, Employee, User, Counter } = require('./models');
const M = require('./recruitmentModels');
const X = require('./interviewModels');
const O = require('./onboardingModels');
const R = require('./recruitment');
const N = require('./onboarding');
const storage = require('./storage');

const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (a) => a[rnd(0, a.length - 1)];
const DAY = 864e5, ago = (d) => new Date(Date.now() - d * DAY), ahead = (d) => new Date(Date.now() + d * DAY);
const TAG = 'seed-rr'; // marks seeded candidates (source) so a re-run can be told apart
const FIRST = ['Aarav', 'Vivaan', 'Aditya', 'Ishaan', 'Kabir', 'Rohan', 'Arjun', 'Karan', 'Neha', 'Priya', 'Ananya', 'Diya', 'Sneha', 'Pooja', 'Meera', 'Kavya', 'Riya', 'Tanvi', 'Isha', 'Nikhil', 'Rahul', 'Sanjay', 'Varun', 'Manish', 'Divya'];
const LAST = ['Sharma', 'Verma', 'Gupta', 'Iyer', 'Nair', 'Reddy', 'Patel', 'Mehta', 'Singh', 'Kapoor', 'Joshi', 'Desai', 'Bose', 'Menon', 'Chopra', 'Rao'];
const JOBS = [
  ['Senior Software Engineer', 'Engineering', 1800000, 2800000], ['Frontend Developer', 'Engineering', 1000000, 1800000], ['QA Engineer', 'Engineering', 700000, 1300000], ['DevOps Engineer', 'Engineering', 1400000, 2400000],
  ['HR Executive', 'Human Resources', 400000, 700000], ['Talent Acquisition Specialist', 'Human Resources', 600000, 1000000], ['Accounts Executive', 'Finance', 400000, 750000], ['Financial Analyst', 'Finance', 800000, 1400000],
  ['Sales Executive', 'Sales', 500000, 900000], ['Business Development Manager', 'Sales', 1200000, 2000000], ['Marketing Manager', 'Marketing', 1200000, 2000000], ['Content Writer', 'Marketing', 400000, 700000],
  ['Customer Support Associate', 'Operations', 300000, 500000], ['Operations Manager', 'Operations', 1200000, 2000000], ['Product Designer', 'Design', 900000, 1600000],
];
const SKILLS = ['Communication', 'Excel', 'Node.js', 'React', 'SQL', 'Negotiation', 'Analytics', 'Figma', 'Leadership', 'Testing'];
// requisition statuses: 12 published (they take candidates), then pending approval, approved, draft
const REQ_STATUS = [...Array(12).fill('published'), 'pending_approval', 'approved', 'draft'];
// 51 candidates: [pipeline stage or offer/onboarding state, count]
const MIX = [['New', 9], ['Shortlisted', 6], ['Screening', 6], ['Interviewing', 6], ['Rejected', 3],
  ['offer_sent', 3], ['offer_viewed', 1], ['offer_draft', 1], ['accepted_waiting', 4], ['onb_candidate', 5], ['onb_admin', 4], ['offer_declined', 3]];

// answers that satisfy every required field of the default onboarding forms
const answers = (name) => ({
  'Personal & Family Details': { dob: '1996-05-14', gender: pick(['Female', 'Male']), marital_status: 'Single', current_address: '12, MG Road, Bengaluru 560001', same_address: true,
    family: [{ name: `${pick(FIRST)} ${name.split(' ')[1]}`, relationship: 'Father', dependent: false }], emergency: [{ name: `${pick(FIRST)} ${name.split(' ')[1]}`, relationship: 'Parent', phone: '9876543210' }] },
  'Bank & Statutory Details': { account_holder: name, bank_name: 'HDFC Bank', account_number: String(rnd(10 ** 11, 10 ** 12 - 1)), ifsc: 'HDFC0001234', pan: `ABCDE${rnd(1000, 9999)}F`, aadhaar: String(rnd(2, 9)) + String(rnd(10 ** 10, 10 ** 11 - 1)), pf_member: 'No' },
  'Previous Employment': { employer: 'Acme Technologies', designation: 'Associate', from: '2021-06-01', last_working_day: '2026-10-15', last_ctc: 650000 },
});
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

require('../db')().then(async () => {
  const org = await Organization.findOne().sort({ createdAt: 1 });
  const orgId = org._id;
  const stages = await R.stages(orgId);
  const [depts, locs, desigs, mgrs, hr] = await Promise.all([Master.find({ organizationId: orgId, kind: 'department', active: true }).lean(), Master.find({ organizationId: orgId, kind: 'location', active: true }).lean(),
    Master.find({ organizationId: orgId, kind: 'designation', active: true }).lean(), Employee.find({ organizationId: orgId }).select('_id').limit(20).lean(), User.findOne({ organizationId: orgId, role: { $in: ['hr_admin', 'super_admin'] }, status: 'active' }).sort({ role: -1 })]);
  if (!depts.length) throw new Error('No departments found: run the base seed first');
  await N.ensureDefaults(orgId);
  const deptFor = (n) => depts.find((d) => d.name.toLowerCase() === n.toLowerCase()) || pick(depts);
  const nextReq = async () => { const { seq } = await Counter.findOneAndUpdate({ _id: `req:${orgId}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' }); return `REQ-${String(seq).padStart(4, '0')}`; };

  // ---- 15 requisitions ----
  const reqs = [];
  for (const [i, [title, dn, lo, hi]] of JOBS.entries()) {
    const status = REQ_STATUS[i], dept = deptFor(dn);
    const r = await M.JobRequisition.create({ organizationId: orgId, reqId: await nextReq(), departmentId: dept._id, title, designationId: desigs.length ? pick(desigs)._id : undefined, vacancies: rnd(1, 4),
      employmentType: 'full_time', workMode: pick(['onsite', 'hybrid', 'remote']), locationId: locs.length ? pick(locs)._id : undefined, description: `We are hiring a ${title} to join the ${dept.name} team. You will own your work end to end and collaborate closely with the team.`,
      skills: [pick(SKILLS), pick(SKILLS), pick(SKILLS)], qualifications: "Bachelor's degree or equivalent", expMin: rnd(0, 3), expMax: rnd(4, 9), salaryMin: lo, salaryMax: hi, hiringReason: pick(['new_role', 'replacement']),
      reportingManagerId: mgrs.length ? pick(mgrs)._id : undefined, targetJoiningDate: ahead(rnd(20, 60)), priority: pick(['medium', 'high', 'urgent']), status, createdBy: hr._id, hiringManagerId: hr._id, recruiterIds: [hr._id],
      submittedAt: status === 'draft' ? undefined : ago(rnd(20, 40)), publishedAt: status === 'published' ? ago(rnd(10, 20)) : undefined });
    if (status !== 'draft') await M.JobApproval.create({ organizationId: orgId, requisitionId: r._id, sequence: 1, stage: 'HR', role: 'hr_admin', status: status === 'pending_approval' ? 'pending' : 'approved',
      ...(status === 'pending_approval' ? {} : { decidedBy: hr._id, decidedByName: hr.name, decidedAt: ago(rnd(15, 25)), comments: 'Approved' }) });
    reqs.push(r);
  }
  const jobs = reqs.filter((r) => r.status === 'published');

  // ---- 51 candidates ----
  const plan = MIX.flatMap(([s, n]) => Array(n).fill(s)).sort(() => Math.random() - 0.5);
  const stats = {}, usedNames = new Set(), emailTag = Date.now().toString(36);
  const offers = []; // [offer, application, state]
  for (const [i, state] of plan.entries()) {
    let name; do name = `${pick(FIRST)} ${pick(LAST)}`; while (usedNames.has(name)); usedNames.add(name);
    const job = jobs[i % jobs.length];
    const email = `${name.toLowerCase().replace(' ', '.')}.${emailTag}@example.com`;
    const phone = `9${rnd(100000000, 999999999)}`;
    const stage = ['New', 'Shortlisted', 'Screening', 'Interviewing', 'Rejected'].includes(state) ? state : state.startsWith('offer_') && state !== 'offer_declined' ? 'Offered' : state === 'offer_declined' ? 'Rejected' : 'Hired';
    const p = await M.CandidateProfile.create({ organizationId: orgId, email, phone, phoneKey: phone.slice(-10), name, location: pick(['Bengaluru', 'Mumbai', 'Delhi', 'Pune', 'Hyderabad', 'Chennai']), source: TAG,
      education: [{ degree: 'B.Tech', institution: 'State University', year: rnd(2012, 2024) }], experience: [{ company: 'Acme Technologies', title: 'Associate', from: '2021', to: '2026', summary: 'Delivered projects for the team.' }] });
    const appliedAt = ago(rnd(12, 40));
    const a = await M.CandidateApplication.create({ organizationId: orgId, requisitionId: job._id, candidateId: p._id, stage, source: pick(['career_portal', 'referral', 'linkedin']), education: p.education, experience: p.experience,
      appliedAt, stageChangedAt: ago(rnd(1, 10)), rejectionReason: stage === 'Rejected' ? pick(['Not enough experience', 'Skills mismatch', 'Salary expectations too high']) : undefined });
    await M.ApplicationStageHistory.create({ organizationId: orgId, applicationId: a._id, to: 'New', at: appliedAt });
    if (stage !== 'New') await M.ApplicationStageHistory.create({ organizationId: orgId, applicationId: a._id, from: 'New', to: stage, by: hr._id, byName: hr.name, at: a.stageChangedAt });
    stats[state] = (stats[state] || 0) + 1;
    if (!state.startsWith('offer_') && !['accepted_waiting', 'onb_candidate', 'onb_admin'].includes(state)) continue;

    // ---- offer ----
    const dept = depts.find((d) => String(d._id) === String(job.departmentId));
    const fixed = Math.round((job.salaryMin + job.salaryMax) / 2 / 1000) * 1000;
    const status = { offer_sent: 'sent', offer_viewed: 'viewed', offer_draft: 'draft', offer_declined: 'declined' }[state] || 'accepted';
    const joining = ahead(rnd(14, 45)), sent = ago(rnd(3, 9));
    const o = await X.OfferRecord.create({ organizationId: orgId, applicationId: a._id, candidateId: p._id, requisitionId: job._id, status,
      templateBody: 'Dear {{candidateName}}, we are pleased to offer you the position of {{jobTitle}}.', templateSubject: `Offer of employment: ${job.title}`,
      details: { candidateName: name, email, jobTitle: job.title, department: dept?.name, employmentType: 'full_time', joiningDate: joining, fixedPay: fixed, variablePay: 0, benefits: ['Health insurance'] },
      totalPay: fixed, budget: { min: job.salaryMin, max: job.salaryMax, exceeds: false }, validityDays: 7, expiresAt: ahead(rnd(2, 6)), createdBy: hr._id, createdByName: hr.name,
      ...(status === 'draft' ? {} : { sentAt: sent, sentBy: hr._id }), ...(status === 'viewed' ? { viewedAt: ago(1) } : {}),
      ...(['accepted', 'declined'].includes(status) ? { decidedAt: ago(rnd(1, 3)) } : {}), ...(status === 'declined' ? { declineReason: pick(['Accepted another offer', 'Salary below expectation', 'Personal reasons']) } : {}) });
    await X.OfferHistory.create({ organizationId: orgId, offerId: o._id, version: 1, action: 'created', by: hr.name, byUserId: hr._id, at: ago(10) });
    if (status !== 'draft') await X.OfferHistory.create({ organizationId: orgId, offerId: o._id, version: 1, action: 'sent', by: hr.name, byUserId: hr._id, at: sent });
    if (status === 'accepted') await X.OfferSignature.create({ organizationId: orgId, offerId: o._id, version: 1, candidateId: p._id, candidateName: name, email, method: 'typed', typedName: name, acceptedAt: o.decidedAt, ip: '127.0.0.1', userAgent: 'seed' });
    offers.push([o, a, state]);
  }

  // ---- onboarding: opened for the three states that have started it ----
  const onb = offers.filter(([, , s]) => ['onb_candidate', 'onb_admin'].includes(s));
  for (const [o, a, state] of onb) {
    const c = await N.startOnboarding(null, o);
    const name = o.details.candidateName, ans = answers(name);
    let n = 0;
    for (const sub of await O.OnboardingSubmission.find({ caseId: c._id })) {
      // onb_candidate: nothing submitted (2 of them have the personal form saved as a draft); onb_admin: everything submitted and waiting for HR
      const draft = state === 'onb_candidate' && n++ < 2 && sub.formName === 'Personal & Family Details';
      if (state === 'onb_candidate' && !draft) continue;
      const input = ans[sub.formName] || {};
      const v = N.validateForm(sub, input, { submit: !draft });
      sub.set({ data: v.data, sensitive: v.sensitive, hints: v.hints, savedAt: new Date() });
      if (!draft) sub.set({ status: 'submitted', submittedAt: ago(rnd(0, 2)) });
      sub.markModified('data'); sub.markModified('sensitive'); sub.markModified('hints'); await sub.save();
    }
    if (state === 'onb_admin') for (const d of await O.OnboardingDocument.find({ caseId: c._id, required: true })) {
      const key = await storage.put(PDF);
      d.versions.push({ version: 1, key, name: `${d.slotKey}.pdf`, mime: 'application/pdf', size: PDF.length, uploadedAt: new Date(), status: 'submitted' });
      d.set({ version: 1, status: 'submitted' }); await d.save();
    }
  }
  console.log('seed:random-recruitment', { requisitions: reqs.length, published: jobs.length, candidates: plan.length, mix: stats });
  process.exit(0);
}).catch((e) => { console.error('seed:random-recruitment failed:', e); process.exit(1); });
