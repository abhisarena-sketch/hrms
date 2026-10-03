process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const { Employee, LeaveType, AttendanceCode, AuditLog } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); await a.post('/api/auth/login').send({ email, password: PW }); return a; };
before(async () => { await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' }); await seed({ reset: true }); });
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('super admin deletes a leave or attendance record for one day; others cannot', async () => {
  const admin = await as('admin@demohrms.com'), hr = await as('hr@demohrms.com');
  const emp = String((await Employee.findOne({ employeeId: 'RLC0004' }))._id);
  const cl = String((await LeaveType.findOne({ code: 'CL' }))._id), p = String((await AttendanceCode.findOne({ code: 'P' }))._id);
  const day = (d) => ({ employeeId: emp, date: d });
  assert.equal((await hr.post('/api/day-records/leave').send({ ...day('2026-10-05'), leaveTypeId: cl })).status, 201);
  assert.equal((await hr.post('/api/day-records/leave').send({ ...day('2026-10-05'), leaveTypeId: cl })).status, 409);
  assert.equal((await hr.post('/api/day-records/leave').send({ ...day('2026-10-06'), leaveTypeId: cl })).status, 201);
  assert.equal((await hr.post('/api/day-records/attendance').send({ ...day('2026-10-05'), codeId: p })).status, 201);
  assert.equal((await hr.post('/api/day-records/attendance').send({ ...day('bad'), codeId: p })).status, 400);
  const get = async (d) => (await hr.get(`/api/day-records?employeeId=${emp}&date=${d}`)).body;
  assert.equal((await get('2026-10-05')).leave.type, 'Casual Leave');
  const url = (kind, d = '2026-10-05') => `/api/day-records/${kind}?employeeId=${emp}&date=${d}`;
  // HR and employees cannot delete
  assert.equal((await hr.delete(url('leave'))).status, 403);
  assert.equal((await (await as('employee@demohrms.com')).delete(url('leave'))).status, 403);
  // Employee Mode drops the Super Admin's right too
  await admin.put('/api/auth/mode').send({ mode: 'employee' });
  assert.equal((await admin.delete(url('leave'))).status, 403);
  await admin.put('/api/auth/mode').send({ mode: 'admin' });
  // only the chosen day and kind is removed
  assert.equal((await admin.delete(url('leave'))).status, 200);
  const d5 = await get('2026-10-05');
  assert.equal(d5.leave, null);
  assert.equal(d5.attendance.code, 'P');
  assert.ok((await get('2026-10-06')).leave);
  assert.equal((await admin.delete(url('leave'))).status, 404);
  assert.equal((await admin.delete(url('attendance'))).status, 200);
  assert.ok(await AuditLog.findOne({ action: 'Leave Deleted' }));
  assert.ok(await AuditLog.findOne({ action: 'Attendance Deleted' }));
});
