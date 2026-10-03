// Phase 5: shifts, assignment, rotations, weekly off, shift-based attendance, locks, manual changes, permissions.
// Runs against the throwaway hrms_test database. Engine tests pass an explicit `now` to attendance.punch().
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const { Employee, Attendance, AttendancePunch, AuditLog, ShiftAssignment, ShiftChange, AttendanceChange, AttendanceLock, Master, Shift } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const at = (ymd, hm) => A.zonedToUtc(ymd, hm, 'Asia/Kolkata');
const emp = (code) => Employee.findOne({ employeeId: code });
const id = async (code) => String((await emp(code))._id);
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };

let admin, hr, manager, employee, S; // S: shifts by code
const day = async (e, ymd) => (await A.daysFor(await A.loadCtx(e.organizationId), [e], ymd, ymd))[0];
// Runs [action, 'HH:MM', ymd?] punches for one employee on a shift date and returns that date's attendance row
const punches = async (e, ymd, list) => { for (const [action, hm, d = ymd] of list) await A.punch(await A.loadCtx(e.organizationId), e, action, { now: at(d, hm), userId: new mongoose.Types.ObjectId() }); return Attendance.findOne({ employee: e._id, date: new Date(ymd) }); };
const assign = (body) => hr.post('/api/shift-assignments/assign').send(body);
const cell = async (code, ymd) => (await hr.get(`/api/shift-calendar?view=day&date=${ymd}&employeeId=${await id(code)}`)).body.items[0]?.days[0];

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
  S = Object.fromEntries((await hr.get('/api/shifts')).body.map((s) => [s.code, s]));
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('shift setup', () => {
  test('the seeded shifts: fixed, overnight and flexible', () => {
    assert.deepEqual([S.GEN.type, S.NIGHT.type, S.FLEX.type], ['fixed', 'overnight', 'flexible']);
    assert.equal(S.GEN.startTime, '09:30'); assert.equal(S.GEN.endTime, '18:30'); assert.equal(S.NIGHT.overnight, true); assert.equal(S.FLEX.startTime, undefined);
  });

  test('create validates times by type and derives working hours', async () => {
    const base = { name: 'Support Shift', code: 'SUP', type: 'fixed', startTime: '08:00', endTime: '16:00', breakMinutes: 30 };
    const bad = async (patch) => (await hr.post('/api/shifts').send({ ...base, code: 'TMP', name: 'Tmp', ...patch }));
    assert.equal((await bad({ endTime: '07:00' })).body.fields.endTime.length > 0, true); // fixed must end the same day
    assert.equal((await bad({ type: 'overnight' })).body.fields.endTime.length > 0, true); // overnight must end earlier than it starts
    assert.equal((await bad({ startTime: '25:00' })).body.fields.startTime.length > 0, true);
    assert.equal((await bad({ endTime: '08:00' })).status, 400);
    assert.equal((await bad({ code: 'bad code!' })).body.fields.code.length > 0, true);
    assert.equal((await bad({ type: 'flexible', startTime: undefined, endTime: undefined })).body.fields.workingHours.length > 0, true); // flexible needs its hours
    assert.equal((await bad({ halfDayHours: 9 })).body.fields.halfDayHours.length > 0, true);
    assert.equal((await bad({ breakMinutes: 600 })).status, 400);
    assert.equal((await bad({ code: 'GEN', name: 'Whatever' })).body.fields.code, 'Already exists');
    const r = ok(await hr.post('/api/shifts').send(base), 201);
    assert.equal(r.workingHours, 7.5); // 8h less the 30 minute break
    assert.equal(r.graceMinutes, 15); assert.equal(r.lateComing.action, 'half_day'); // unset rules default to the organization's
    assert.ok(await AuditLog.findOne({ action: 'Shift Created' }));
    const upd = ok(await hr.put(`/api/shifts/${r.id}`).send({ ...base, endTime: '17:00', breakMinutes: 60, weeklyOff: [0] }));
    assert.equal(upd.workingHours, 8); assert.deepEqual(upd.weeklyOff, [0]);
    assert.ok(await AuditLog.findOne({ action: 'Shift Updated' })); assert.ok(await AuditLog.findOne({ action: 'Weekly Off Changed' }));
    ok(await hr.put(`/api/shifts/${r.id}`).send({ ...base, endTime: '17:00', breakMinutes: 60, weeklyOff: [0], active: false }));
    assert.equal((await assign({ employeeIds: [await id('RLC0005')], shiftId: r.id, effectiveFrom: '2026-03-02' })).status, 400); // inactive shifts cannot be assigned
  });

  test('only HR/Admin manage shifts; managers can read, employees cannot', async () => {
    assert.equal((await employee.post('/api/shifts').send({})).status, 403);
    assert.equal((await manager.post('/api/shifts').send({})).status, 403);
    assert.equal((await manager.get('/api/shifts')).status, 200);
    assert.equal((await employee.get('/api/shifts')).status, 403);
    assert.equal((await admin.post('/api/shifts').send({})).status, 400); // super admin is allowed (and validated)
  });
});

describe('assignment, change, remove and history', () => {
  test('individual assignment, change (history kept), temporary assignment, remove', async () => {
    const v = await id('RLC0005');
    ok(await assign({ employeeIds: [v], shiftId: S.GEN.id, effectiveFrom: '2026-03-02', remark: 'Joined litigation team' }));
    ok(await assign({ employeeIds: [v], shiftId: S.EVE.id, effectiveFrom: '2026-03-16' }));
    const list = (await hr.get('/api/shift-assignments?q=RLC0005&limit=5')).body.items[0];
    assert.equal(list.code, 'RLC0005'); assert.equal(list.shift.code, 'EVE'); assert.equal(list.status, 'assigned'); assert.ok(list.effectiveFrom); assert.equal(list.department, 'Legal');
    // the earlier assignment is cut short, not deleted
    const rows = await ShiftAssignment.find({ employee: v }).sort({ effectiveFrom: 1 });
    assert.equal(rows.length, 2); assert.equal(rows[0].effectiveTo.toISOString().slice(0, 10), '2026-03-15'); assert.equal(rows[1].effectiveTo, undefined);
    assert.equal((await cell('RLC0005', '2026-03-10')).code, 'GEN'); assert.equal((await cell('RLC0005', '2026-03-16')).code, 'EVE');
    // temporary: night shift for three days, evening resumes afterwards
    ok(await assign({ employeeIds: [v], shiftId: S.NIGHT.id, effectiveFrom: '2026-03-20', effectiveTo: '2026-03-22' }));
    assert.deepEqual([(await cell('RLC0005', '2026-03-19')).code, (await cell('RLC0005', '2026-03-21')).code, (await cell('RLC0005', '2026-03-23')).code], ['EVE', 'NIGHT', 'EVE']);
    // history: previous / new / effective date / changed by / changed date
    const h = (await hr.get(`/api/shift-history?employeeId=${v}`)).body.items;
    assert.equal(h.length, 3);
    const change = h.find((x) => x.kind === 'changed' && x.effectiveFrom.startsWith('2026-03-16'));
    assert.match(change.previous, /^General Shift/); assert.match(change.next, /^Evening Shift/); assert.equal(change.changedBy, 'Priya Menon'); assert.ok(change.changedAt);
    assert.equal(h.find((x) => x.kind === 'assigned').remark, 'Joined litigation team');
    // remove: back to the organization default from that date; the history stays
    ok(await hr.post('/api/shift-assignments/remove').send({ employeeIds: [v], effectiveFrom: '2026-04-01' }));
    assert.equal((await cell('RLC0005', '2026-03-30')).code, 'EVE'); assert.equal((await cell('RLC0005', '2026-04-02')).name, 'General'); assert.equal((await cell('RLC0005', '2026-04-02')).code, undefined);
    assert.equal(await ShiftAssignment.countDocuments({ employee: v }), 4); // general, evening, night, evening again
    assert.equal((await ShiftChange.find({ employee: v, kind: 'removed' })).length, 1);
    for (const a of ['Shift Assigned', 'Shift Changed', 'Shift Removed']) assert.ok(await AuditLog.findOne({ action: a }), a);
    // an employee can read their own history, not someone else's
    assert.equal((await employee.get(`/api/shift-history?employeeId=${v}`)).status, 404);
  });

  test('assigning again is a no-op; invalid input is rejected', async () => {
    const v = await id('RLC0013');
    assert.equal(ok(await assign({ employeeIds: [v], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).applied, 1);
    const again = ok(await assign({ employeeIds: [v], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' }));
    assert.equal(again.applied, 0); assert.equal(again.unchanged, 1);
    assert.equal((await assign({ employeeIds: [], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).status, 400);
    assert.equal((await assign({ employeeIds: [v], effectiveFrom: '2026-03-02' })).status, 400);
    assert.equal((await assign({ employeeIds: [v], shiftId: S.GEN.id, effectiveFrom: 'soon' })).status, 400);
    assert.equal((await assign({ employeeIds: [v], shiftId: S.GEN.id, effectiveFrom: '2026-03-02', effectiveTo: '2026-03-01' })).status, 400);
    assert.equal((await assign({ employeeIds: [v, 'nope'], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).status, 400);
  });

  test('bulk: filter, confirm with a preview, apply; former employees are skipped', async () => {
    const fin = (await hr.get('/api/masters/department')).body.find((d) => d.name === 'Finance').id;
    const ids = (await hr.get(`/api/shift-assignments?departmentId=${fin}&idsOnly=1`)).body;
    assert.equal(ids.ids.length, await Employee.countDocuments({ departmentId: fin }));
    await Employee.updateOne({ employeeId: 'RLC0020' }, { employmentStatus: 'resigned' });
    const body = { employeeIds: ids.ids, shiftId: S.EVE.id, effectiveFrom: '2026-03-02' };
    const pre = ok(await hr.post('/api/shift-assignments/preview').send(body));
    const eveBefore = await ShiftAssignment.countDocuments({ shift: S.EVE.id });
    assert.equal(pre.willChange, pre.rows.length); assert.equal(pre.unchanged, 0); // the preview writes nothing:
    assert.equal(await ShiftAssignment.countDocuments({ shift: S.EVE.id }), eveBefore);
    assert.equal(pre.rows.length + pre.skipped.length, ids.ids.length); assert.equal(pre.skipped[0].code, 'RLC0020');
    assert.match(pre.rows[0].previous, /default/); assert.match(pre.rows[0].next, /^Evening Shift/);
    const applied = ok(await assign(body));
    assert.equal(applied.applied, pre.rows.length); assert.equal(applied.skipped[0].code, 'RLC0020');
    assert.equal(await ShiftAssignment.countDocuments({ shift: S.EVE.id }), eveBefore + pre.rows.length);
    assert.equal(await ShiftChange.countDocuments({ bulk: true, newLabel: /Evening/ }), pre.rows.length);
    const log = await AuditLog.findOne({ action: 'Bulk Shift Assignment' });
    assert.match(log.detail, new RegExp(`Employees: ${pre.rows.length}`));
    await Employee.updateOne({ employeeId: 'RLC0020' }, { employmentStatus: 'notice_period' });
    // assignment list filters
    const un = (await hr.get('/api/shift-assignments?status=unassigned&limit=100')).body;
    assert.ok(un.items.every((r) => r.status === 'unassigned'));
    const eve = (await hr.get(`/api/shift-assignments?shiftId=${S.EVE.id}&limit=100`)).body;
    assert.ok(eve.items.every((r) => r.shift.code === 'EVE') && eve.total >= pre.rows.length);
  });

  test('nobody changes their own shift; employees and managers cannot assign', async () => {
    const own = await id('RLC0002'); // Priya, the HR Admin
    assert.equal((await assign({ employeeIds: [own], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).status, 403);
    assert.equal((await hr.put('/api/weekly-off').send({ employeeIds: [own], weeklyOff: [0] })).status, 403);
    const sa = ok(await admin.post('/api/shift-assignments/assign').send({ employeeIds: [await id('RLC0001')], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })); // super admin may
    assert.equal(sa.applied, 1);
    const me = await id('RLC0004');
    for (const who of [employee, manager]) {
      assert.equal((await who.post('/api/shift-assignments/assign').send({ employeeIds: [me], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).status, 403);
      assert.equal((await who.post('/api/shift-assignments/remove').send({ employeeIds: [me] })).status, 403);
      assert.equal((await who.get('/api/shift-assignments')).status, 403);
    }
    await admin.put('/api/auth/mode').send({ mode: 'employee' });
    try { assert.equal((await admin.post('/api/shift-assignments/assign').send({ employeeIds: [me], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' })).status, 403); } finally { await admin.put('/api/auth/mode').send({ mode: 'admin' }); }
  });
});

describe('shift-based attendance', () => {
  test('late, early, hours and full/half day come from the assigned shift, not hardcoded timings', async () => {
    const e = await emp('RLC0006');
    ok(await assign({ employeeIds: [String(e._id)], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' }));
    // organization default ends 18:00; the General Shift ends 18:30, so leaving at 18:00 is early under this shift
    const a = await punches(e, '2026-03-03', [['check_in', '09:50'], ['check_out', '18:00']]);
    assert.equal(a.shift.code, 'GEN'); assert.equal(a.shift.end, '18:30');
    assert.equal(a.lateByMinutes, 20); assert.equal(a.earlyByMinutes, 30); assert.equal(a.effectiveHours, 8.17); assert.equal(a.status, 'present');
    const d = (await hr.get(`/api/attendance/day?date=2026-03-03&employeeId=${e._id}`)).body;
    assert.equal(d.shift.code, 'GEN'); assert.equal(d.expectedCheckIn, at('2026-03-03', '09:30').toISOString()); assert.equal(d.expectedCheckOut, at('2026-03-03', '18:30').toISOString());
    assert.equal((await punches(e, '2026-03-04', [['check_in', '09:44'], ['check_out', '18:30']])).lateByMinutes, 0); // inside the 15 minute grace
    assert.equal((await punches(e, '2026-03-05', [['check_in', '09:30'], ['check_out', '14:30']])).status, 'half_day'); // 5h: >= 4.5, < 8
    assert.equal((await punches(e, '2026-03-06', [['check_in', '09:30'], ['check_out', '12:00']])).status, 'absent'); // 2.5h < minimum 4
  });

  test('a shift change leaves existing attendance alone and applies from its effective date', async () => {
    const e = await emp('RLC0006');
    ok(await assign({ employeeIds: [String(e._id)], shiftId: S.EVE.id, effectiveFrom: '2026-03-09' }));
    const old = await Attendance.findOne({ employee: e._id, date: new Date('2026-03-03') });
    assert.equal(old.shift.code, 'GEN'); assert.equal(old.lateByMinutes, 20); // untouched
    assert.equal((await day(e, '2026-03-03')).shift.code, 'GEN');
    const n = await punches(e, '2026-03-10', [['check_in', '14:20'], ['check_out', '22:00']]);
    assert.equal(n.shift.code, 'EVE'); assert.equal(n.lateByMinutes, 20); assert.equal(n.earlyByMinutes, 0); assert.equal(n.status, 'present'); // 7.67h >= 7.5
    assert.equal((await ShiftChange.countDocuments({ employee: e._id })), 2);
  });

  test('overnight 22:00 → 06:00 is one record on the day the shift started', async () => {
    const e = await emp('RLC0007');
    ok(await assign({ employeeIds: [String(e._id)], shiftId: S.NIGHT.id, effectiveFrom: '2026-03-02' }));
    const a = await punches(e, '2026-03-02', [['check_in', '22:05'], ['check_out', '06:10', '2026-03-03']]);
    assert.equal(a.date.toISOString().slice(0, 10), '2026-03-02'); assert.equal(a.shift.overnight, true);
    assert.equal(a.lateByMinutes, 0); assert.equal(a.earlyByMinutes, 0); assert.equal(a.effectiveHours, 8.08); assert.equal(a.status, 'present');
    assert.equal(await Attendance.countDocuments({ employee: e._id }), 1); // nothing is created for 3 March
    assert.equal(await AttendancePunch.countDocuments({ attendance: a._id }), 2);
    // still checked in at 02:00 is not a missed punch; a check-in after midnight belongs to the previous evening
    const late = await punches(e, '2026-03-04', [['check_in', '01:30', '2026-03-05'], ['check_out', '06:00', '2026-03-05']]);
    assert.equal(late.date.toISOString().slice(0, 10), '2026-03-04'); assert.equal(late.lateByMinutes, 210);
    assert.equal(await Attendance.countDocuments({ employee: e._id }), 2);
    // a regularization for the overnight shift's check-out lands on the next calendar day
    const t = A.requestedTimes(await A.loadCtx(e.organizationId), '2026-03-06', '22:00', '06:00', (await A.shiftFor(await A.loadCtx(e.organizationId), e, '2026-03-06')).shift);
    assert.equal(t.checkOut.toISOString(), at('2026-03-07', '06:00').toISOString());
  });

  test('flexible shifts: hours decide the status, no late or early', async () => {
    const e = await emp('RLC0012');
    ok(await assign({ employeeIds: [String(e._id)], shiftId: S.FLEX.id, effectiveFrom: '2026-03-02' }));
    const full = await punches(e, '2026-03-03', [['check_in', '11:30'], ['check_out', '20:00']]);
    assert.equal(full.status, 'present'); assert.equal(full.lateByMinutes, 0); assert.equal(full.earlyByMinutes, 0); assert.equal(full.shift.flexible, true);
    assert.equal((await punches(e, '2026-03-04', [['check_in', '08:00'], ['check_out', '13:00']])).status, 'half_day');
    assert.equal((await punches(e, '2026-03-05', [['check_in', '15:00'], ['check_out', '17:00']])).status, 'absent');
    const d = (await hr.get(`/api/attendance/day?date=2026-03-03&employeeId=${e._id}`)).body;
    assert.equal(d.shift.flexible, true); assert.equal(d.expectedCheckIn, undefined); assert.equal(d.shift.workingHours, 8);
    // an unclosed flexible day becomes a missed punch a full day plus the grace after check-in
    await punches(e, '2026-03-09', [['check_in', '10:00']]);
    assert.equal((await day(e, '2026-03-09')).status, 'missed_punch');
  });

  test('someone with no assignment follows the organization default shift', async () => {
    const e = await emp('RLC0015');
    const a = await punches(e, '2026-03-03', [['check_in', '09:30'], ['check_out', '18:00']]);
    assert.equal(a.shift.name, 'General'); assert.equal(a.shift.end, '18:00'); assert.equal(a.status, 'present');
  });
});

describe('rotations', () => {
  let rot;
  test('Week 1 General → Week 2 Evening → Week 3 Night, repeating', async () => {
    const body = { name: 'Support Rota', unit: 'weeks', periodLength: 1, startDate: '2026-03-02', shiftIds: [S.GEN.id, S.EVE.id, S.NIGHT.id], employeeIds: [await id('RLC0010'), await id('RLC0011')], effectiveFrom: '2026-03-02' };
    for (const bad of [{ shiftIds: [S.GEN.id] }, { name: '' }, { startDate: 'x' }, { periodLength: 0 }, { shiftIds: [S.GEN.id, 'nope'] }]) assert.equal((await hr.post('/api/shift-rotations').send({ ...body, ...bad })).status, 400);
    rot = ok(await hr.post('/api/shift-rotations').send(body), 201);
    assert.deepEqual(rot.steps.map((s) => s.code), ['GEN', 'EVE', 'NIGHT']); assert.equal(rot.employees.length, 2);
    for (const [d, code] of [['2026-03-02', 'GEN'], ['2026-03-08', 'GEN'], ['2026-03-09', 'EVE'], ['2026-03-15', 'EVE'], ['2026-03-16', 'NIGHT'], ['2026-03-23', 'GEN'], ['2026-03-30', 'EVE']]) {
      const c = await cell('RLC0010', d);
      assert.equal(c.code, code, d); assert.equal(c.rotation, true);
    }
    assert.equal((await hr.post('/api/shift-rotations').send(body)).body.fields.name, 'Already exists');
    assert.ok(await AuditLog.findOne({ action: 'Rotation Created' }));
    assert.match((await ShiftChange.findOne({ employee: await id('RLC0010') })).newLabel, /Rotation: Support Rota/);
  });

  test('attendance uses the rotation\'s shift for that week', async () => {
    const e = await emp('RLC0010');
    const w2 = await punches(e, '2026-03-10', [['check_in', '14:00'], ['check_out', '22:00']]);
    assert.equal(w2.shift.code, 'EVE'); assert.equal(w2.status, 'present');
    const w3 = await punches(e, '2026-03-16', [['check_in', '22:00'], ['check_out', '06:00', '2026-03-17']]);
    assert.equal(w3.shift.code, 'NIGHT'); assert.equal(w3.shift.overnight, true); assert.equal(w3.status, 'present');
    const list = (await hr.get('/api/shift-assignments?q=RLC0010')).body.items[0];
    assert.match(list.shift.name, /^Rotation: Support Rota/);
  });

  test('editing a rotation changes later days; dropping an employee ends it from today', async () => {
    const r = ok(await hr.put(`/api/shift-rotations/${rot.id}`).send({ name: 'Support Rota', unit: 'days', periodLength: 2, startDate: '2026-03-02', shiftIds: [S.EVE.id, S.GEN.id], employeeIds: [await id('RLC0010')] }));
    assert.equal(r.employees.length, 1); assert.equal(r.unit, 'days');
    assert.equal((await cell('RLC0010', '2026-03-02')).code, 'EVE'); assert.equal((await cell('RLC0010', '2026-03-04')).code, 'GEN'); assert.equal((await cell('RLC0010', '2026-03-06')).code, 'EVE');
    assert.equal((await cell('RLC0011', '2026-03-02')).code, 'EVE'); // the old days of a dropped employee are not rewritten ... until today
    assert.equal((await hr.get('/api/shift-assignments?q=RLC0011')).body.items[0].status, 'unassigned');
    assert.ok(await AuditLog.findOne({ action: 'Rotation Updated' }));
    assert.equal((await employee.post('/api/shift-rotations').send({})).status, 403);
    assert.equal((await manager.get('/api/shift-rotations')).status, 200);
  });
});

describe('weekly off', () => {
  test('Saturday + Sunday, Sunday only, per-employee override, and back to the default', async () => {
    const e = await emp('RLC0013'), v = String(e._id); // on the General Shift since an earlier test
    const sat = '2026-03-07', sun = '2026-03-08';
    const status = async (d) => (await day(await emp('RLC0013'), d)).status; // reloaded each time: the override lives on the employee
    assert.equal(await status(sat), 'weekly_off'); assert.equal(await status(sun), 'weekly_off'); // organization default: Sat + Sun
    // shift level: Sunday only
    const g = (await hr.get('/api/shifts')).body.find((s) => s.code === 'GEN');
    ok(await hr.put(`/api/shifts/${g.id}`).send({ ...g, weeklyOff: [0] }));
    assert.equal(await status(sat), 'absent'); assert.equal(await status(sun), 'weekly_off');
    // employee level: Friday + Saturday (multiple), wins over the shift
    ok(await hr.put('/api/weekly-off').send({ employeeIds: [v], weeklyOff: [5, 6] }));
    assert.deepEqual([await status('2026-03-06'), await status(sat), await status(sun)], ['weekly_off', 'weekly_off', 'absent']);
    const row = (await hr.get('/api/shift-assignments?q=RLC0013')).body.items[0];
    assert.deepEqual(row.weeklyOff, [5, 6]); assert.equal(row.weeklyOffCustom, true);
    assert.equal((await cell('RLC0013', sat)).off, true); assert.equal((await cell('RLC0013', sun)).off, false);
    // existing attendance is not rewritten by a weekly-off change
    const worked = await punches(e, '2026-03-13', [['check_in', '09:30'], ['check_out', '18:30']]);
    assert.equal(worked.status, 'present'); assert.equal(await status('2026-03-13'), 'present'); // Friday is this employee's weekly off, but a day with attendance shows as worked
    ok(await hr.put('/api/weekly-off').send({ employeeIds: [v], weeklyOff: null }));
    assert.equal(await status(sat), 'absent'); // back to the shift's Sunday only
    ok(await hr.put(`/api/shifts/${g.id}`).send({ ...g, weeklyOff: null }));
    assert.equal(await status(sat), 'weekly_off'); // back to the organization
    assert.equal((await hr.put('/api/weekly-off').send({ employeeIds: [v], weeklyOff: [0, 1, 2, 3, 4, 5, 6] })).status, 400); // at least one working day
    assert.equal((await hr.put('/api/weekly-off').send({ employeeIds: [v], weeklyOff: [9] })).status, 400);
    assert.equal((await employee.put('/api/weekly-off').send({ employeeIds: [v], weeklyOff: [0] })).status, 403);
    assert.ok((await AuditLog.countDocuments({ action: 'Weekly Off Changed' })) >= 4);
  });
});

describe('shift calendar and my shift', () => {
  test('day, week and month views with employee / department / location / shift filters', async () => {
    const m = (await hr.get('/api/shift-calendar?view=month&date=2026-03-15&limit=100')).body;
    assert.equal(m.days.length, 31); assert.equal(m.from, '2026-03-01'); assert.equal(m.to, '2026-03-31');
    const w = (await hr.get('/api/shift-calendar?view=week&date=2026-03-11&limit=100')).body;
    assert.deepEqual([w.from, w.to, w.days.length], ['2026-03-09', '2026-03-15', 7]); // weeks start on the organization's week-start day (Monday)
    const d = (await hr.get('/api/shift-calendar?view=day&date=2026-03-11&limit=100')).body;
    assert.equal(d.days.length, 1);
    const night = (await hr.get(`/api/shift-calendar?view=month&date=2026-03-15&shiftId=${S.NIGHT.id}&limit=100`)).body;
    assert.ok(night.total >= 1 && night.items.every((r) => r.days.some((c) => c.code === 'NIGHT')));
    const legal = (await hr.get('/api/masters/department')).body.find((x) => x.name === 'Legal').id;
    const dep = (await hr.get(`/api/shift-calendar?view=day&date=2026-03-11&departmentId=${legal}&limit=100`)).body;
    assert.ok(dep.total >= 3 && dep.items.every((r) => r.employee.department === 'Legal'));
    const mum = (await hr.get('/api/masters/location')).body.find((x) => x.name === 'Mumbai').id;
    const loc = (await hr.get(`/api/shift-calendar?view=day&date=2026-03-11&locationId=${mum}&limit=100`)).body;
    assert.ok(loc.total >= 1 && loc.items.every((r) => r.employee.location === 'Mumbai'));
    const one = (await hr.get(`/api/shift-calendar?view=week&date=2026-03-11&employeeId=${await id('RLC0006')}`)).body;
    assert.equal(one.total, 1); assert.equal(one.items[0].days[1].code, 'EVE'); // worked 10 March under the evening shift
    assert.equal((await hr.get('/api/shift-calendar?date=nope')).status, 400);
  });

  test('a manager sees the team, an employee only themselves', async () => {
    const m = (await manager.get('/api/shift-calendar?view=day&date=2026-03-11&limit=100')).body;
    const codes = m.items.map((r) => r.employee.code);
    assert.ok(codes.includes('RLC0003') && codes.includes('RLC0004') && !codes.includes('RLC0005')); // self + direct reports
    assert.equal((await manager.get(`/api/shift-calendar?view=day&date=2026-03-11&employeeId=${await id('RLC0005')}`)).body.total, 0);
    const e = (await employee.get('/api/shift-calendar?view=month&date=2026-03-11')).body;
    assert.equal(e.total, 1); assert.equal(e.items[0].employee.code, 'RLC0004');
    assert.equal((await employee.get(`/api/shift-calendar?view=month&employeeId=${await id('RLC0005')}`)).body.total, 0);
  });

  test('employees see their own shift', async () => {
    ok(await assign({ employeeIds: [await id('RLC0004')], shiftId: S.GEN.id, effectiveFrom: '2026-03-02' }));
    const my = (await employee.get('/api/my-shift')).body;
    assert.equal(my.shift.code, 'GEN'); assert.equal(my.shift.start, '09:30'); assert.equal(my.week.length, 7); assert.equal(my.shift.assigned, true);
    assert.equal((await request(app).get('/api/my-shift')).status, 401);
    assert.equal((await employee.get('/api/shift-history')).body.items.length, 1);
  });
});

describe('manual attendance, change log and permissions', () => {
  test('HR adds, corrects and marks attendance with a reason; originals are kept', async () => {
    const e = await emp('RLC0017'), v = String(e._id), post = (b) => hr.post('/api/attendance/manual').send({ employeeId: v, ...b });
    // add attendance for a day with nothing recorded
    const added = ok(await post({ date: '2026-02-17', checkIn: '09:30', checkOut: '18:00', reason: 'Biometric was offline' }));
    assert.equal(added.status, 'present'); assert.equal(added.source, 'manual'); assert.equal(added.punches.length, 2);
    // reason is mandatory for every manual change
    for (const b of [{ status: 'absent' }, { checkOut: '17:00' }, { status: 'wfh', reason: '   ' }]) assert.equal((await post({ date: '2026-02-17', ...b })).body.fields.reason.length > 0, true);
    // correct a time: the original punch stays, superseded
    const fixed = ok(await post({ date: '2026-02-17', checkOut: '14:30', reason: 'Left early, confirmed by manager' }));
    assert.equal(fixed.status, 'half_day'); assert.equal(fixed.punches.filter((p) => p.type === 'out').length, 2); assert.equal(fixed.punches.find((p) => !p.active).supersedeReason, 'Left early, confirmed by manager');
    // mark statuses
    for (const s of ['absent', 'half_day', 'wfh', 'on_duty', 'present']) assert.equal(ok(await post({ date: '2026-02-17', status: s, reason: `Marked ${s}` })).status, s);
    assert.equal(ok(await post({ date: '2026-02-17', status: 'auto', reason: 'Back to calculated' })).status, 'half_day');
    assert.equal(ok(await post({ date: '2026-02-18', status: 'wfh', reason: 'Approved WFH' })).status, 'wfh'); // a day that had no row at all
    // nothing is deleted
    assert.equal((await hr.delete(`/api/attendance/${(await Attendance.findOne({ employee: e._id }))._id}`)).status, 404);
    // the change log keeps who / when / before / after
    const log = ok(await hr.get(`/api/attendance/change-log?employeeId=${v}&from=2026-02-01&to=2026-02-28&limit=100`));
    const manual = log.items.filter((i) => i.kind === 'manual');
    assert.equal(manual.length, 9); assert.ok(manual.every((i) => i.by === 'Priya Menon' && i.at && i.reason));
    const st = manual.find((i) => i.reason === 'Marked wfh').changes.find((c) => c.field === 'status');
    assert.deepEqual([st.from, st.to], ['half_day', 'wfh']);
    const co = manual.find((i) => i.reason === 'Left early, confirmed by manager').changes.find((c) => c.field === 'checkOut');
    assert.equal(co.from, at('2026-02-17', '18:00').toISOString()); assert.equal(co.to, at('2026-02-17', '14:30').toISOString());
    assert.ok(log.items.some((i) => i.kind === 'punch' && /added manually/.test(i.title)));
    assert.ok(log.items.some((i) => i.statusChanged));
    assert.ok(await AuditLog.findOne({ action: 'Manual Attendance Change' }));
    assert.equal(await AttendanceChange.countDocuments({ employee: e._id }), 9);
  });

  test('the change log covers original punches, regularization and shift changes', async () => {
    const e = await emp('RLC0004');
    const raised = ok(await employee.post('/api/regularizations').send({ type: 'missing_checkin', date: '2026-03-04', checkIn: '09:30', reason: 'Forgot to punch' }), 201);
    ok(await hr.post(`/api/regularizations/${raised.id}/approve`).send({}));
    const log = ok(await hr.get(`/api/attendance/change-log?employeeId=${e._id}&from=2026-03-01&to=2026-03-31`));
    const titles = log.items.map((i) => i.title);
    for (const t of ['Regularization requested', 'Regularization applied', 'Shift assigned']) assert.ok(titles.some((x) => x.startsWith(t)), t);
    assert.ok(log.items.find((i) => i.title === 'Regularization applied').changes.some((c) => c.field === 'status'));
    const sneha = ok(await hr.get(`/api/attendance/change-log?employeeId=${await id('RLC0006')}&from=2026-03-01&to=2026-03-31&limit=100`)).items;
    assert.ok(sneha.some((i) => i.kind === 'punch' && i.title === 'Check-in recorded' && i.source === 'web')); // original punches
    assert.ok(sneha.filter((i) => i.kind === 'shift').length === 2 && sneha.find((i) => i.title === 'Shift changed').previous.startsWith('General Shift'));
    assert.equal((await hr.get('/api/attendance/change-log')).status, 400);
    for (const who of [employee, manager]) assert.equal((await who.get(`/api/attendance/change-log?employeeId=${e._id}`)).status, 403);
  });

  test('only HR/Admin change attendance; managers and employees cannot', async () => {
    const b = { employeeId: await id('RLC0017'), date: '2026-02-19', status: 'present', reason: 'x' };
    for (const who of [employee, manager]) assert.equal((await who.post('/api/attendance/manual').send(b)).status, 403);
    assert.equal((await hr.post('/api/attendance/manual').send({ ...b, employeeId: await id('RLC0002') })).status, 403); // not your own
    assert.equal((await manager.get('/api/attendance/dashboard')).status, 200); // managers still see their team
  });
});

describe('attendance lock', () => {
  test('lock a date: nobody can change it until an authorized user unlocks it', async () => {
    const e = await emp('RLC0015'), v = String(e._id), lock = (b) => hr.post('/api/attendance/locks').send(b);
    assert.equal((await lock({ scope: 'date', date: '2026-02-10' })).body.fields.reason.length > 0, true); // reason required
    assert.equal((await lock({ scope: 'date', date: '2099-01-01', reason: 'x' })).status, 400);
    assert.equal((await lock({ scope: 'week', reason: 'x' })).status, 400);
    for (const who of [employee, manager]) assert.equal((await who.post('/api/attendance/locks').send({ scope: 'date', date: '2026-02-10', reason: 'x' })).status, 403);
    const l = ok(await lock({ scope: 'date', date: '2026-02-10', reason: 'Payroll cut-off' }), 201);
    assert.equal(l.active, true); assert.equal(l.lockedBy, 'Priya Menon'); assert.ok(l.lockedAt);
    assert.equal((await lock({ scope: 'date', date: '2026-02-10', reason: 'again' })).status, 409);
    // blocked for everyone: HR manual edits, employee punches, regularization requests and approvals
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-02-10', status: 'present', reason: 'Fix' })).status, 423);
    assert.equal((await A.punch(await A.loadCtx(e.organizationId), e, 'check_in', { now: at('2026-02-10', '09:30') }).catch((x) => x)).status, 423);
    assert.equal((await employee.post('/api/regularizations').send({ type: 'missing_checkin', date: '2026-02-10', checkIn: '09:30', reason: 'x' })).status, 423);
    assert.equal(await Attendance.countDocuments({ employee: e._id, date: new Date('2026-02-10') }), 0);
    // the day before is unaffected
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-02-09', status: 'present', reason: 'Fix' })).status, 200);
    assert.equal((await hr.get(`/api/attendance/day?date=2026-02-10&employeeId=${v}`)).body.locked, true);
    // unlock: authorized users only, with a reason
    assert.equal((await employee.post(`/api/attendance/locks/${l.id}/unlock`).send({ reason: 'x' })).status, 403);
    assert.equal((await manager.post(`/api/attendance/locks/${l.id}/unlock`).send({ reason: 'x' })).status, 403);
    assert.equal((await hr.post(`/api/attendance/locks/${l.id}/unlock`).send({})).status, 400);
    const u = ok(await hr.post(`/api/attendance/locks/${l.id}/unlock`).send({ reason: 'Missed a correction' }));
    assert.deepEqual([u.active, u.unlockedBy, u.unlockReason, u.lockedBy], [false, 'Priya Menon', 'Missed a correction', 'Priya Menon']); assert.ok(u.unlockedAt && u.lockedAt);
    assert.equal((await hr.post(`/api/attendance/locks/${l.id}/unlock`).send({ reason: 'again' })).status, 409);
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-02-10', status: 'present', reason: 'Fix' })).status, 200);
    for (const a of ['Attendance Locked', 'Attendance Unlocked']) assert.ok(await AuditLog.findOne({ action: a }), a);
    assert.equal((await AttendanceLock.find({ active: false })).length, 1); // the record stays after unlocking
  });

  test('lock a month; list the locks; a date inside a locked month is already locked', async () => {
    const v = await id('RLC0015');
    const m = ok(await hr.post('/api/attendance/locks').send({ scope: 'month', month: '2026-02', reason: 'February payroll closed' }), 201);
    assert.equal(m.key, '2026-02');
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-02-20', status: 'present', reason: 'Fix' })).status, 423);
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-03-20', status: 'present', reason: 'Fix' })).status, 200); // other months are open
    assert.equal((await hr.post('/api/attendance/locks').send({ scope: 'date', date: '2026-02-12', reason: 'x' })).status, 409);
    assert.equal((await hr.post('/api/attendance/locks').send({ scope: 'month', month: '2099-01', reason: 'x' })).status, 400);
    const list = ok(await hr.get('/api/attendance/locks'));
    assert.equal(list.total, 2); assert.equal(list.items.filter((i) => i.active).length, 1);
    assert.equal((await hr.get('/api/attendance/locks?status=locked')).body.total, 1);
    assert.equal((await employee.get('/api/attendance/locks')).status, 403);
    ok(await hr.post(`/api/attendance/locks/${m.id}/unlock`).send({ reason: 'Reopened' }));
    assert.equal((await hr.post('/api/attendance/manual').send({ employeeId: v, date: '2026-02-20', status: 'present', reason: 'Fix' })).status, 200);
  });
});

describe('audit and isolation', () => {
  test('every Phase 5 action is audited', async () => {
    for (const a of ['Shift Created', 'Shift Updated', 'Shift Assigned', 'Shift Changed', 'Bulk Shift Assignment', 'Manual Attendance Change', 'Attendance Locked', 'Attendance Unlocked', 'Weekly Off Changed', 'Rotation Created', 'Rotation Updated']) assert.ok(await AuditLog.findOne({ action: a }), a);
  });

  test('shifts of another organization cannot be used', async () => {
    const other = await Shift.create({ organizationId: new mongoose.Types.ObjectId(), name: 'Alien', code: 'ALN', type: 'flexible', workingHours: 8, minimumWorkingHours: 4, halfDayHours: 4 });
    assert.equal((await assign({ employeeIds: [await id('RLC0005')], shiftId: String(other._id), effectiveFrom: '2026-03-02' })).status, 400);
    assert.equal((await hr.put(`/api/shifts/${other._id}`).send({ name: 'x', code: 'X', type: 'flexible', workingHours: 8 })).status, 404);
    assert.equal((await hr.get('/api/shifts')).body.some((s) => s.code === 'ALN'), false);
  });
});
