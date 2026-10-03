const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { Organization, Employee, Master, User, Session, AuditLog, Notification } = require('../models');
const { strong } = require('./auth');
const { HttpError, bad, auth, allow, audit, isId, esc, paging } = require('../lib');

router.use(auth);
const ADMIN = ['super_admin', 'hr_admin'];
const FIELD = { department: 'departmentId', designation: 'designationId', location: 'locationId', businessUnit: 'businessUnitId', employeeType: 'employeeTypeId' };

// ---------- masters (departments, designations, locations, business units, employee types) ----------
router.get('/masters/:kind', async (req, res) => {
  const field = FIELD[req.params.kind];
  if (!field) throw new HttpError(404, 'Unknown list');
  const [items, counts] = await Promise.all([
    Master.find({ organizationId: req.org, kind: req.params.kind }).sort({ name: 1 }).lean(),
    Employee.aggregate([{ $match: { organizationId: req.org, employmentStatus: { $ne: 'inactive' } } }, { $group: { _id: '$' + field, n: { $sum: 1 } } }]),
  ]);
  const n = new Map(counts.map((c) => [String(c._id), c.n]));
  res.json(items.map((m) => ({ id: m._id, name: m.name, active: m.active, employeeCount: n.get(String(m._id)) || 0 })));
});

const saveMaster = async (req, existing) => {
  const name = String(req.body.name || '').trim();
  if (!name || name.length > 80) throw bad({ name: 'Required (max 80 characters)' });
  try {
    const m = existing || new Master({ organizationId: req.org, kind: req.params.kind });
    m.name = name;
    if (existing && typeof req.body.active === 'boolean') m.active = req.body.active;
    await m.save();
    return { id: m._id, name: m.name, active: m.active };
  } catch (e) {
    if (e.code === 11000) throw bad({ name: 'Already exists' });
    throw e;
  }
};
router.post('/masters/:kind', allow(...ADMIN), async (req, res) => {
  if (!FIELD[req.params.kind]) throw new HttpError(404, 'Unknown list');
  res.status(201).json(await saveMaster(req));
});
router.put('/masters/:kind/:id', allow(...ADMIN), async (req, res) => {
  const m = isId(req.params.id) && (await Master.findOne({ _id: req.params.id, organizationId: req.org, kind: req.params.kind }));
  if (!m) throw new HttpError(404, 'Not found');
  res.json(await saveMaster(req, m));
});

// ---------- organization settings ----------
router.get('/org', allow(...ADMIN), async (req, res) => res.json(await Organization.findById(req.org).select('-__v').lean()));
router.put('/org', allow('super_admin'), async (req, res) => {
  const org = await Organization.findById(req.org);
  const b = req.body, errors = {}, changed = [];
  for (const k of ['name', 'country', 'currency', 'timezone']) if (b[k] !== undefined) {
    const v = String(b[k]).trim();
    if (!v) errors[k] = 'Required'; else if (v !== org[k]) { org[k] = v; changed.push(k); }
  }
  if (b.code !== undefined && b.code !== org.code) {
    if (!/^[A-Z]{2,6}$/.test(b.code)) errors.code = '2-6 capital letters';
    else if (await Employee.exists({ organizationId: org._id })) errors.code = 'Locked: employees already have IDs with this code';
    else { org.code = b.code; changed.push('code'); }
  }
  if (b.logo !== undefined && b.logo !== org.logo) {
    if (b.logo && (!/^data:image\/(png|jpe?g|webp|svg\+xml);base64,/.test(b.logo) || b.logo.length > 400_000)) errors.logo = 'Logo must be an image under ~300KB';
    else { org.logo = b.logo || undefined; changed.push('logo'); }
  }
  if (Object.keys(errors).length) throw bad(errors);
  await org.save();
  if (changed.length) await audit(req, 'Organization Settings Updated', { detail: `Fields: ${changed.join(', ')}` });
  res.json(org);
});

// ---------- users ----------
const userView = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role, status: u.status, isPrimary: u.isPrimary, lastLoginAt: u.lastLoginAt, employeeId: u.employeeId });
const ROLES = ['super_admin', 'hr_admin', 'manager', 'employee'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.get('/users', allow('super_admin'), async (req, res) => {
  const { q } = req.query;
  const filter = { organizationId: req.org };
  if (q) { const r = { $regex: esc(String(q).slice(0, 100)), $options: 'i' }; filter.$or = [{ name: r }, { email: r }]; }
  const { limit, page, skip } = paging(req.query);
  const [items, total] = await Promise.all([User.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(), User.countDocuments(filter)]);
  res.json({ items: items.map((u) => ({ ...userView(u), id: u._id })), total, page, pages: Math.max(Math.ceil(total / limit), 1) });
});

router.post('/users', allow('super_admin'), async (req, res) => {
  const { name, role, password } = req.body, errors = {};
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!String(name || '').trim()) errors.name = 'Required';
  if (!EMAIL.test(email)) errors.email = 'Invalid email';
  if (!ROLES.includes(role)) errors.role = 'Invalid role';
  if (role === 'super_admin') errors.role = 'There is only one primary Super Admin';
  if (!strong(password)) errors.password = 'At least 8 characters with a letter and a number';
  if (req.body.employeeId && !(isId(req.body.employeeId) && (await Employee.exists({ _id: req.body.employeeId, organizationId: req.org })))) errors.employeeId = 'Invalid employee';
  if (Object.keys(errors).length) throw bad(errors);
  if (await User.exists({ email })) throw bad({ email: 'Already in use' });
  const u = await User.create({ organizationId: req.org, name: name.trim(), email, role, employeeId: req.body.employeeId || undefined, passwordHash: await bcrypt.hash(password, 10) });
  await audit(req, 'User Created', { detail: `Role: ${role}` });
  res.status(201).json(userView(u));
});

const target = async (req) => {
  const u = isId(req.params.id) && (await User.findOne({ _id: req.params.id, organizationId: req.org }));
  if (!u) throw new HttpError(404, 'User not found');
  return u;
};

router.put('/users/:id', allow('super_admin'), async (req, res) => {
  const u = await target(req);
  const errors = {}, changed = [];
  if (req.body.name !== undefined) { const n = String(req.body.name).trim(); if (!n) errors.name = 'Required'; else if (n !== u.name) { u.name = n; changed.push('name'); } }
  if (req.body.email !== undefined) {
    const e = String(req.body.email).trim().toLowerCase();
    if (!EMAIL.test(e)) errors.email = 'Invalid email';
    else if (e !== u.email) { if (await User.exists({ email: e })) errors.email = 'Already in use'; else { u.email = e; changed.push('email'); } }
  }
  if (Object.keys(errors).length) throw bad(errors);
  await u.save();
  if (changed.length) await audit(req, 'User Updated', { detail: `Fields: ${changed.join(', ')}` });
  res.json(userView(u));
});

router.post('/users/:id/role', allow('super_admin'), async (req, res) => {
  const u = await target(req);
  if (!ROLES.includes(req.body.role)) throw bad({ role: 'Invalid role' });
  if (u.isPrimary) throw new HttpError(409, 'The primary Super Admin role cannot be changed');
  if (req.body.role === 'super_admin') throw new HttpError(409, 'There is only one primary Super Admin');
  const from = u.role;
  u.role = req.body.role;
  await u.save();
  await audit(req, 'Role Changed', { detail: `${from} -> ${u.role}` });
  res.json(userView(u));
});

router.post('/users/:id/status', allow('super_admin'), async (req, res) => {
  const u = await target(req);
  if (!['active', 'inactive'].includes(req.body.status)) throw bad({ status: 'Invalid' });
  if (req.body.status === 'inactive' && (u.isPrimary || String(u._id) === String(req.user._id))) throw new HttpError(409, 'This account cannot be deactivated');
  u.status = req.body.status;
  await u.save();
  if (u.status === 'inactive') await Session.deleteMany({ userId: u._id });
  await audit(req, 'User Updated', { detail: `Status: ${u.status}` });
  res.json(userView(u));
});

// ---------- audit logs ----------
router.get('/audit', allow(...ADMIN), async (req, res) => {
  const { q, action } = req.query;
  const filter = { organizationId: req.org };
  if (action) filter.action = String(action);
  if (q) { const r = { $regex: esc(String(q).slice(0, 100)), $options: 'i' }; filter.$or = [{ userName: r }, { employeeName: r }, { employeeCode: r }]; }
  const { limit, page, skip } = paging(req.query);
  const [items, total, actions] = await Promise.all([
    AuditLog.find(filter).sort({ at: -1 }).skip(skip).limit(limit).lean(), AuditLog.countDocuments(filter), AuditLog.distinct('action', { organizationId: req.org }),
  ]);
  res.json({ items: items.map((a) => ({ id: a._id, user: a.userName, employee: a.employeeCode ? `${a.employeeCode} - ${a.employeeName}` : null, action: a.action, detail: a.detail, at: a.at })), total, page, pages: Math.max(Math.ceil(total / limit), 1), actions: actions.sort() });
});

// ---------- notifications ----------
const mine = (req) => ({ organizationId: req.org, $or: [{ userId: req.user._id }, ...(ADMIN.includes(req.role) ? [{ audience: 'admins' }] : [])] });
router.get('/notifications', async (req, res) => {
  res.json(await Notification.find(mine(req)).sort({ at: -1 }).limit(50).lean());
});
router.post('/notifications/read-all', async (req, res) => {
  await Notification.updateMany({ ...mine(req), read: false }, { read: true });
  res.json({ ok: true });
});

// ---------- dashboards (real data only) ----------
router.get('/dashboard', async (req, res) => {
  const notifications = await Notification.find(mine(req)).sort({ at: -1 }).limit(5).lean();
  if (req.role === 'employee') {
    const e = req.user.employeeId && (await Employee.findById(req.user.employeeId).lean());
    return res.json({ kind: 'employee', name: e ? `${e.firstName} ${e.lastName}` : req.user.name, employeeId: e?.employeeId, notifications });
  }
  const scope = req.role === 'manager' ? { $or: [{ reportingManagerId: req.user.employeeId }, { _id: req.user.employeeId }] } : {};
  const base = { organizationId: req.org, ...scope };
  const [total, byStatus, byDept, recent, names, activity] = await Promise.all([
    Employee.countDocuments(base),
    Employee.aggregate([{ $match: base }, { $group: { _id: '$employmentStatus', n: { $sum: 1 } } }]),
    Employee.aggregate([{ $match: base }, { $group: { _id: '$departmentId', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Employee.find(base).sort({ createdAt: -1 }).limit(5).select('employeeId firstName lastName dateOfJoining departmentId profilePicture').lean(),
    Master.find({ organizationId: req.org }).select('name').lean(),
    ADMIN.includes(req.role) ? AuditLog.find({ organizationId: req.org }).sort({ at: -1 }).limit(8).lean() : [],
  ]);
  const nm = new Map(names.map((m) => [String(m._id), m.name]));
  res.json({
    kind: 'admin', total,
    byStatus: Object.fromEntries(byStatus.map((s) => [s._id, s.n])),
    byDepartment: byDept.map((d) => ({ name: nm.get(String(d._id)) || 'Unassigned', count: d.n })),
    recentEmployees: recent.map((e) => ({ id: e._id, employeeId: e.employeeId, name: `${e.firstName} ${e.lastName}`, department: nm.get(String(e.departmentId)), dateOfJoining: e.dateOfJoining, profilePicture: e.profilePicture })),
    recentActivity: activity.map((a) => ({ id: a._id, user: a.userName, action: a.action, employee: a.employeeCode, at: a.at })),
    notifications,
  });
});

module.exports = router;
