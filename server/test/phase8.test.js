// Phase 8: reports - every standard report, filters, pagination, sorting, column selection, role scoping, exports (Excel / CSV / PDF), the Muster Roll
// (codes, summaries, daily details, export, lock / unlock), scheduled reports and large datasets. Runs against the throwaway hrms_test database.
// Fixed history lives in September 2026 (30 days: 22 working days, 8 weekly offs, no holidays), so the expected numbers never move.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const ExcelJS = require('exceljs');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const S = require('../reportSchedule');
const R = require('../reports');
const { Employee, Master, Shift, Attendance, AttendancePunch, LeaveType, LeaveRequest, LeaveBalance, Regularization, AuditLog, ReportSchedule, ReportRun, Notification, User, AttendanceLock, Session } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };
const bin = (r) => r.buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
const at = (ymd, hm) => A.zonedToUtc(ymd, hm, 'Asia/Kolkata');
const MONTH = '2026-09', FROM = '2026-09-01', TO = '2026-09-30';

let admin, hr, manager, employee, org, E = {}, ana, GEN;
const rep = async (who, id, q = {}) => ok(await who.get(`/api/reports/data/${id}`).query(q));
const total = (data, key) => data.totals.find((t) => t.key === key)?.value;
const SHIFT = { name: 'General', start: '09:30', end: '18:00', overnight: false, flexible: false };
const muster = async (who, q = {}) => ok(await who.get('/api/reports/muster-roll').query({ month: MONTH, limit: 100, ...q }));
const mk = (code, ymd, o = {}) => Attendance.create({ organizationId: org, employee: E[code]._id, date: new Date(ymd), shift: SHIFT, status: 'present', source: 'web', ...o });

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await Promise.all([Employee.init(), Attendance.init(), LeaveRequest.init(), LeaveBalance.init(), Regularization.init()]);
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
  for (const e of await Employee.find().lean()) E[e.employeeId] = e;
  ana = E.RLC0004; org = ana.organizationId;
  GEN = await Shift.findOne({ code: 'GEN' });

  // Ananya (RLC0004), September 2026. Mon 7 Sep and so on: weekends are the 5/6, 12/13, 19/20, 26/27.
  const gen = { ...SHIFT, end: '18:30', name: 'General Shift', code: 'GEN', shiftId: GEN._id, kind: 'fixed' };
  const a1 = await mk('RLC0004', '2026-09-01', { shift: gen, checkIn: at('2026-09-01', '09:30'), checkOut: at('2026-09-01', '18:30'), totalHours: 9, effectiveHours: 8, breakHours: 0.5 });
  await AttendancePunch.insertMany([['in', '09:30'], ['break_out', '13:00'], ['break_in', '13:30'], ['out', '18:30']].map(([type, hm]) => ({ organizationId: org, employee: ana._id, attendance: a1._id, type, at: at('2026-09-01', hm), source: 'web' })));
  await mk('RLC0004', '2026-09-02', { checkIn: at('2026-09-02', '09:55'), checkOut: at('2026-09-02', '18:30'), totalHours: 8.5, effectiveHours: 7.5, lateByMinutes: 25 });
  await mk('RLC0004', '2026-09-03', { status: 'half_day', checkIn: at('2026-09-03', '09:30'), checkOut: at('2026-09-03', '14:30'), totalHours: 5, effectiveHours: 4.5 });
  await mk('RLC0004', '2026-09-04', { status: 'wfh', statusOverride: 'wfh', source: 'manual', remarks: '=HYPERLINK("http://evil")' });
  await mk('RLC0004', '2026-09-07', { status: 'on_duty', statusOverride: 'on_duty', source: 'manual' });
  await mk('RLC0004', '2026-09-08', { checkIn: at('2026-09-08', '09:30') }); // never checked out: a Missing Punch
  await mk('RLC0004', '2026-09-10', { checkIn: at('2026-09-10', '09:30'), checkOut: at('2026-09-10', '17:30'), totalHours: 8, effectiveHours: 7, earlyByMinutes: 60 });
  const CL = await LeaveType.findOne({ code: 'CL' }), SL = await LeaveType.findOne({ code: 'SL' });
  const lr = (no, code, from, to, days, status, extra = {}) => LeaveRequest.create({ organizationId: org, requestNo: no, employee: E[code]._id, leaveType: CL._id, leaveCode: 'CL', paid: true, fromDate: new Date(from), toDate: new Date(to), year: 2026, days,
    dates: Array.from({ length: days }, (_, i) => ({ date: new Date(A.addDays(from, i)), weight: 1 })), reason: 'private', status, submittedAt: new Date('2026-09-01T05:00:00Z'), levels: [{ sequence: 1, approverType: 'role', role: 'hr_admin', status: status === 'pending' ? 'pending' : status === 'approved' ? 'approved' : 'rejected', ...(status === 'pending' ? {} : { actedByName: 'Priya Menon', actedAt: new Date('2026-09-02T05:00:00Z') }) }], ...(status === 'pending' ? {} : { decidedAt: new Date('2026-09-02T05:00:00Z') }), ...extra });
  await lr('P8-1', 'RLC0004', '2026-09-09', '2026-09-09', 1, 'approved');
  await lr('P8-2', 'RLC0009', '2026-09-21', '2026-09-22', 2, 'pending');
  await lr('P8-3', 'RLC0008', '2026-09-14', '2026-09-14', 1, 'rejected');
  await LeaveBalance.create({ organizationId: org, employee: ana._id, leaveType: CL._id, year: 2026, accrued: 8, used: 1, pending: 0 });
  await LeaveBalance.create({ organizationId: org, employee: ana._id, leaveType: SL._id, year: 2026, accrued: 12 });
  await LeaveBalance.create({ organizationId: org, employee: E.RLC0009._id, leaveType: CL._id, year: 2026, opening: 2, accrued: 6, pending: 2 });
  const reg = (code, date, o) => Regularization.create({ organizationId: org, employee: E[code]._id, date: new Date(date), type: 'missing_checkout', reason: 'Forgot to check out', ...o });
  await reg('RLC0004', '2026-09-08', { status: 'approved', levels: [{ sequence: 1, status: 'approved', actedByName: 'Priya Menon', actedAt: new Date('2026-09-09T05:00:00Z') }] });
  await reg('RLC0004', '2026-09-11', { status: 'pending', type: 'wrong_punch', levels: [{ sequence: 1, status: 'pending' }] });
  await reg('RLC0009', '2026-09-15', { status: 'pending', levels: [{ sequence: 1, status: 'pending' }] });
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('catalog and access', () => {
  test('each role is offered only the reports it may open', async () => {
    const titles = async (who) => ok(await who.get('/api/reports')).reports.map((r) => r.id);
    const all = await titles(admin);
    assert.equal(all.length, 17);
    for (const id of ['employee', 'directory', 'attendance', 'daily', 'monthly', 'late', 'early', 'missing-punch', 'absent', 'leave', 'leave-balance', 'wfh', 'on-duty', 'shift', 'regularization', 'movement', 'muster-roll']) assert.ok(all.includes(id), id);
    assert.deepEqual(await titles(hr), all);
    assert.deepEqual(await titles(manager), all);
    const mine = await titles(employee);
    assert.equal(mine.length, 14);
    for (const id of ['employee', 'directory', 'movement']) assert.ok(!mine.includes(id), id);
    assert.equal((await request(app).get('/api/reports')).status, 401);
  });

  test('the server refuses what the catalog hides, not just the menu', async () => {
    for (const id of ['employee', 'directory', 'movement']) {
      assert.equal((await employee.get(`/api/reports/data/${id}`)).status, 403, id);
      assert.equal((await employee.get(`/api/reports/export/${id}?format=csv`)).status, 403, id);
    }
    assert.equal((await hr.get('/api/reports/data/nope')).status, 404);
    assert.equal((await request(app).get('/api/reports/data/attendance')).status, 401);
  });

  test('every standard report runs and returns rows, columns, totals and paging', async () => {
    for (const id of ['employee', 'directory', 'attendance', 'daily', 'monthly', 'late', 'early', 'missing-punch', 'absent', 'leave', 'leave-balance', 'wfh', 'on-duty', 'shift', 'regularization', 'movement']) {
      const d = await rep(hr, id, { from: FROM, to: TO, date: '2026-09-01', month: MONTH, year: 2026, limit: 5 });
      assert.ok(Array.isArray(d.rows) && Array.isArray(d.columns) && d.columns.length, id);
      assert.ok(d.totals.length >= 2, id);
      assert.equal(typeof d.total, 'number'); assert.ok(d.rows.length <= 5, id); assert.equal(d.report.id, id);
    }
  });
});

describe('attendance reports', () => {
  test('Attendance Report: one row per employee-day with the right statuses and totals', async () => {
    const d = await rep(hr, 'attendance', { from: FROM, to: TO, employeeCode: 'RLC0004', limit: 100 });
    assert.equal(d.total, 30);
    const by = Object.fromEntries(d.rows.map((r) => [r.date, r]));
    assert.deepEqual([by['2026-09-01'].status, by['2026-09-02'].status, by['2026-09-03'].status, by['2026-09-04'].status, by['2026-09-05'].status, by['2026-09-07'].status, by['2026-09-08'].status, by['2026-09-09'].status, by['2026-09-11'].status],
      ['Present', 'Present', 'Half Day', 'Work From Home', 'Weekly Off', 'On Duty', 'Missing Punch', 'Leave', 'Absent']);
    assert.deepEqual([by['2026-09-01'].checkIn, by['2026-09-01'].checkOut, by['2026-09-02'].lateBy], ['09:30', '18:30', 25]);
    assert.deepEqual(['employees', 'present', 'absent', 'leave', 'halfDay', 'wfh', 'onDuty', 'weeklyOff', 'holiday', 'missedPunch'].map((k) => total(d, k)), [1, 3, 14, 1, 1, 1, 1, 8, 0, 1]);
  });

  test('Daily Attendance: everyone on one day, totals count employees', async () => {
    const d = await rep(hr, 'daily', { date: '2026-09-01', limit: 100 });
    assert.equal(d.total, 20);
    assert.deepEqual([total(d, 'employees'), total(d, 'present'), total(d, 'absent')], [20, 1, 19]);
    const w = await rep(hr, 'daily', { date: '2026-09-05' }); // a Saturday
    assert.equal(total(w, 'weeklyOff'), 20);
    assert.equal((await hr.get('/api/reports/data/daily?date=2026-02-31')).status, 400);
  });

  test('Monthly Attendance: per-employee summary', async () => {
    const d = await rep(hr, 'monthly', { month: MONTH, employeeCode: 'RLC0004', columns: 'workingDays,present,absent,halfDay,leave,wfh,onDuty,weeklyOff,holiday,missedPunch,lateDays,earlyDays,totalHours,effectiveHours' });
    assert.equal(d.total, 1);
    const r = d.rows[0];
    assert.deepEqual([r.workingDays, r.present, r.absent, r.halfDay, r.leave, r.wfh, r.onDuty, r.weeklyOff, r.holiday, r.missedPunch, r.lateDays, r.earlyDays, r.totalHours, r.effectiveHours], [22, 3, 14, 1, 1, 1, 1, 8, 0, 1, 1, 1, 30.5, 27]);
    const all = await rep(hr, 'monthly', { month: MONTH, limit: 200 });
    assert.equal(all.total, 20); assert.equal(total(all, 'present'), 3); assert.equal(total(all, 'weeklyOff'), 160);
    assert.equal((await hr.get('/api/reports/data/monthly?month=2026-13')).status, 400);
  });

  test('Late Coming, Early Leaving, Missing Punch, Absent, WFH, On Duty and Shift reports', async () => {
    const q = { from: FROM, to: TO, employeeCode: 'RLC0004', limit: 100 };
    const late = await rep(hr, 'late', q);
    assert.deepEqual([late.total, late.rows[0].date, late.rows[0].lateBy, total(late, 'late'), total(late, 'max')], [1, '2026-09-02', 25, 1, 25]);
    const early = await rep(hr, 'early', q);
    assert.deepEqual([early.total, early.rows[0].date, early.rows[0].earlyBy], [1, '2026-09-10', 60]);
    const mp = await rep(hr, 'missing-punch', q);
    assert.deepEqual([mp.total, mp.rows[0].date, total(mp, 'out'), total(mp, 'in')], [1, '2026-09-08', 1, 0]);
    const ab = await rep(hr, 'absent', q);
    assert.equal(ab.total, 14); assert.ok(ab.rows.every((r) => r.status === 'Absent'));
    assert.deepEqual([(await rep(hr, 'wfh', q)).rows.map((r) => r.date), (await rep(hr, 'on-duty', q)).rows.map((r) => r.date)], [['2026-09-04'], ['2026-09-07']]);
    const sh = await rep(hr, 'shift', { ...q, shiftId: String(GEN._id) });
    assert.deepEqual(sh.rows.map((r) => r.date), ['2026-09-01']); assert.equal(sh.rows[0].shift, 'General Shift (09:30–18:30)');
    assert.equal((await rep(hr, 'shift', { ...q, shiftId: 'default' })).total, 29);
  });

  test('Leave, Leave Balance and Regularization reports', async () => {
    const l = await rep(hr, 'leave', { from: FROM, to: TO });
    assert.equal(l.total, 3);
    assert.deepEqual(['total', 'approved', 'pending', 'rejected', 'cancelled', 'days'].map((k) => total(l, k)), [3, 1, 1, 1, 0, 1]);
    const one = l.rows.find((r) => r.requestNo === 'P8-1');
    assert.deepEqual([one.code, one.leaveType, one.fromDate, one.days, one.status, one.decidedBy], ['RLC0004', 'Casual Leave', '2026-09-09', 1, 'Approved', 'Priya Menon']);
    assert.equal((await rep(hr, 'leave', { from: FROM, to: TO, status: 'pending' })).total, 1);
    assert.equal((await rep(hr, 'leave', { from: FROM, to: TO, leaveTypeId: String((await LeaveType.findOne({ code: 'SL' }))._id) })).total, 0);
    assert.equal((await rep(hr, 'leave', { from: '2026-09-22', to: '2026-09-22' })).total, 1); // overlaps the 21st-22nd request
    assert.equal(l.rows.every((r) => !('reason' in r)), true); // the reason for a leave is private

    const b = await rep(hr, 'leave-balance', { year: 2026, limit: 50 });
    assert.equal(b.total, 3);
    const cl = b.rows.find((r) => r.code === 'RLC0004' && r.leaveType === 'Casual Leave');
    assert.deepEqual([cl.accrued, cl.used, cl.available], [8, 1, 7]);
    assert.equal(b.rows.find((r) => r.code === 'RLC0009').available, 6); // 2 + 6 - 2 pending
    assert.deepEqual(['employees', 'opening', 'accrued', 'used', 'pending', 'available'].map((k) => total(b, k)), [2, 2, 26, 1, 2, 25]);
    assert.equal((await rep(hr, 'leave-balance', { year: 2026, employeeCode: 'RLC0009' })).total, 1);

    const g = await rep(hr, 'regularization', { from: FROM, to: TO });
    assert.deepEqual(['total', 'pending', 'approved', 'rejected'].map((k) => total(g, k)), [3, 2, 1, 0]);
    assert.equal(g.rows[0].date, '2026-09-15'); // newest first
    assert.equal((await rep(hr, 'regularization', { from: FROM, to: TO, status: 'approved' })).rows[0].decidedBy, 'Priya Menon');
    assert.equal((await rep(hr, 'regularization', { from: FROM, to: TO, type: 'wrong_punch' })).total, 1);
  });
});

describe('filters, search, sorting, pagination and columns', () => {
  test('organization filters narrow the Employee Report in the database', async () => {
    const id = async (kind, name) => String((await Master.findOne({ kind, name }))._id);
    const n = async (q) => (await rep(hr, 'employee', { limit: 100, ...q })).total;
    assert.equal(await n({}), 20);
    assert.equal(await n({ departmentId: await id('department', 'Legal') }), 7);
    assert.equal(await n({ locationId: await id('location', 'Mumbai') }), 3);
    assert.equal(await n({ businessUnitId: await id('businessUnit', 'Litigation') }), 4);
    assert.equal(await n({ employeeTypeId: await id('employeeType', 'Contract') }), 1);
    assert.equal(await n({ designationId: await id('designation', 'Partner') }), 1);
    assert.equal(await n({ managerId: String(E.RLC0003._id) }), 7);
    assert.equal(await n({ employeeId: String(ana._id) }), 1);
    assert.equal(await n({ employeeCode: 'RLC001' }), 10); // RLC0010 ... RLC0019 (prefix)
    assert.equal(await n({ q: 'sharma' }), 1);
    assert.equal(await n({ employmentStatus: 'probation' }), 2);
    assert.equal(await n({ departmentId: await id('department', 'Legal'), locationId: await id('location', 'Mumbai') }), 1); // filters combine
    const j = await rep(hr, 'employee', { from: '2026-01-01', to: '2026-12-31', limit: 100 }); // joined in 2026
    assert.equal(j.total, 3);
  });

  test('bad filters are rejected with a field message', async () => {
    const bad = async (id, q) => { const r = await hr.get(`/api/reports/data/${id}`).query(q); assert.equal(r.status, 400, JSON.stringify(q)); return r.body.fields; };
    assert.ok((await bad('attendance', { departmentId: 'zzz' })).departmentId);
    assert.ok((await bad('attendance', { from: 'nope' })).from);
    assert.ok((await bad('attendance', { from: '2026-09-10', to: '2026-09-01' })).from);
    assert.ok((await bad('attendance', { from: '2024-01-01', to: '2026-09-01' })).from); // more than a year
    assert.ok((await bad('attendance', { status: 'flying' })).status);
    assert.ok((await bad('leave', { status: 'draft' })).status);
    assert.ok((await bad('employee', { employmentStatus: 'x' })).employmentStatus);
    assert.ok((await bad('shift', { shiftId: 'x' })).shiftId);
    assert.ok((await bad('leave-balance', { year: 1850 })).year);
  });

  test('attendance status filter keeps the totals for the whole period', async () => {
    const d = await rep(hr, 'attendance', { from: FROM, to: TO, employeeCode: 'RLC0004', status: 'wfh' });
    assert.equal(d.total, 1); assert.equal(d.rows[0].date, '2026-09-04'); assert.equal(total(d, 'present'), 3);
  });

  test('pagination is exact and consistent', async () => {
    const p1 = await rep(hr, 'employee', { limit: 8, page: 1 }), p3 = await rep(hr, 'employee', { limit: 8, page: 3 });
    assert.deepEqual([p1.total, p1.pages, p1.rows.length, p3.rows.length, p3.page], [20, 3, 8, 4, 3]);
    const seen = new Set();
    for (let p = 1; p <= 3; p++) for (const r of (await rep(hr, 'employee', { limit: 8, page: p, totals: 0 })).rows) seen.add(r.code);
    assert.equal(seen.size, 20); // no row twice, none missing
    assert.equal((await rep(hr, 'employee', { limit: 8, page: 2, totals: 0 })).totals, null);
    const big = await rep(hr, 'employee', { limit: 9999 });
    assert.equal(big.limit, 200);
    const day = await rep(hr, 'attendance', { from: FROM, to: '2026-09-02', limit: 7, page: 6 }); // 40 rows, last page has 5
    assert.deepEqual([day.total, day.pages, day.rows.length], [40, 6, 5]);
  });

  test('sorting works on database and computed columns, both directions', async () => {
    const asc = await rep(hr, 'employee', { sort: 'name', dir: 'asc', limit: 100, totals: 0 }), desc = await rep(hr, 'employee', { sort: 'name', dir: 'desc', limit: 100, totals: 0 });
    assert.deepEqual(asc.rows.map((r) => r.name), [...desc.rows.map((r) => r.name)].reverse());
    assert.deepEqual(asc.sort, { key: 'name', dir: 'asc' });
    const code = await rep(hr, 'employee', { sort: 'code', dir: 'desc', limit: 3, totals: 0 });
    assert.deepEqual(code.rows.map((r) => r.code), ['RLC0020', 'RLC0019', 'RLC0018']);
    const hrsSorted = await rep(hr, 'attendance', { from: FROM, to: TO, employeeCode: 'RLC0004', sort: 'effectiveHours', dir: 'desc', limit: 3 });
    assert.deepEqual(hrsSorted.rows.map((r) => r.effectiveHours), [8, 7.5, 7]);
    const m = await rep(hr, 'monthly', { month: MONTH, sort: 'present', dir: 'desc', limit: 2 });
    assert.deepEqual([m.rows[0].code, m.rows[0].present], ['RLC0004', 3]);
    const lb = await rep(hr, 'leave-balance', { year: 2026, sort: 'accrued', dir: 'desc', limit: 5 });
    assert.deepEqual(lb.rows.map((r) => r.accrued), [12, 8, 6]);
    assert.equal((await rep(hr, 'employee', { sort: 'password' })).sort, null); // unknown column: ignored
  });

  test('column selection', async () => {
    const d = await rep(hr, 'employee', { columns: 'code,name,bogus', limit: 2 });
    assert.deepEqual(d.columns.map((c) => c.key), ['code', 'name']);
    assert.deepEqual(Object.keys(d.rows[0]).filter((k) => !k.startsWith('_') && !['id', 'statusKey'].includes(k)), ['code', 'name']); // nothing unrequested travels
    const dflt = await rep(hr, 'employee', { limit: 1 });
    assert.ok(dflt.columns.length >= 8);
    const cat = ok(await hr.get('/api/reports')).reports.find((r) => r.id === 'employee');
    assert.ok(cat.columns.find((c) => c.key === 'mobile'));
    assert.ok(!cat.columns.find((c) => c.key === 'aadhaar')); // HR Admin lacks the sensitive permission
  });
});

describe('who sees what', () => {
  test('Manager: team only, whatever the request says', async () => {
    const att = await rep(manager, 'daily', { date: '2026-09-01', limit: 100, columns: 'code,name,manager' });
    assert.equal(att.total, 7);
    assert.ok(att.rows.every((r) => r.manager === 'Arjun Banerjee'));
    assert.equal((await rep(manager, 'employee', { limit: 100 })).total, 7);
    assert.equal((await rep(manager, 'attendance', { from: FROM, to: TO, employeeCode: 'RLC0002' })).total, 0); // HR Manager is not on the team
    assert.equal((await rep(manager, 'attendance', { from: FROM, to: TO, employeeId: String(E.RLC0002._id) })).total, 0);
    assert.equal((await rep(manager, 'attendance', { from: FROM, to: TO, managerId: String(E.RLC0001._id) })).total, 0); // asking for another manager's team
    assert.equal((await rep(manager, 'leave', { from: FROM, to: TO })).total, 3); // Ananya, Karan and Meera are all on the team
    assert.equal((await rep(manager, 'leave-balance', { year: 2026 })).total, 3);
    assert.equal((await rep(manager, 'movement', {})).total, 0);
    const emp = await rep(manager, 'employee', { limit: 100 });
    assert.ok(!emp.columns.some((c) => ['mobile', 'personalEmail', 'dateOfBirth', 'gender', 'aadhaar', 'pan'].includes(c.key)));
    const asked = await rep(manager, 'employee', { columns: 'code,mobile,personalEmail,aadhaar,pan', limit: 100 });
    assert.deepEqual(asked.columns.map((c) => c.key), ['code']);
    assert.ok(!JSON.stringify(asked.rows).match(/9\d{9}|gmail/));
  });

  test('Employee: own data only', async () => {
    const d = await rep(employee, 'attendance', { from: FROM, to: TO, limit: 100 });
    assert.equal(d.total, 30); assert.ok(d.rows.every((r) => r.code === 'RLC0004'));
    assert.equal((await rep(employee, 'attendance', { from: FROM, to: TO, employeeCode: 'RLC0002' })).total, 0);
    assert.equal((await rep(employee, 'attendance', { from: FROM, to: TO, employeeId: String(E.RLC0002._id) })).total, 0);
    assert.equal((await rep(employee, 'daily', { date: '2026-09-01' })).total, 1);
    assert.equal((await rep(employee, 'monthly', { month: MONTH })).total, 1);
    assert.equal((await rep(employee, 'leave', { from: FROM, to: TO })).total, 1);
    assert.equal((await rep(employee, 'leave-balance', { year: 2026 })).total, 2);
    assert.equal((await rep(employee, 'regularization', { from: FROM, to: TO })).total, 2);
    const f = ok(await employee.get('/api/reports/filters'));
    assert.equal(f.managers.length, 0);
    assert.deepEqual((ok(await employee.get('/api/reports/employees?q=a'))).map((e) => e.code), ['RLC0004']);
  });

  test('a Super Admin in Employee Mode sees only their own data', async () => {
    const a = await as('admin@demohrms.com');
    ok(await a.put('/api/auth/mode').send({ mode: 'employee' }));
    assert.equal((await rep(a, 'daily', { date: '2026-09-01' })).total, 1);
    assert.equal((await a.get('/api/reports/data/employee')).status, 403);
    assert.equal((await a.get('/api/reports/muster-roll?month=2026-09')).body.total, 1);
  });

  test('Aadhaar and PAN: absent for HR Admin, masked (never raw) for a holder of the sensitive permission', async () => {
    const q = { columns: 'code,aadhaar,pan', limit: 100 };
    const hrView = await rep(hr, 'employee', q);
    assert.deepEqual(hrView.columns.map((c) => c.key), ['code']);
    const su = await rep(admin, 'employee', q);
    assert.deepEqual(su.columns.map((c) => c.key), ['code', 'aadhaar', 'pan']);
    assert.match(su.rows[0].aadhaar, /^XXXX XXXX \d{4}$/); assert.match(su.rows[0].pan, /^XXXXX\d{4}X$/);
    for (const [who, fmt] of [[hr, 'csv'], [admin, 'csv']]) {
      const text = (await bin(who.get('/api/reports/export/employee').query({ ...q, format: fmt }))).body.toString();
      assert.ok(!/\b\d{12}\b/.test(text) && !/(?!XXXXX)[A-Z]{5}\d{4}[A-Z]/.test(text), 'no raw identifier in an export');
    }
  });

  test('day details follow the same scope', async () => {
    const own = ok(await employee.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-01`));
    assert.deepEqual([own.checkIn, own.checkOut, own.status, own.breaks, own.shift], ['09:30', '18:30', 'Present', [{ from: '13:00', to: '13:30', minutes: 30 }], 'General Shift (09:30–18:30)']);
    assert.equal((await employee.get(`/api/reports/day-detail?employeeId=${E.RLC0002._id}&date=2026-09-01`)).status, 404);
    assert.equal((await manager.get(`/api/reports/day-detail?employeeId=${E.RLC0002._id}&date=2026-09-01`)).status, 404);
    ok(await manager.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-01`));
    ok(await hr.get(`/api/reports/day-detail?employeeId=${E.RLC0002._id}&date=2026-09-01`));
    assert.equal((await hr.get(`/api/reports/day-detail?employeeId=${ana._id}&date=bad`)).status, 400);
    const leave = ok(await hr.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-09`));
    assert.deepEqual([leave.status, leave.leave.type, leave.leave.requestNo], ['Leave', 'Casual Leave', 'P8-1']);
    const mp = ok(await hr.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-08`));
    assert.deepEqual([mp.status, mp.regularizations.map((r) => r.status)], ['Missing Punch', ['approved']]);
  });
});

describe('exports', () => {
  const q = { from: FROM, to: TO, employeeCode: 'RLC0004' };
  test('CSV: header, rows, BOM, requested columns and sorting; formulas are neutralised', async () => {
    const r = await bin(hr.get('/api/reports/export/attendance').query({ ...q, format: 'csv', columns: 'date,status,remarks', sort: 'date', dir: 'desc' }));
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /text\/csv/); assert.match(r.headers['content-disposition'], /attachment; filename="attendance-2026-09-01_to_2026-09-30\.csv"/);
    const text = r.body.toString('utf8');
    assert.equal(text.charCodeAt(0), 0xfeff);
    const lines = text.slice(1).trim().split('\r\n');
    assert.equal(lines[0], 'Date,Status,Remarks'); assert.equal(lines.length, 31);
    assert.ok(lines[1].startsWith('2026-09-30'));
    assert.ok(text.includes(`"'=HYPERLINK(""http://evil"")"`), 'a cell starting with = is not left as a formula');
  });

  test('Excel: a real workbook with a header, every row, number cells and an info sheet', async () => {
    const r = await bin(hr.get('/api/reports/export/attendance').query({ ...q, format: 'xlsx', columns: 'date,code,name,effectiveHours,remarks' }));
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /spreadsheetml/);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.body);
    const ws = wb.getWorksheet('Attendance Report');
    assert.equal(ws.rowCount, 31);
    assert.deepEqual(ws.getRow(1).values.slice(1, 4), ['Date', 'Emp ID', 'Employee']);
    assert.equal(ws.getRow(2).getCell(2).value, 'RLC0004');
    const effCol = ws.getRow(1).values.indexOf('Effective Hrs');
    assert.equal(typeof ws.getRow(2).getCell(effCol).value, 'number');
    assert.equal(wb.getWorksheet('Info').getRow(1).getCell(1).value, 'Roy Legal Consultants');
    const evil = ws.getRow(5).getCell(ws.getRow(1).values.indexOf('Remarks')).value; // 2026-09-04
    assert.ok(!String(evil).startsWith('=') && String(evil).includes('HYPERLINK'));
  });

  test('PDF: a real PDF document', async () => {
    const r = await bin(hr.get('/api/reports/export/attendance').query({ ...q, format: 'pdf' }));
    assert.equal(r.status, 200); assert.match(r.headers['content-type'], /application\/pdf/);
    assert.equal(r.body.subarray(0, 5).toString(), '%PDF-'); assert.ok(r.body.length > 1500);
    const e = await bin(hr.get('/api/reports/export/employee').query({ format: 'pdf' }));
    assert.equal(e.body.subarray(0, 5).toString(), '%PDF-');
  });

  test('exports follow the same permissions as the report', async () => {
    assert.equal((await hr.get('/api/reports/export/attendance?format=docx')).status, 400);
    assert.equal((await hr.get('/api/reports/export/attendance')).status, 400);
    assert.equal((await hr.get('/api/reports/export/attendance?format=csv&departmentId=zzz')).status, 400);
    assert.equal((await employee.get('/api/reports/export/employee?format=csv')).status, 403);
    const own = (await bin(employee.get('/api/reports/export/attendance').query({ ...q, employeeCode: 'RLC0002', format: 'csv' }))).body.toString();
    assert.equal(own.trim().split('\r\n').length, 1); // header only: nobody else's rows
    const team = (await bin(manager.get('/api/reports/export/daily').query({ date: FROM, format: 'csv' }))).body.toString().trim().split('\r\n');
    assert.equal(team.length, 8); // header + 7 reports
    assert.ok(!team.join('\n').includes('RLC0002'));
    assert.equal((await request(app).get('/api/reports/export/attendance?format=csv')).status, 401);
  });

  test('every report can be exported in every format', async () => {
    for (const id of ['employee', 'directory', 'monthly', 'late', 'leave', 'leave-balance', 'regularization', 'movement', 'shift']) {
      for (const [format, magic] of [['csv', '﻿'], ['xlsx', 'PK'], ['pdf', '%PDF-']]) {
        const r = await bin(hr.get(`/api/reports/export/${id}`).query({ from: FROM, to: TO, month: MONTH, year: 2026, format }));
        assert.equal(r.status, 200, `${id} ${format}`);
        assert.ok(format === 'csv' ? r.body.toString('utf8').startsWith(magic) : r.body.subarray(0, magic.length).toString('latin1') === magic, `${id} ${format}`);
      }
    }
  });

  test('generated and exported reports are audited by name, never with values or data', async () => {
    const logs = await AuditLog.find({ action: { $in: ['Report Generated', 'Report Exported'] } }).lean();
    assert.ok(logs.some((l) => l.action === 'Report Generated' && /Report: attendance; Filters: [^;]*employeeCode[^;]*; Rows: 30/.test(l.detail)));
    assert.ok(logs.some((l) => l.action === 'Report Exported' && /Format: csv; Rows: 30/.test(l.detail)));
    for (const l of logs) assert.ok(!/RLC\d{4}|@|Ananya|2026-09-0/.test(l.detail), l.detail);
    const pages = logs.filter((l) => /Report: employee;.*Rows: 20$/.test(l.detail)).length;
    assert.ok(pages >= 1);
  });
});

describe('Muster Roll', () => {
  const cellsOf = (d, code) => d.rows.find((r) => r.code === code);

  test('a monthly matrix: employees x dates, with the attendance code from the real status', async () => {
    const d = await muster(hr);
    assert.deepEqual([d.total, d.days.length, d.month], [20, 30, MONTH]);
    assert.deepEqual([d.days[0].dow, d.days[4].dow, d.days[0].date], ['Tu', 'Sa', FROM]);
    const row = cellsOf(d, 'RLC0004');
    assert.deepEqual(row.cells.slice(0, 13), ['P', 'P', 'HD', 'WFH', 'WO', 'WO', 'OD', 'MP', 'L', 'P', 'A', 'WO', 'WO']);
    assert.equal(row.cells.length, 30);
    assert.deepEqual(cellsOf(d, 'RLC0002').cells.slice(0, 7), ['A', 'A', 'A', 'A', 'WO', 'WO', 'A']);
    assert.deepEqual(d.legend.map((l) => l.code), ['P', 'A', 'L', 'WO', 'H', 'HD', 'WFH', 'OD', 'MP']);
  });

  test('summary per employee, and the totals above the matrix', async () => {
    const d = await muster(hr);
    const s = cellsOf(d, 'RLC0004').summary;
    assert.deepEqual([s.workingDays, s.present, s.absent, s.halfDay, s.leave, s.weeklyOff, s.holiday, s.wfh, s.onDuty, s.missedPunch, s.totalHours, s.effectiveHours], [22, 3, 14, 1, 1, 8, 0, 1, 1, 1, 30.5, 27]);
    assert.deepEqual(['employees', 'present', 'absent', 'halfDay', 'leave', 'weeklyOff', 'holiday', 'wfh', 'onDuty', 'missedPunch', 'totalHours', 'effectiveHours'].map((k) => total(d, k)), [20, 3, 19 * 22 + 14, 1, 1, 160, 0, 1, 1, 1, 30.5, 27]);
    // the matrix agrees with the Monthly Attendance report
    const m = await rep(hr, 'monthly', { month: MONTH, limit: 200 });
    for (const r of d.rows) { const x = m.rows.find((y) => y.code === r.code); assert.deepEqual([r.summary.present, r.summary.absent, r.summary.weeklyOff], [x.present, x.absent, x.weeklyOff]); }
  });

  test('a holiday shows H and does not count as a working day; days before joining and after today are blank', async () => {
    const o = await muster(hr, { month: '2026-10', employeeCode: 'RLC0001', limit: 5 });
    const row = o.rows[0], today = A.ymdIn(new Date(), 'Asia/Kolkata');
    if (today.startsWith('2026-10')) { assert.ok(row.cells.slice(+today.slice(8)).every((c) => c === null)); assert.ok(o.days.find((x) => x.date > today).future); }
    assert.equal(row.cells[1], 'H'); // 2 Oct: Gandhi Jayanti
    assert.equal(row.summary.holiday, 1);
    const n = await muster(hr, { month: '2026-03', employeeCode: 'RLC0014' }); // Neha joined 2 Mar 2026
    assert.deepEqual(n.rows[0].cells.slice(0, 3), [null, 'A', 'A']); // 1 Mar is before joining
  });

  test('filters: department, location, business unit, type, employee, employee ID, shift, search', async () => {
    const id = async (kind, name) => String((await Master.findOne({ kind, name }))._id);
    const n = async (q) => (await muster(hr, q)).total;
    assert.equal(await n({ departmentId: await id('department', 'Legal') }), 7);
    assert.equal(await n({ locationId: await id('location', 'Bengaluru') }), 3);
    assert.equal(await n({ businessUnitId: await id('businessUnit', 'Support Services') }), 11);
    assert.equal(await n({ employeeTypeId: await id('employeeType', 'Intern') }), 1);
    assert.equal(await n({ employeeId: String(ana._id) }), 1);
    assert.equal(await n({ employeeCode: 'RLC0004' }), 1);
    assert.equal(await n({ q: 'iyer' }), 1);
    assert.equal(await n({ shiftId: String(GEN._id) }), 1); // only Ananya has a day worked under the General Shift
    assert.equal(await n({ departmentId: await id('department', 'Legal'), q: 'vikram' }), 1);
    assert.equal((await hr.get('/api/reports/muster-roll?month=2026-9')).status, 400);
    assert.equal((await hr.get('/api/reports/muster-roll?month=2026-09&departmentId=bad')).status, 400);
  });

  test('pages of employees come from the database; sorting works on the summary', async () => {
    const p = await muster(hr, { limit: 6, page: 4, totals: 0 });
    assert.deepEqual([p.rows.length, p.pages, p.total, p.totals], [2, 4, 20, null]);
    const first = await muster(hr, { limit: 6, page: 1 });
    assert.deepEqual(first.rows.map((r) => r.code), ['RLC0001', 'RLC0002', 'RLC0003', 'RLC0004', 'RLC0005', 'RLC0006']);
    assert.equal(first.totals.length, 12);
    const s = await muster(hr, { sort: 'present', dir: 'desc', limit: 1 });
    assert.equal(s.rows[0].code, 'RLC0004');
  });

  test('scope: Manager sees the team, Employee only themselves', async () => {
    assert.equal((await muster(manager)).total, 7);
    assert.equal((await muster(manager, { employeeCode: 'RLC0002' })).total, 0);
    const mine = await muster(employee);
    assert.deepEqual([mine.total, mine.rows[0].code], [1, 'RLC0004']);
    assert.equal((await muster(employee, { employeeCode: 'RLC0001' })).total, 0);
  });

  test('daily details of a date/employee cell', async () => {
    const d = ok(await hr.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-02`));
    assert.deepEqual([d.checkIn, d.checkOut, d.lateBy, d.totalHours, d.effectiveHours, d.status, d.source], ['09:55', '18:30', 25, 8.5, 7.5, 'Present', 'web']);
    for (const k of ['breaks', 'leave', 'regularizations', 'shift', 'locked']) assert.ok(k in d, k);
  });

  test('export keeps the matrix: Excel (coloured codes), CSV and PDF', async () => {
    const x = await bin(hr.get('/api/reports/muster-roll/export').query({ month: MONTH, format: 'xlsx' }));
    assert.equal(x.status, 200); assert.match(x.headers['content-disposition'], /muster-roll-2026-09\.xlsx/);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(x.body);
    const ws = wb.getWorksheet('Muster Roll'), head = ws.getRow(1).values;
    assert.deepEqual(head.slice(1, 7), ['Emp ID', 'Employee', 'Department', 'Location', '1 Tu', '2 We']);
    assert.equal(head.indexOf('30 We') - head.indexOf('1 Tu'), 29);
    assert.equal(ws.rowCount, 21);
    const r = ws.getRow(5); // RLC0004
    assert.equal(r.getCell(1).value, 'RLC0004');
    assert.deepEqual([5, 6, 7, 8, 9].map((c) => r.getCell(c).value), ['P', 'P', 'HD', 'WFH', 'WO']);
    assert.ok(r.getCell(5).fill?.fgColor?.argb, 'codes are coloured');
    const lastCol = head.length - 1;
    assert.equal(ws.getRow(1).getCell(lastCol).value, 'Effective Hrs'); assert.equal(r.getCell(lastCol).value, 27);
    assert.ok(String(wb.getWorksheet('Info').getRow(2).getCell(1).value).includes('P = Present'));
    const csv = (await bin(hr.get('/api/reports/muster-roll/export').query({ month: MONTH, format: 'csv', employeeCode: 'RLC0004' }))).body.toString('utf8').trim().split('\r\n');
    assert.deepEqual([csv.length, csv[1].split(',').slice(0, 9).join(',')], [2, 'RLC0004,Ananya Sharma,Administration,Kolkata (HQ),P,P,HD,WFH,WO']);
    const pdf = await bin(hr.get('/api/reports/muster-roll/export').query({ month: MONTH, format: 'pdf' }));
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    const own = (await bin(employee.get('/api/reports/muster-roll/export').query({ month: MONTH, format: 'csv' }))).body.toString().trim().split('\r\n');
    assert.equal(own.length, 2);
    assert.equal((await hr.get('/api/reports/muster-roll/export?month=2026-09&format=xml')).status, 400);
  });

  test('lock: status, who and when, blocks attendance changes, needs HR; unlock needs a reason; everything is recorded', async () => {
    assert.equal((await muster(hr)).lock.locked, false);
    for (const who of [manager, employee]) { assert.equal((await who.post('/api/reports/muster-roll/lock').send({ month: MONTH })).status, 403); assert.equal((await who.post('/api/reports/muster-roll/unlock').send({ month: MONTH, reason: 'x' })).status, 403); }
    assert.equal((await hr.post('/api/reports/muster-roll/lock').send({ month: '2999-01' })).status, 400);
    assert.equal((await hr.post('/api/reports/muster-roll/lock').send({ month: 'nope' })).status, 400);
    const l = ok(await hr.post('/api/reports/muster-roll/lock').send({ month: MONTH, reason: 'Payroll processed' }), 201);
    assert.deepEqual([l.locked, l.current.lockedBy, l.current.reason], [true, 'Priya Menon', 'Payroll processed']);
    assert.ok(Math.abs(new Date(l.current.lockedAt) - Date.now()) < 60000);
    assert.equal((await hr.post('/api/reports/muster-roll/lock').send({ month: MONTH })).status, 409);
    const view = await muster(employee); // anyone viewing sees the status
    assert.deepEqual([view.lock.locked, view.lock.current.lockedBy], [true, 'Priya Menon']);
    assert.equal(ok(await hr.get(`/api/reports/day-detail?employeeId=${ana._id}&date=2026-09-14`)).locked, true);
    // the normal attendance paths now refuse that month
    const r = await hr.post('/api/attendance/manual').send({ employeeId: String(ana._id), date: '2026-09-14', status: 'present', reason: 'test' });
    assert.equal(r.status, 423); assert.match(r.body.error, /locked/);
    assert.equal((await Attendance.findOne({ employee: ana._id, date: new Date('2026-09-14') })), null);
    assert.ok((await hr.get('/api/attendance/locks?status=locked')).body.items.some((x) => x.key === MONTH)); // the same lock the Attendance Lock page manages

    assert.equal((await hr.post('/api/reports/muster-roll/unlock').send({ month: MONTH })).status, 400);
    assert.equal((await hr.post('/api/reports/muster-roll/unlock').send({ month: MONTH, reason: '  ' })).status, 400);
    assert.equal((await hr.post('/api/reports/muster-roll/unlock').send({ month: '2026-08', reason: 'x' })).status, 409);
    const u = ok(await hr.post('/api/reports/muster-roll/unlock').send({ month: MONTH, reason: 'Late correction approved' }));
    assert.deepEqual([u.locked, u.history.length, u.history[0].unlockedBy, u.history[0].unlockReason], [false, 1, 'Priya Menon', 'Late correction approved']);
    ok(await hr.post('/api/attendance/manual').send({ employeeId: String(ana._id), date: '2026-09-14', status: 'present', reason: 'test' }));
    await Attendance.deleteOne({ employee: ana._id, date: new Date('2026-09-14') });
    ok(await admin.post('/api/reports/muster-roll/lock').send({ month: MONTH }), 201); // a second lock cycle; the reason defaults
    ok(await admin.post('/api/reports/muster-roll/unlock').send({ month: MONTH, reason: 'Re-open' }));
    assert.equal((await muster(hr)).lock.history.length, 2);
    const acts = (await AuditLog.find({ action: /Muster Roll/ }).lean()).map((a) => a.action);
    for (const a of ['Muster Roll Generated', 'Muster Roll Exported', 'Muster Roll Locked', 'Muster Roll Unlocked']) assert.ok(acts.includes(a), a);
    const lockLog = await AuditLog.findOne({ action: 'Muster Roll Locked', userName: 'Priya Menon' }).lean();
    assert.equal(lockLog.detail, 'Month: 2026-09'); assert.equal(lockLog.userName, 'Priya Menon');
  });
});

describe('scheduled reports', () => {
  const body = (o = {}) => ({ name: 'Monthly muster', reportId: 'muster-roll', period: 'previous_month', format: 'xlsx', frequency: 'monthly', dayOfMonth: 1, time: '07:00', recipients: ['hr@demohrms.com'], filters: {}, ...o });
  let sent, id;
  const mail = async (m) => { sent.push(m); };

  test('only HR/Admin can configure, view or run schedules', async () => {
    for (const who of [manager, employee]) {
      assert.equal((await who.get('/api/reports/schedules')).status, 403);
      assert.equal((await who.post('/api/reports/schedules').send(body())).status, 403);
      assert.equal((await who.put('/api/reports/schedules/abc').send(body())).status, 403);
      assert.equal((await who.delete('/api/reports/schedules/abc')).status, 403);
      assert.equal((await who.post('/api/reports/schedules/abc/run')).status, 403);
    }
    assert.equal((await request(app).get('/api/reports/schedules')).status, 401);
    assert.deepEqual(ok(await hr.get('/api/reports/schedules')).items, []);
  });

  test('validation: report, filters, frequency, day, time, format and recipients', async () => {
    const f = async (o) => { const r = await hr.post('/api/reports/schedules').send(body(o)); assert.equal(r.status, 400, JSON.stringify(o)); return r.body.fields; };
    assert.ok((await f({ name: ' ' })).name);
    assert.ok((await f({ reportId: 'nope' })).reportId);
    assert.ok((await f({ period: 'someday' })).period);
    assert.ok((await f({ format: 'doc' })).format);
    assert.ok((await f({ frequency: 'hourly' })).frequency);
    assert.ok((await f({ frequency: 'weekly', dayOfWeek: 9 })).dayOfWeek);
    assert.ok((await f({ frequency: 'monthly', dayOfMonth: 31 })).dayOfMonth);
    assert.ok((await f({ time: '25:61' })).time);
    assert.ok((await f({ recipients: [] })).recipients);
    assert.ok((await f({ recipients: ['not-an-email'] })).recipients);
    assert.match((await f({ recipients: ['outsider@example.com'] })).recipients, /not a user in this organization/);
    assert.ok((await f({ filters: { departmentId: 'zzz' } })).filters);
    assert.equal(await Notification.countDocuments({ title: 'Scheduled report ready' }), 0);
  });

  test('create, update, list, delete - with audit entries', async () => {
    const dept = String((await Master.findOne({ kind: 'department', name: 'Legal' }))._id);
    const c = ok(await hr.post('/api/reports/schedules').send(body({ name: 'Legal absentees', reportId: 'absent', period: 'last_7_days', frequency: 'weekly', dayOfWeek: 1, format: 'csv', filters: { departmentId: dept, junk: 'x', from: '2020-01-01' } })), 201);
    id = c.id;
    assert.deepEqual([c.reportTitle, c.periodLabel, c.createdBy, c.active, c.filters], ['Absent Report', 'Last 7 days', 'Priya Menon', true, { departmentId: dept }]); // only known filters are kept; a date range is never stored
    assert.ok(new Date(c.nextRunAt) > new Date());
    assert.equal(new Date(c.nextRunAt).toLocaleDateString('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }), 'Mon');
    assert.equal((await hr.post('/api/reports/schedules').send(body({ name: 'Legal absentees' }))).status, 409);
    const u = ok(await hr.put(`/api/reports/schedules/${id}`).send(body({ name: 'Legal absentees', reportId: 'absent', period: 'yesterday', frequency: 'daily', format: 'pdf', time: '06:30', recipients: ['hr@demohrms.com', 'manager@demohrms.com'] })));
    assert.deepEqual([u.frequency, u.format, u.time, u.recipients.length, u.dayOfWeek], ['daily', 'pdf', '06:30', 2, undefined]);
    assert.equal(ok(await hr.get('/api/reports/schedules')).items.length, 1);
    const off = ok(await hr.put(`/api/reports/schedules/${id}`).send(body({ name: 'Legal absentees', reportId: 'absent', period: 'yesterday', frequency: 'daily', active: false })));
    assert.deepEqual([off.active, off.nextRunAt], [false, null]);
    assert.equal((await hr.put('/api/reports/schedules/000000000000000000000000').send(body())).status, 404);
    ok(await hr.delete(`/api/reports/schedules/${id}`));
    assert.equal((await hr.delete(`/api/reports/schedules/${id}`)).status, 404);
    const acts = (await AuditLog.find({ action: /Scheduled Report/ }).lean());
    assert.deepEqual(['Scheduled Report Created', 'Scheduled Report Updated', 'Scheduled Report Deleted'].map((a) => acts.some((x) => x.action === a)), [true, true, true]);
    assert.ok(acts.every((x) => !/@|RLC/.test(x.detail)));
  });

  test('run now: builds the file, emails it, keeps a copy, notifies recipients and audits it', async () => {
    sent = []; S.setMailer(mail);
    const c = ok(await hr.post('/api/reports/schedules').send(body({ name: 'September muster', period: 'previous_month', recipients: ['hr@demohrms.com', 'employee@demohrms.com'] })), 201);
    // "previous month" is relative to today; the file itself is checked through a fixed-period schedule below
    const run = ok(await hr.post(`/api/reports/schedules/${c.id}/run`));
    assert.deepEqual([run.status, run.recipients, run.file.name.endsWith('.xlsx')], ['delivered', 2, true]);
    assert.ok(run.rows >= 20);
    assert.equal(sent.length, 1); assert.deepEqual(sent[0].to, ['hr@demohrms.com', 'employee@demohrms.com']);
    assert.equal(sent[0].attachments[0].content.subarray(0, 2).toString(), 'PK');
    const runs = ok(await hr.get(`/api/reports/schedules/${c.id}/runs`)).items;
    assert.equal(runs.length, 1);
    const file = await bin(hr.get(`/api/reports/schedules/${c.id}/runs/${runs[0].id}/file`));
    assert.equal(file.status, 200); assert.equal(file.body.subarray(0, 2).toString(), 'PK');
    assert.ok(Buffer.compare(file.body, sent[0].attachments[0].content) === 0);
    assert.equal((await manager.get(`/api/reports/schedules/${c.id}/runs/${runs[0].id}/file`)).status, 403);
    assert.equal((await hr.get(`/api/reports/schedules/${c.id}/runs/000000000000000000000000/file`)).status, 404);
    assert.equal(await Notification.countDocuments({ title: 'Scheduled report ready', userId: (await User.findOne({ email: 'employee@demohrms.com' }))._id }), 1);
    const acts = (await AuditLog.find({ action: { $in: ['Muster Roll Generated', 'Muster Roll Exported'] }, detail: /Scheduled: yes/ }).lean()).map((a) => a.action);
    assert.deepEqual(acts.sort(), ['Muster Roll Exported', 'Muster Roll Generated']);
    const listed = ok(await hr.get('/api/reports/schedules')).items.find((s) => s.id === c.id);
    assert.equal(listed.lastStatus, 'delivered');
  });

  test('a scheduled standard report covers the period it names, in the requested format', async () => {
    sent = []; S.setMailer(mail);
    const fixed = { name: 'Fixed', reportId: 'attendance', period: 'last_30_days', format: 'csv', frequency: 'daily', recipients: ['hr@demohrms.com'], filters: { employeeCode: 'RLC0004' } };
    const s = await ReportSchedule.create({ ...fixed, organizationId: org, createdBy: (await User.findOne({ email: 'hr@demohrms.com' }))._id, createdByName: 'Priya Menon', time: '07:00', nextRunAt: new Date(Date.now() + 864e5) });
    const rec = await S.runSchedule(s, { now: new Date() });
    assert.equal(rec.status, 'delivered');
    const today = A.ymdIn(new Date(), 'Asia/Kolkata');
    assert.deepEqual([rec.from, rec.to], [A.addDays(today, -30), A.addDays(today, -1)]);
    const csv = sent[0].attachments[0].content.toString('utf8').trim().split('\r\n');
    assert.ok(csv.length >= 2 && csv.slice(1).every((l) => l.includes('RLC0004')));
    assert.equal(rec.rows, csv.length - 1);
  });

  test('without SMTP the file is generated and kept; a failing mail server is reported, not hidden', async () => {
    const s = await ReportSchedule.findOne({ name: 'September muster' });
    S.setMailer(null);
    const a = await S.runSchedule(s);
    assert.deepEqual([a.status, !!a.file.key, a.error], ['generated', true, undefined]);
    S.setMailer(async () => { throw new Error('smtp down'); });
    const b = await S.runSchedule(s);
    assert.equal(b.status, 'failed'); assert.match(b.error, /email could not be sent/); assert.ok(b.file.key); assert.ok(!b.error.includes('smtp down'));
    S.setMailer(mail);
  });

  test('the scheduler runs what is due, once, and moves the next run forward', async () => {
    sent = []; S.setMailer(mail);
    const hrUser = await User.findOne({ email: 'hr@demohrms.com' });
    const past = new Date(Date.now() - 3600e3);
    const s = await ReportSchedule.create({ organizationId: org, name: 'Due now', reportId: 'directory', period: 'yesterday', format: 'csv', frequency: 'daily', time: '07:00', recipients: ['hr@demohrms.com'], createdBy: hrUser._id, createdByName: hrUser.name, nextRunAt: past });
    const idle = await ReportSchedule.create({ organizationId: org, name: 'Not due', reportId: 'directory', period: 'yesterday', format: 'csv', frequency: 'daily', time: '07:00', recipients: ['hr@demohrms.com'], createdBy: hrUser._id, nextRunAt: new Date(Date.now() + 864e5) });
    const paused = await ReportSchedule.create({ organizationId: org, name: 'Paused', reportId: 'directory', period: 'yesterday', format: 'csv', frequency: 'daily', time: '07:00', recipients: ['hr@demohrms.com'], createdBy: hrUser._id, active: false, nextRunAt: past });
    const [first, second] = [await S.runDue(), await S.runDue()];
    assert.deepEqual([first.length, second.length], [1, 0]);
    assert.equal(String(first[0].schedule), String(s._id));
    assert.ok((await ReportSchedule.findById(s._id)).nextRunAt > new Date());
    assert.equal(await ReportRun.countDocuments({ schedule: { $in: [idle._id, paused._id] } }), 0);
    assert.equal(sent.length, 1);
    assert.equal((await ReportSchedule.findById(s._id)).lastStatus, 'delivered');
  });

  test('a schedule never outlives its owner\'s access: it is switched off, not run', async () => {
    sent = []; S.setMailer(mail);
    const u = await User.create({ organizationId: org, email: 'temp.hr@demohrms.com', name: 'Temp HR', passwordHash: 'x', role: 'hr_admin' });
    const s = await ReportSchedule.create({ organizationId: org, name: 'Orphan', reportId: 'directory', period: 'yesterday', format: 'csv', frequency: 'daily', time: '07:00', recipients: ['hr@demohrms.com'], createdBy: u._id, createdByName: u.name, nextRunAt: new Date() });
    await User.updateOne({ _id: u._id }, { role: 'manager' }); // demoted: no longer allowed to schedule
    const rec = await S.runSchedule(s);
    assert.equal(rec.status, 'failed'); assert.equal(sent.length, 0); assert.equal((await ReportSchedule.findById(s._id)).active, false);
    await User.deleteOne({ _id: u._id });
  });

  test('timing: next run for daily, weekly and monthly schedules in the organization time zone', () => {
    const tz = 'Asia/Kolkata', t = (iso) => new Date(iso);
    assert.equal(S.nextRun({ frequency: 'daily', time: '07:00' }, t('2026-10-04T00:00:00Z'), tz).toISOString(), '2026-10-04T01:30:00.000Z'); // 07:00 IST is still ahead
    assert.equal(S.nextRun({ frequency: 'daily', time: '07:00' }, t('2026-10-04T02:00:00Z'), tz).toISOString(), '2026-10-05T01:30:00.000Z'); // passed: tomorrow
    assert.equal(S.nextRun({ frequency: 'weekly', dayOfWeek: 1, time: '08:00' }, t('2026-10-04T12:00:00Z'), tz).toISOString(), '2026-10-05T02:30:00.000Z'); // Sunday -> Monday
    assert.equal(S.nextRun({ frequency: 'monthly', dayOfMonth: 15, time: '09:00' }, t('2026-10-16T00:00:00Z'), tz).toISOString(), '2026-11-15T03:30:00.000Z');
    assert.equal(S.nextRun({ frequency: 'monthly', dayOfMonth: 28, time: '09:00' }, t('2026-02-10T00:00:00Z'), tz).toISOString(), '2026-02-28T03:30:00.000Z');
    assert.deepEqual(S.resolvePeriod('yesterday', '2026-10-04'), { from: '2026-10-03', to: '2026-10-03' });
    assert.deepEqual(S.resolvePeriod('last_7_days', '2026-10-04'), { from: '2026-09-27', to: '2026-10-03' });
    assert.deepEqual(S.resolvePeriod('month_to_date', '2026-10-04'), { from: '2026-10-01', to: '2026-10-04' });
    assert.deepEqual(S.resolvePeriod('previous_month', '2026-01-10'), { from: '2025-12-01', to: '2025-12-31' });
  });
});

describe('large datasets and indexes', () => {
  test('the indexes the reports rely on exist', async () => {
    const has = async (M, key) => (await M.collection.indexes()).some((i) => JSON.stringify(i.key) === JSON.stringify(key));
    for (const f of ['departmentId', 'designationId', 'locationId', 'businessUnitId', 'employeeTypeId', 'reportingManagerId', 'employmentStatus']) assert.ok(await has(Employee, { organizationId: 1, [f]: 1 }), f);
    assert.ok(await has(Employee, { organizationId: 1, employeeId: 1 }));
    assert.ok(await has(Attendance, { organizationId: 1, date: 1 }));
    assert.ok(await has(Attendance, { organizationId: 1, employee: 1, date: 1 }));
    assert.ok(await has(LeaveRequest, { organizationId: 1, fromDate: 1, toDate: 1 }));
    assert.ok(await has(Regularization, { organizationId: 1, date: 1 }));
    assert.ok(await has(LeaveBalance, { organizationId: 1, year: 1, leaveType: 1 }));
  });

  test('1,500 employees: pages, totals, sorting, search, muster and exports stay server-side', async () => {
    const dept = await Master.find({ kind: 'department' }).lean(), loc = await Master.find({ kind: 'location' }).lean();
    const people = Array.from({ length: 1480 }, (_, i) => ({ organizationId: org, employeeId: `BULK${String(i + 1).padStart(5, '0')}`, firstName: `Bulk${i}`, lastName: 'Person', officialEmail: `bulk${i}@example.test`, dateOfJoining: new Date('2025-01-01'),
      employmentStatus: 'active', departmentId: dept[i % dept.length]._id, locationId: loc[i % loc.length]._id, searchText: `bulk${String(i + 1).padStart(5, '0')} bulk${i} person bulk${i}@example.test`.toLowerCase(), reportingManagerId: i % 10 === 0 ? E.RLC0003._id : undefined }));
    await Employee.insertMany(people);
    const t0 = Date.now();
    const att = await rep(hr, 'attendance', { from: '2026-09-01', to: '2026-09-02', limit: 50, page: 3 });
    assert.deepEqual([att.total, att.rows.length, att.pages], [1500 * 2, 50, 60]);
    assert.equal(total(att, 'employees'), 1500);
    assert.equal(total(att, 'weeklyOff'), 0); assert.equal(total(att, 'present'), 2);
    assert.ok(JSON.stringify(att).length < 60000, 'only one page travels to the browser');
    const sorted = await rep(hr, 'attendance', { from: '2026-09-01', to: '2026-09-01', sort: 'name', dir: 'desc', limit: 3, totals: 0 });
    assert.equal(sorted.rows[0].name, 'Vikram Chatterjee');
    assert.equal((await rep(hr, 'daily', { date: '2026-09-01', q: 'bulk00014', limit: 10 })).total, 1); // search runs in the database too
    const mo = await rep(hr, 'monthly', { month: MONTH, limit: 25, page: 2 });
    assert.deepEqual([mo.total, mo.rows.length, mo.pages], [1500, 25, 60]);
    assert.equal(mo.rows[0].workingDays, 22);
    const mu = await muster(hr, { limit: 50, page: 30 });
    assert.deepEqual([mu.total, mu.rows.length, mu.rows[0].cells.length], [1500, 50, 30]);
    const lean = await rep(hr, 'employee', { limit: 100, page: 15, totals: 0 });
    assert.deepEqual([lean.total, lean.rows.length], [1500, 100]);
    const mgr = await rep(manager, 'employee', { limit: 200 });
    assert.equal(mgr.total, 7 + 148); // Arjun's direct reports, never the other 1,332
    const csv = (await bin(hr.get('/api/reports/export/daily').query({ date: '2026-09-01', format: 'csv', sort: 'code' }))).body.toString('utf8').trim().split('\r\n');
    assert.equal(csv.length, 1501);
    const xl = await bin(hr.get('/api/reports/export/monthly').query({ month: MONTH, format: 'xlsx' }));
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(xl.body);
    assert.equal(wb.getWorksheet('Monthly Attendance').rowCount, 1501);
    const pdf = await bin(hr.get('/api/reports/export/daily').query({ date: '2026-09-01', format: 'pdf' }));
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
    assert.ok(Date.now() - t0 < 240000, `large-dataset checks took ${Date.now() - t0} ms`);
  });
});

describe('Employee Movement Report', () => {
  test('joiners, transfers and status changes from the audit trail, scoped like everything else', async () => {
    const id = async (kind, name) => String((await Master.findOne({ kind, name }))._id);
    const tanvi = ok(await hr.post('/api/employees').send({ firstName: 'Tanvi', lastName: 'Saxena', officialEmail: 'tanvi.saxena@roylegal.in', dateOfJoining: '2026-09-01', reportingManagerId: String(E.RLC0003._id) }), 201);
    ok(await hr.put(`/api/employees/${E.RLC0006._id}`).send({ departmentId: await id('department', 'Finance'), subDepartmentId: '', locationId: await id('location', 'New Delhi') })); // Sneha: Legal/Mumbai -> Finance/New Delhi
    ok(await hr.post(`/api/employees/${E.RLC0020._id}/status`).send({ status: 'on_hold' })); // Shreya: notice period -> on hold
    const d = await rep(hr, 'movement', { limit: 50 });
    const by = Object.fromEntries(d.rows.map((r) => [r.type, r]));
    assert.deepEqual([d.total, Object.keys(by).sort()], [4, ['Department Transfer', 'Joined', 'Location Transfer', 'Status Change']]);
    assert.deepEqual([by['Department Transfer'].code, by['Department Transfer'].from, by['Department Transfer'].to, by['Department Transfer'].changedBy], ['RLC0006', 'Legal', 'Finance', 'Priya Menon']);
    assert.deepEqual([by['Location Transfer'].from, by['Location Transfer'].to, by['Status Change'].from, by['Status Change'].to], ['Mumbai', 'New Delhi', 'notice_period', 'on_hold']);
    assert.equal(by.Joined.code, tanvi.employeeId); assert.equal(by.Joined.date, A.ymdIn(new Date(), 'Asia/Kolkata'));
    assert.deepEqual(['total', 'joined', 'transfers', 'manager', 'status'].map((k) => total(d, k)), [4, 1, 2, 0, 1]);
    assert.equal((await rep(hr, 'movement', { type: 'status' })).total, 1);
    assert.equal((await rep(hr, 'movement', { from: '2020-01-01', to: '2020-12-31' })).total, 0);
    assert.equal((await rep(hr, 'movement', { employeeCode: 'RLC0006' })).total, 2);
    assert.equal((await hr.get('/api/reports/data/movement?type=teleport')).status, 400);
    const mine = await rep(manager, 'movement', {});
    assert.deepEqual([mine.total, mine.rows[0].type, mine.rows[0].code], [1, 'Joined', tanvi.employeeId]); // only the team's: Tanvi reports to Arjun
    assert.equal((await employee.get('/api/reports/data/movement')).status, 403);
    const csv = (await bin(hr.get('/api/reports/export/movement').query({ format: 'csv' }))).body.toString('utf8').trim().split('\r\n');
    assert.equal(csv.length, 5);
    assert.ok(csv[0].includes('Movement') && csv.some((l) => l.includes('Department Transfer,Legal,Finance')));
  });
});
