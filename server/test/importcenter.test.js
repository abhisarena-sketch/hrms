// Import Center, separation reasons / custom workflows, termination and resignation on behalf. Runs against the throwaway hrms_test database.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const { Employee, Master, Attendance, ShiftAssignment, Notification, User } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const emp = (code) => Employee.findOne({ employeeId: code });
const file = (name, text) => ({ name, data: Buffer.from(text).toString('base64') });
const csv = (...lines) => file('t.csv', lines.join('\n'));

let admin, hr, manager, employee, today;
before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
  today = (await A.loadCtx((await emp('RLC0004')).organizationId)).today;
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

const run = async (agent, type, f, skipInvalid) => {
  const v = await agent.post(`/api/import-center/${type}/validate`).send({ file: f });
  const r = await agent.post(`/api/import-center/${type}`).send({ file: f, skipInvalid });
  return { v, r };
};

test('the center lists only what the role may use; templates download', async () => {
  const types = (a) => a.get('/api/import-center').then((r) => r.body.types.map((t) => t.key));
  assert.equal((await employee.get('/api/import-center')).status, 403);
  const hrTypes = await types(hr), adminTypes = await types(admin);
  for (const k of ['employees', 'departments', 'attendance', 'leaves', 'shiftAssignments', 'activate', 'deactivate']) assert.ok(hrTypes.includes(k), k);
  for (const k of ['attendanceDelete', 'ctc', 'ctcAssignment']) { assert.ok(!hrTypes.includes(k), `hr ${k}`); assert.ok(adminTypes.includes(k), `admin ${k}`); }
  const t = await hr.get('/api/import-center/departments/template');
  assert.equal(t.status, 200); assert.match(t.text, /Name,Code/);
  assert.equal((await hr.get('/api/import-center/ctc/template')).status, 403);
});

test('departments, sub-departments, business units and locations', async () => {
  let { v, r } = await run(hr, 'departments', csv('Name,Code,Description', 'Research,RES,Studies', 'Research,,dup in file', 'Legal,,exists already', ',X,no name'));
  assert.deepEqual([v.body.summary.valid, v.body.summary.duplicates, v.body.summary.errors], [1, 2, 1]);
  assert.equal(r.status, 409); assert.equal(await Master.countDocuments({ kind: 'department', name: 'Research' }), 0); // nothing written
  r = (await run(hr, 'departments', csv('Name,Code', 'Research,RES', 'Treasury,'), false)).r;
  assert.equal(r.status, 201); assert.equal(r.body.summary.created, 2);
  assert.ok((await Master.findOne({ kind: 'department', name: 'Treasury' })).code); // generated
  ({ r } = await run(hr, 'subDepartments', csv('Name,Department', 'Audit,Research', 'Bad,Nowhere')));
  assert.equal(r.status, 409);
  ({ r } = await run(hr, 'subDepartments', csv('Name,Department', 'Audit,Research', 'Bad,Nowhere'), true));
  assert.equal(r.body.summary.created, 1); assert.equal((await Master.findOne({ kind: 'subDepartment', name: 'Audit' })).parentId.toString(), (await Master.findOne({ kind: 'department', name: 'Research' }))._id.toString());
  ({ r } = await run(hr, 'businessUnits', csv('Name,Head', 'West,RLC0001')));
  assert.equal(r.body.summary.created, 1);
  ({ r } = await run(hr, 'locations', csv('Name,City,Pincode', 'Pune,Pune,411001', 'Delhi,Delhi,12')));
  assert.equal(r.status, 409); // bad pincode caught while checking
});

test('attendance import, then deletion (Super Admin only)', async () => {
  const e = await emp('RLC0004');
  const d1 = A.addDays(today, -3), d2 = A.addDays(today, -2);
  let { v, r } = await run(hr, 'attendance', csv('Employee ID,Date,Check In,Check Out,Status,Reason', `RLC0004,${d1},09:30,18:30,,Back-fill`, `RLC0004,${d2},,,absent,Back-fill`, `RLC0004,${d2},,,absent,twice`, 'RLC9999,2026-01-02,09:00,,,x', `RLC0004,${A.addDays(today, 5)},09:00,,,future`));
  assert.deepEqual([v.body.summary.valid, v.body.summary.duplicates, v.body.summary.errors], [2, 1, 2]);
  ({ r } = await run(hr, 'attendance', csv('Employee ID,Date,Check In,Check Out,Status,Reason', `RLC0004,${d1},09:30,18:30,,Back-fill`, `RLC0004,${d2},,,absent,Back-fill`), false));
  assert.equal(r.status, 201); assert.equal(r.body.summary.created, 2);
  assert.equal(await Attendance.countDocuments({ employee: e._id, date: { $in: [A.dayDate(d1), A.dayDate(d2)] } }), 2);

  assert.equal((await hr.post('/api/import-center/attendanceDelete').send({ file: csv('Employee ID,From Date,Reason', `RLC0004,${d1},oops`) })).status, 403);
  ({ v, r } = await run(admin, 'attendanceDelete', csv('Employee ID,From Date,To Date,Reason', `RLC0004,${d1},${d2},Wrong employee`, 'RLC0004,2020-01-01,,no reason given', `RLC0004,${d1},,`)));
  assert.equal(v.body.summary.valid, 2); assert.equal(v.body.summary.duplicates, 1); assert.equal(r.status, 409); // a repeated row blocks the lot
  ({ r } = await run(admin, 'attendanceDelete', csv('Employee ID,From Date,To Date,Reason', `RLC0004,${d1},${d2},Wrong employee`), false));
  assert.equal(r.status, 201); assert.equal(await Attendance.countDocuments({ employee: e._id, date: { $in: [A.dayDate(d1), A.dayDate(d2)] } }), 0);
  ({ r } = await run(admin, 'attendanceDelete', csv('Employee ID,From Date,Reason', `RLC0004,${d1},again`), false));
  assert.equal(r.body.skipped[0].messages[0], 'No attendance recorded in that range');
});

test('leave balances: opening once, adjustments after', async () => {
  const lt = (await hr.get('/api/leave-types')).body.find((t) => t.paid);
  const head = 'Employee ID,Leave Type,Year,Days,Type,Reason';
  let { r } = await run(hr, 'leaves', csv(head, `RLC0004,${lt.code},2026,12,opening,Migrated`, `RLC0005,${lt.name},2026,8,,Migrated`), false);
  assert.equal(r.status, 201); assert.equal(r.body.summary.created, 2);
  ({ r } = await run(hr, 'leaves', csv(head, `RLC0004,${lt.code},2026,5,opening,again`, `RLC0004,${lt.code},2026,-2,adjustment,Correction`, `RLC0004,NOPE,2026,1,,x`)));
  assert.equal(r.status, 409);
  ({ r } = await run(hr, 'leaves', csv(head, `RLC0004,${lt.code},2026,5,opening,again`, `RLC0004,${lt.code},2026,-2,adjustment,Correction`), true));
  assert.equal(r.body.summary.created, 1); assert.equal(r.body.summary.skipped, 1);
});

test('attendance assignments (shift by code), then the same again is skipped', async () => {
  const head = 'Employee ID,Shift Code,Effective From,Effective To';
  let { r } = await run(hr, 'shiftAssignments', csv(head, 'RLC0004,EVE,2026-12-01,', 'RLC0005,NOSUCH,2026-12-01,'), true);
  assert.equal(r.body.summary.created, 1); assert.equal(await ShiftAssignment.countDocuments({ employee: (await emp('RLC0004'))._id, status: 'active' }), 1);
  ({ r } = await run(hr, 'shiftAssignments', csv(head, 'RLC0004,EVE,2026-12-01,'), false));
  assert.equal(r.body.skipped[0].messages[0], 'Already on this assignment');
});

test('bulk deactivation and activation', async () => {
  const e = await emp('RLC0005');
  let { v, r } = await run(hr, 'deactivate', csv('Employee ID,Reason', 'RLC0005,Long unpaid leave', 'RLC0005,twice', 'RLC0006,', 'RLC0002,myself'));
  assert.equal(v.body.summary.valid, 1); assert.equal(r.status, 409);
  ({ r } = await run(hr, 'deactivate', csv('Employee ID,Reason', 'RLC0005,Long unpaid leave'), false));
  assert.equal(r.status, 201); assert.equal((await emp('RLC0005')).employmentStatus, 'inactive');
  ({ v } = await run(hr, 'deactivate', csv('Employee ID,Reason', 'RLC0005,again')));
  assert.equal(v.body.summary.duplicates, 1);
  ({ r } = await run(hr, 'activate', csv('Employee ID,Reason', 'RLC0005,Back', 'RLC0004,already active'), true));
  assert.equal(r.body.summary.created, 1); assert.equal((await emp('RLC0005')).employmentStatus, 'active');
  void e; void User; void Notification;
});

test('separation reasons are seeded, editable and validated against the type', async () => {
  const list = await employee.get('/api/separation-reasons');
  assert.equal(list.status, 200); assert.ok(list.body.length >= 10);
  assert.equal((await employee.post('/api/separation-reasons').send({ name: 'x' })).status, 403);
  const created = await hr.post('/api/separation-reasons').send({ name: 'Family emergency', appliesTo: ['resignation'] });
  assert.equal(created.status, 201);
  assert.equal((await hr.post('/api/separation-reasons').send({ name: 'Family emergency' })).status, 400); // duplicate
  const miscond = list.body.find((r) => r.name === 'Misconduct');
  assert.equal((await employee.post('/api/separations').send({ reason: 'x', reasonId: miscond.id })).status, 400); // a termination reason cannot be used for a resignation
  const ok = await employee.post('/api/separations').send({ reason: 'need to look after parents', reasonId: created.body.id, lastWorkingDay: A.addDays(today, 30) });
  assert.equal(ok.status, 201); assert.match(ok.body.reason, /^Family emergency: need/);
  assert.equal((await hr.delete(`/api/separation-reasons/${created.body.id}`)).status, 409); // used
  assert.equal((await hr.put(`/api/separation-reasons/${created.body.id}`).send({ name: 'Family emergency', appliesTo: ['resignation'], active: false })).body.active, false);
  assert.equal((await hr.post(`/api/separations/${ok.body.id}/withdraw`)).status, 200);
});

test('custom workflow: own approval levels, tagged to a type, outcome notifications and clearance', async () => {
  const mgr = await emp('RLC0003');
  const bad = await hr.post('/api/separation-workflows').send({ name: 'Bad', types: [], levels: [{ sequence: 1, approverType: 'reporting_manager' }] });
  assert.equal(bad.status, 400);
  const wf = await hr.post('/api/separation-workflows').send({
    name: 'Termination board', types: ['termination'], requireApproval: true, levels: [{ sequence: 1, approverType: 'employee', approverId: String(mgr._id) }],
    onApproved: { notify: ['employee', 'hr_admins'], message: '{employee}: {type} approved, last day {lastWorkingDay}', clearance: ['hr', 'finance'] }, onRejected: { notify: ['hr_admins'], message: 'Dropped for {employee}' },
  });
  assert.equal(wf.status, 201);
  assert.equal((await hr.post('/api/separation-workflows').send({ name: 'Termination board', types: ['termination'], levels: [{ sequence: 1, approverType: 'role', role: 'hr_admin' }] })).status, 400); // name taken

  // HR terminates RLC0006 on its behalf: the tagged workflow demands approval first
  const e = await emp('RLC0006');
  let r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'termination', reason: 'Policy breach', lastWorkingDay: today });
  assert.equal(r.status, 201); assert.equal(r.body.status, 'pending'); assert.equal(r.body.workflowName, 'Termination board'); assert.equal(r.body.onBehalf, true);
  assert.equal((await emp('RLC0006')).employmentStatus, 'active');
  const id = r.body.id;
  assert.equal((await employee.post(`/api/separations/${id}/approve`)).status, 404);
  r = await manager.post(`/api/separations/${id}/approve`).send({});
  assert.equal(r.status, 200); assert.equal(r.body.status, 'approved');
  assert.deepEqual(r.body.clearance.map((c) => c.key), ['hr', 'finance']); // only the departments the workflow names
  assert.ok(await Notification.findOne({ audience: 'admins', title: 'Separation approved', message: /termination approved, last day/ }));
  await hr.post(`/api/separations/${id}/withdraw`);

  // rejection fires its own outcome
  r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'termination', reason: 'Second try', lastWorkingDay: today });
  r = await manager.post(`/api/separations/${r.body.id}/reject`).send({ comment: 'Not justified' });
  assert.equal(r.body.status, 'rejected');
  assert.ok(await Notification.findOne({ audience: 'admins', title: 'Separation rejected', message: /Dropped for/ }));
});

test('resign on behalf: recorded straight away, or sent through the approval flow on request', async () => {
  const e = await emp('RLC0007') || await emp('RLC0005');
  let r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'resignation', reason: 'Letter received by post', lastWorkingDay: A.addDays(today, 20) });
  assert.equal(r.status, 201); assert.equal(r.body.status, 'approved'); assert.equal(r.body.onBehalf, true); assert.equal(r.body.raisedBy, 'Priya Menon');
  await hr.post(`/api/separations/${r.body.id}/withdraw`);
  r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'resignation', reason: 'Letter received by post', lastWorkingDay: A.addDays(today, 20), sendForApproval: true });
  assert.equal(r.body.status, 'pending'); assert.ok(r.body.levels.length);
  await hr.post(`/api/separations/${r.body.id}/withdraw`);
  // the termination workflow tagged earlier now governs terminations; a retirement (no workflow) is still recorded directly
  r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'termination', reason: 'Gross misconduct', lastWorkingDay: today });
  assert.equal(r.body.status, 'pending'); assert.equal(r.body.workflowName, 'Termination board');
  await hr.post(`/api/separations/${r.body.id}/withdraw`);
  r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'retirement', reason: 'Superannuation', lastWorkingDay: today });
  assert.equal(r.body.status, 'approved'); assert.equal(r.body.clearance.length, 4);
});

test('every import type has a CSV and an Excel template', async () => {
  const keys = (await admin.get('/api/import-center')).body.types.filter((t) => !t.href).map((t) => t.key);
  assert.ok(keys.length >= 11);
  for (const k of keys) {
    const c = await admin.get(`/api/import-center/${k}/template`);
    assert.equal(c.status, 200, k); assert.ok(c.text.split('\n').length >= 2, k);
    const x = await admin.get(`/api/import-center/${k}/template?format=xlsx`).buffer(true).parse((res, cb) => { const d = []; res.on('data', (b) => d.push(b)); res.on('end', () => cb(null, Buffer.concat(d))); });
    assert.equal(x.status, 200, k); assert.equal(x.body.subarray(0, 2).toString(), 'PK', k);
  }
});
