// System settings: outgoing mail server per organization.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const K = require('../configModels');
const R = require('../recruitment');
const nodemailer = require('nodemailer');
const { Organization } = require('../models');
const scope = require('../tenantScope');

const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: process.env.SEED_PASSWORD || 'Demo@12345' })).status, 200); return a; };
let admin, hr, org;
before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await K.MailSetting.init();
  org = await Organization.findOne({ code: 'RLC' });
  [admin, hr] = await Promise.all([as('admin@demohrms.com'), as('hr@demohrms.com')]);
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

test('only the Super Admin reaches mail settings', async () => {
  assert.equal((await hr.get('/api/system-settings/email')).status, 403);
  assert.equal((await hr.put('/api/system-settings/email').send({ enabled: true })).status, 403);
  assert.equal((await admin.get('/api/system-settings/email')).body.enabled, false);
});

test('settings are validated, the password is stored encrypted and never returned, and changes are on record', async () => {
  assert.equal((await admin.put('/api/system-settings/email').send({ enabled: true, host: 'x', port: 99999, fromEmail: 'nope' })).status, 400);
  const r = await admin.put('/api/system-settings/email').send({ enabled: true, host: 'smtp.example.com', port: 587, username: 'u', password: 'S3cret-pass', fromName: 'RLC HR', fromEmail: 'hr@rlc.test' });
  assert.equal(r.status, 200); assert.equal(r.body.passwordSet, true);
  assert.ok(!JSON.stringify(r.body).includes('S3cret'));
  const raw = await K.MailSetting.findOne({ organizationId: org._id }).lean();
  assert.ok(raw.passwordEnc && !raw.passwordEnc.includes('S3cret'));
  assert.equal((await admin.put('/api/system-settings/email').send({ enabled: true, host: 'smtp.example.com', port: 465, fromEmail: 'hr@rlc.test' })).body.passwordSet, true, 'a blank password keeps the saved one');
  const hist = await K.ConfigHistory.find({ area: 'Email' }).lean();
  assert.equal(hist.length, 2); assert.ok(!JSON.stringify(hist).includes('S3cret'));
});

test('outgoing mail uses the organization server when enabled, and the default otherwise', async () => {
  const real = nodemailer.createTransport, used = [];
  nodemailer.createTransport = (o) => ({ sendMail: async (m) => { used.push({ o, m }); } });
  try {
    assert.equal(await scope.run({ kind: 'tenant', org: org._id }, () => R.sendMail('a@b.test', 'Hi', 'Body')), 'sent');
    assert.equal(used[0].o.host, 'smtp.example.com'); assert.equal(used[0].o.port, 465); assert.match(used[0].m.from, /hr@rlc.test/);
    assert.equal((await admin.post('/api/system-settings/email/test').send({ to: 'me@rlc.test' })).status, 200);
    await admin.put('/api/system-settings/email').send({ enabled: false, host: 'smtp.example.com', port: 465, fromEmail: 'hr@rlc.test' });
    used.length = 0;
    await scope.run({ kind: 'tenant', org: org._id }, () => R.sendMail('a@b.test', 'Hi', 'Body'));
    assert.equal(used.length, 0, 'switched off: the organization server is not used');
    assert.equal((await admin.post('/api/system-settings/email/test').send({})).status, 400);
  } finally { nodemailer.createTransport = real; }
});

test('password rules: upper, lower, symbol and 9+ characters; the organization can only tighten them', async () => {
  const mk = (password) => admin.post('/api/users').send({ name: 'Pw Test', email: `pw${Math.random().toString(36).slice(2, 8)}@rlc.test`, role: 'employee', password });
  for (const weak of ['short1A!', 'alllowercase@1', 'ALLUPPERCASE@1', 'NoSymbolsHere1', 'Password123']) assert.equal((await mk(weak)).status, 400, weak);
  assert.equal((await mk('Strong#Pass')).status, 201);
  assert.equal((await hr.put('/api/system-settings/security').send({ minLength: 8, sessionHours: 8, maxFailedAttempts: 5, lockMinutes: 15 })).status, 403);
  assert.equal((await admin.put('/api/system-settings/security').send({ minLength: 8, sessionHours: 8, maxFailedAttempts: 5, lockMinutes: 15 })).status, 400, 'cannot go below 9');
  assert.equal((await admin.put('/api/system-settings/security').send({ minLength: 12, requireDigit: true, sessionHours: 2, maxFailedAttempts: 3, lockMinutes: 10 })).status, 200);
  assert.equal((await mk('Strong#Pass')).status, 400, '11 characters, no number');
  assert.equal((await mk('Strong#Passw0rd')).status, 201);
});

test('lockout threshold and session length follow the settings', async () => {
  const a = request.agent(app);
  for (let i = 0; i < 3; i++) assert.equal((await a.post('/api/auth/login').send({ email: 'manager@demohrms.com', password: 'wrong' })).status, 401);
  assert.equal((await a.post('/api/auth/login').send({ email: 'manager@demohrms.com', password: process.env.SEED_PASSWORD || 'Demo@12345' })).status, 423, 'locked after 3 misses');
  const ok = await request(app).post('/api/auth/login').send({ email: 'employee@demohrms.com', password: process.env.SEED_PASSWORD || 'Demo@12345' });
  assert.match(ok.headers['set-cookie'][0], /Max-Age=7200/);
  assert.ok((await K.ConfigHistory.find({ area: 'Security' }).lean()).length >= 1);
});
