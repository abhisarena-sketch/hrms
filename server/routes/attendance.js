// Attendance: check-in/out, my attendance (today, calendar, history), admin dashboard, manual changes.
// Attendance history is never deleted; there is no delete route and employees have no edit route.
const router = require('express').Router();
const { Employee, Master, Attendance, AttendancePunch, Regularization, User, ATT_STATUSES, FORMER } = require('../models');
const { limiters } = require('../ratelimit');
const { HttpError, bad, auth, allow, audit, isId, esc, paging } = require('../lib');
const A = require('../attendance');

router.use(auth);
router.use((req, res, next) => (req.method === 'GET' ? next() : limiters.write(req, res, next)));

const HR = ['super_admin', 'hr_admin'];
const LABEL = { present: 'Present', absent: 'Absent', half_day: 'Half Day', weekly_off: 'Weekly Off', holiday: 'Holiday', leave: 'Leave', wfh: 'Work From Home', on_duty: 'On Duty', missed_punch: 'Missed Punch' };

const myEmployee = async (req) => {
  const e = req.user.employeeId && (await Employee.findOne({ _id: req.user.employeeId, organizationId: req.org }));
  if (!e) throw new HttpError(403, 'No employee profile is linked to your account');
  return e;
};
// The employee whose attendance is being viewed: yourself, or (HR/Admin: anyone; Manager: direct reports) via ?employeeId=
const viewable = async (req, id) => {
  if (!id || String(id) === String(req.user.employeeId)) return myEmployee(req);
  const e = req.role !== 'employee' && isId(id) && (await Employee.findOne({ _id: id, organizationId: req.org }));
  if (!e || !(HR.includes(req.role) || (req.role === 'manager' && String(e.reportingManagerId) === String(req.user.employeeId)))) throw new HttpError(404, 'Employee not found');
  return e;
};
const teamScope = (req) => (HR.includes(req.role) ? {} : req.role === 'manager' ? { reportingManagerId: req.user.employeeId } : { _id: null });
const nameOf = (e) => `${e.firstName} ${e.lastName}`;
const ymdParam = (v, field, ctx, { future = false } = {}) => {
  if (!A.isYmd(v)) throw bad({ [field]: 'Enter a valid date' });
  if (!future && v > ctx.today) throw bad({ [field]: 'Date cannot be in the future' });
  return v;
};

// One row in a list/calendar
const rowView = (ctx, e) => {
  const a = e.att;
  return {
    id: a?._id, date: e.ymd, status: e.status, statusLabel: LABEL[e.status], note: e.note, pending: e.pending,
    shift: a ? `${a.shift.name} (${a.shift.start}–${a.shift.end})` : undefined,
    checkIn: a?.checkIn, checkOut: a?.checkOut, totalHours: a?.totalHours, effectiveHours: a?.effectiveHours, breakHours: a?.breakHours,
    lateByMinutes: a?.lateByMinutes, earlyByMinutes: a?.earlyByMinutes, source: a?.source, remarks: a?.remarks,
  };
};

// Full detail for one day, including every punch (superseded ones too) so the history can be audited
const dayDetail = async (ctx, emp, ymd) => {
  const [entry] = await A.daysFor(ctx, [emp], ymd, ymd);
  const sh = entry?.att?.shift || A.shiftOf(ctx), t = A.shiftTimes(ctx, ymd, sh);
  const out = { timezone: ctx.tz, date: ymd, status: entry?.status || null, statusLabel: LABEL[entry?.status], ...(entry && rowView(ctx, entry)),
    shift: { name: sh.name, start: sh.start, end: sh.end, overnight: sh.overnight }, expectedCheckIn: t.start, expectedCheckOut: t.end,
    graceMinutes: ctx.rules.gracePeriodMinutes, punches: [], regularizations: [] };
  if (entry?.att) {
    const punches = await AttendancePunch.find({ attendance: entry.att._id }).sort({ at: 1, createdAt: 1 }).lean();
    const users = new Map((await User.find({ _id: { $in: punches.flatMap((p) => [p.createdBy, p.supersededBy]).filter(Boolean) } }).select('name').lean()).map((u) => [String(u._id), u.name]));
    out.punches = punches.map((p) => ({ id: p._id, type: p.type, at: p.at, source: p.source, active: p.active, by: users.get(String(p.createdBy)), reason: p.reason,
      supersededAt: p.supersededAt, supersededBy: users.get(String(p.supersededBy)), supersedeReason: p.supersedeReason, replacedBy: p.replacedBy, replaces: p.replaces }));
  }
  const regs = await Regularization.find({ organizationId: ctx.orgId, employee: emp._id, date: A.dayDate(ymd) }).sort({ createdAt: -1 }).lean();
  out.regularizations = regs.map((r) => ({ id: r._id, type: r.type, status: r.status, reason: r.reason }));
  return out;
};

const todayView = async (ctx, emp) => {
  const { state } = await A.stateOf(ctx, emp._id);
  // an open overnight session belongs to yesterday's shift date
  const open = state !== 'out' && (await AttendancePunch.findOne({ organizationId: ctx.orgId, employee: emp._id, active: true }).sort({ at: -1 }).populate('attendance', 'date'));
  const ymd = open ? A.ymdOf(open.attendance.date) : ctx.today;
  return { state, actions: A.allowedActions(state), ...(await dayDetail(ctx, emp, ymd)) };
};

router.get('/attendance/today', async (req, res) => {
  const ctx = await A.loadCtx(req.org);
  res.json(await todayView(ctx, await myEmployee(req)));
});

router.post('/attendance/punch', async (req, res) => {
  const ctx = await A.loadCtx(req.org), emp = await myEmployee(req);
  if (FORMER.includes(emp.employmentStatus)) throw new HttpError(403, 'Attendance is not available for this employee');
  const action = req.body.action;
  if (!['check_in', 'break_out', 'break_in', 'check_out'].includes(action)) throw bad({ action: 'Choose a punch action' });
  // Web only for now; mobile / biometric / API integrations call attendance.punch() with their own source later.
  const { att, created } = await A.punch(ctx, emp, action, { source: 'web', userId: req.user._id });
  const d = `Date: ${A.ymdOf(att.date)}`;
  if (created) await audit(req, 'Attendance Created', { employee: emp, detail: d });
  await audit(req, A.ACTION_LABEL[action], { employee: emp, detail: d });
  res.status(created ? 201 : 200).json(await todayView(ctx, emp));
});

router.get('/attendance/day', async (req, res) => {
  const ctx = await A.loadCtx(req.org);
  res.json(await dayDetail(ctx, await viewable(req, req.query.employeeId), ymdParam(req.query.date, 'date', ctx, { future: true })));
});

router.get('/attendance/calendar', async (req, res) => {
  const ctx = await A.loadCtx(req.org), emp = await viewable(req, req.query.employeeId);
  const month = String(req.query.month || ctx.today.slice(0, 7));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad({ month: 'Use YYYY-MM' });
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10);
  const days = (await A.daysFor(ctx, [emp], `${month}-01`, last)).map((e) => rowView(ctx, e));
  const summary = {};
  for (const d of days) summary[d.status] = (summary[d.status] || 0) + 1;
  res.json({ timezone: ctx.tz, month, weekStartDay: ctx.org.weekStartDay, days, summary });
});

router.get('/attendance/history', async (req, res) => {
  const ctx = await A.loadCtx(req.org), emp = await viewable(req, req.query.employeeId);
  const to = req.query.to ? ymdParam(req.query.to, 'to', ctx) : ctx.today;
  const from = req.query.from ? ymdParam(req.query.from, 'from', ctx) : A.addDays(to, -29);
  if (from > to) throw bad({ from: 'Must be on or before the end date' });
  if (Date.parse(to) - Date.parse(from) > 366 * 864e5) throw bad({ from: 'Choose a range of one year or less' });
  let rows = (await A.daysFor(ctx, [emp], from, to)).map((e) => rowView(ctx, e)).reverse();
  if (ATT_STATUSES.includes(req.query.status)) rows = rows.filter((r) => r.status === req.query.status);
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
  if (q) rows = rows.filter((r) => [r.date, r.statusLabel, r.note, r.remarks, r.shift, r.source].filter(Boolean).join(' ').toLowerCase().includes(q));
  const { limit, page, skip } = paging(req.query);
  res.json({ timezone: ctx.tz, items: rows.slice(skip, skip + limit), total: rows.length, page, pages: Math.max(Math.ceil(rows.length / limit), 1) });
});

// ---------- admin / manager ----------
const teamDay = async (req, ctx) => {
  const date = req.query.date ? ymdParam(req.query.date, 'date', ctx) : ctx.today;
  const emps = await Employee.find({ organizationId: req.org, employmentStatus: { $nin: FORMER }, ...teamScope(req) }).sort({ employeeId: 1 }).lean();
  return { date, emps, entries: await A.daysFor(ctx, emps, date, date) };
};
const staff = allow('super_admin', 'hr_admin', 'manager');

router.get('/attendance/dashboard', staff, async (req, res) => {
  const ctx = await A.loadCtx(req.org), { date, emps, entries } = await teamDay(req, ctx);
  const n = (s) => entries.filter((e) => e.status === s).length;
  res.json({ timezone: ctx.tz, date, totalEmployees: emps.length, present: n('present'), absent: n('absent'), late: entries.filter((e) => e.att?.lateByMinutes > 0).length,
    halfDay: n('half_day'), onLeave: n('leave'), wfh: n('wfh'), onDuty: n('on_duty'), missingPunches: n('missed_punch'), weeklyOff: n('weekly_off'), holiday: n('holiday') });
});

router.get('/attendance/employees', staff, async (req, res) => {
  const ctx = await A.loadCtx(req.org), { date, emps, entries } = await teamDay(req, ctx);
  const depts = new Map((await Master.find({ organizationId: req.org, kind: 'department' }).select('name').lean()).map((d) => [String(d._id), d.name]));
  let rows = entries.map((e) => ({ ...rowView(ctx, e), employee: { id: e.emp._id, code: e.emp.employeeId, name: nameOf(e.emp), department: depts.get(String(e.emp.departmentId)) } }));
  if (req.query.status === 'late') rows = rows.filter((r) => r.lateByMinutes > 0);
  else if (ATT_STATUSES.includes(req.query.status)) rows = rows.filter((r) => r.status === req.query.status);
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 100);
  if (q) rows = rows.filter((r) => `${r.employee.code} ${r.employee.name}`.toLowerCase().includes(q));
  const { limit, page, skip } = paging(req.query);
  res.json({ timezone: ctx.tz, date, items: rows.slice(skip, skip + limit), total: rows.length, page, pages: Math.max(Math.ceil(rows.length / limit), 1), employeesInScope: emps.length });
});

// HR/Admin correct a day directly. Punch times are superseded, never overwritten; status can be set (e.g. WFH, On Duty) or cleared with "auto".
router.post('/attendance/manual', allow(...HR), async (req, res) => {
  const ctx = await A.loadCtx(req.org), b = req.body, errors = {};
  const emp = isId(b.employeeId) && (await Employee.findOne({ _id: b.employeeId, organizationId: req.org }));
  if (!emp) errors.employeeId = 'Choose an employee';
  if (!A.isYmd(b.date) || b.date > ctx.today) errors.date = 'Enter a valid date that is not in the future';
  else if (emp && A.ymdOf(emp.dateOfJoining) > b.date) errors.date = 'Before the employee joined';
  if (b.status !== undefined && b.status !== 'auto' && !ATT_STATUSES.includes(b.status)) errors.status = 'Choose a status';
  for (const k of ['checkIn', 'checkOut']) if (b[k] && !A.isHm(b[k])) errors[k] = 'Use HH:MM (24-hour)';
  const reason = String(b.reason || '').trim().slice(0, 300);
  if (!reason) errors.reason = 'A reason is required';
  if (!b.status && !b.checkIn && !b.checkOut) errors.status = 'Change the status or a punch time';
  if (Object.keys(errors).length) throw bad(errors);
  if (String(emp._id) === String(req.user.employeeId) && req.role !== 'super_admin') throw new HttpError(403, 'Ask another admin to change your own attendance');

  const times = A.requestedTimes(ctx, b.date, b.checkIn, b.checkOut);
  const [att, created] = await A.rowFor(ctx, emp._id, b.date, 'manual');
  if (created) await audit(req, 'Attendance Created', { employee: emp, detail: `Date: ${b.date}` });
  await A.applyTimes(ctx, att, times, { userId: req.user._id, reason });
  if (b.status) att.statusOverride = b.status === 'auto' ? undefined : b.status;
  if (typeof b.remarks === 'string') att.remarks = b.remarks.trim().slice(0, 300) || undefined;
  await A.refresh(ctx, att);
  await audit(req, 'Manual Attendance Change', { employee: emp, detail: `Date: ${b.date}; Fields: ${['status', 'checkIn', 'checkOut', 'remarks'].filter((k) => b[k]).join(', ')}` });
  res.json(await dayDetail(ctx, emp, b.date));
});

module.exports = router;
