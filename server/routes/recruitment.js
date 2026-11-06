// Recruitment Phase 1, staff side: requisitions and their approvals, screening questions, candidates and the pipeline.
// Permissions come from lib.PERMISSIONS; on top of that Hiring Managers and Recruiters only ever reach what requisitionScope() lets through.
const router = require('express').Router();
const { Master, Employee, User } = require('../models');
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const R = require('../recruitment');
const storage = require('../storage');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, esc, paging, PERMISSIONS } = require('../lib');

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const names = async (ids) => new Map((await Master.find({ _id: { $in: ids.filter(Boolean) } }).select('name').lean()).map((m) => [String(m._id), m.name]));
const myDept = async (req) => req.user.employeeId && (await Employee.findById(req.user.employeeId).select('departmentId').lean())?.departmentId;

// ---------- requisitions ----------
const reqView = (r, n, extra = {}) => ({
  id: r._id, reqId: r.reqId, jobCode: r.reqId.replace(/^REQ/, 'JOB'), title: r.title, departmentId: r.departmentId, department: n.get(String(r.departmentId)), designationId: r.designationId, designation: n.get(String(r.designationId)),
  vacancies: r.vacancies, employmentType: r.employmentType, workMode: r.workMode, locationId: r.locationId, location: n.get(String(r.locationId)), description: r.description,
  skills: r.skills, qualifications: r.qualifications, expMin: r.expMin, expMax: r.expMax, salaryMin: r.salaryMin, salaryMax: r.salaryMax, hiringReason: r.hiringReason, replacing: r.replacing,
  reportingManagerId: r.reportingManagerId, targetJoiningDate: r.targetJoiningDate, priority: r.priority, status: r.status, createdBy: r.createdBy, hiringManagerId: r.hiringManagerId,
  recruiterIds: r.recruiterIds, additionalFields: r.additionalFields, submittedAt: r.submittedAt, publishedAt: r.publishedAt, closedAt: r.closedAt, createdAt: r.createdAt, filled: r.filled || 0, ...extra,
});
const withScope = async (req, filter) => { const s = await R.requisitionScope(req); return Object.keys(s).length ? { $and: [filter, s] } : filter; };
const loadReq = async (req, id = req.params.id) => {
  const r = isId(id) && (await M.JobRequisition.findOne(await withScope(req, { _id: id })));
  if (!r) throw new HttpError(404, 'Requisition not found');
  return r;
};
const isOwner = (req, r) => R.FULL.includes(req.role) || String(r.createdBy) === String(req.user._id) || String(r.hiringManagerId) === String(req.user._id);

const inOrg = async (Model, id, extra = {}) => isId(id) && (await Model.exists({ _id: id, ...extra }));
const parseReq = async (b, req) => {
  const e = {}, d = {};
  const title = clip(b.title, 150); if (title.length < 2) e.title = 'Enter a job title'; else d.title = title;
  if (!(await inOrg(Master, b.departmentId, { kind: 'department' }))) e.departmentId = 'Choose a department'; else d.departmentId = b.departmentId;
  if (b.designationId) { if (await inOrg(Master, b.designationId, { kind: 'designation' })) d.designationId = b.designationId; else e.designationId = 'Choose a designation'; } else d.designationId = null;
  if (b.locationId) { if (await inOrg(Master, b.locationId, { kind: 'location' })) d.locationId = b.locationId; else e.locationId = 'Choose a location'; } else d.locationId = null;
  const v = +b.vacancies; if (!Number.isInteger(v) || v < 1 || v > 500) e.vacancies = 'Enter a whole number from 1 to 500'; else d.vacancies = v;
  if (!M.EMPLOYMENT_TYPES.includes(b.employmentType)) e.employmentType = 'Choose an employment type'; else d.employmentType = b.employmentType;
  if (!M.WORK_MODES.includes(b.workMode)) e.workMode = 'Choose a work mode'; else d.workMode = b.workMode;
  const desc = clip(b.description, 10000); if (desc.length < 10) e.description = 'Add a job description'; else d.description = desc;
  d.skills = (Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(',')).map((s) => clip(s, 60)).filter(Boolean).slice(0, 40);
  d.qualifications = clip(b.qualifications, 3000);
  for (const [k, label] of [['expMin', 'Experience'], ['expMax', 'Experience'], ['salaryMin', 'Salary'], ['salaryMax', 'Salary']]) {
    if (b[k] === '' || b[k] == null) d[k] = null; else if (!(+b[k] >= 0)) e[k] = `${label} must be a positive number`; else d[k] = +b[k];
  }
  if (!e.expMax && d.expMin != null && d.expMax != null && d.expMax < d.expMin) e.expMax = 'Maximum cannot be below the minimum';
  if (!e.salaryMax && d.salaryMin != null && d.salaryMax != null && d.salaryMax < d.salaryMin) e.salaryMax = 'Maximum cannot be below the minimum';
  if (!['new_role', 'replacement'].includes(b.hiringReason)) e.hiringReason = 'Choose New Role or Replacement'; else d.hiringReason = b.hiringReason;
  d.replacing = d.hiringReason === 'replacement' ? clip(b.replacing, 150) : '';
  if (b.reportingManagerId) { if (await inOrg(Employee, b.reportingManagerId)) d.reportingManagerId = b.reportingManagerId; else e.reportingManagerId = 'Choose a reporting manager'; } else d.reportingManagerId = null;
  if (b.targetJoiningDate) { const t = new Date(b.targetJoiningDate); if (isNaN(t)) e.targetJoiningDate = 'Invalid date'; else d.targetJoiningDate = t; } else d.targetJoiningDate = null;
  if (b.priority && !M.PRIORITIES.includes(b.priority)) e.priority = 'Invalid priority'; else if (b.priority) d.priority = b.priority;
  // a Hiring Manager raises requisitions for their own department only
  if (req.role === 'hiring_manager' && !e.departmentId && String(d.departmentId) !== String(await myDept(req))) e.departmentId = 'You can raise requisitions for your own department only';
  if (Object.keys(e).length) throw bad(e);
  return d;
};
const JOB_STATUSES = ['approved', 'published', 'on_hold', 'closed']; // a job opening exists for these; shown as Draft, Open, On Hold, Archived
// The job opening is created the moment the last approval lands. It starts as a Draft (not yet on the career page) with a standard two-round hiring flow HR can change.
const DEFAULT_ROUNDS = [['Technical Round', 'technical'], ['HR Round', 'hr']];
const DEFAULT_CRITERIA = [['role_knowledge', 'Role knowledge / technical skills'], ['communication', 'Communication'], ['problem_solving', 'Problem solving'], ['culture_fit', 'Culture and team fit']];
const createJob = async (r) => {
  if (await X.InterviewRound.exists({ requisitionId: r._id })) return;
  for (const [i, [name, type]] of DEFAULT_ROUNDS.entries()) {
    const round = await X.InterviewRound.create({ requisitionId: r._id, name, type, order: i });
    await X.InterviewScorecard.create({ roundId: round._id, scaleMax: 4, criteria: DEFAULT_CRITERIA.map(([key, label]) => ({ key, label })) });
  }
};
const nextReqId = async (orgId) => {
  const { Counter } = require('../models');
  const _id = `req:${orgId}`;
  await Counter.updateOne({ _id }, { $setOnInsert: { seq: 0 } }, { upsert: true }).catch((x) => { if (x.code !== 11000) throw x; });
  const { seq } = await Counter.findOneAndUpdate({ _id }, { $inc: { seq: 1 } }, { returnDocument: 'after' });
  return `REQ-${String(seq).padStart(4, '0')}`;
};

// Pick-lists for the forms (Hiring Managers cannot reach the HR configuration screens these normally come from)
router.get('/options', can('recruitmentView'), async (req, res) => {
  const [masters, employees, users, stages] = await Promise.all([Master.find({ kind: { $in: ['department', 'designation', 'location'] }, active: true }).sort({ name: 1 }).select('kind name').lean(),
    Employee.find({ employmentStatus: { $in: ['active', 'probation', 'notice_period'] } }).sort({ firstName: 1 }).limit(1000).select('employeeId firstName lastName').lean(),
    R.FULL.includes(req.role) ? User.find({ status: 'active', role: { $in: ['hiring_manager', 'recruiter', 'hr_admin', 'super_admin'] } }).select('name role').lean() : [], R.stages(req.org)]);
  const of = (k) => masters.filter((m) => m.kind === k).map((m) => ({ value: m._id, label: m.name }));
  res.json({ departments: of('department'), designations: of('designation'), locations: of('location'), employees: employees.map((e) => ({ value: e._id, label: `${e.firstName} ${e.lastName} (${e.employeeId})` })),
    users: users.map((u) => ({ value: u._id, label: u.name, role: u.role })), stages: stages.map((s) => ({ name: s.name, kind: s.kind })), employmentTypes: M.EMPLOYMENT_TYPES, workModes: M.WORK_MODES, priorities: M.PRIORITIES });
});

router.get('/requisitions', can('recruitmentView'), async (req, res) => {
  const f = {};
  if (M.REQ_STATUSES.includes(req.query.status)) f.status = req.query.status;
  else if (req.query.jobs === 'true') f.status = { $in: JOB_STATUSES }; // job openings: requisitions that finished approval
  if (isId(req.query.departmentId)) f.departmentId = req.query.departmentId;
  if (req.query.q) { const r = { $regex: esc(String(req.query.q).slice(0, 100)), $options: 'i' }; f.$or = [{ title: r }, { reqId: r }]; }
  const filter = await withScope(req, f);
  const { limit, page, skip } = paging(req.query);
  const [items, total] = await Promise.all([M.JobRequisition.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), M.JobRequisition.countDocuments(filter)]);
  const ids = items.map((r) => r._id);
  const [n, counts, appr] = await Promise.all([names(items.flatMap((r) => [r.departmentId, r.locationId, r.designationId])),
    M.CandidateApplication.aggregate([{ $match: { requisitionId: { $in: ids } } }, { $group: { _id: '$requisitionId', n: { $sum: 1 } } }]),
    M.JobApproval.aggregate([{ $match: { requisitionId: { $in: ids } } }, { $group: { _id: '$requisitionId', total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } } } }])]);
  const c = new Map(counts.map((x) => [String(x._id), x.n])), a = new Map(appr.map((x) => [String(x._id), x]));
  res.json({ items: items.map((r) => reqView(r, n, { applications: c.get(String(r._id)) || 0, approvalsTotal: a.get(String(r._id))?.total || 0, approvalsDone: a.get(String(r._id))?.done || 0 })), total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

// Tile and tab counts for the requisition and job screens (same visibility rule as the list)
router.get('/requisitions-summary', can('recruitmentView'), async (req, res) => {
  const rows = await M.JobRequisition.aggregate([{ $match: await withScope(req, {}) }, { $group: { _id: '$status', n: { $sum: 1 }, vacancies: { $sum: '$vacancies' }, filled: { $sum: '$filled' } } }]);
  const by = Object.fromEntries(rows.map((x) => [x._id, x]));
  res.json({ status: Object.fromEntries(M.REQ_STATUSES.map((k) => [k, by[k]?.n || 0])), positions: rows.reduce((t, x) => t + x.vacancies, 0), filled: rows.reduce((t, x) => t + x.filled, 0) });
});

// Approvals waiting on the signed-in user
router.get('/approvals/pending', can('recruitmentView'), async (req, res) => {
  const rows = await M.JobApproval.find({ status: 'pending', $or: [...(req.user.employeeId ? [{ approverEmployeeId: req.user.employeeId }] : []), ...(req.role === 'super_admin' ? [{}] : [{ role: req.role }])] }).sort({ createdAt: 1 }).lean();
  const out = [];
  for (const a of rows) {
    const first = await M.JobApproval.findOne({ requisitionId: a.requisitionId, status: 'pending' }).sort({ sequence: 1 }).lean();
    if (String(first._id) !== String(a._id)) continue; // not this level's turn yet
    const r = await M.JobRequisition.findById(a.requisitionId).select('reqId title status').lean();
    if (r?.status === 'pending_approval') out.push({ id: a._id, requisitionId: r._id, reqId: r.reqId, title: r.title, stage: a.stage });
  }
  res.json({ items: out });
});

router.post('/requisitions', can('requisitionCreate'), async (req, res) => {
  const d = await parseReq(req.body, req);
  const r = await M.JobRequisition.create({ ...d, reqId: await nextReqId(req.org), status: 'draft', createdBy: req.user._id, hiringManagerId: req.role === 'hiring_manager' ? req.user._id : isId(req.body.hiringManagerId) ? req.body.hiringManagerId : req.user._id });
  await audit(req, 'Requisition Created', { detail: r.reqId });
  res.status(201).json(reqView(r, await names([r.departmentId, r.locationId, r.designationId])));
});

router.get('/requisitions/:id', can('recruitmentView'), async (req, res) => {
  const r = await loadReq(req);
  const [n, approvals, questions, counts] = await Promise.all([names([r.departmentId, r.locationId, r.designationId]), M.JobApproval.find({ requisitionId: r._id }).sort({ sequence: 1 }).lean(),
    M.ScreeningQuestion.find({ requisitionId: r._id }).sort({ order: 1 }).lean(), M.CandidateApplication.countDocuments({ requisitionId: r._id })]);
  const emps = new Map((await Employee.find({ _id: { $in: [...approvals.map((a) => a.approverEmployeeId), r.reportingManagerId].filter(Boolean) } }).select('firstName lastName').lean()).map((e) => [String(e._id), `${e.firstName} ${e.lastName}`]));
  const pending = approvals.find((a) => a.status === 'pending');
  res.json(reqView(r, n, { applications: counts, reportingManager: emps.get(String(r.reportingManagerId)),
    approvals: approvals.map((a) => ({ id: a._id, sequence: a.sequence, stage: a.stage, approver: emps.get(String(a.approverEmployeeId)) || (a.role || '').replace(/_/g, ' '), status: a.status, decidedByName: a.decidedByName, decidedAt: a.decidedAt, comments: a.comments,
      canDecide: r.status === 'pending_approval' && pending && String(pending._id) === String(a._id) && R.canDecide(req, a) && (req.role === 'super_admin' || String(r.createdBy) !== String(req.user._id)) })),
    questions: questions.map((q) => ({ id: q._id, text: q.text, type: q.type, options: q.options, required: q.required, knockout: q.knockout, knockoutAnswers: q.knockoutAnswers, order: q.order })),
    canEdit: ['draft', 'rejected'].includes(r.status) && isOwner(req, r) && PERMISSIONS.requisitionCreate.includes(req.role), canManage: R.FULL.includes(req.role) || req.role === 'recruiter' }));
});

router.put('/requisitions/:id', can('requisitionCreate'), async (req, res) => {
  const r = await loadReq(req);
  if (!isOwner(req, r)) throw new HttpError(403, 'You do not have permission to do this');
  if (!['draft', 'rejected'].includes(r.status)) throw new HttpError(409, 'Only a draft or rejected requisition can be edited');
  r.set(await parseReq(req.body, req));
  await r.save();
  await audit(req, 'Requisition Updated', { detail: r.reqId });
  res.json(reqView(r, await names([r.departmentId, r.locationId, r.designationId])));
});

// Who owns and who recruits for this job (HR only)
router.put('/requisitions/:id/assign', can('requisitionCreate'), async (req, res) => {
  if (!R.FULL.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this');
  const r = await loadReq(req);
  const ids = [req.body.hiringManagerId, ...(req.body.recruiterIds || [])].filter(Boolean);
  if (ids.some((i) => !isId(i)) || (await User.countDocuments({ _id: { $in: ids }, status: 'active' })) !== new Set(ids.map(String)).size) throw bad({ recruiterIds: 'Choose active users of this organization' });
  if (req.body.hiringManagerId) r.hiringManagerId = req.body.hiringManagerId;
  r.recruiterIds = (req.body.recruiterIds || []).slice(0, 20);
  await r.save();
  await audit(req, 'Requisition Assigned', { detail: r.reqId });
  res.json({ ok: true });
});

router.post('/requisitions/:id/submit', can('requisitionCreate'), async (req, res) => {
  const r = await loadReq(req);
  if (!isOwner(req, r)) throw new HttpError(403, 'You do not have permission to do this');
  if (!['draft', 'rejected'].includes(r.status)) throw new HttpError(409, 'This requisition has already been submitted');
  await M.JobApproval.deleteMany({ requisitionId: r._id }); // a resubmission after rejection starts the chain again
  const rows = await M.JobApproval.insertMany(await R.buildApprovals(req.org, r));
  r.status = 'pending_approval'; r.submittedAt = new Date();
  await r.save();
  await R.notifyApprover(req.org, rows[0], 'Requisition awaiting approval', `${r.reqId} - ${r.title} needs your approval (${rows[0].stage}).`);
  await audit(req, 'Requisition Submitted', { detail: `${r.reqId}; ${rows.length} approval levels` });
  res.json({ status: r.status, approvals: rows.length });
});

const decide = (verdict) => async (req, res) => {
  const r = await loadReq(req);
  if (r.status !== 'pending_approval') throw new HttpError(409, 'This requisition is not awaiting approval');
  const rows = await M.JobApproval.find({ requisitionId: r._id }).sort({ sequence: 1 });
  const a = rows.find((x) => isId(req.params.aid) && String(x._id) === req.params.aid);
  if (!a) throw new HttpError(404, 'Approval not found');
  if (String(rows.find((x) => x.status === 'pending')?._id) !== String(a._id)) throw new HttpError(409, 'An earlier approval is still pending');
  if (!R.canDecide(req, a) || (req.role !== 'super_admin' && String(r.createdBy) === String(req.user._id))) throw new HttpError(403, 'You do not have permission to do this');
  const comments = clip(req.body.comments, 1000);
  if (verdict === 'rejected' && !comments) throw bad({ comments: 'Say why you are rejecting this requisition' });
  a.set({ status: verdict, decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), comments });
  await a.save();
  if (verdict === 'rejected') r.status = 'rejected';
  else if (rows.every((x) => x.status === 'approved')) { r.status = 'approved'; await createJob(r); }
  await r.save();
  const next = verdict === 'approved' && r.status === 'pending_approval' && rows.find((x) => x.status === 'pending');
  if (next) await R.notifyApprover(req.org, next, 'Requisition awaiting approval', `${r.reqId} - ${r.title} needs your approval (${next.stage}).`);
  else if (r.createdBy) await R.notifyUser(req.org, r.createdBy, `Requisition ${r.status}`, `${r.reqId} - ${r.title} was ${r.status === 'approved' ? `fully approved. Job ${r.reqId.replace(/^REQ/, 'JOB')} is ready to publish` : 'rejected: ' + comments}.`);
  await audit(req, verdict === 'approved' ? 'Requisition Approved' : 'Requisition Rejected', { detail: `${r.reqId}; ${a.stage}` });
  res.json({ status: r.status });
};
router.post('/requisitions/:id/approvals/:aid/approve', can('recruitmentView'), decide('approved'));
router.post('/requisitions/:id/approvals/:aid/reject', can('recruitmentView'), decide('rejected'));

// A job goes live only when it is Approved and every approval row says so; the row check is repeated here on purpose.
router.post('/requisitions/:id/publish', can('recruitmentManage'), async (req, res) => {
  const r = await loadReq(req);
  if (r.status !== 'approved') throw new HttpError(409, r.status === 'published' ? 'This job is already published' : 'A job can be published only after all approvals are complete');
  const rows = await M.JobApproval.find({ requisitionId: r._id }).lean();
  if (!rows.length || rows.some((a) => a.status !== 'approved')) throw new HttpError(409, 'A job can be published only after all approvals are complete');
  r.status = 'published'; r.publishedAt = new Date();
  await r.save();
  await audit(req, 'Job Published', { detail: r.reqId });
  require('../website').notify(req, r, 'published'); // the organization's website, if it takes pushed jobs
  res.json({ status: r.status });
});
router.post('/requisitions/:id/unpublish', can('recruitmentManage'), async (req, res) => {
  const r = await loadReq(req);
  if (r.status !== 'published') throw new HttpError(409, 'This job is not published');
  r.status = 'approved'; await r.save();
  await audit(req, 'Job Unpublished', { detail: r.reqId });
  require('../website').notify(req, r, 'unpublished');
  res.json({ status: r.status });
});
router.post('/requisitions/:id/hold', can('recruitmentManage'), async (req, res) => {
  const r = await loadReq(req);
  if (r.status !== 'published') throw new HttpError(409, 'Only an open job can be put on hold');
  r.status = 'on_hold'; await r.save();
  await audit(req, 'Job On Hold', { detail: r.reqId });
  require('../website').notify(req, r, 'unpublished'); // off the career page while on hold
  res.json({ status: r.status });
});
router.post('/requisitions/:id/resume', can('recruitmentManage'), async (req, res) => {
  const r = await loadReq(req);
  if (r.status !== 'on_hold') throw new HttpError(409, 'This job is not on hold');
  r.status = 'published'; await r.save();
  await audit(req, 'Job Resumed', { detail: r.reqId });
  require('../website').notify(req, r, 'published');
  res.json({ status: r.status });
});
router.post('/requisitions/:id/close', can('recruitmentManage'), async (req, res) => {
  const r = await loadReq(req);
  if (!['approved', 'published', 'on_hold'].includes(r.status)) throw new HttpError(409, 'Only an approved, open or on-hold job can be closed');
  r.status = 'closed'; r.closedAt = new Date(); await r.save();
  await audit(req, 'Job Closed', { detail: r.reqId });
  require('../website').notify(req, r, 'closed');
  res.json({ status: r.status });
});

// ---------- application form: screening questions and extra fields ----------
const parseQuestion = (b) => {
  const e = {}, d = {};
  d.text = clip(b.text, 500); if (d.text.length < 3) e.text = 'Enter the question';
  if (!M.QUESTION_TYPES.includes(b.type)) e.type = 'Choose a question type'; else d.type = b.type;
  d.required = !!b.required; d.knockout = !!b.knockout;
  d.options = d.type === 'dropdown' ? [...new Set((b.options || []).map((o) => clip(o, 100)).filter(Boolean))].slice(0, 30) : [];
  if (d.type === 'dropdown' && d.options.length < 2) e.options = 'Add at least two options';
  d.knockoutAnswers = [];
  if (d.knockout) {
    if (d.type === 'text') e.knockout = 'Knockout needs a dropdown or Yes/No question';
    const choices = d.type === 'yes_no' ? ['Yes', 'No'] : d.options;
    d.knockoutAnswers = (b.knockoutAnswers || []).map((a) => clip(a, 100)).filter((a) => choices.includes(a));
    if (!d.knockoutAnswers.length) e.knockoutAnswers = 'Choose the answer(s) that pass';
    d.required = true; // a knockout question must be answered
  }
  if (b.order !== undefined && Number.isInteger(+b.order)) d.order = +b.order;
  if (Object.keys(e).length) throw bad(e);
  return d;
};
const manageReq = async (req) => { const r = await loadReq(req); if (r.status === 'closed') throw new HttpError(409, 'This job is closed'); return r; };

router.post('/requisitions/:id/questions', can('recruitmentManage'), async (req, res) => {
  const r = await manageReq(req);
  const d = parseQuestion(req.body);
  if (d.order === undefined) d.order = await M.ScreeningQuestion.countDocuments({ requisitionId: r._id });
  const q = await M.ScreeningQuestion.create({ ...d, requisitionId: r._id });
  await audit(req, 'Screening Question Added', { detail: r.reqId });
  res.status(201).json({ id: q._id });
});
router.put('/requisitions/:id/questions/:qid', can('recruitmentManage'), async (req, res) => {
  const r = await manageReq(req);
  const q = isId(req.params.qid) && (await M.ScreeningQuestion.findOne({ _id: req.params.qid, requisitionId: r._id }));
  if (!q) throw new HttpError(404, 'Question not found');
  q.set(parseQuestion(req.body)); await q.save();
  await audit(req, 'Screening Question Updated', { detail: r.reqId });
  res.json({ id: q._id });
});
router.delete('/requisitions/:id/questions/:qid', can('recruitmentManage'), async (req, res) => {
  const r = await manageReq(req);
  const q = isId(req.params.qid) && (await M.ScreeningQuestion.findOneAndDelete({ _id: req.params.qid, requisitionId: r._id }));
  if (!q) throw new HttpError(404, 'Question not found');
  await audit(req, 'Screening Question Removed', { detail: r.reqId });
  res.json({ ok: true });
});
// Extra application-form fields for this job (the fixed fields are always on the form)
router.put('/requisitions/:id/form', can('recruitmentManage'), async (req, res) => {
  const r = await manageReq(req);
  const fields = [], e = {}, seen = new Set();
  for (const f of (Array.isArray(req.body.additionalFields) ? req.body.additionalFields : []).slice(0, 20)) {
    const label = clip(f.label, 100), key = clip(f.key || label, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (!label || !key || seen.has(key) || !M.FIELD_TYPES.includes(f.type)) { e.additionalFields = 'Each field needs a unique label and a valid type'; break; }
    const options = f.type === 'select' ? [...new Set((f.options || []).map((o) => clip(o, 100)).filter(Boolean))] : [];
    if (f.type === 'select' && options.length < 2) { e.additionalFields = 'A dropdown field needs at least two options'; break; }
    seen.add(key); fields.push({ key, label, type: f.type, required: !!f.required, options });
  }
  if (Object.keys(e).length) throw bad(e);
  r.additionalFields = fields; await r.save();
  res.json({ additionalFields: fields });
});

// ---------- candidates and applications ----------
// Application filter limited to requisitions this user may see
const appScope = async (req, f = {}) => {
  const s = await R.requisitionScope(req);
  if (!Object.keys(s).length) return f;
  return { ...f, requisitionId: f.requisitionId ? { $in: (await M.JobRequisition.find({ $and: [{ _id: f.requisitionId }, s] }).distinct('_id')) } : { $in: await M.JobRequisition.find(s).distinct('_id') } };
};
const appView = (a, p, j) => ({ id: a._id, requisitionId: a.requisitionId, job: j?.title, reqId: j?.reqId, candidateId: a.candidateId, name: p?.name, email: p?.email, phone: p?.phone, location: p?.location, stage: a.stage,
  source: a.source, selection: a.selection?.decision, knockoutFailed: a.knockoutFailed, duplicate: !!p?.possibleDuplicates?.length, appliedAt: a.appliedAt, stageChangedAt: a.stageChangedAt });
const hydrate = async (apps) => {
  const [ps, js] = await Promise.all([M.CandidateProfile.find({ _id: { $in: apps.map((a) => a.candidateId) } }).lean(), M.JobRequisition.find({ _id: { $in: apps.map((a) => a.requisitionId) } }).select('title reqId').lean()]);
  const P = new Map(ps.map((p) => [String(p._id), p])), J = new Map(js.map((j) => [String(j._id), j]));
  return apps.map((a) => appView(a, P.get(String(a.candidateId)), J.get(String(a.requisitionId))));
};

router.get('/stages', can('recruitmentCandidates'), async (req, res) => res.json({ items: (await R.stages(req.org)).map((s) => ({ name: s.name, order: s.order, kind: s.kind })) }));

// Candidates per stage for one job (or all jobs): the funnel on the job screen
router.get('/applications-counts', can('recruitmentCandidates'), async (req, res) => {
  const f = isId(req.query.requisitionId) ? { requisitionId: new (require('mongoose').Types.ObjectId)(req.query.requisitionId) } : {}; // aggregate() does not cast ids
  const rows = await M.CandidateApplication.aggregate([{ $match: await appScope(req, f) }, { $group: { _id: '$stage', n: { $sum: 1 } } }]);
  res.json({ stages: (await R.stages(req.org)).map((s) => ({ name: s.name, kind: s.kind, count: rows.find((x) => x._id === s.name)?.n || 0 })), total: rows.reduce((t, x) => t + x.n, 0) });
});

router.get('/applications', can('recruitmentCandidates'), async (req, res) => {
  const f = {};
  if (isId(req.query.requisitionId)) f.requisitionId = req.query.requisitionId;
  if (req.query.stage) f.stage = String(req.query.stage);
  if (req.query.flagged === 'true') f.knockoutFailed = true;
  if (req.query.q) {
    const r = { $regex: esc(String(req.query.q).slice(0, 100)), $options: 'i' };
    f.candidateId = { $in: await M.CandidateProfile.find({ $or: [{ name: r }, { email: r }, { phone: r }] }).distinct('_id') };
  }
  const filter = await appScope(req, f);
  const { limit, page, skip } = paging(req.query, 200);
  const [items, total] = await Promise.all([M.CandidateApplication.find(filter).sort({ appliedAt: -1 }).skip(skip).limit(limit).lean(), M.CandidateApplication.countDocuments(filter)]);
  res.json({ items: await hydrate(items), total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

// Kanban data: every stage with its cards (newest first, 50 per stage)
router.get('/pipeline', can('recruitmentCandidates'), async (req, res) => {
  const f = {};
  if (isId(req.query.requisitionId)) f.requisitionId = req.query.requisitionId;
  const filter = await appScope(req, f);
  const stages = await R.stages(req.org);
  const columns = await Promise.all(stages.map(async (s) => {
    const [apps, total] = await Promise.all([M.CandidateApplication.find({ ...filter, stage: s.name }).sort({ stageChangedAt: -1 }).limit(50).lean(), M.CandidateApplication.countDocuments({ ...filter, stage: s.name })]);
    return { stage: s.name, kind: s.kind, total, items: await hydrate(apps) };
  }));
  res.json({ columns });
});

const loadApp = async (req) => {
  const a = isId(req.params.id) && (await M.CandidateApplication.findOne(await appScope(req, { _id: req.params.id })));
  if (!a) throw new HttpError(404, 'Application not found');
  return a;
};

router.get('/applications/:id', can('recruitmentCandidates'), async (req, res) => {
  const a = await loadApp(req);
  const [p, j, history, docs, others] = await Promise.all([M.CandidateProfile.findById(a.candidateId).lean(), M.JobRequisition.findById(a.requisitionId).select('title reqId').lean(),
    M.ApplicationStageHistory.find({ applicationId: a._id }).sort({ at: 1 }).lean(), M.CandidateDocument.find({ applicationId: a._id }).sort({ createdAt: -1 }).lean(),
    M.CandidateApplication.find(await appScope(req, { candidateId: a.candidateId, _id: { $ne: a._id } })).sort({ appliedAt: -1 }).lean()]);
  const twins = await M.CandidateProfile.find({ _id: { $in: (p.possibleDuplicates || []).map((d) => d.profileId) } }).select('name email phone').lean();
  res.json({ ...appView(a, p, j), education: a.education, experience: a.experience, portfolioUrl: a.portfolioUrl, coverNote: a.coverNote, answers: a.answers, additional: a.additional, knockoutReasons: a.knockoutReasons, rejectionReason: a.rejectionReason, selection: a.selection,
    history: history.map((h) => ({ from: h.from, to: h.to, by: h.byName, note: h.note, at: h.at })), communications: a.communications,
    documents: docs.map((d) => ({ id: d._id, kind: d.kind, name: d.file.name, size: d.file.size, replaced: !!d.replacedAt, uploadedAt: d.createdAt })),
    previousApplications: await hydrate(others), possibleDuplicates: twins.map((t) => ({ id: t._id, name: t.name, email: t.email, phone: t.phone })), canManage: (R.FULL.includes(req.role) || req.role === 'recruiter') });
});

router.get('/documents/:id', can('recruitmentCandidates'), async (req, res) => {
  const d = isId(req.params.id) && (await M.CandidateDocument.findById(req.params.id));
  const a = d?.applicationId && (await M.CandidateApplication.findOne(await appScope(req, { _id: d.applicationId })));
  if (!d || !a) throw new HttpError(404, 'Document not found');
  const buf = await storage.get(d.file.key).catch(() => null);
  if (!buf) throw new HttpError(404, 'Document not found');
  res.set({ 'Content-Type': d.file.mime, 'Content-Disposition': `attachment; filename="${d.file.name.replace(/"/g, '')}"` }).send(buf);
});

router.post('/applications/:id/stage', can('recruitmentManage'), async (req, res) => {
  const a = await loadApp(req);
  const stages = await R.stages(req.org);
  const to = stages.find((s) => s.name === req.body.stage);
  if (!to) throw bad({ stage: 'Choose a pipeline stage' });
  if (to.name === a.stage) throw new HttpError(409, 'The application is already in that stage');
  const note = clip(req.body.note, 1000);
  if (to.kind === 'rejected' && !note) throw bad({ note: 'Give a reason for the rejection' });
  await require('../hiringConfig').checkTransition(req.org, a, to); // the department's pipeline template, if it has one
  const from = a.stage;
  a.stage = to.name; a.stageChangedAt = new Date(); a.rejectionReason = to.kind === 'rejected' ? note : undefined;
  await a.save();
  await M.ApplicationStageHistory.create({ applicationId: a._id, from, to: to.name, by: req.user._id, byName: req.user.name, note });
  const p = await M.CandidateProfile.findById(a.candidateId);
  const j = await M.JobRequisition.findById(a.requisitionId).select('title').lean();
  let delivery;
  if (req.body.notifyCandidate !== false) {
    delivery = to.kind === 'rejected'
      ? await R.emailCandidate(req, a, p, 'rejected', `Update on your application: ${j.title}`, [`Thank you for your interest in ${j.title}. After careful consideration we will not be moving forward with your application.`, ...(req.body.shareReason ? [note] : []), 'We appreciate the time you invested and wish you every success.'])
      : await R.emailCandidate(req, a, p, 'status', `Your application status: ${j.title}`, [`Your application for ${j.title} has moved to: ${to.name}.`]);
  }
  await audit(req, 'Application Stage Changed', { detail: `${from} -> ${to.name}` });
  res.json({ stage: a.stage, delivery });
});

router.get('/candidates', can('recruitmentCandidates'), async (req, res) => {
  const scoped = await appScope(req);
  const ids = Object.keys(scoped).length ? await M.CandidateApplication.find(scoped).distinct('candidateId') : null;
  const f = ids ? { _id: { $in: ids } } : {};
  if (req.query.q) { const r = { $regex: esc(String(req.query.q).slice(0, 100)), $options: 'i' }; f.$or = [{ name: r }, { email: r }, { phone: r }, { location: r }]; }
  if (req.query.duplicates === 'true') f['possibleDuplicates.0'] = { $exists: true };
  const { limit, page, skip } = paging(req.query);
  const [items, total] = await Promise.all([M.CandidateProfile.find(f).sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(), M.CandidateProfile.countDocuments(f)]);
  const counts = await M.CandidateApplication.aggregate([{ $match: { candidateId: { $in: items.map((c) => c._id) } } }, { $group: { _id: '$candidateId', n: { $sum: 1 }, stage: { $last: '$stage' } } }]);
  const c = new Map(counts.map((x) => [String(x._id), x]));
  res.json({ items: items.map((p) => ({ id: p._id, name: p.name, email: p.email, phone: p.phone, location: p.location, source: p.source, applications: c.get(String(p._id))?.n || 0, duplicate: !!p.possibleDuplicates.length, createdAt: p.createdAt, updatedAt: p.updatedAt })),
    total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

router.get('/candidates/:id', can('recruitmentCandidates'), async (req, res) => {
  const p = isId(req.params.id) && (await M.CandidateProfile.findById(req.params.id).lean());
  const apps = p && (await M.CandidateApplication.find(await appScope(req, { candidateId: p._id })).sort({ appliedAt: -1 }).lean());
  if (!p || !apps.length) throw new HttpError(404, 'Candidate not found'); // a Hiring Manager gets the same answer for "not mine" as for "does not exist"
  const [docs, twins] = await Promise.all([M.CandidateDocument.find({ candidateId: p._id, applicationId: { $in: apps.map((a) => a._id) } }).sort({ createdAt: -1 }).lean(), M.CandidateProfile.find({ _id: { $in: p.possibleDuplicates.map((d) => d.profileId) } }).select('name email phone').lean()]);
  res.json({ id: p._id, name: p.name, email: p.email, phone: p.phone, location: p.location, source: p.source, education: p.education, experience: p.experience, createdAt: p.createdAt, updatedAt: p.updatedAt,
    applications: await hydrate(apps), documents: docs.map((d) => ({ id: d._id, name: d.file.name, kind: d.kind, replaced: !!d.replacedAt, applicationId: d.applicationId })),
    possibleDuplicates: twins.map((t) => ({ id: t._id, name: t.name, email: t.email, phone: t.phone })) });
});

module.exports = router;
