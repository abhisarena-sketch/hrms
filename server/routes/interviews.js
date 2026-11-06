// Recruitment Phase 2, staff side: interview rounds, panels, scheduling, scorecards (blind feedback) and the selection decision.
// Managing needs `interviewManage` (and the requisition in the caller's scope). Interviewers need no role: they reach only the interviews they are assigned to.
const router = require('express').Router();
const { User } = require('../models');
const M = require('../recruitmentModels');
const X = require('../interviewModels');
const R = require('../recruitment');
const I = require('../interviews');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId, PERMISSIONS } = require('../lib');

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const { clip } = I;
const manages = (req) => PERMISSIONS.interviewManage.includes(req.role);
const needManage = (req) => { if (!manages(req)) throw new HttpError(403, 'You do not have permission to do this'); };
const loadReq = async (req, id) => {
  const s = await R.requisitionScope(req);
  const r = isId(id) && (await M.JobRequisition.findOne(Object.keys(s).length ? { $and: [{ _id: id }, s] } : { _id: id }));
  if (!r) throw new HttpError(404, 'Requisition not found');
  return r;
};
const inScope = async (req, requisitionId) => { const s = await R.requisitionScope(req); return !Object.keys(s).length || !!(await M.JobRequisition.exists({ $and: [{ _id: requisitionId }, s] })); };

const DEFAULT_CRITERIA = [['technical', 'Role knowledge / technical skills'], ['communication', 'Communication'], ['problem_solving', 'Problem solving'], ['culture', 'Culture and team fit']];
const slug = (s) => clip(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

// ---------- pick-lists ----------
router.get('/options', can('interviewManage'), async (req, res) => {
  const users = await User.find({ status: 'active' }).sort({ name: 1 }).select('name role').lean();
  res.json({ users: users.map((u) => ({ value: u._id, label: u.name, role: u.role })), types: X.ROUND_TYPES, platforms: X.PLATFORMS, recommendations: X.RECOMMENDATIONS });
});

// ---------- rounds ----------
const roundView = (r, sc) => ({ id: r._id, requisitionId: r.requisitionId, name: r.name, type: r.type, order: r.order, durationMin: r.durationMin, platform: r.platform, instructions: r.instructions,
  defaultInterviewerIds: r.defaultInterviewerIds, scaleMax: sc?.scaleMax || 4, criteria: sc?.criteria || [] });
const activeUsers = async (ids) => {
  const list = [...new Set((ids || []).map(String))];
  if (list.some((i) => !isId(i)) || (await User.countDocuments({ _id: { $in: list }, status: 'active' })) !== list.length) throw bad({ interviewerIds: 'Choose active users of this organization' });
  return list;
};
const parseRound = async (b) => {
  const e = {}, d = {};
  d.name = clip(b.name, 100); if (d.name.length < 2) e.name = 'Enter a round name';
  if (!X.ROUND_TYPES.includes(b.type)) e.type = 'Choose Technical, HR, Managerial or Custom'; else d.type = b.type;
  const dur = +b.durationMin || 45; if (!Number.isInteger(dur) || dur < 10 || dur > 480) e.durationMin = 'Duration must be 10 to 480 minutes'; else d.durationMin = dur;
  if (b.platform && !X.PLATFORMS.includes(b.platform)) e.platform = 'Choose a meeting platform'; else if (b.platform) d.platform = b.platform;
  d.instructions = clip(b.instructions, 3000);
  if (b.order !== undefined && Number.isInteger(+b.order)) d.order = +b.order;
  try { d.defaultInterviewerIds = await activeUsers(b.defaultInterviewerIds); } catch (x) { Object.assign(e, x.fields); }
  const scaleMax = b.scaleMax === undefined ? 4 : +b.scaleMax;
  if (![4, 5, 10].includes(scaleMax)) e.scaleMax = 'Rating scale must be 1-4, 1-5 or 1-10';
  const seen = new Set(), criteria = [];
  for (const c of (Array.isArray(b.criteria) && b.criteria.length ? b.criteria : DEFAULT_CRITERIA.map(([key, label]) => ({ key, label }))).slice(0, 20)) {
    const label = clip(c.label, 100), key = slug(c.key || label);
    if (!label || !key || seen.has(key)) { e.criteria = 'Each criterion needs a unique name'; break; }
    seen.add(key); criteria.push({ key, label, description: clip(c.description, 300) });
  }
  if (Object.keys(e).length) throw bad(e);
  return { d, scaleMax, criteria };
};

router.get('/rounds', can('interviewManage'), async (req, res) => {
  const r = await loadReq(req, req.query.requisitionId);
  const rounds = await X.InterviewRound.find({ requisitionId: r._id }).sort({ order: 1, createdAt: 1 }).lean();
  const cards = new Map((await X.InterviewScorecard.find({ roundId: { $in: rounds.map((x) => x._id) } }).lean()).map((c) => [String(c.roundId), c]));
  res.json({ items: rounds.map((x) => roundView(x, cards.get(String(x._id)))) });
});
router.post('/rounds', can('interviewManage'), async (req, res) => {
  const r = await loadReq(req, req.body.requisitionId);
  if (r.status === 'closed') throw new HttpError(409, 'This job is closed');
  const { d, scaleMax, criteria } = await parseRound(req.body);
  if (d.order === undefined) d.order = await X.InterviewRound.countDocuments({ requisitionId: r._id });
  const round = await X.InterviewRound.create({ ...d, requisitionId: r._id });
  const sc = await X.InterviewScorecard.create({ roundId: round._id, scaleMax, criteria });
  await audit(req, 'Interview Round Added', { detail: `${r.reqId}: ${round.name}` });
  res.status(201).json(roundView(round, sc));
});
// Re-orders a job's rounds: `ids` is the new order, first to last
router.post('/rounds/reorder', can('interviewManage'), async (req, res) => {
  const r = await loadReq(req, req.body.requisitionId);
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(String);
  const have = (await X.InterviewRound.find({ requisitionId: r._id }).select('_id').lean()).map((x) => String(x._id));
  if (ids.length !== have.length || !have.every((i) => ids.includes(i))) throw bad({ ids: 'List every round of this job once' });
  await Promise.all(ids.map((id, order) => X.InterviewRound.updateOne({ _id: id }, { order })));
  res.json({ ok: true });
});
const loadRound = async (req) => {
  const round = isId(req.params.id) && (await X.InterviewRound.findById(req.params.id));
  if (!round) throw new HttpError(404, 'Round not found');
  await loadReq(req, round.requisitionId); // same scope rule as the requisition
  return round;
};
router.put('/rounds/:id', can('interviewManage'), async (req, res) => {
  const round = await loadRound(req);
  const { d, scaleMax, criteria } = await parseRound({ ...req.body, order: req.body.order ?? round.order });
  // a scorecard that already has submitted feedback keeps its scale and criteria, so earlier ratings stay meaningful
  const used = await X.InterviewFeedback.exists({ scheduleId: { $in: await X.InterviewSchedule.find({ roundId: round._id }).distinct('_id') } });
  round.set(d); await round.save();
  const sc = used ? await X.InterviewScorecard.findOne({ roundId: round._id }) : await X.InterviewScorecard.findOneAndUpdate({ roundId: round._id }, { scaleMax, criteria }, { returnDocument: 'after', upsert: true });
  res.json(roundView(round, sc));
});
router.delete('/rounds/:id', can('interviewManage'), async (req, res) => {
  const round = await loadRound(req);
  if (await X.InterviewSchedule.exists({ roundId: round._id })) throw new HttpError(409, 'This round already has interviews and cannot be deleted');
  await Promise.all([round.deleteOne(), X.InterviewScorecard.deleteOne({ roundId: round._id })]);
  res.json({ ok: true });
});

// ---------- schedules ----------
const slotList = (raw, durationMin) => {
  const slots = (Array.isArray(raw) ? raw : []).slice(0, 20).map((s) => { const start = new Date(typeof s === 'string' ? s : s?.start); return { start, end: new Date(start.getTime() + durationMin * 60000) }; });
  if (!slots.length || slots.some((s) => isNaN(s.start) || s.start <= new Date())) throw bad({ slots: 'Offer one or more future start times' });
  return slots;
};
const view = async (s, { detail = false } = {}) => {
  const [ass, p, job] = await Promise.all([X.InterviewerAssignment.find({ scheduleId: s._id }).lean(), M.CandidateProfile.findById(s.candidateId).select('name email phone').lean(), M.JobRequisition.findById(s.requisitionId).select('title reqId').lean()]);
  const users = new Map((await User.find({ _id: { $in: ass.map((a) => a.userId) } }).select('name').lean()).map((u) => [String(u._id), u.name]));
  return { id: s._id, applicationId: s.applicationId, candidate: p?.name, candidateEmail: p?.email, job: job?.title, reqId: job?.reqId, requisitionId: s.requisitionId, roundId: s.roundId, round: s.roundName, type: s.type, status: s.status,
    durationMin: s.durationMin, start: s.start, end: s.end, slots: s.slots, preferredSlot: s.preferredSlot, platform: s.platform, meetingLink: s.meetingLink, linkSource: s.linkSource, instructions: s.instructions, notes: s.notes,
    rescheduleRequest: s.rescheduleRequest?.at ? s.rescheduleRequest : undefined, cancelReason: s.cancelReason, cancelledBy: s.cancelledBy,
    interviewers: ass.map((a) => ({ userId: a.userId, name: users.get(String(a.userId)), role: a.role, feedbackSubmitted: a.feedbackSubmitted })), ...(detail ? { activity: s.activity } : {}) };
};
const mineAssigned = async (req, scheduleId) => X.InterviewerAssignment.findOne({ scheduleId, userId: req.user._id });
// A schedule the caller may open: a manager within scope, or an assigned interviewer. Anyone else gets 404.
const loadSchedule = async (req, id = req.params.id) => {
  const s = isId(id) && (await X.InterviewSchedule.findById(id));
  const mine = s && (await mineAssigned(req, s._id));
  if (!s || !(mine || (manages(req) && (await inScope(req, s.requisitionId))))) throw new HttpError(404, 'Interview not found');
  return { s, mine };
};
const manageSchedule = async (req) => { needManage(req); const { s } = await loadSchedule(req); return s; };

router.get('/schedules', async (req, res) => {
  await I.settle(req.org);
  let f = {};
  if (req.query.mine === 'true' || !manages(req)) f._id = { $in: await X.InterviewerAssignment.find({ userId: req.user._id }).distinct('scheduleId') };
  else {
    const sc = await R.requisitionScope(req);
    if (Object.keys(sc).length) f.requisitionId = { $in: await M.JobRequisition.find(sc).distinct('_id') };
  }
  if (isId(req.query.applicationId)) f.applicationId = req.query.applicationId;
  if (X.SCHEDULE_STATUSES.includes(req.query.status)) f.status = req.query.status;
  const items = await X.InterviewSchedule.find(f).sort({ start: -1, createdAt: -1 }).limit(200);
  res.json({ items: await Promise.all(items.map((s) => view(s))) });
});

router.post('/schedules', can('interviewManage'), async (req, res) => {
  const b = req.body || {};
  const app = await R.loadApplication(req, b.applicationId);
  const round = isId(b.roundId) && (await X.InterviewRound.findOne({ _id: b.roundId, requisitionId: app.requisitionId }));
  if (!round) throw bad({ roundId: 'Choose one of this job\'s interview rounds' });
  if (await X.InterviewSchedule.exists({ applicationId: app._id, roundId: round._id, status: { $in: ['pending', 'scheduled', 'rescheduled', 'feedback_pending'] } })) throw new HttpError(409, 'This candidate already has an open interview for that round');
  const ids = await activeUsers(b.interviewerIds?.length ? b.interviewerIds : round.defaultInterviewerIds);
  if (!ids.length) throw bad({ interviewerIds: 'Assign at least one interviewer' });
  const platform = X.PLATFORMS.includes(b.platform) ? b.platform : round.platform;
  const durationMin = +b.durationMin || round.durationMin;
  const direct = b.start !== undefined && b.start !== '';
  const slots = direct ? [] : slotList(b.slots, durationMin);
  if (direct && (isNaN(new Date(b.start)) || new Date(b.start) <= new Date())) throw bad({ start: 'Choose a future date and time' });
  const link = await I.resolveLink(platform, b.meetingLink, { applicationId: app._id, roundName: round.name });
  const s = new X.InterviewSchedule({ applicationId: app._id, candidateId: app.candidateId, requisitionId: app.requisitionId, roundId: round._id, roundName: round.name, type: round.type, durationMin, slots, platform, ...link,
    instructions: clip(b.instructions, 3000) || round.instructions, notes: clip(b.notes, 3000), createdBy: req.user._id });
  I.log(s, req.user.name, 'created', `${round.name}${direct ? '' : `; ${slots.length} slot(s) offered`}`);
  await s.save();
  await X.InterviewerAssignment.insertMany(ids.map((u, i) => ({ scheduleId: s._id, userId: u, role: i === 0 ? 'lead' : 'panel' })));
  if (!direct) { // check the offered times now, so the candidate is never offered a slot that is already taken
    for (const sl of slots) {
      const clash = await I.busy(req.org, ids, sl.start, sl.end, s._id);
      if (clash.length) { await Promise.all([s.deleteOne(), X.InterviewerAssignment.deleteMany({ scheduleId: s._id })]); throw await I.conflictError(clash); }
    }
  }
  try {
    if (direct) { await I.book(req.org, s, b.start); I.log(s, req.user.name, 'scheduled', new Date(s.start).toISOString()); await s.save(); }
  } catch (e) { await Promise.all([s.deleteOne(), X.InterviewerAssignment.deleteMany({ scheduleId: s._id })]); throw e; }
  await I.advanceToInterviewing(req, app);
  const profile = await M.CandidateProfile.findById(app.candidateId);
  if (direct) await I.sendInvites(req, s, 'REQUEST');
  else {
    const job = await M.JobRequisition.findById(app.requisitionId).select('title').lean();
    await R.emailCandidate(req, app, profile, 'interview_invited', `Choose your interview time: ${job.title}`, [`You are invited to a ${round.name} interview for ${job.title} (${durationMin} minutes).`, 'Please open your application and pick a time that suits you.']);
    for (const u of ids) await R.notifyUser(req.org, u, 'Interview assigned', `${round.name} with ${profile.name} - waiting for the candidate to pick a time`);
  }
  await audit(req, 'Interview Created', { detail: round.name });
  res.status(201).json(await view(s, { detail: true }));
});

router.get('/schedules/:id', async (req, res) => {
  await I.settle(req.org);
  const { s, mine } = await loadSchedule(req);
  const out = await view(s, { detail: true });
  if (!manages(req) && mine) { // an interviewer sees what they need to run it, not the recruiter's contact details
    delete out.candidateEmail;
    const app = await M.CandidateApplication.findById(s.applicationId).select('education experience').lean();
    out.candidateBackground = { education: app?.education, experience: app?.experience };
  }
  res.json(out);
});

router.put('/schedules/:id', async (req, res) => {
  const s = await manageSchedule(req);
  if (['completed', 'cancelled'].includes(s.status)) throw new HttpError(409, 'This interview is closed');
  const b = req.body || {};
  if (b.instructions !== undefined) s.instructions = clip(b.instructions, 3000);
  if (b.notes !== undefined) s.notes = clip(b.notes, 3000);
  let changed = false;
  if (b.meetingLink !== undefined || b.platform) {
    const platform = X.PLATFORMS.includes(b.platform) ? b.platform : s.platform;
    Object.assign(s, { platform }, await I.resolveLink(platform, b.meetingLink ?? s.meetingLink, { scheduleId: s._id }));
    changed = true;
  }
  if (b.interviewerIds) {
    const ids = await activeUsers(b.interviewerIds);
    if (!ids.length) throw bad({ interviewerIds: 'Assign at least one interviewer' });
    const have = await X.InterviewerAssignment.find({ scheduleId: s._id });
    const submitted = have.filter((a) => a.feedbackSubmitted && !ids.includes(String(a.userId)));
    if (submitted.length) throw new HttpError(409, 'An interviewer who has already submitted feedback cannot be removed');
    await X.InterviewerAssignment.deleteMany({ scheduleId: s._id, userId: { $nin: ids } });
    for (const u of ids) if (!have.some((a) => String(a.userId) === u)) await X.InterviewerAssignment.create({ scheduleId: s._id, userId: u }).catch((e) => { if (e.code !== 11000) throw e; });
    if (s.status === 'scheduled') { const clash = await I.busy(req.org, ids, s.start, s.end, s._id); if (clash.length) throw await I.conflictError(clash); await X.InterviewerAssignment.updateMany({ scheduleId: s._id }, { booked: true, start: s.start, end: s.end }); }
    changed = true;
  }
  if (changed && s.status === 'scheduled') s.sequence += 1;
  I.log(s, req.user.name, 'updated', 'Details changed');
  await s.save();
  if (changed && s.status === 'scheduled') await I.sendInvites(req, s, 'REQUEST'); // updated invitation (same UID, higher sequence)
  res.json(await view(s, { detail: true }));
});

// Offer (new) times to the candidate
router.post('/schedules/:id/slots', async (req, res) => {
  const s = await manageSchedule(req);
  if (!['pending', 'rescheduled'].includes(s.status)) throw new HttpError(409, 'Cancel or reschedule the booked interview first');
  s.slots = slotList(req.body.slots, s.durationMin); s.preferredSlot = undefined;
  const ids = (await X.InterviewerAssignment.find({ scheduleId: s._id }).lean()).map((a) => a.userId);
  for (const sl of s.slots) { const clash = await I.busy(req.org, ids, sl.start, sl.end, s._id); if (clash.length) throw await I.conflictError(clash); }
  I.log(s, req.user.name, 'slots_offered', `${s.slots.length} slot(s)`);
  await s.save();
  const [app, profile, job] = await Promise.all([M.CandidateApplication.findById(s.applicationId), M.CandidateProfile.findById(s.candidateId), M.JobRequisition.findById(s.requisitionId).select('title').lean()]);
  await R.emailCandidate(req, app, profile, 'interview_invited', `New interview times: ${job.title}`, [`Please choose a time for your ${s.roundName} interview for ${job.title}.`]);
  res.json(await view(s, { detail: true }));
});

// Book (or move) the interview to a time the recruiter picks
router.post('/schedules/:id/book', async (req, res) => {
  const s = await manageSchedule(req);
  if (['completed', 'cancelled'].includes(s.status)) throw new HttpError(409, 'This interview is closed');
  const t = new Date(req.body.start);
  if (isNaN(t) || t <= new Date()) throw bad({ start: 'Choose a future date and time' });
  const moved = s.status === 'scheduled';
  await I.book(req.org, s, t);
  I.log(s, req.user.name, moved ? 'rescheduled' : 'scheduled', t.toISOString());
  s.rescheduleRequest = undefined; await s.save();
  await I.sendInvites(req, s, 'REQUEST');
  res.json(await view(s, { detail: true }));
});

router.post('/schedules/:id/cancel', async (req, res) => {
  const s = await manageSchedule(req);
  if (['completed', 'cancelled'].includes(s.status)) throw new HttpError(409, 'This interview is already closed');
  const wasBooked = s.status === 'scheduled' || s.status === 'feedback_pending';
  Object.assign(s, { status: 'cancelled', cancelledBy: req.user.name, cancelReason: clip(req.body.reason, 500), sequence: s.sequence + 1 });
  I.log(s, req.user.name, 'cancelled', s.cancelReason);
  await Promise.all([s.save(), I.release(s._id)]);
  if (wasBooked && s.start) await I.sendInvites(req, s, 'CANCEL');
  res.json(await view(s, { detail: true }));
});

const finish = async (req, s, by) => {
  s.status = 'completed'; I.log(s, by, 'completed', 'Interview completed');
  await s.save();
  const app = await M.CandidateApplication.findById(s.applicationId);
  if (app) await I.advanceToInterviewing(req, app);
};
router.post('/schedules/:id/complete', async (req, res) => {
  const s = await manageSchedule(req);
  if (!['scheduled', 'feedback_pending'].includes(s.status) || s.start > new Date()) throw new HttpError(409, 'Only an interview that has started can be marked completed');
  await finish(req, s, req.user.name);
  res.json(await view(s, { detail: true }));
});

// ---------- scorecards: blind feedback ----------
const fbView = (f) => ({ id: f._id, interviewerId: f.interviewerId, interviewer: f.interviewerName, ratings: f.ratings, average: f.average, scaleMax: f.scaleMax, strengths: f.strengths, weaknesses: f.weaknesses, comments: f.comments, recommendation: f.recommendation, submittedAt: f.submittedAt });
const consolidate = (list, scaleMax) => {
  const crit = {};
  for (const f of list) for (const r of f.ratings) (crit[r.key] ||= { key: r.key, label: r.label, sum: 0, n: 0 }), (crit[r.key].sum += r.rating), (crit[r.key].n += 1);
  const rec = {}; for (const f of list) rec[f.recommendation] = (rec[f.recommendation] || 0) + 1;
  return { count: list.length, scaleMax, average: list.length ? +(list.reduce((n, f) => n + f.average, 0) / list.length).toFixed(2) : null,
    criteria: Object.values(crit).map((c) => ({ key: c.key, label: c.label, average: +(c.sum / c.n).toFixed(2) })), recommendations: rec };
};

router.get('/schedules/:id/feedback', async (req, res) => {
  const { s, mine } = await loadSchedule(req);
  const card = await X.InterviewScorecard.findOne({ roundId: s.roundId }).lean();
  const all = await X.InterviewFeedback.find({ scheduleId: s._id }).sort({ submittedAt: 1 }).lean();
  const own = all.find((f) => String(f.interviewerId) === String(req.user._id));
  const out = { form: { scaleMax: card?.scaleMax || 4, criteria: card?.criteria || [] }, status: s.status, mine: own ? fbView(own) : null };
  // Blind: anyone on the panel who has not yet submitted sees only the empty form, whatever their role
  if (mine && !own) return res.json({ ...out, hidden: true, submittedCount: undefined });
  const list = (manages(req) || own) ? all : [];
  res.json({ ...out, feedback: list.map(fbView), consolidated: consolidate(list, card?.scaleMax || 4), pendingInterviewers: (await X.InterviewerAssignment.countDocuments({ scheduleId: s._id, feedbackSubmitted: false })) });
});

router.post('/schedules/:id/feedback', async (req, res) => {
  const { s, mine } = await loadSchedule(req);
  if (!mine) throw new HttpError(403, 'Only an assigned interviewer can submit feedback');
  await I.settle(req.org);
  const fresh = await X.InterviewSchedule.findById(s._id);
  if (!['scheduled', 'feedback_pending', 'completed'].includes(fresh.status) || !fresh.start || fresh.start > new Date()) throw new HttpError(409, 'Feedback opens once the interview has started');
  if (mine.feedbackSubmitted || (await X.InterviewFeedback.exists({ scheduleId: s._id, interviewerId: req.user._id }))) throw new HttpError(409, 'You have already submitted feedback for this interview');
  const card = await X.InterviewScorecard.findOne({ roundId: s.roundId }).lean();
  const b = req.body || {}, e = {};
  const ratings = [];
  for (const c of card.criteria) {
    const v = +b.ratings?.[c.key];
    if (!Number.isInteger(v) || v < 1 || v > card.scaleMax) e[`rating_${c.key}`] = `Rate 1 to ${card.scaleMax}`; else ratings.push({ key: c.key, label: c.label, rating: v });
  }
  if (!X.RECOMMENDATIONS.includes(b.recommendation)) e.recommendation = 'Choose Strong Hire, Hire, Hold or Reject';
  if (Object.keys(e).length) throw bad(e);
  const f = await X.InterviewFeedback.create({ scheduleId: s._id, applicationId: s.applicationId, interviewerId: req.user._id, interviewerName: req.user.name, ratings, scaleMax: card.scaleMax,
    average: +(ratings.reduce((n, r) => n + r.rating, 0) / ratings.length).toFixed(2), strengths: clip(b.strengths, 3000), weaknesses: clip(b.weaknesses, 3000), comments: clip(b.comments, 5000), recommendation: b.recommendation });
  await X.InterviewerAssignment.updateOne({ _id: mine._id }, { feedbackSubmitted: true });
  const sched = await X.InterviewSchedule.findById(s._id);
  I.log(sched, req.user.name, 'feedback_submitted', 'Scorecard submitted');
  if (!(await X.InterviewerAssignment.exists({ scheduleId: s._id, feedbackSubmitted: false }))) await finish(req, sched, 'System');
  else await sched.save();
  res.status(201).json(fbView(f));
});

// ---------- selection decision and the activity trail ----------
router.post('/applications/:id/decision', can('interviewManage'), async (req, res) => {
  const app = await R.loadApplication(req, req.params.id);
  const decision = req.body.decision, note = clip(req.body.note, 1000);
  if (!['select', 'hold', 'reject'].includes(decision)) throw bad({ decision: 'Choose Select, Hold or Reject' });
  if (decision === 'reject' && !note) throw bad({ note: 'Give a reason for the rejection' });
  if (!(await X.InterviewSchedule.exists({ applicationId: app._id, status: 'completed' }))) throw new HttpError(409, 'Record a decision after at least one interview is completed');
  if (decision === 'select' && (await X.OfferRecord.exists({ applicationId: app._id, status: { $in: X.OFFER_LIVE } }))) throw new HttpError(409, 'An offer is already in progress for this application');
  app.selection = { decision, note, by: req.user._id, byName: req.user.name, at: new Date() };
  await app.save();
  const target = { select: 'Offered', reject: 'Rejected' }[decision];
  if (target) await R.moveStage(req.org, app, target, { by: req.user._id, byName: req.user.name, note: `Selection decision: ${decision}${note ? ` - ${note}` : ''}` });
  if (decision === 'reject' && req.body.notifyCandidate !== false) {
    const [p, j] = await Promise.all([M.CandidateProfile.findById(app.candidateId), M.JobRequisition.findById(app.requisitionId).select('title').lean()]);
    await R.emailCandidate(req, app, p, 'rejected', `Update on your application: ${j.title}`, [`Thank you for your interest in ${j.title}. After careful consideration we will not be moving forward with your application.`, 'We appreciate the time you invested and wish you every success.']);
  }
  await audit(req, 'Selection Decision', { detail: decision });
  res.json({ decision, stage: app.stage });
});

// Everything that happened to an application, oldest first: stage moves, interview events, decision, offer events
router.get('/applications/:id/activity', can('interviewManage'), async (req, res) => {
  const app = await R.loadApplication(req, req.params.id);
  const [stages, schedules, offers] = await Promise.all([M.ApplicationStageHistory.find({ applicationId: app._id }).lean(), X.InterviewSchedule.find({ applicationId: app._id }).lean(), X.OfferRecord.find({ applicationId: app._id }).select('_id').lean()]);
  const hist = await X.OfferHistory.find({ offerId: { $in: offers.map((o) => o._id) } }).select('-snapshot').lean();
  const items = [
    ...stages.map((h) => ({ at: h.at, kind: 'stage', by: h.byName || 'System', text: `${h.from ? `${h.from} -> ` : ''}${h.to}${h.note ? ` (${h.note})` : ''}` })),
    ...schedules.flatMap((s) => s.activity.map((a) => ({ at: a.at, kind: 'interview', by: a.by, text: `${s.roundName}: ${L(a.action)}${a.detail ? ` - ${a.detail}` : ''}` }))),
    ...hist.map((h) => ({ at: h.at, kind: 'offer', by: h.by, text: `Offer v${h.version}: ${L(h.action)}${h.detail ? ` - ${h.detail}` : ''}` })),
    ...(app.selection?.at ? [{ at: app.selection.at, kind: 'decision', by: app.selection.byName, text: `Selection decision: ${app.selection.decision}${app.selection.note ? ` - ${app.selection.note}` : ''}` }] : []),
  ].sort((a, b) => new Date(a.at) - new Date(b.at));
  res.json({ items });
});
const L = I.L;

module.exports = router;
