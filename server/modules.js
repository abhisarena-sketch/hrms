// Module entitlements: the ONE place that knows which modules exist, which API paths belong to each, and whether an organization has one.
// APIs (the middleware below), background jobs, reports, imports and the agents all ask here. Nothing is cached: every check reads the
// database, so a change made in the Master Admin Console applies to the very next request on every server instance.
// A module is open only when the organization has an explicit isEnabled: true row. Anything else is closed.
const { OrganizationModule, AuditLog, PlatformAuditLog, Session, User, MODULE_KEYS } = require('./models');
const scope = require('./tenantScope');
const { hash } = require('./crypto');

const UNAVAILABLE = 'This module is currently unavailable for your organization.';

const MODULES = {
  attendance: { name: 'Attendance', description: 'Daily attendance, shifts, regularization, device integrations, muster roll and attendance reports.',
    impact: ['Payroll keeps using attendance already recorded, but no new attendance (and so no new loss-of-pay data) can be captured.', 'The muster roll and attendance reports stop, including scheduled ones.'] },
  leave: { name: 'Leave Management', description: 'Leave types and policies, requests, approvals, balances, accrual and leave reports.',
    impact: ['Payroll keeps using approved leave already recorded, but new unpaid leave cannot be recorded.', 'Automatic leave accrual pauses; it is not back-filled by itself on re-enabling.'] },
  payroll: { name: 'Payroll', description: 'Salary structures, statutory rules, payroll runs, payslips, full and final settlement and the two payroll agents.',
    impact: ['Full and final settlement for exiting employees stops.', 'The Payroll Configuration and Payroll Processing agents stop.'] },
  recruitment: { name: 'Recruitment', description: 'Requisitions, job openings, candidates, interviews, offers and the public careers site.',
    impact: ['Onboarding stays on, but no new joiners can arrive through offers.', 'The public careers site and website job feed stop; offers past validity are not expired while off.'] },
  onboarding: { name: 'Onboarding', description: 'Joiner forms, documents, policies, onboarding tasks, the new-hire hub and Mark as Joined.',
    impact: ['Candidates who accept an offer cannot be onboarded or converted to employees.'] },
};

// ---------- the route map ----------
// [path under /api, requirement]. Requirement: [] = core; each entry must be enabled; 'a|b' = either one. First match wins.
// A path matching NO rule is a 404, so a new endpoint cannot ship without being classified here (a test enforces it).
const REPORT_GROUPS = { Attendance: ['attendance'], Leave: ['leave'], Employee: [] };
const reportNeeds = (id) => (id === 'muster-roll' ? ['attendance'] : REPORT_GROUPS[require('./reports').REPORTS[id]?.group] || []);
const IMPORT_NEEDS = { attendance: ['attendance'], leaves: ['leave'], ctc: ['payroll'] };
const WORKFLOW_NEEDS = { leave: ['leave'], attendance_regularization: ['attendance'], payroll: ['payroll'], job_requisition: ['recruitment'] };
const EITHER_HIRING = ['recruitment|onboarding'];

const under = (...names) => new RegExp(`^/(${names.join('|')})(/|$)`);
const RULES = [
  [under('attendance', 'shifts', 'shift-assignments', 'weekly-off', 'shift-history', 'shift-rotations', 'shift-calendar', 'my-shift', 'regularizations', 'day-records/attendance'), ['attendance']],
  [under('leave', 'leave-types', 'day-records/leave'), ['leave']],
  [under('day-records'), ['attendance|leave']],
  [under('payroll', 'payroll-config', 'payroll-inputs', 'compensation', 'statutory'), ['payroll']],
  [/^\/conversion\/cases\/[^/]+\/assign-ctc$/, ['onboarding', 'payroll']],
  [under('conversion', 'onboarding', 'careers/me/onboarding', 'hiring-config/document-categories'), ['onboarding']],
  [/^\/careers\/(signup|login|access(\/verify|\/logout)?|me|me\/password)$/, EITHER_HIRING], // candidate sign-in is shared with the new-hire hub
  [under('recruitment', 'interviews', 'offers', 'careers', 'hiring-config/pipeline-for', 'hiring-config/website-feed'), ['recruitment']],
  [under('hiring-config'), EITHER_HIRING],
  [under('reports/muster-roll', 'reports/day-detail'), ['attendance']],
  [/^\/reports\/(?:data|export)\/([^/]+)$/, (m) => reportNeeds(m[1])],
  [/^\/import-center\/([^/]+)/, (m) => IMPORT_NEEDS[m[1]] || []],
  [under('auth', 'tenant', 'modules', 'employees', 'org', 'users', 'audit', 'notifications', 'dashboard', 'masters', 'hierarchy', 'holiday-calendars', 'approval-workflows',
    'separations', 'separation-reasons', 'separation-workflows', 'import-center', 'reports', 'agents', 'system-settings'), []],
];

// Express matches routes case-insensitively and decodes parameters, so match on the same normal form.
const normalize = (path) => path.split('/').map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/').toLowerCase().replace(/\/+$/, '');
const needsFor = (path) => {
  const p = normalize(path);
  for (const [rx, need] of RULES) { const m = rx.exec(p); if (m) return typeof need === 'function' ? need(m) : need; }
  return null;
};

// ---------- agent commands ----------
// What each bot command touches. A new command of a payroll agent is covered by its prefix; a new HRMS-agent command must be listed (a test enforces it).
const AREA_NEEDS = { attendance: ['attendance'], shifts: ['attendance'], leave: ['leave'], documents: ['onboarding'], tasks: ['onboarding'], hiring: ['recruitment|onboarding'], pipelines: ['recruitment'] };
const COMMAND_NEEDS = {
  'hrms.attendance_rule': ['attendance'], 'hrms.shift_create': ['attendance'], 'hrms.leave_type_create': ['leave'], 'hrms.leave_type_update': ['leave'],
  'hrms.doc_category': ['onboarding'], 'hrms.doc_category_create': ['onboarding'], 'hrms.onboarding_task': ['onboarding'], 'hrms.hiring_setting': ['recruitment|onboarding'], 'hrms.pipeline_rounds': ['recruitment'],
  'hrms.payroll_boundary': ['payroll'], 'hrms.workflow_set': (p) => WORKFLOW_NEEDS[p.requestType] || [], 'hrms.show': (p) => AREA_NEEDS[p.area] || [],
  'hrms.master_create': [], 'hrms.master_status': [], 'hrms.org_settings': [], 'hrms.holiday_add': [], 'hrms.holiday_calendar_create': [], 'hrms.role_assign': [], 'hrms.capabilities': [], 'hrms.unsupported': [], 'hrms.destructive': [],
};
const AGENT_NEEDS = { config: ['payroll'], payroll: ['payroll'], hrms: [] };
const commandNeeds = (id, params = {}) => {
  if (/^(config|payroll)\./.test(id)) return ['payroll'];
  const n = COMMAND_NEEDS[id];
  if (!n) throw new Error(`Agent command ${id} has no module classification`); // fail closed
  return typeof n === 'function' ? n(params) : n;
};

// ---------- checks ----------
const enabledSet = async (orgId) => new Set((await OrganizationModule.find({ organizationId: orgId, isEnabled: true }).select('moduleKey').lean()).map((r) => r.moduleKey));
// The first requirement the organization does not meet, or null.
const unmet = (set, needs) => needs.find((n) => !n.split('|').some((k) => set.has(k))) || null;
const missing = async (orgId, needs) => (needs.length ? unmet(await enabledSet(orgId), needs) : null);
const isEnabled = async (orgId, key) => !(await missing(orgId, [key]));
const unavailable = (moduleKey) => Object.assign(new Error(UNAVAILABLE), { status: 403, code: 'MODULE_DISABLED', expose: true, module: moduleKey });
const assertModules = async (orgId, needs) => { const m = await missing(orgId, needs); if (m) throw unavailable(m); };

// Refused attempts are recorded in the organization's audit log and the platform's (the console shows them).
const logDenied = async (orgId, moduleKey, what, user) => {
  const detail = `Module: ${moduleKey}; ${what}`.slice(0, 200);
  await Promise.all([
    AuditLog.create({ organizationId: orgId, userId: user?._id, userName: user?.name || 'anonymous', action: 'Disabled Module Access Refused', detail }),
    scope.system(() => PlatformAuditLog.create({ actor: user?.email || 'anonymous', action: 'Disabled Module Access Refused', detail, targetOrgId: orgId, moduleKey })),
  ]).catch(() => {});
};
const signedIn = async (req) => {
  const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const s = sid && (await Session.findOne({ tokenHash: hash(sid), organizationId: req.org }).lean());
  return s ? User.findById(s.userId).select('name email').lean() : null;
};

// Mounted once on /api for client hosts, before every router: a refused request never reaches its service.
const enforce = async (req, _res, next) => {
  const needs = needsFor(req.path);
  if (!needs) throw Object.assign(new Error('Not found'), { status: 404 });
  if (!needs.length) return next();
  const refused = await missing(req.org, needs);
  if (refused) {
    await logDenied(req.org, refused, `${req.method} ${req.path}`, await signedIn(req).catch(() => null));
    throw unavailable(refused);
  }
  // Re-validated again before anything is written (tenantScope calls this), so work in flight when a module is switched off does not persist.
  // shortcut: re-read at most every 250 ms per request, so a bulk run does not query once per document.
  let checked = Date.now();
  const ctx = scope.current();
  if (ctx && req.method !== 'GET') ctx.guard = async () => {
    if (Date.now() - checked < 250) return;
    await assertModules(req.org, needs);
    checked = Date.now();
  };
  next();
};

// ---------- changes (Master Admin only; the caller authenticates) ----------
const setModule = async (orgId, moduleKey, enabled, admin, reason) => {
  const before = await OrganizationModule.findOne({ organizationId: orgId, moduleKey }).lean();
  const previous = !!before?.isEnabled;
  if (previous === enabled) return { changed: false };
  const now = new Date();
  await OrganizationModule.updateOne({ organizationId: orgId, moduleKey },
    { $set: { isEnabled: enabled, [enabled ? 'enabledAt' : 'disabledAt']: now, updatedBy: admin._id, updatedByName: admin.name, updatedAt: now } }, { upsert: true });
  await PlatformAuditLog.create({ adminId: admin._id, actor: admin.name, action: enabled ? 'Module Enabled' : 'Module Disabled', detail: MODULES[moduleKey].name, targetOrgId: orgId,
    moduleKey, previousStatus: previous ? 'enabled' : 'disabled', newStatus: enabled ? 'enabled' : 'disabled', reason });
  // success is reported only once the authoritative read agrees
  if ((await isEnabled(orgId, moduleKey)) !== enabled) throw Object.assign(new Error('The change could not be confirmed. Reload and check the status.'), { status: 500, expose: true });
  return { changed: true };
};

// One-off for organizations that existed before entitlements: everything they already had stays on. Never overwrites a row.
const backfill = async (orgId) => {
  const ops = MODULE_KEYS.map((moduleKey) => ({ updateOne: { filter: { organizationId: orgId, moduleKey }, update: { $setOnInsert: { isEnabled: true, enabledAt: new Date(), updatedByName: 'Migration' } }, upsert: true } }));
  return (await OrganizationModule.bulkWrite(ops)).upsertedCount;
};

module.exports = { AGENT_NEEDS, COMMAND_NEEDS, commandNeeds, MODULES, MODULE_KEYS, UNAVAILABLE, WORKFLOW_NEEDS, IMPORT_NEEDS, reportNeeds, needsFor, enabledSet, unmet, missing, isEnabled, assertModules, unavailable, logDenied, enforce, setModule, backfill };
