// Web clock-in is switched off once a biometric integration is live.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const { Organization, AttendanceIntegration } = require('../models');

let emp, org;
before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  org = await Organization.findOne({ code: 'RLC' });
  emp = request.agent(app);
  assert.equal((await emp.post('/api/auth/login').send({ email: 'employee@demohrms.com', password: process.env.SEED_PASSWORD || 'Demo@12345' })).status, 200);
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('the web button works until a biometric integration is live, then it is off in the view and on the server', async () => {
  assert.equal((await emp.get('/api/attendance/today')).body.webPunch.allowed, true);
  const i = await AttendanceIntegration.create({ organizationId: org._id, name: 'Gate machine', type: 'sql', enabled: true }); // switched on but never synced: no data yet, so the web button stays
  assert.equal((await emp.get('/api/attendance/today')).body.webPunch.allowed, true);
  await AttendanceIntegration.updateOne({ _id: i._id }, { lastSuccessAt: new Date() }); // first successful sync: the machine is now the source
  const t = (await emp.get('/api/attendance/today')).body;
  assert.equal(t.webPunch.allowed, false); assert.match(t.webPunch.reason, /biometric/i);
  const r = await emp.post('/api/attendance/punch').send({ action: 'check_in' });
  assert.equal(r.status, 409); assert.match(r.body.error, /biometric/i);
  await AttendanceIntegration.updateOne({ _id: i._id }, { enabled: false }); // switched off again: web punching returns
  assert.equal((await emp.get('/api/attendance/today')).body.webPunch.allowed, true);
  assert.ok([200, 201].includes((await emp.post('/api/attendance/punch').send({ action: 'check_in' })).status));
});
