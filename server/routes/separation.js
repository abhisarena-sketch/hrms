// Separation (exit) workflow. An employee resigns (approved through the 'separation' approval workflow); HR can also record a
// retirement or termination, which skips approval. Approval moves the employee to notice period. HR then clears each
// department and completes the exit on/after the last working day, which ends employment and removes the login.
const express = require('express');
const router = express.Router();
const { Employee, Separation, SEP_TYPES, CLEARANCE, FORMER, Notification } = require('../models');
const { SeparationReason, SeparationWorkflow } = require('../configModels');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, audit, onLeaving, isId, paging } = require('../lib');
const A = require('../attendance');
const AP = require('../approval');
const { HR, current, canDecide, notify } = AP;

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)), express.json({ limit: '1mb' }));

const TYPE_LABEL = { resignation: 'Resignation', retirement: 'Retirement', termination: 'Termination' };
const CLEAR_LABEL = { it: 'IT assets & access', finance: 'Finance & dues', admin: 'Admin & facilities', hr: 'HR & documents' };
const END_STATUS = { resignation: 'resigned', retirement: 'inactive', termination: 'terminated' };
const OPEN = ['pending', 'approved'];
const NOTICE_DAYS = 30;

const addDays = (ymd, n) => { const d = A.dayDate(ymd); d.setUTCDate(d.getUTCDate() + n); return A.ymdOf(d); };
const nameOf = (e) => `${e.firstName} ${e.lastName}`;
const nameMap = async (org, rs) => new Map((await Employee.find({ organizationId: org, _id: { $in: rs.flatMap((r) => r.levels.map((l) => l.approver)).filter(Boolean) } }).select('firstName lastName').lean()).map((e) => [String(e._id), nameOf(e)]));

const view = (req, r, emp, names) => ({
  id: r._id, type: r.type, typeLabel: TYPE_LABEL[r.type], status: r.status, reason: r.reason, reasonId: r.reasonId,
  onBehalf: !!r.onBehalf, raisedBy: r.onBehalf ? r.raisedByName : undefined, workflowName: r.customWorkflowName,
  requestedLwd: A.ymdOf(r.requestedLwd), lastWorkingDay: A.ymdOf(r.lastWorkingDay),
  employee: { id: emp._id, code: emp.employeeId, name: nameOf(emp) },
  levels: r.levels.map((l) => ({ sequence: l.sequence, approverType: l.approverType, role: l.role, approver: names.get(String(l.approver)), status: l.status, actedBy: l.actedByName, actedAt: l.actedAt, comment: l.comment })),
  awaiting: r.status === 'pending' ? (names.get(String(current(r)?.approver)) || (current(r)?.role === 'hr_admin' ? 'HR Admin' : 'Approver')) : undefined,
  clearance: r.clearance.map((c) => ({ key: c.key, label: CLEAR_LABEL[c.key], cleared: c.cleared, by: c.byName, at: c.at, remarks: c.remarks })),
  canDecide: canDecide(req, r),
  canManage: HR.includes(req.role) && r.status === 'approved' && String(r.employee) !== String(req.user.employeeId),
  canWithdraw: OPEN.includes(r.status) && (HR.includes(req.role) || (r.type === 'resignation' && String(r.employee) === String(req.user.employeeId))),
  completedAt: r.completedAt, createdAt: r.createdAt,
});
const respond = async (req, res, r, emp, code = 200) => res.status(code).json(view(req, r, emp, await nameMap(req.org, [r])));

// Own always; a Manager their reports' and any they are named on; HR/Admin everything.
const listFilter = async (req) => {
  const me = req.user.employeeId, scope = req.query.scope;
  if (scope === 'mine' || req.role === 'employee' || !(HR.includes(req.role) || req.role === 'manager')) return { employee: me };
  if (HR.includes(req.role)) return {};
  if (scope === 'pending') return { 'levels.approver': me };
  const team = await Employee.find({ organizationId: req.org, reportingManagerId: me }).select('_id').lean();
  return { $or: [{ employee: { $in: team.map((t) => t._id) } }, { 'levels.approver': me }] };
};

router.get('/separations', async (req, res) => {
  const filter = { organizationId: req.org, ...(await listFilter(req)) };
  if (['pending', 'approved', 'rejected', 'withdrawn', 'completed'].includes(req.query.status)) filter.status = req.query.status;
  const { limit, page, skip } = paging(req.query);
  const [items, total] = await Promise.all([Separation.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Separation.countDocuments(filter)]);
  const emps = new Map((await Employee.find({ _id: { $in: items.map((i) => i.employee) } }).select('employeeId firstName lastName').lean()).map((e) => [String(e._id), e]));
  const names = await nameMap(req.org, items);
  res.json({ items: items.map((r) => view(req, r, emps.get(String(r.employee)), names)), total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

const load = async (req) => {
  const r = isId(req.params.id) && (await Separation.findOne({ _id: req.params.id, organizationId: req.org }));
  const emp = r && (await Employee.findById(r.employee));
  const mine = r && String(r.employee) === String(req.user.employeeId);
  const named = r && r.levels.some((l) => l.approver && String(l.approver) === String(req.user.employeeId));
  const boss = r && req.role === 'manager' && String(emp.reportingManagerId) === String(req.user.employeeId);
  if (!r || !(HR.includes(req.role) || mine || named || boss)) throw new HttpError(404, 'Separation not found');
  return { r, emp };
};
router.get('/separations/:id', async (req, res) => { const { r, emp } = await load(req); await respond(req, res, r, emp); });

// What a custom workflow does once the separation is approved or rejected: notify the people it names, with its own message.
// {employee}, {type} and {lastWorkingDay} in the message are filled in.
const fill = (t, r, emp) => t.replace(/\{(employee|type|lastWorkingDay)\}/g, (_, k) => ({ employee: nameOf(emp), type: TYPE_LABEL[r.type].toLowerCase(), lastWorkingDay: A.ymdOf(r.lastWorkingDay) })[k]);
const tellsEmployee = (r, verdict) => !!r.outcomes?.[verdict]?.notify?.includes('employee'); // the workflow words that message itself
const applyOutcome = async (req, r, emp, verdict) => {
  const o = r.outcomes?.[verdict];
  if (!o) return;
  const title = `Separation ${verdict}`, text = fill(o.message || `The ${TYPE_LABEL[r.type].toLowerCase()} of {employee} was ${verdict}.`, r, emp);
  for (const t of o.notify || []) {
    if (t === 'employee') await notify(req.org, emp._id, title, text);
    else if (t === 'reporting_manager') await notify(req.org, emp.reportingManagerId, title, text);
    else if (t === 'hr_manager') await notify(req.org, emp.hrManagerId, title, text);
    else if (t === 'hr_admins') await Notification.create({ organizationId: req.org, audience: 'admins', title, message: text });
  }
};
// The custom workflow that applies: one tagged to this reason, else one tagged to this type.
const pickWorkflow = async (org, type, reasonId) => {
  const ws = await SeparationWorkflow.find({ organizationId: org, active: true }).sort({ name: 1 }).lean();
  return ws.find((w) => reasonId && w.reasonIds.some((i) => String(i) === String(reasonId)) && (!w.types.length || w.types.includes(type))) || ws.find((w) => !w.reasonIds.length && w.types.includes(type));
};

// Approval (or HR-raised): the person is now serving notice and the clearance checklist opens.
const startNotice = async (req, r, emp) => {
  r.status = 'approved';
  r.prevStatus = emp.employmentStatus;
  const only = r.outcomes?.approved?.clearance;
  r.clearance = (only?.length ? only : CLEARANCE).map((key) => ({ key }));
  await r.save();
  emp.employmentStatus = 'notice_period';
  await emp.save();
  await audit(req, 'Separation Approved', { employee: emp, detail: `Type: ${r.type}; Last working day: ${A.ymdOf(r.lastWorkingDay)}` });
  await applyOutcome(req, r, emp, 'approved');
};

router.post('/separations', async (req, res) => {
  const b = req.body, errors = {}, ctx = await A.loadCtx(req.org);
  const hr = HR.includes(req.role);
  const target = hr && b.employeeId ? b.employeeId : req.user.employeeId;
  if (!target) throw new HttpError(403, 'No employee profile is linked to your account');
  const emp = isId(String(target)) && (await Employee.findOne({ _id: target, organizationId: req.org }));
  if (!emp) throw bad({ employeeId: 'Choose an employee' });
  if (FORMER.includes(emp.employmentStatus)) throw new HttpError(409, 'This employee has already left');
  const own = String(emp._id) === String(req.user.employeeId);
  const type = own ? 'resignation' : b.type; // employees can only resign; HR records the rest
  if (!SEP_TYPES.includes(type)) errors.type = 'Choose a separation type';
  let reasonDoc;
  if (b.reasonId) {
    reasonDoc = isId(String(b.reasonId)) && (await SeparationReason.findOne({ _id: b.reasonId, organizationId: req.org, active: true }));
    if (!reasonDoc || (reasonDoc.appliesTo.length && !reasonDoc.appliesTo.includes(type))) errors.reasonId = 'Choose a reason that applies to this separation';
  }
  const note = String(b.reason || '').trim();
  const reason = (reasonDoc ? (note ? `${reasonDoc.name}: ${note}` : reasonDoc.name) : note).slice(0, 500); // the reason chosen, plus any detail
  if (!reason) errors.reason = 'A reason is required';
  let custom = null;
  if (hr && b.workflowId) { custom = isId(String(b.workflowId)) && (await SeparationWorkflow.findOne({ _id: b.workflowId, organizationId: req.org, active: true }).lean()); if (!custom) errors.workflowId = 'Choose an active workflow'; }
  const lwd = b.lastWorkingDay || addDays(ctx.today, NOTICE_DAYS);
  if (!A.isYmd(lwd) || lwd < ctx.today) errors.lastWorkingDay = 'Choose a date that is not in the past';
  if (Object.keys(errors).length) throw bad(errors);
  if (await Separation.exists({ organizationId: req.org, employee: emp._id, status: { $in: OPEN } })) throw new HttpError(409, 'A separation is already open for this employee');

  custom = custom || (await pickWorkflow(req.org, type, reasonDoc?._id));
  // A custom workflow decides whether approval is needed. Without one: HR-raised is recorded straight away (HR may still send it for approval), an employee's own resignation is approved.
  const direct = custom ? !custom.requireApproval : !own && hr && b.sendForApproval !== true;
  const { workflow, levels } = direct ? { levels: [] } : await AP.buildLevels(req.org, emp, 'separation', undefined, custom ? { levels: custom.levels } : undefined);
  const r = await Separation.create({
    organizationId: req.org, employee: emp._id, type, reason, reasonId: reasonDoc?._id, requestedLwd: A.dayDate(lwd), lastWorkingDay: A.dayDate(lwd), workflow, levels,
    onBehalf: !own && hr, raisedByName: !own && hr ? req.user.name : undefined,
    customWorkflow: custom?._id, customWorkflowName: custom?.name, outcomes: custom ? { approved: custom.onApproved, rejected: custom.onRejected } : undefined,
  });
  await audit(req, 'Separation Requested', { employee: emp, detail: `Type: ${type}; Last working day: ${lwd}${!own && hr ? '; On behalf' : ''}` });
  if (direct) {
    await startNotice(req, r, emp);
    if (!tellsEmployee(r, 'approved')) await notify(req.org, emp._id, 'Separation recorded', `Your ${TYPE_LABEL[type].toLowerCase()} has been recorded. Last working day: ${lwd}.`);
  } else await AP.notifyLevel(req.org, current(r), `${TYPE_LABEL[type]} request`, `${nameOf(emp)}'s ${TYPE_LABEL[type].toLowerCase()} ${own ? 'was submitted' : 'was recorded on their behalf'} (last working day ${lwd}).`);
  await respond(req, res, r, emp, 201);
});

const decide = (verdict) => async (req, res) => {
  const { r, emp } = await load(req);
  if (!canDecide(req, r)) throw new HttpError(r.status !== 'pending' ? 409 : 403, r.status !== 'pending' ? `This separation is already ${r.status}` : 'You cannot decide this request');
  const now = new Date(), comment = String(req.body.comment || '').trim().slice(0, 300) || undefined;
  if (verdict === 'rejected' && !comment) throw bad({ comment: 'Give a reason for rejecting' });
  if (verdict === 'approved' && req.body.lastWorkingDay) { // an approver may agree a different last day
    if (!A.isYmd(req.body.lastWorkingDay) || req.body.lastWorkingDay < (await A.loadCtx(req.org)).today) throw bad({ lastWorkingDay: 'Choose a date that is not in the past' });
    r.lastWorkingDay = A.dayDate(req.body.lastWorkingDay);
  }
  const targets = HR.includes(req.role) ? r.levels.filter((l) => l.status === 'pending') : [current(r)];
  for (const l of targets) Object.assign(l, { status: verdict, actedBy: req.user._id, actedByName: req.user.name, actedAt: now, comment });
  const next = current(r);
  if (verdict === 'rejected') r.status = 'rejected';
  if (verdict === 'approved' && !next) await startNotice(req, r, emp); else await r.save();
  if (r.status === 'rejected') await audit(req, 'Separation Rejected', { employee: emp, detail: `Type: ${r.type}` });
  if (r.status === 'rejected') await applyOutcome(req, r, emp, 'rejected'); // approval fires its own inside startNotice
  if (r.status !== 'pending') { if (!tellsEmployee(r, r.status)) await notify(req.org, emp._id, `Separation ${r.status}`, `Your ${r.type} was ${r.status}${r.status === 'approved' ? `. Last working day: ${A.ymdOf(r.lastWorkingDay)}` : ''}.`); }
  else {
    await audit(req, 'Separation Approved', { employee: emp, detail: `Level ${targets[0].sequence} of ${r.levels.length}` });
    await notify(req.org, next.approver, 'Resignation request', `${nameOf(emp)}'s resignation awaits your approval.`);
  }
  await respond(req, res, r, emp);
};
router.post('/separations/:id/approve', decide('approved'));
router.post('/separations/:id/reject', decide('rejected'));

router.post('/separations/:id/withdraw', async (req, res) => {
  const { r, emp } = await load(req);
  if (!view(req, r, emp, new Map()).canWithdraw) throw new HttpError(r.status === 'completed' ? 409 : 403, r.status === 'completed' ? 'The exit is already complete' : 'You cannot withdraw this separation');
  if (r.status === 'approved') { emp.employmentStatus = r.prevStatus || 'active'; await emp.save(); }
  r.status = 'withdrawn';
  await r.save();
  await audit(req, 'Separation Withdrawn', { employee: emp, detail: `Type: ${r.type}` });
  await respond(req, res, r, emp);
});

// ---- HR: clearance and completion ----
const manage = async (req) => {
  const { r, emp } = await load(req);
  if (!HR.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this');
  if (String(emp._id) === String(req.user.employeeId)) throw new HttpError(409, 'You cannot process your own exit');
  if (r.status !== 'approved') throw new HttpError(409, 'Clearance opens once the separation is approved');
  return { r, emp };
};
router.post('/separations/:id/clearance', async (req, res) => {
  const { r, emp } = await manage(req);
  const c = r.clearance.find((x) => x.key === req.body.key);
  if (!c || typeof req.body.cleared !== 'boolean') throw bad({ key: 'Choose a clearance item' });
  Object.assign(c, { cleared: req.body.cleared, byName: req.user.name, at: new Date(), remarks: String(req.body.remarks || '').trim().slice(0, 300) || undefined });
  await r.save();
  await audit(req, c.cleared ? 'Exit Clearance Done' : 'Exit Clearance Reopened', { employee: emp, detail: `Item: ${c.key}` });
  await respond(req, res, r, emp);
});

router.post('/separations/:id/complete', async (req, res) => {
  const { r, emp } = await manage(req);
  const today = (await A.loadCtx(req.org)).today;
  if (r.clearance.some((c) => !c.cleared)) throw new HttpError(409, 'Every clearance item must be cleared first');
  if (A.ymdOf(r.lastWorkingDay) > today) throw new HttpError(409, `The last working day is ${A.ymdOf(r.lastWorkingDay)}`);
  emp.employmentStatus = END_STATUS[r.type];
  await emp.save();
  await onLeaving(emp);
  r.status = 'completed'; r.completedAt = new Date();
  await r.save();
  await audit(req, 'Separation Completed', { employee: emp, detail: `Type: ${r.type}` });
  await respond(req, res, r, emp);
});

module.exports = router;
