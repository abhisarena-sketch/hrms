// Separation settings: reasons, and custom workflows (own approval levels + what happens on approval / rejection, tagged to types or reasons).
// The default approval flow is the org-wide 'separation' ApprovalWorkflow, edited through /approval-workflows.
const router = require('express').Router();
const { Employee, Separation, CLEARANCE, FORMER } = require('../models');
const { SeparationReason, SeparationWorkflow, NOTIFY, SEP_TYPES_ALL } = require('../configModels');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, can, audit, isId } = require('../lib');

router.use(auth, (req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));
const str = (v, n = 100) => String(v ?? '').trim().slice(0, n);
const APPROVERS = ['reporting_manager', 'hr_manager', 'department_head', 'business_unit_head', 'role', 'employee'];
const dup = (e, fields) => (e.code === 11000 ? bad(fields) : e);

// ---------- reasons ----------
const DEFAULT_REASONS = [
  ['Better opportunity', ['resignation']], ['Higher studies', ['resignation']], ['Personal or family reasons', ['resignation']], ['Relocation', ['resignation']], ['Health reasons', ['resignation', 'retirement']],
  ['Superannuation', ['retirement']], ['Voluntary retirement', ['retirement']],
  ['Poor performance', ['termination']], ['Misconduct', ['termination']], ['Absconding', ['termination']], ['Redundancy', ['termination']], ['End of contract', ['termination']], ['Other', []],
];
const reasonView = (r) => ({ id: r._id, name: r.name, appliesTo: r.appliesTo, active: r.active });

// Everyone may read the active list (the resignation form needs it); HR/Admin can ask for all. An organization starts with a standard set.
router.get('/separation-reasons', async (req, res) => {
  if (!(await SeparationReason.exists({ organizationId: req.org }))) await SeparationReason.insertMany(DEFAULT_REASONS.map(([name, appliesTo], order) => ({ organizationId: req.org, name, appliesTo, order })), { ordered: false }).catch((e) => { if (e.code !== 11000 && !e.writeErrors) throw e; });
  const all = req.query.all === '1' && ['super_admin', 'hr_admin'].includes(req.role);
  const items = await SeparationReason.find({ organizationId: req.org, ...(all ? {} : { active: true }) }).sort({ order: 1, name: 1 }).lean();
  const used = all ? await Separation.aggregate([{ $match: { organizationId: req.org, reasonId: { $exists: true } } }, { $group: { _id: '$reasonId', n: { $sum: 1 } } }]) : [];
  const n = new Map(used.map((u) => [String(u._id), u.n]));
  res.json(items.map((r) => ({ ...reasonView(r), used: n.get(String(r._id)) || 0 })));
});
const saveReason = async (req, r) => {
  const b = req.body, errors = {};
  const name = str(b.name, 80);
  if (!name) errors.name = 'Required (max 80 characters)';
  const appliesTo = Array.isArray(b.appliesTo) ? [...new Set(b.appliesTo)] : [];
  if (!appliesTo.every((t) => SEP_TYPES_ALL.includes(t))) errors.appliesTo = 'Choose from resignation, retirement and termination';
  if (Object.keys(errors).length) throw bad(errors);
  const doc = r || new SeparationReason({ organizationId: req.org });
  doc.set({ name, appliesTo });
  if (typeof b.active === 'boolean') doc.active = b.active;
  try { await doc.save(); } catch (e) { throw dup(e, { name: 'A reason with this name already exists' }); }
  await audit(req, r ? 'Separation Reason Updated' : 'Separation Reason Created', { detail: `Reason: ${name}` });
  return reasonView(doc);
};
router.post('/separation-reasons', can('separationConfig'), async (req, res) => res.status(201).json(await saveReason(req)));
router.put('/separation-reasons/:id', can('separationConfig'), async (req, res) => {
  const r = isId(req.params.id) && (await SeparationReason.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!r) throw new HttpError(404, 'Not found');
  res.json(await saveReason(req, r));
});
router.delete('/separation-reasons/:id', can('separationConfig'), async (req, res) => {
  const r = isId(req.params.id) && (await SeparationReason.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!r) throw new HttpError(404, 'Not found');
  if (await Separation.exists({ organizationId: req.org, reasonId: r._id })) throw new HttpError(409, 'This reason has been used. Deactivate it instead');
  await r.deleteOne();
  await audit(req, 'Separation Reason Deleted', { detail: `Reason: ${r.name}` });
  res.json({ ok: true });
});

// ---------- custom workflows ----------
const wfView = (w, reasons, people) => ({
  id: w._id, name: w.name, active: w.active, types: w.types, reasonIds: w.reasonIds, reasons: w.reasonIds.map((i) => reasons.get(String(i))).filter(Boolean),
  requireApproval: w.requireApproval,
  levels: [...w.levels].sort((a, b) => a.sequence - b.sequence).map((l) => ({ sequence: l.sequence, approverType: l.approverType, role: l.role, approverId: l.approverId, approver: people?.get(String(l.approverId)), active: l.active })),
  onApproved: { notify: w.onApproved?.notify || [], message: w.onApproved?.message || '', clearance: w.onApproved?.clearance || [] },
  onRejected: { notify: w.onRejected?.notify || [], message: w.onRejected?.message || '' },
});
const lookups = async (org, ws) => {
  const ids = ws.flatMap((w) => w.levels.map((l) => l.approverId)).filter(Boolean);
  const [reasons, ps] = await Promise.all([SeparationReason.find({ organizationId: org }).select('name').lean(), Employee.find({ organizationId: org, _id: { $in: ids } }).select('employeeId firstName lastName').lean()]);
  return [new Map(reasons.map((r) => [String(r._id), r.name])), new Map(ps.map((p) => [String(p._id), `${p.employeeId} - ${p.firstName} ${p.lastName}`]))];
};
router.get('/separation-workflows', can('separationConfig'), async (req, res) => {
  const items = await SeparationWorkflow.find({ organizationId: req.org }).sort({ name: 1 }).lean();
  const [reasons, people] = await lookups(req.org, items);
  res.json(items.map((w) => wfView(w, reasons, people)));
});

const outcomeOf = (b, errors, key, withClearance) => {
  const o = b?.[key] || {}, notify = Array.isArray(o.notify) ? [...new Set(o.notify)] : [];
  if (!notify.every((n) => NOTIFY.includes(n))) errors[key] = 'Unknown notification target';
  const d = { notify, message: str(o.message, 500) };
  if (withClearance) {
    d.clearance = Array.isArray(o.clearance) ? [...new Set(o.clearance)] : [];
    if (!d.clearance.every((c) => CLEARANCE.includes(c))) errors[key] = 'Unknown clearance department';
  }
  return d;
};
const saveWorkflow = async (req, existing) => {
  const b = req.body, errors = {};
  const name = str(b.name, 80);
  if (!name) errors.name = 'Required (max 80 characters)';
  const types = Array.isArray(b.types) ? [...new Set(b.types)] : [];
  if (!types.every((t) => SEP_TYPES_ALL.includes(t))) errors.types = 'Choose from resignation, retirement and termination';
  const reasonIds = Array.isArray(b.reasonIds) ? [...new Set(b.reasonIds.map(String))] : [];
  if (!reasonIds.every(isId) || (await SeparationReason.countDocuments({ organizationId: req.org, _id: { $in: reasonIds } })) !== reasonIds.length) errors.reasonIds = 'Choose valid reasons';
  if (!types.length && !reasonIds.length) errors.types = 'Tag the workflow to at least one separation type or reason';
  const requireApproval = b.requireApproval !== false;
  const levels = [];
  if (requireApproval) {
    const raw = Array.isArray(b.levels) ? b.levels : [];
    if (!raw.length || raw.length > 10) errors.levels = 'Add between 1 and 10 approval levels';
    else for (const l of raw) {
      const seq = Number(l?.sequence);
      if (!Number.isInteger(seq) || seq < 1 || seq > 99 || !APPROVERS.includes(l.approverType)) { errors.levels = 'Each level needs a sequence number and an approver'; break; }
      const lv = { sequence: seq, approverType: l.approverType, active: l.active !== false };
      if (l.approverType === 'role') { if (['hr_admin', 'super_admin'].includes(l.role)) lv.role = l.role; else { errors.levels = 'Choose a role for role-based levels'; break; } }
      if (l.approverType === 'employee') {
        if (isId(l.approverId) && (await Employee.exists({ _id: l.approverId, organizationId: req.org, employmentStatus: { $nin: FORMER } }))) lv.approverId = l.approverId;
        else { errors.levels = 'Choose a valid employee for each named approver'; break; }
      }
      levels.push(lv);
    }
    if (!errors.levels && new Set(levels.map((l) => l.sequence)).size !== levels.length) errors.levels = 'Sequence numbers must be unique';
    if (!errors.levels && !levels.some((l) => l.active)) errors.levels = 'At least one level must be active';
  }
  const onApproved = outcomeOf(b, errors, 'onApproved', true), onRejected = outcomeOf(b, errors, 'onRejected', false);
  if (Object.keys(errors).length) throw bad(errors);
  const w = existing || new SeparationWorkflow({ organizationId: req.org });
  w.set({ name, types, reasonIds, requireApproval, levels: levels.sort((x, y) => x.sequence - y.sequence), onApproved, onRejected });
  if (typeof b.active === 'boolean') w.active = b.active;
  try { await w.save(); } catch (e) { throw dup(e, { name: 'A workflow with this name already exists' }); }
  await audit(req, existing ? 'Separation Workflow Updated' : 'Separation Workflow Created', { detail: `Workflow: ${name}; Levels: ${levels.length}` });
  const [reasons, people] = await lookups(req.org, [w]);
  return wfView(w, reasons, people);
};
router.post('/separation-workflows', can('separationConfig'), async (req, res) => res.status(201).json(await saveWorkflow(req)));
router.put('/separation-workflows/:id', can('separationConfig'), async (req, res) => {
  const w = isId(req.params.id) && (await SeparationWorkflow.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!w) throw new HttpError(404, 'Not found');
  res.json(await saveWorkflow(req, w));
});
router.delete('/separation-workflows/:id', can('separationConfig'), async (req, res) => {
  const w = isId(req.params.id) && (await SeparationWorkflow.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!w) throw new HttpError(404, 'Not found');
  if (await Separation.exists({ organizationId: req.org, customWorkflow: w._id })) throw new HttpError(409, 'Separations have used this workflow. Deactivate it instead');
  await w.deleteOne();
  await audit(req, 'Separation Workflow Deleted', { detail: `Workflow: ${w.name}` });
  res.json({ ok: true });
});

module.exports = router;
