// Separation workflow: resignation -> approval -> notice -> clearance -> completion. Runs against the throwaway hrms_test database.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const { Employee, User, AuditLog } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const emp = (code) => Employee.findOne({ employeeId: code });

let hr, manager, employee;
before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  [hr, manager, employee] = [await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('HR-recorded retirement skips approval, can be withdrawn, and restores the status', async () => {
  const e = await emp('RLC0005');
  let r = await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'retirement', reason: 'Superannuation' });
  assert.equal(r.status, 201); assert.equal(r.body.status, 'approved'); assert.equal(r.body.clearance.length, 4);
  assert.equal((await emp('RLC0005')).employmentStatus, 'notice_period');
  assert.equal((await hr.post('/api/separations').send({ employeeId: String(e._id), type: 'termination', reason: 'x' })).status, 409); // one open at a time
  assert.equal((await employee.post(`/api/separations/${r.body.id}/withdraw`)).status, 404); // not theirs to see
  assert.equal((await hr.post(`/api/separations/${r.body.id}/withdraw`)).status, 200);
  assert.equal((await emp('RLC0005')).employmentStatus, 'active');
});

test('resignation: validation, two-level approval, clearance, completion', async () => {
  const ana = await emp('RLC0004'), today = (await A.loadCtx(ana.organizationId)).today;
  assert.equal((await employee.post('/api/separations').send({ reason: 'x', lastWorkingDay: '2020-01-01' })).status, 400);
  assert.equal((await employee.post('/api/separations').send({ lastWorkingDay: today })).status, 400); // reason required
  // employees cannot choose another type, or another person
  let r = await employee.post('/api/separations').send({ type: 'termination', employeeId: String((await emp('RLC0005'))._id), reason: 'Moving cities', lastWorkingDay: today });
  assert.equal(r.status, 201); assert.equal(r.body.type, 'resignation'); assert.equal(r.body.employee.code, 'RLC0004'); assert.equal(r.body.status, 'pending');
  const id = r.body.id;
  assert.equal((await employee.post('/api/separations').send({ reason: 'again' })).status, 409);
  assert.equal((await employee.post(`/api/separations/${id}/approve`)).status, 403); // nobody decides their own
  assert.equal((await manager.post(`/api/separations/${id}/reject`).send({})).status, 400); // reason needed to reject
  r = await manager.post(`/api/separations/${id}/approve`).send({});
  assert.equal(r.body.status, 'pending'); assert.equal((await emp('RLC0004')).employmentStatus, 'active'); // still level 2
  r = await hr.post(`/api/separations/${id}/approve`).send({});
  assert.equal(r.body.status, 'approved'); assert.equal((await emp('RLC0004')).employmentStatus, 'notice_period');

  assert.equal((await hr.post(`/api/separations/${id}/complete`)).status, 409); // nothing cleared
  assert.equal((await employee.post(`/api/separations/${id}/clearance`).send({ key: 'it', cleared: true })).status, 403);
  for (const key of ['it', 'finance', 'admin']) assert.equal((await hr.post(`/api/separations/${id}/clearance`).send({ key, cleared: true })).status, 200);
  assert.equal((await hr.post(`/api/separations/${id}/complete`)).status, 409); // HR still open
  await hr.post(`/api/separations/${id}/clearance`).send({ key: 'hr', cleared: true, remarks: 'Documents handed over' });
  r = await hr.post(`/api/separations/${id}/complete`);
  assert.equal(r.status, 200); assert.equal(r.body.status, 'completed');

  assert.equal((await emp('RLC0004')).employmentStatus, 'resigned');
  assert.equal((await User.findOne({ employeeId: ana._id })).status, 'inactive');
  assert.equal((await request(app).post('/api/auth/login').send({ email: 'employee@demohrms.com', password: PW })).status, 401);
  for (const a of ['Separation Requested', 'Separation Approved', 'Exit Clearance Done', 'Separation Completed']) assert.ok(await AuditLog.findOne({ action: a }), a);
});
