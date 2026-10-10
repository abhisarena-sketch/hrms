// Phase 4: attendance engine. Runs against the throwaway hrms_test database.
// Engine tests pass an explicit `now` to attendance.punch(); HTTP tests use the real clock and only touch RLC0004 (Ananya).
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const { Employee, LeaveType, LeaveRecord, Attendance, AttendancePunch, AuditLog, Organization } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const at = (ymd, hm) => A.zonedToUtc(ymd, hm, 'Asia/Kolkata');
const emp = (code) => Employee.findOne({ employeeId: code });
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

let ctx, admin, hr, manager, employee;
const day = async (e, ymd) => (await A.daysFor(await A.loadCtx(e.organizationId), [e], ymd, ymd))[0];
// Runs a list of [action, 'HH:MM', ymd?] punches for one employee on a date
const punches = async (e, ymd, list) => { for (const [action, hm, d = ymd] of list) await A.punch(await A.loadCtx(e.organizationId), e, action, { now: at(d, hm), userId: new mongoose.Types.ObjectId() }); return Attendance.findOne({ employee: e._id, date: new Date(ymd) }); };
const setRules = (patch) => hr.put('/api/attendance/config').send(patch);

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('punches and hours', () => {
  test('multiple punches: total, break and effective hours', async () => {
    const e = await emp('RLC0005');
    const a = await punches(e, '2026-02-02', [['check_in', '09:30'], ['break_out', '13:00'], ['break_in', '14:00'], ['check_out', '18:30']]);
    assert.equal(a.totalHours, 9); assert.equal(a.breakHours, 1); assert.equal(a.effectiveHours, 8);
    assert.equal(a.status, 'present'); assert.equal(a.lateByMinutes, 0); assert.equal(a.source, 'web');
    assert.equal(await AttendancePunch.countDocuments({ attendance: a._id }), 4);
  });

  test('late coming honours the grace period; early leaving uses the shift end', async () => {
    const e = await emp('RLC0006');
    const grace = await punches(e, '2026-02-02', [['check_in', '09:44'], ['check_out', '18:00']]);
    assert.equal(grace.lateByMinutes, 0);
    const late = await punches(e, '2026-02-03', [['check_in', '10:00'], ['check_out', '17:30']]);
    assert.equal(late.lateByMinutes, 30); assert.equal(late.earlyByMinutes, 30);
    const d = await day(e, '2026-02-03');
    assert.equal(d.att.shift.start, '09:30'); // expected check-in comes from the configured shift
  });

  test('half day and absent come from the configured hour thresholds', async () => {
    const e = await emp('RLC0007');
    assert.equal((await punches(e, '2026-02-02', [['check_in', '09:30'], ['check_out', '15:00']])).status, 'half_day'); // 5.5h: >= 4.5, < 8
    assert.equal((await punches(e, '2026-02-03', [['check_in', '09:30'], ['check_out', '12:00']])).status, 'absent'); // 2.5h < minimum
    assert.equal((await punches(e, '2026-02-04', [['check_in', '09:30'], ['check_out', '17:30']])).status, 'present'); // exactly full-day hours
    await hr.put('/api/attendance/config').send({ fullDayHours: 9, halfDayHours: 6, minimumWorkingHours: 5 });
    assert.equal((await punches(e, '2026-02-05', [['check_in', '09:30'], ['check_out', '17:30']])).status, 'half_day'); // same 8h, new rules
    await hr.put('/api/attendance/config').send({ fullDayHours: 8, halfDayHours: 4.5, minimumWorkingHours: 4 });
  });

  test('each late arrival is a half day and every third late mark is a full unpaid day', async () => {
    const e = await emp('RLC0008');
    const late = (d) => punches(e, d, [['check_in', '10:00'], ['check_out', '18:30']]);
    assert.equal((await late('2026-02-09')).status, 'half_day');
    assert.equal((await late('2026-02-10')).status, 'half_day');
    const third = await late('2026-02-11');
    assert.equal(third.lateByMinutes, 30); assert.equal(third.status, 'absent');
    assert.equal((await late('2026-02-12')).status, 'half_day');
  });

  test('an unclosed session from a finished shift is a Missed Punch and no longer blocks check-in', async () => {
    const e = await emp('RLC0009');
    await punches(e, '2026-02-02', [['check_in', '09:30']]);
    assert.equal((await day(e, '2026-02-02')).status, 'missed_punch');
    const a = await punches(e, '2026-02-03', [['check_in', '09:30'], ['check_out', '18:00']]);
    assert.equal(a.status, 'present');
  });

  test('state machine rejects invalid sequences', async () => {
    const e = await emp('RLC0010'), c = () => A.loadCtx(e.organizationId), now = (hm) => ({ now: at('2026-02-02', hm) });
    const err = async (action, hm) => (await A.punch(await c(), e, action, now(hm)).catch((x) => x)).status;
    assert.equal(await err('check_out', '09:00'), 409); // out without in
    assert.equal(await err('break_out', '09:00'), 409);
    assert.equal((await A.punch(await c(), e, 'check_in', now('09:30'))).created, true);
    assert.equal(await err('check_in', '09:31'), 409); // multiple active check-ins
    await A.punch(await c(), e, 'break_out', now('13:00'));
    assert.equal(await err('check_out', '13:05'), 409); // end the break first
    assert.equal(await err('break_out', '13:05'), 409);
    await A.punch(await c(), e, 'break_in', now('13:30'));
    await A.punch(await c(), e, 'check_out', now('18:00'));
    assert.equal(await Attendance.countDocuments({ employee: e._id }), 1); // one record per day
    assert.equal((await A.punch(await c(), e, 'check_in', now('19:00'))).created, false); // second session, same record
  });
});

describe('overnight shifts', () => {
  test('a 22:00 → 06:00 shift stays on the date the shift started', async () => {
    assert.equal((await setRules({ shiftStart: '22:00', shiftEnd: '06:00' })).status, 200);
    try {
      const e = await emp('RLC0011');
      const a = await punches(e, '2026-02-23', [['check_in', '22:00'], ['check_out', '06:00', '2026-02-24']]);
      assert.equal(a.date.toISOString().slice(0, 10), '2026-02-23');
      assert.equal(a.effectiveHours, 8); assert.equal(a.status, 'present'); assert.equal(a.shift.overnight, true);
      assert.equal(a.lateByMinutes, 0); assert.equal(a.earlyByMinutes, 0);
      // checking in after midnight (3.5h late) still belongs to the previous evening's shift
      const l = await punches(await emp('RLC0012'), '2026-02-24', [['check_in', '01:30', '2026-02-25'], ['check_out', '06:00', '2026-02-25']]);
      assert.ok(l, 'row exists on the shift date');
      assert.equal(l.date.toISOString().slice(0, 10), '2026-02-24');
      assert.equal(l.lateByMinutes, 210);
      // an open overnight session at 02:00 is not a missed punch
      assert.equal(A.isStale(await A.loadCtx(e.organizationId), { checkIn: new Date(), date: new Date('2026-02-23'), shift: a.shift }, at('2026-02-24', '02:00')), false);
    } finally { await setRules({ shiftStart: '09:30', shiftEnd: '18:00' }); }
  });
});

describe('day status resolution', () => {
  test('weekly off, holiday, leave and absent', async () => {
    const e = await emp('RLC0004');
    assert.equal((await day(e, '2026-02-01')).status, 'weekly_off'); // Sunday
    assert.equal((await day(e, '2026-01-26')).status, 'holiday'); // Republic Day, Kolkata calendar
    assert.equal((await day(e, '2026-02-16')).status, 'absent');
    await LeaveRecord.create({ organizationId: e.organizationId, employee: e._id, date: new Date('2026-02-17'), leaveTypeId: (await LeaveType.findOne({ code: 'CL' }))._id });
    assert.equal((await day(e, '2026-02-17')).status, 'leave');
    // Working-day config drives weekly off: make Saturday a working day
    assert.equal((await day(e, '2026-02-07')).status, 'weekly_off');
    await setRules({ workingDays: [1, 2, 3, 4, 5, 6], weeklyOff: [0] });
    assert.equal((await day(e, '2026-02-07')).status, 'absent');
    await setRules({ workingDays: [1, 2, 3, 4, 5], weeklyOff: [0, 6] });
    assert.equal((await day(e, '2026-02-07')).status, 'weekly_off');
  });

  test('nothing before the joining date or in the future', async () => {
    const e = await emp('RLC0014'); // joined 2026-03-02
    assert.equal(await day(e, '2026-02-16'), undefined);
    assert.equal(await day(e, '2099-01-01'), undefined);
  });

  test('HR sets WFH / On Duty and can return a day to automatic', async () => {
    const e = String((await emp('RLC0013'))._id);
    for (const status of ['wfh', 'on_duty']) {
      const r = await hr.post('/api/attendance/manual').send({ employeeId: e, date: '2026-02-18', status, reason: 'Approved by manager' });
      assert.equal(r.status, 200); assert.equal(r.body.status, status);
    }
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: e, date: '2026-02-18', status: 'auto', reason: 'Wrong' })).body.status, 'absent');
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: e, date: '2026-02-18', status: 'bogus', reason: 'x' })).status, 400);
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: e, date: '2026-02-18', status: 'wfh' })).status, 400); // reason required
    assert.ok(await AuditLog.findOne({ action: 'Manual Attendance Change' }));
    assert.ok(await AuditLog.findOne({ action: 'Attendance Created' }));
  });

  test('a manual time change supersedes the old punch and keeps it', async () => {
    const e = await emp('RLC0015'), id = String(e._id);
    await punches(e, '2026-02-19', [['check_in', '09:30'], ['check_out', '14:00']]);
    const r = await hr.post('/api/attendance/manual').send({ employeeId: id, date: '2026-02-19', checkOut: '18:00', reason: 'Left late' });
    assert.equal(r.status, 200); assert.equal(r.body.status, 'present'); assert.equal(r.body.effectiveHours, 8.5);
    const old = r.body.punches.find((p) => p.type === 'out' && !p.active);
    assert.ok(old, 'original punch kept'); assert.equal(old.supersedeReason, 'Left late'); assert.ok(old.supersededBy); assert.ok(old.supersededAt);
    assert.equal(r.body.punches.length, 3);
  });
});

describe('employee actions over HTTP', () => {
  test('check in / out, duplicates, today and history', async () => {
    const fail = (r, s) => assert.equal(r.status, s, JSON.stringify(r.body));
    fail(await employee.post('/api/attendance/punch').send({ action: 'check_out' }), 409);
    fail(await employee.post('/api/attendance/punch').send({ action: 'dance' }), 400);
    const t = await employee.post('/api/attendance/punch').send({ action: 'check_in' });
    fail(t, 201); assert.equal(t.body.state, 'in'); assert.deepEqual(t.body.actions, ['break_out', 'check_out']);
    fail(await employee.post('/api/attendance/punch').send({ action: 'check_in' }), 409);
    fail(await employee.post('/api/attendance/punch').send({ action: 'break_out' }), 200);
    fail(await employee.post('/api/attendance/punch').send({ action: 'break_in' }), 200);
    const out = await employee.post('/api/attendance/punch').send({ action: 'check_out' });
    fail(out, 200); assert.equal(out.body.state, 'out');
    assert.equal(out.body.punches.length, 4); assert.equal(out.body.timezone, 'Asia/Kolkata');
    assert.equal(out.body.expectedCheckIn && typeof out.body.expectedCheckIn, 'string');
    const today = (await employee.get('/api/attendance/today')).body;
    assert.equal(today.punches.length, 4);
    const hist = (await employee.get('/api/attendance/history')).body;
    assert.ok(hist.items.length >= 1 && hist.items.every((r) => r.date));
    assert.ok(await AuditLog.findOne({ action: 'Check In' })); assert.ok(await AuditLog.findOne({ action: 'Check Out' }));
  });

  test('history filters, calendar and day detail', async () => {
    const q = (p) => employee.get('/api/attendance/history?' + p);
    const all = (await q('from=2026-02-01&to=2026-02-28')).body;
    assert.equal(all.total, 28 - 0); // every calendar day from the joining date on is accounted for
    const wo = (await q('from=2026-02-01&to=2026-02-28&status=weekly_off')).body;
    assert.ok(wo.total >= 8 && wo.items.every((r) => r.status === 'weekly_off'));
    assert.equal((await q('from=2026-02-01&to=2026-02-28&q=leave')).body.items.every((r) => r.status === 'leave'), true);
    assert.equal((await q('from=2026-02-28&to=2026-02-01')).status, 400);
    const cal = (await employee.get('/api/attendance/calendar?month=2026-02')).body;
    assert.equal(cal.days.length, 28); assert.equal(cal.summary.leave, 1); assert.equal(cal.summary.absent >= 1, true);
    assert.equal((await employee.get('/api/attendance/calendar?month=2026-13')).status, 400);
    const d = (await employee.get('/api/attendance/day?date=2026-01-26')).body;
    assert.equal(d.status, 'holiday'); assert.equal(d.note, 'Republic Day');
  });

  test('employees cannot edit, delete, see others, or open the admin views', async () => {
    const id = String((await emp('RLC0005'))._id);
    assert.equal((await employee.post('/api/attendance/manual').send({ employeeId: id, date: '2026-02-02', status: 'present', reason: 'x' })).status, 403);
    assert.equal((await employee.get('/api/attendance/dashboard')).status, 403);
    assert.equal((await employee.get('/api/attendance/employees')).status, 403);
    assert.equal((await employee.get(`/api/attendance/calendar?employeeId=${id}`)).status, 404);
    const a = await Attendance.findOne();
    assert.equal((await admin.delete(`/api/attendance/${a._id}`)).status, 404); // no delete route exists, for anyone
    assert.equal((await employee.put(`/api/attendance/${a._id}`).send({ status: 'present' })).status, 404);
    assert.equal((await request(app).get('/api/attendance/today')).status, 401);
  });

  test('super admin in Employee Mode has only employee rights', async () => {
    await admin.put('/api/auth/mode').send({ mode: 'employee' });
    try { assert.equal((await admin.get('/api/attendance/dashboard')).status, 403); } finally { await admin.put('/api/auth/mode').send({ mode: 'admin' }); }
  });
});

describe('dashboard and team scope', () => {
  test('counts per day for HR, scoped to the team for a manager', async () => {
    const d = (await hr.get('/api/attendance/dashboard?date=2026-02-02')).body;
    assert.equal(d.totalEmployees, await Employee.countDocuments());
    assert.ok(d.present >= 2); assert.ok(d.halfDay >= 1); assert.ok(d.late >= 0);
    const sum = d.present + d.absent + d.halfDay + d.onLeave + d.wfh + d.onDuty + d.missingPunches + d.weeklyOff + d.holiday;
    assert.equal(sum, await Employee.countDocuments({ dateOfJoining: { $lte: new Date('2026-02-02') } })); // every joined employee has exactly one status
    assert.ok(d.missingPunches >= 1); // RLC0009 forgot to check out
    const sun = (await hr.get('/api/attendance/dashboard?date=2026-02-01')).body;
    assert.equal(sun.weeklyOff, sun.totalEmployees - (await Employee.countDocuments({ dateOfJoining: { $gt: new Date('2026-02-01') } })));
    const m = (await manager.get('/api/attendance/dashboard?date=2026-02-02')).body;
    const team = await Employee.countDocuments({ reportingManagerId: (await emp('RLC0003'))._id });
    assert.equal(m.totalEmployees, team);
    assert.equal((await hr.get('/api/attendance/dashboard?date=2099-01-01')).status, 400);
  });

  test('employee-level view with filters; manager sees only direct reports', async () => {
    const late = (await hr.get('/api/attendance/employees?date=2026-02-12&status=late')).body;
    assert.ok(late.items.some((r) => r.employee.code === 'RLC0008') && late.items.every((r) => r.lateByMinutes > 0));
    const search = (await hr.get('/api/attendance/employees?date=2026-02-02&q=RLC0005')).body;
    assert.equal(search.total, 1);
    const ananya = String((await emp('RLC0004'))._id), vikram = String((await emp('RLC0005'))._id);
    assert.equal((await manager.get(`/api/attendance/calendar?month=2026-02&employeeId=${ananya}`)).status, 200);
    assert.equal((await manager.get(`/api/attendance/calendar?month=2026-02&employeeId=${vikram}`)).status, 404);
    assert.equal((await hr.get(`/api/attendance/calendar?month=2026-02&employeeId=${vikram}`)).status, 200);
  });
});

describe('regularization and approvals', () => {
  const raise = (body, who = employee) => who.post('/api/regularizations').send(body);
  let reg;

  test('request validation', async () => {
    assert.equal((await raise({})).status, 400);
    assert.equal((await raise({ type: 'missing_checkout', date: '2099-01-01', checkOut: '18:00', reason: 'x' })).status, 400);
    assert.equal((await raise({ type: 'missing_checkout', date: '2026-02-04', reason: 'x' })).body.fields.checkOut.length > 0, true);
    assert.equal((await raise({ type: 'missing_checkout', date: '2026-02-04', checkOut: '18:00' })).body.fields.reason.length > 0, true);
    assert.equal((await raise({ type: 'wrong_status', date: '2026-02-04', reason: 'x', requestedStatus: 'nope' })).status, 400);
    assert.equal((await raise({ type: 'missing_checkout', date: '2026-02-04', checkOut: '18:00', reason: 'x', attachment: { name: 'a.exe', data: Buffer.from('MZ....').toString('base64') } })).status, 400);
  });

  test('missing check-out goes manager → HR, then updates attendance', async () => {
    // Ananya forgot to check out on 2 Feb
    const e = await emp('RLC0004');
    await punches(e, '2026-02-02', [['check_in', '09:30']]);
    assert.equal((await day(e, '2026-02-02')).status, 'missed_punch');
    const r = await raise({ type: 'missing_checkout', date: '2026-02-02', checkOut: '18:00', reason: 'Forgot to punch out', remarks: 'Client call', attachment: { name: 'proof.png', data: PNG } });
    assert.equal(r.status, 201, JSON.stringify(r.body)); reg = r.body;
    assert.equal(reg.status, 'pending'); assert.equal(reg.levels.length, 2); assert.equal(reg.levels[0].approver, 'Arjun Banerjee'); assert.equal(reg.awaiting, 'Arjun Banerjee');
    assert.equal((await raise({ type: 'missing_checkout', date: '2026-02-02', checkOut: '18:00', reason: 'again' })).status, 409); // one pending request per day
    // permissions
    assert.equal((await employee.post(`/api/regularizations/${reg.id}/approve`).send({})).status, 403); // never your own
    assert.equal(reg.canDecide, false);
    assert.equal((await manager.get(`/api/regularizations/${reg.id}`)).body.canDecide, true);
    assert.equal((await employee.get('/api/regularizations?scope=all')).body.total, 1); // employees only ever see their own
    const att = await employee.get(`/api/regularizations/${reg.id}/attachment`);
    assert.equal(att.status, 200); assert.equal(att.headers['content-type'], 'image/png');
    // level 1: manager
    const m1 = await manager.post(`/api/regularizations/${reg.id}/approve`).send({});
    assert.equal(m1.status, 200); assert.equal(m1.body.status, 'pending'); assert.equal(m1.body.awaiting, 'Priya Menon');
    assert.equal((await day(e, '2026-02-02')).status, 'missed_punch'); // not applied yet
    assert.equal((await manager.post(`/api/regularizations/${reg.id}/approve`).send({})).status, 403); // manager is no longer the current approver
    // level 2: HR
    const h = await hr.post(`/api/regularizations/${reg.id}/approve`).send({ comment: 'ok' });
    assert.equal(h.status, 200); assert.equal(h.body.status, 'approved');
    assert.equal((await hr.post(`/api/regularizations/${reg.id}/approve`).send({})).status, 409);
    const d = (await employee.get('/api/attendance/day?date=2026-02-02')).body;
    assert.equal(d.status, 'present'); assert.equal(d.effectiveHours, 8.5);
    assert.equal(d.punches.length, 2); // check-in kept as-is
    for (const a of ['Regularization Requested', 'Regularization Approved', 'Attendance Updated']) assert.ok(await AuditLog.findOne({ action: a }), a);
  });

  test('wrong punch keeps the original; HR decides all remaining levels at once', async () => {
    const r = (await raise({ type: 'wrong_punch', date: '2026-02-02', checkIn: '09:00', reason: 'Punched late by mistake' })).body;
    const h = await hr.post(`/api/regularizations/${r.id}/approve`).send({});
    assert.equal(h.body.status, 'approved'); assert.ok(h.body.levels.every((l) => l.status === 'approved'));
    const d = (await employee.get('/api/attendance/day?date=2026-02-02')).body;
    const ins = d.punches.filter((p) => p.type === 'in');
    assert.equal(ins.length, 2);
    const [orig, now] = [ins.find((p) => !p.active), ins.find((p) => p.active)];
    assert.equal(orig.supersedeReason, 'Punched late by mistake'); assert.ok(orig.supersededBy && orig.supersededAt); assert.equal(orig.replacedBy, now.id);
    assert.equal(now.replaces, orig.id); assert.equal(now.reason, 'Punched late by mistake'); assert.ok(now.by);
    assert.equal(d.effectiveHours, 9); assert.equal(d.regularizations.length, 2);
  });

  test('rejection needs a reason and leaves attendance untouched; wrong status override', async () => {
    const r = (await raise({ type: 'wrong_status', date: '2026-02-16', requestedStatus: 'present', reason: 'I was in office' })).body;
    assert.equal((await manager.post(`/api/regularizations/${r.id}/reject`).send({})).status, 400);
    const rej = await manager.post(`/api/regularizations/${r.id}/reject`).send({ comment: 'No record of this' });
    assert.equal(rej.body.status, 'rejected');
    assert.equal((await employee.get('/api/attendance/day?date=2026-02-16')).body.status, 'absent');
    assert.ok(await AuditLog.findOne({ action: 'Regularization Rejected' }));
    const r2 = (await raise({ type: 'wrong_status', date: '2026-02-16', requestedStatus: 'wfh', reason: 'Worked from home' })).body;
    assert.equal((await hr.post(`/api/regularizations/${r2.id}/approve`).send({})).body.status, 'approved');
    assert.equal((await employee.get('/api/attendance/day?date=2026-02-16')).body.status, 'wfh');
  });

  test('a manager sees only their team’s requests; other managers cannot open them', async () => {
    const list = (await manager.get('/api/regularizations')).body;
    assert.ok(list.total >= 3 && list.items.every((i) => i.employee.code === 'RLC0004'));
    const other = await as('hr@demohrms.com'); // HR sees everything
    assert.ok((await other.get('/api/regularizations')).body.total >= 3);
    // a non-reporting manager: make Vikram's request, Arjun is not his manager
    const vik = await Employee.findOne({ employeeId: 'RLC0005' });
    const { Regularization } = require('../models');
    const x = await Regularization.create({ organizationId: vik.organizationId, employee: vik._id, date: new Date('2026-02-03'), type: 'wrong_status', requestedStatus: 'present', reason: 'x', levels: [{ sequence: 1, approverType: 'role', role: 'hr_admin' }] });
    assert.equal((await manager.get(`/api/regularizations/${x._id}`)).status, 404);
    assert.equal((await manager.post(`/api/regularizations/${x._id}/approve`).send({})).status, 404);
  });

  test('request with no workflow configured falls back to HR/Admin', async () => {
    const { ApprovalWorkflow } = require('../models');
    await ApprovalWorkflow.updateOne({ requestType: 'attendance_regularization' }, { active: false });
    try {
      const r = await raise({ type: 'missing_checkin', date: '2026-02-03', checkIn: '09:30', reason: 'x' });
      assert.equal(r.status, 201); assert.equal(r.body.awaiting, 'HR Admin'); assert.equal(r.body.levels.length, 1);
      assert.equal((await manager.post(`/api/regularizations/${r.body.id}/approve`).send({})).status, 403);
    } finally { await ApprovalWorkflow.updateOne({ requestType: 'attendance_regularization' }, { active: true }); }
  });
});

describe('timezone', () => {
  test('instants are stored in UTC and shown for the organization timezone', async () => {
    const t = at('2026-02-02', '09:30');
    assert.equal(t.toISOString(), '2026-02-02T04:00:00.000Z');
    assert.equal(A.ymdIn(new Date('2026-02-02T19:00:00Z'), 'Asia/Kolkata'), '2026-02-03'); // 00:30 IST next day
    assert.equal(A.minutesIn(t, 'Asia/Kolkata'), 570);
    assert.equal((await Organization.findOne()).timezone, 'Asia/Kolkata');
  });
});
