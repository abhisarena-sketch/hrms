// Website job feed: signed webhook pushes when jobs are published, unpublished or closed; manual sync; permissions; secrets.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const crypto = require('crypto');
const mongoose = require('mongoose');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const seed = require('../seed');
const app = require('../app');
const K = require('../configModels');
const W = require('../website');
const { Master, Organization, User } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
let admin, hr, rec, org, dept, loc, server, url, got = [], status = 200, secret;
const HC = '/api/hiring-config';
const waitFor = async (n) => { for (let i = 0; i < 50 && got.length < n; i++) await new Promise((r) => setTimeout(r, 100)); return got; };

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await Promise.all([K.WebsiteFeed.init(), K.WebsiteDelivery.init()]);
  org = await Organization.findOne({ code: 'RLC' });
  const ms = await Master.find({ organizationId: org._id }).lean();
  dept = ms.find((m) => m.kind === 'department' && m.name === 'Legal')._id; loc = ms.find((m) => m.kind === 'location')._id;
  await User.create({ organizationId: org._id, email: 'rec@demohrms.com', name: 'rec', role: 'recruiter', passwordHash: await bcrypt.hash(PW, 4) });
  [admin, hr, rec] = await Promise.all(['admin', 'hr', 'rec'].map((n) => as(`${n}@demohrms.com`)));
  server = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got.push({ headers: req.headers, raw: b, body: JSON.parse(b) }); res.statusCode = status; res.end('ok'); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}/hook`;
});
after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

const mkJob = async (title, publish = true) => {
  const c = await admin.post('/api/recruitment/requisitions').send({ title, departmentId: String(dept), locationId: String(loc), vacancies: 2, employmentType: 'full_time', workMode: 'hybrid', description: 'Role description for the position', hiringReason: 'new_role', salaryMin: 100000, salaryMax: 999999 });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const id = c.body.id;
  await admin.post(`/api/recruitment/requisitions/${id}/submit`);
  for (let i = 0; i < 3; i++) { const d = (await admin.get(`/api/recruitment/requisitions/${id}`)).body.approvals.find((a) => a.status === 'pending'); await admin.post(`/api/recruitment/requisitions/${id}/approvals/${d.id}/approve`).send({}); }
  if (publish) assert.equal((await admin.post(`/api/recruitment/requisitions/${id}/publish`)).status, 200);
  return id;
};

test('only HR configures it; the address is validated; the secret is shown once and stored encrypted', async () => {
  assert.equal((await rec.get(`${HC}/website-feed`)).status, 403);
  assert.equal((await rec.put(`${HC}/website-feed`).send({ enabled: true, url })).status, 403);
  assert.equal((await hr.put(`${HC}/website-feed`).send({ enabled: true, url: 'not a url' })).status, 400);
  assert.equal((await hr.put(`${HC}/website-feed`).send({ enabled: true, url: 'ftp://x.test/hook' })).status, 400);
  assert.equal((await hr.put(`${HC}/website-feed`).send({ enabled: true, url: '' })).status, 400);
  const r = await hr.put(`${HC}/website-feed`).send({ enabled: true, url });
  assert.equal(r.status, 200); assert.match(r.body.secret, /^[0-9a-f]{64}$/); secret = r.body.secret;
  const again = await hr.get(`${HC}/website-feed`);
  assert.ok(!JSON.stringify(again.body).includes(secret)); assert.equal(again.body.secretSet, true);
  assert.ok(!(await K.WebsiteFeed.findOne({}).lean()).secretEnc.includes(secret));
  assert.equal((await hr.put(`${HC}/website-feed`).send({ enabled: true, url })).body.secret, undefined, 'saving again keeps the secret');
});

test('a test message is signed so the website can verify it', async () => {
  got = [];
  assert.equal((await hr.post(`${HC}/website-feed/test`)).status, 200);
  const m = got[0];
  assert.equal(m.body.event, 'ping'); assert.equal(m.headers['x-hrms-event'], 'ping');
  assert.equal(m.headers['x-hrms-signature'], `sha256=${crypto.createHmac('sha256', secret).update(m.raw).digest('hex')}`);
});

test('publishing, unpublishing and closing a job push it; the salary budget never leaves', async () => {
  got = [];
  const id = await mkJob('Website Counsel');
  const [pub] = await waitFor(1);
  assert.equal(pub.body.event, 'job.published');
  const j = pub.body.jobs[0];
  assert.equal(j.id, String(id)); assert.equal(j.title, 'Website Counsel'); assert.equal(j.department, 'Legal'); assert.equal(j.openings, 2); assert.match(j.applyUrl, new RegExp(`/careers/jobs/${id}$`));
  assert.ok(!/salary|budget|999999/i.test(pub.raw));
  await admin.post(`/api/recruitment/requisitions/${id}/unpublish`);
  assert.equal((await waitFor(2))[1].body.event, 'job.unpublished');
  await admin.post(`/api/recruitment/requisitions/${id}/publish`); await waitFor(3);
  await admin.post(`/api/recruitment/requisitions/${id}/close`);
  const all = await waitFor(4);
  assert.equal(all[3].body.event, 'job.closed'); assert.equal(all[3].body.jobs[0].status, 'closed');
  const log = await K.WebsiteDelivery.find({}).lean();
  assert.ok(log.length >= 5 && log.every((l) => l.ok));
});

test('manual sync sends every open job once', async () => {
  const a = await mkJob('Sync One'), b = await mkJob('Sync Two');
  await waitFor(6); got = [];
  const r = await hr.post(`${HC}/website-feed/sync`);
  assert.equal(r.status, 200); assert.equal(r.body.jobs, 2);
  assert.equal(got[0].body.event, 'jobs.sync'); assert.deepEqual(got[0].body.jobs.map((x) => x.id).sort(), [String(a), String(b)].sort());
});

test('a failing website is recorded and never blocks recruiting; switched off sends nothing', async () => {
  status = 500; got = [];
  const id = await mkJob('Failing Site Job');
  await waitFor(1);
  await new Promise((r) => setTimeout(r, 300));
  const f = (await hr.get(`${HC}/website-feed`)).body;
  assert.equal(f.lastStatus, 'failed'); assert.match(f.lastError, /500/); assert.equal((await admin.get(`/api/recruitment/requisitions/${id}`)).body.status, 'published');
  status = 200;
  await hr.put(`${HC}/website-feed`).send({ enabled: false, url });
  got = [];
  await admin.post(`/api/recruitment/requisitions/${id}/close`);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(got.length, 0);
  assert.equal((await hr.put(`${HC}/website-feed`).send({ enabled: true, url, rotateSecret: true })).body.secret.length, 64, 'rotating issues a new secret');
});

test('private and non-public addresses are recognised', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1']) assert.equal(W.privateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(W.privateIp(ip), false, ip);
});
