const mongoose = require('mongoose');
const { Session, User, AuditLog } = require('./models');
const { hash } = require('./crypto');

class HttpError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}
const bad = (fields) => new HttpError(400, 'Validation failed', fields);

const COOKIE = 'sid';
const SESSION_MS = 8 * 60 * 60 * 1000;
const cookieOpts = () => ({ httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: SESSION_MS, path: '/' });

const readCookie = (req, name) => {
  const m = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
};

// Loads the session + user; effective role is "employee" while a Super Admin is in Employee Mode.
// The real role never changes; only what the server lets them do does.
const auth = async (req, _res, next) => {
  const sid = readCookie(req, COOKIE);
  const session = sid && (await Session.findOne({ tokenHash: hash(sid) }));
  const user = session && (await User.findById(session.userId));
  if (!user || user.status !== 'active') {
    if (session) await session.deleteOne();
    throw new HttpError(401, 'Please sign in');
  }
  req.user = user; req.session = session; req.org = user.organizationId;
  req.realRole = user.role;
  req.role = user.role === 'super_admin' && session.mode === 'employee' ? 'employee' : user.role;
  next();
};

const allow = (...roles) => (req, _res, next) => {
  if (!roles.includes(req.role)) throw new HttpError(403, 'You do not have permission to do this');
  next();
};

// Permission -> roles. Super Admin holds all; HR Admin holds the HR configuration areas; Manager/Employee none.
const HR = ['super_admin', 'hr_admin'];
const PERMISSIONS = Object.fromEntries(['orgStructure', 'departments', 'designations', 'jobLevels', 'businessUnits', 'locations', 'employeeTypes',
  'holidayCalendar', 'attendanceConfig', 'leaveConfig', 'approvalWorkflows'].map((p) => [p, HR]));
for (const p of ['shiftManagement', 'attendanceManage', 'attendanceLock']) PERMISSIONS[p] = HR; // Phase 5: shifts, manual attendance operations, attendance lock
for (const p of ['leavePolicy', 'leaveManage']) PERMISSIONS[p] = HR; // Phase 6: policies; balances, accrual, carry forward, adjustments, encashment
PERMISSIONS.attendanceIntegration = HR; // Phase 7: integrations, employee mapping, unmapped records, sync logs, manual import
PERMISSIONS.employeeExport = HR;
PERMISSIONS.sensitiveExport = ['super_admin']; // Aadhaar/PAN in exports: a separate, narrower permission
const can = (perm) => (req, _res, next) => {
  if (!PERMISSIONS[perm].includes(req.role)) throw new HttpError(403, 'You do not have permission to do this');
  next();
};
const permissionsFor = (role) => Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].includes(role));

// Audit entries never take free-form values from callers: detail is short, built from field names.
const audit = (req, action, { employee, detail, user } = {}) => AuditLog.create({
  organizationId: req.org || user?.organizationId,
  userId: (user || req.user)?._id, userName: (user || req.user)?.name,
  employeeId: employee?._id, employeeCode: employee?.employeeId,
  employeeName: employee ? `${employee.firstName} ${employee.lastName}` : undefined,
  action, detail,
});

const isId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const paging = (q, max = 100) => {
  const limit = Math.min(Math.max(parseInt(q.limit) || 10, 1), max);
  const page = Math.max(parseInt(q.page) || 1, 1);
  return { limit, page, skip: (page - 1) * limit };
};

module.exports = { HttpError, bad, COOKIE, SESSION_MS, cookieOpts, readCookie, auth, allow, can, permissionsFor, PERMISSIONS, audit, isId, esc, paging };
