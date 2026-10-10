// Attendance engine: punch state machine, hours/late/early/half-day calculation, and day-status resolution.
// All rules come from the org's attendance configuration (Phase 2); nothing is hardcoded here.
// Timestamps are stored as UTC instants; "dates" are org-local calendar days (YYYY-MM-DD, stored at 00:00 UTC).
const { Organization, Employee, Attendance, AttendancePunch, HolidayCalendar, LeaveRecord, AttendanceRecord, AttendanceCode, AttendanceLock, AttendanceChange, LeaveRequest } = require('./models');
const SH = require('./shifts');
const { HttpError } = require('./lib');
const { currentRules } = require('./routes/config');

// ---------- time zone helpers ----------
const fmts = new Map();
const parts = (ms, tz) => {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  return Object.fromEntries(fmts.get(tz).formatToParts(ms).map((p) => [p.type, p.value]));
};
const wallAsUtc = (ms, tz) => { const o = parts(ms, tz); return Date.UTC(+o.year, +o.month - 1, +o.day, +o.hour, +o.minute, +o.second); };
const ymdIn = (d, tz) => { const o = parts(+d, tz); return `${o.year}-${o.month}-${o.day}`; };
const minutesIn = (d, tz) => { const o = parts(+d, tz); return +o.hour * 60 + +o.minute; };
const addDays = (ymd, n) => new Date(Date.parse(ymd) + n * 864e5).toISOString().slice(0, 10);
const dayDate = (ymd) => new Date(ymd);
const ymdOf = (d) => d.toISOString().slice(0, 10);
const isYmd = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && ymdOf(new Date(v)) === v;
const isHm = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
// local wall-clock time on a local day -> UTC instant (two passes settle DST edges)
const zonedToUtc = (ymd, hm, tz) => {
  const [y, m, d] = ymd.split('-').map(Number), [h, mi] = hm.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let t = wall - (wallAsUtc(wall, tz) - wall);
  t = wall - (wallAsUtc(t, tz) - t);
  return new Date(t);
};
const hm2min = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const hrs = (ms) => Math.round(ms / 36e3) / 100; // ms -> hours, 2 dp

// ---------- context ----------
const loadCtx = async (orgId) => {
  const org = await Organization.findById(orgId).lean();
  const tz = org.timezone || 'Asia/Kolkata';
  const [rules, cals] = await Promise.all([currentRules(org), HolidayCalendar.find({ organizationId: orgId, active: true }).lean()]);
  return { orgId, org, tz, rules, cals: new Map(cals.map((c) => [String(c._id), c])), today: ymdIn(new Date(), tz) };
};

// The shift an employee works on a day (see shifts.js): returns { shift, weeklyOff, assigned }. `shift` is the snapshot stored on the attendance row.
const shiftFor = (ctx, emp, ymd) => SH.resolveOne(ctx, emp, ymd);
// A day that already has attendance keeps the shift it was worked under, whatever the employee's assignment is now.
const shiftOn = async (ctx, emp, ymd) => {
  const row = await Attendance.findOne({ organizationId: ctx.orgId, employee: emp._id, date: dayDate(ymd) }).select('shift').lean();
  return row?.shift?.name ? row.shift : (await shiftFor(ctx, emp, ymd)).shift;
};
// Expected start/end instants; a flexible shift has none.
const shiftTimes = (ctx, ymd, sh) => (sh.flexible ? {} : { start: zonedToUtc(ymd, sh.start, ctx.tz), end: zonedToUtc(sh.overnight ? addDays(ymd, 1) : ymd, sh.end, ctx.tz) });
// A shift's own rules win; anything it does not set falls back to the organization's attendance rules.
const rulesOf = (ctx, sh) => {
  const r = ctx.rules, own = (x) => (x?.action ? x : undefined);
  return { gracePeriodMinutes: sh.graceMinutes ?? r.gracePeriodMinutes, lateComing: own(sh.lateComing) ?? r.lateComing, earlyLeaving: own(sh.earlyLeaving) ?? r.earlyLeaving,
    lateLopAfter: sh.lateLopAfter ?? 3, minimumWorkingHours: sh.minimumWorkingHours ?? r.minimumWorkingHours, halfDayHours: sh.halfDayHours ?? r.halfDayHours, fullDayHours: sh.fullDayHours ?? r.fullDayHours };
};

const MISSED_AFTER_MS = 8 * 36e5; // an unclosed session counts as a missed punch this long after the shift ends (or after a late check-in)
const shiftEnd = (ctx, att) => shiftTimes(ctx, ymdOf(att.date), att.shift).end ?? +att.checkIn + rulesOf(ctx, att.shift).fullDayHours * 36e5; // flexible: a full day after check-in
const isStale = (ctx, att, now = new Date()) => !att.checkOut && att.checkIn && Math.max(shiftEnd(ctx, att), att.checkIn) + MISSED_AFTER_MS < now;
// The status to show: a manual/approved override wins; an unclosed session from a finished shift is a Missed Punch.
const shownStatus = (ctx, att, now) => att.statusOverride || (isStale(ctx, att, now) ? 'missed_punch' : att.status);

// ---------- calculation ----------
// punches: active punches of one attendance row. prior: how many late / early days earlier in the same month.
const compute = (ctx, ymd, sh, punches, prior = { late: 0, early: 0 }) => {
  const r = rulesOf(ctx, sh);
  const ps = [...punches].sort((a, b) => a.at - b.at);
  const first = ps.find((p) => p.type === 'in'), last = ps[ps.length - 1];
  const out = { checkIn: first?.at, checkOut: last?.type === 'out' ? last.at : undefined, totalHours: 0, breakHours: 0, effectiveHours: 0, lateByMinutes: 0, earlyByMinutes: 0 };
  if (!first) return { ...out, status: last ? 'missed_punch' : null }; // a check-out with no check-in
  const t = shiftTimes(ctx, ymd, sh);
  const late = t.start ? Math.floor((first.at - t.start) / 6e4) : 0; // a flexible shift has no start to be late for
  if (late > r.gracePeriodMinutes) out.lateByMinutes = late;
  // too many late arrivals / early exits this month, where the configured action is a half day
  const exceeds = (k, n, seen) => n > 0 && r[k].action === 'half_day' && seen + 1 > (k === 'lateComing' ? 0 : r[k].allowedPerMonth); // late coming has no free marks
  // every late arrival costs a half day; each r.lateLopAfter-th late mark in a month costs the whole day (unpaid)
  const lopDay = out.lateByMinutes > 0 && (prior.late + 1) % r.lateLopAfter === 0;
  if (!out.checkOut) return { ...out, status: lopDay ? 'absent' : exceeds('lateComing', out.lateByMinutes, prior.late) ? 'half_day' : 'present' }; // in progress; shownStatus() turns it into a missed punch later
  let breakMs = 0, away = null;
  for (const p of ps) {
    if (p.at < first.at || p.at > out.checkOut) continue;
    if (p.type === 'break_out' || (p.type === 'out' && p.at < out.checkOut)) away ??= p.at;
    else if ((p.type === 'break_in' || p.type === 'in') && away !== null) { breakMs += p.at - away; away = null; }
  }
  const totalMs = out.checkOut - first.at;
  out.totalHours = hrs(totalMs); out.breakHours = hrs(breakMs); out.effectiveHours = hrs(totalMs - breakMs);
  const early = t.end ? Math.floor((t.end - out.checkOut) / 6e4) : 0;
  if (early > 0) out.earlyByMinutes = early;
  let status;
  const eff = out.effectiveHours;
  if (eff < r.minimumWorkingHours) status = 'absent';
  else if (eff >= r.fullDayHours) status = 'present';
  else if (eff >= r.halfDayHours) status = 'half_day';
  else status = 'absent';
  if (lopDay) status = 'absent';
  else if (status === 'present' && (exceeds('lateComing', out.lateByMinutes, prior.late) || exceeds('earlyLeaving', out.earlyByMinutes, prior.early))) status = 'half_day';
  return { ...out, status };
};

const monthPrior = async (ctx, att) => {
  const ymd = ymdOf(att.date), q = { organizationId: ctx.orgId, employee: att.employee, date: { $gte: dayDate(ymd.slice(0, 8) + '01'), $lt: att.date } };
  const [late, early] = await Promise.all([Attendance.countDocuments({ ...q, lateByMinutes: { $gt: 0 } }), Attendance.countDocuments({ ...q, earlyByMinutes: { $gt: 0 } })]);
  return { late, early };
};

// Re-derive the row from its active punches and save it.
const refresh = async (ctx, att) => {
  const punches = await AttendancePunch.find({ attendance: att._id, active: true });
  const c = compute(ctx, ymdOf(att.date), att.shift, punches, await monthPrior(ctx, att));
  Object.assign(att, { checkIn: c.checkIn, checkOut: c.checkOut, totalHours: c.totalHours, breakHours: c.breakHours, effectiveHours: c.effectiveHours, lateByMinutes: c.lateByMinutes, earlyByMinutes: c.earlyByMinutes });
  att.status = att.statusOverride || c.status || 'absent';
  await att.save();
  return att;
};

// ---------- status of a day with no attendance row ----------
const CATEGORY_STATUS = { present: 'present', absent: 'absent', half_day: 'half_day', leave: 'leave', weekly_off: 'weekly_off', holiday: 'holiday' };
const holidayName = (ctx, emp, ymd) => {
  const cal = ctx.cals.get(String(emp.holidayCalendarId || ctx.org.defaultHolidayCalendarId));
  return cal?.holidays.find((h) => h.active && h.type !== 'optional' && ymdOf(h.date) === ymd && (!h.locationId || String(h.locationId) === String(emp.locationId)))?.name;
};
// `own`: the employee's/shift's weekly-off days when set; otherwise the organization's rules decide.
const isWeeklyOff = (ctx, ymd, own) => { const d = new Date(ymd).getUTCDay(); return own ? own.includes(d) : ctx.rules.weeklyOff.includes(d) || !ctx.rules.workingDays.includes(d); };

// Loads rows + leave for emps over [from, to] and returns one entry per employee per day (future days and days before joining are skipped).
const daysFor = async (ctx, emps, from, to) => {
  const q = { organizationId: ctx.orgId, employee: { $in: emps.map((e) => e._id) }, date: { $gte: dayDate(from), $lte: dayDate(to) } };
  const [rows, leaves, legacy, codes, requests] = await Promise.all([Attendance.find(q), LeaveRecord.find(q).lean(), AttendanceRecord.find(q).lean(), AttendanceCode.find({ organizationId: ctx.orgId }).lean(),
    // Phase 6: approved leave (read, never written here: cancelling a leave simply stops it applying, so the day recalculates)
    LeaveRequest.find({ organizationId: ctx.orgId, employee: q.employee, status: 'approved', fromDate: { $lte: q.date.$lte }, toDate: { $gte: q.date.$gte } }).select('employee dates halfDay').lean()]);
  for (const r of rows) if (r.checkIn && !r.checkOut && !r.statusOverride) await refresh(ctx, r); // an open day is re-derived so rule changes show without another punch
  const key = (e, d) => `${e}|${ymdOf(d)}`;
  const approved = new Map(requests.flatMap((r) => r.dates.map((d) => [key(r.employee, d.date), r.halfDay])));
  const rowBy = new Map(rows.map((r) => [key(r.employee, r.date), r]));
  const leaveBy = new Set(leaves.map((l) => key(l.employee, l.date)));
  const cat = new Map(codes.map((c) => [String(c._id), c.category]));
  const legacyBy = new Map(legacy.map((l) => [key(l.employee, l.date), cat.get(String(l.codeId))]));
  const R = await SH.loadResolver(ctx, emps, to);
  const now = new Date(), out = [];
  for (let ymd = from; ymd <= to && ymd <= ctx.today; ymd = addDays(ymd, 1)) {
    for (const emp of emps) {
      if (ymdOf(emp.dateOfJoining) > ymd) continue;
      const k = key(emp._id, dayDate(ymd)), att = rowBy.get(k);
      if (att) {
        let status = shownStatus(ctx, att, now), note;
        const half = approved.get(k);
        if (half !== undefined && !att.statusOverride) { // approved leave: a day with no check-in is Leave; a half day worked on a half-day leave is a full Present day
          if (!att.checkIn) status = 'leave'; else if (half && status === 'half_day') status = 'present';
          if (half) note = 'Half-day leave';
        }
        out.push({ emp, ymd, att, shift: att.shift, status, note }); continue;
      }
      const { shift, weeklyOff } = R.on(emp, ymd);
      let status, note;
      if (isWeeklyOff(ctx, ymd, weeklyOff)) status = 'weekly_off';
      else if ((note = holidayName(ctx, emp, ymd))) status = 'holiday';
      else if (leaveBy.has(k) || approved.has(k)) { status = 'leave'; if (approved.get(k)) note = 'Half-day leave'; }
      else if (CATEGORY_STATUS[legacyBy.get(k)]) status = CATEGORY_STATUS[legacyBy.get(k)];
      else status = 'absent';
      out.push({ emp, ymd, shift, status, note, pending: status === 'absent' && ymd === ctx.today });
    }
  }
  return out;
};

// ---------- punching ----------
const locks = new Map(); // ponytail: in-process per-employee queue; use a DB-level lock if the API runs on several instances
const serial = (key, fn) => {
  const run = (locks.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  locks.set(key, run);
  run.finally(() => locks.get(key) === run && locks.delete(key)).catch(() => {});
  return run;
};

const STATE = { in: 'in', break_in: 'in', break_out: 'break', out: 'out' };
const ACTIONS = { check_in: 'in', break_out: 'break_out', break_in: 'break_in', check_out: 'out' };
const ACTION_LABEL = { check_in: 'Check In', break_out: 'Break Out', break_in: 'Break In', check_out: 'Check Out' };

// Where the employee is right now: 'out' | 'in' | 'break', plus the open attendance row if any.
const stateOf = async (ctx, empId, now = new Date()) => {
  const last = await AttendancePunch.findOne({ organizationId: ctx.orgId, employee: empId, active: true }).sort({ at: -1 });
  if (!last || last.type === 'out') return { state: 'out' };
  const att = await Attendance.findById(last.attendance);
  if (!att || isStale(ctx, att, now)) return { state: 'out' }; // forgotten check-out: that day is a Missed Punch, a new day may start
  return { state: STATE[last.type], att };
};
const allowedActions = (state) => ({ out: ['check_in'], in: ['break_out', 'check_out'], break: ['break_in'] })[state];

// Records one live punch. `source` is 'web' for employees; mobile/biometric/API integrations call this same function later.
const punch = (ctx, emp, action, { source = 'web', userId, now = new Date() } = {}) => serial(String(emp._id), async () => {
  const type = ACTIONS[action];
  if (!type) throw new HttpError(400, 'Unknown punch action');
  const { state, att: open } = await stateOf(ctx, emp._id, now);
  if (!allowedActions(state).includes(action)) {
    throw new HttpError(409, state === 'out' ? (action === 'check_out' ? 'You have not checked in' : 'You are not checked in') : state === 'in' ? (action === 'check_in' ? 'You are already checked in' : 'You are not on a break') : action === 'check_out' ? 'End your break before checking out' : 'You are already on a break');
  }
  let att = open, created = false, ymd = open && ymdOf(open.date);
  let R;
  if (!att) {
    ymd = ymdIn(now, ctx.tz);
    R = await SH.loadResolver(ctx, [emp], ymd);
    const yesterday = addDays(ymd, -1), prev = R.on(emp, yesterday).shift;
    if (prev.overnight && now < shiftTimes(ctx, yesterday, prev).end) ymd = yesterday; // after midnight, still the previous evening's shift
  }
  await assertUnlocked(ctx, ymd);
  if (!att) {
    const sh = R.on(emp, ymd).shift;
    const q = { organizationId: ctx.orgId, employee: emp._id, date: dayDate(ymd) };
    att = await Attendance.findOne(q);
    if (!att) {
      try { att = await Attendance.create({ ...q, shift: sh, source, status: 'present' }); created = true; } catch (e) {
        if (e.code !== 11000) throw e;
        att = await Attendance.findOne(q);
      }
    }
  }
  await AttendancePunch.create({ organizationId: ctx.orgId, employee: emp._id, attendance: att._id, type, at: now, source, createdBy: userId });
  await refresh(ctx, att);
  return { att, created };
});

// Replaces the first check-in / last check-out of a row (the old punches stay, marked superseded) and adds the new ones.
const applyTimes = async (ctx, att, { checkIn, checkOut }, { userId, reason, source = 'manual', regularization, now = new Date() }) => {
  for (const [type, at] of [['in', checkIn], ['out', checkOut]]) {
    if (!at) continue;
    const active = await AttendancePunch.find({ attendance: att._id, type, active: true }).sort({ at: 1 });
    const old = type === 'in' ? active[0] : active[active.length - 1];
    const np = await AttendancePunch.create({ organizationId: ctx.orgId, employee: att.employee, attendance: att._id, type, at, source, createdBy: userId, replaces: old?._id, regularization, reason });
    if (old) await old.updateOne({ active: false, supersededAt: now, supersededBy: userId, supersedeReason: reason, replacedBy: np._id });
  }
};

// The row for a (employee, shift date), created if missing. Returns [row, created].
const rowFor = async (ctx, emp, ymd, source) => {
  const q = { organizationId: ctx.orgId, employee: emp._id, date: dayDate(ymd) };
  const have = await Attendance.findOne(q);
  if (have) return [have, false];
  try { return [await Attendance.create({ ...q, shift: (await shiftFor(ctx, emp, ymd)).shift, source, status: 'absent' }), true]; } catch (e) {
    if (e.code !== 11000) throw e;
    return [await Attendance.findOne(q), false];
  }
};

// Requested local HH:MM on a shift date -> instants; an overnight shift's check-out may fall on the next day.
const requestedTimes = (ctx, ymd, inHm, outHm, sh) => {
  const checkIn = inHm ? zonedToUtc(ymd, inHm, ctx.tz) : undefined;
  let checkOut = outHm ? zonedToUtc(ymd, outHm, ctx.tz) : undefined;
  if (checkOut && checkIn && checkOut <= checkIn) { if (sh.overnight) checkOut = zonedToUtc(addDays(ymd, 1), outHm, ctx.tz); else throw new HttpError(400, 'Check-out must be after check-in'); }
  else if (checkOut && !checkIn && sh.overnight && hm2min(outHm) <= hm2min(sh.end)) checkOut = zonedToUtc(addDays(ymd, 1), outHm, ctx.tz);
  return { checkIn, checkOut };
};

// ---------- locks and change log ----------
const lockOf = (ctx, ymd) => AttendanceLock.findOne({ organizationId: ctx.orgId, active: true, key: { $in: [ymd, ymd.slice(0, 7)] } }).lean();
const assertUnlocked = async (ctx, ymd) => { if (await lockOf(ctx, ymd)) throw new HttpError(423, `Attendance for ${ymd} is locked. HR/Admin must unlock it before it can be changed`); };
// What a day looked like, for before/after comparison in the change log.
const snapshot = (ctx, att, status) => ({ status, checkIn: att.checkIn && att.checkIn.toISOString(), checkOut: att.checkOut && att.checkOut.toISOString(), remarks: att.remarks });
const logChange = (ctx, emp, ymd, kind, before, after, { user, reason }) => {
  const changes = Object.keys(after).filter((k) => (before[k] || '') !== (after[k] || '')).map((field) => ({ field, from: before[field] || undefined, to: after[field] || undefined }));
  return AttendanceChange.create({ organizationId: ctx.orgId, employee: emp._id, date: dayDate(ymd), kind, changes, reason, by: user._id, byName: user.name });
};

module.exports = {
  ymdIn, minutesIn, addDays, dayDate, ymdOf, isYmd, isHm, zonedToUtc, loadCtx, shiftFor, shiftOn, shiftTimes, rulesOf, lockOf, assertUnlocked, snapshot, logChange, isWeeklyOff, shownStatus, isStale, compute, refresh, daysFor, holidayName,
  serial, stateOf, allowedActions, punch, applyTimes, rowFor, requestedTimes, ACTION_LABEL,
};
