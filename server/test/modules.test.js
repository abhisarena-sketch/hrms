// Module entitlements and the Master Admin Console: classification, MFA, enforcement across APIs / reports / bot, immediacy and data preservation.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const M = require('../modules');
const F = require('../agents/framework');
const scope = require('../tenantScope');
const totp = require('../totp');
const platformLogin = require('./platformLogin');
const { parseHost, clientUrl } = require('../tenant');
const { Organization, OrganizationModule, PlatformAdmin, PlatformAuditLog, AuditLog, Shift, LeaveType, Master } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const ROY = 'rlc.hrms.workfonic.com', ADMIN = 'admin.hrms.workfonic.com';
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };
const at = (host) => request.agent(app).set('Host', host);
const as = async (email) => { const a = at(ROY); ok(await a.post('/api/auth/login').send({ email, password: PW })); return a; };
let platform, sa, org;
const set = async (key, isEnabled) => ok(await platform.put(`/api/platform/organizations/${org.id}/modules/${key}`).send({ isEnabled, reason: 'test' }));
const refused = (r) => { assert.equal(r.status, 403, `${r.req?.path}: ${JSON.stringify(r.body)}`); assert.equal(r.body.code, 'MODULE_DISABLED'); assert.equal(r.body.error, M.UNAVAILABLE); };

// one representative read per area
const PROBES = {
  attendance: ['/api/attendance/today', '/api/attendance/config', '/api/shifts', '/api/regularizations', '/api/reports/muster-roll?month=2026-11', '/api/reports/data/daily', '/api/reports/export/daily?format=csv', '/api/attendance/integrations'],
  leave: ['/api/leave/types', '/api/leave/balances', '/api/leave-types', '/api/reports/data/leave', '/api/reports/export/leave-balance?format=csv', '/api/import-center/leaves/template'],
  payroll: ['/api/payroll/dashboard', '/api/payroll-config/meta', '/api/payroll-inputs/meta', '/api/compensation/my-ctc', '/api/statutory/meta', '/api/payroll/outputs/reports', '/api/payroll/control/meta', '/api/payroll/year-end/years', '/api/import-center/ctc/template'],
  recruitment: ['/api/recruitment/options', '/api/interviews/options', '/api/offers', '/api/careers/jobs', '/api/hiring-config/website-feed'],
  onboarding: ['/api/onboarding/dashboard', '/api/onboarding/my-tasks', '/api/hiring-config/document-categories'],
};

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  await Promise.all([Organization.init(), OrganizationModule.init()]);
  org = await Organization.findOne({ subdomain: 'rlc' });
  platform = at(ADMIN);
  await platformLogin(platform, 'platform@workfonic.com', PW);
  sa = await as('admin@demohrms.com');
}, { timeout: 120000 });
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('classification (a new route or bot command cannot ship unclassified)', () => {
  test('every API route belongs to a rule', () => {
    const dir = path.join(__dirname, '..');
    const mounts = [...fs.readFileSync(path.join(dir, 'app.js'), 'utf8').matchAll(/app\.use\('(\/api[^']*)', require\('\.\/routes\/(\w+)'\)\)/g)];
    let checked = 0;
    for (const [, mount, file] of mounts) {
      if (['cron', 'platform'].includes(file)) continue; // before tenant resolution / the control plane itself
      for (const [, p] of fs.readFileSync(path.join(dir, 'routes', `${file}.js`), 'utf8').matchAll(/router\.(?:get|post|put|patch|delete)\('([^']*)'/g)) {
        const full = `${mount}${p === '/' ? '' : p}`.replace(/^\/api/, '').replace(/:\w+/g, 'x');
        assert.ok(M.needsFor(full), `unclassified route: ${file} ${full}`);
        checked++;
      }
    }
    assert.ok(checked > 300, `only ${checked} routes found`);
    assert.equal(M.needsFor('/something-new'), null);
  });
  test('every agent command has a module classification', () => {
    for (const id of F.commands.keys()) assert.doesNotThrow(() => M.commandNeeds(id, {}), id);
  });
  test('case, trailing slash and percent-encoding do not change the classification', () => {
    for (const p of ['/PAYROLL/dashboard', '/Payroll/', '/reports/data/%64aily', '/Reports/Export/Daily']) assert.ok(M.needsFor(p).length, p);
  });
});

describe('domains', () => {
  test('dedicated hostnames resolve and generate links', () => {
    Object.assign(process.env, { PLATFORM_HOST: 'console.hrms.theroylegalconsultants.com', TENANT_HOSTS: 'hrms.theroylegalconsultants.com=rlc' });
    try {
      assert.deepEqual(parseHost('console.hrms.theroylegalconsultants.com'), { kind: 'platform' });
      assert.deepEqual(parseHost('hrms.theroylegalconsultants.com'), { kind: 'tenant', sub: 'rlc', careers: false });
      assert.deepEqual(parseHost('careers.hrms.theroylegalconsultants.com'), { kind: 'tenant', sub: 'rlc', careers: true });
      assert.equal(clientUrl('rlc'), 'https://hrms.theroylegalconsultants.com');
    } finally { delete process.env.PLATFORM_HOST; delete process.env.TENANT_HOSTS; }
  });
});

describe('Master Admin sign-in', () => {
  test('password alone opens no session; first sign-in shows a QR code, later ones only ask for the code', async () => {
    await PlatformAdmin.updateOne({ email: 'platform@workfonic.com' }, { $unset: { mfaSecretEnc: 1, mfaEnabledAt: 1 } });
    const a = at(ADMIN);
    const first = ok(await a.post('/api/platform/auth/login').send({ email: 'platform@workfonic.com', password: PW }));
    assert.equal(first.mfa, 'enroll');
    assert.match(first.qr, /^data:image\/png;base64,/);
    ok(await a.get('/api/platform/auth/me'), 401);
    ok(await a.post('/api/platform/auth/mfa').send({ ticket: first.ticket, code: '000000x' }), 401);
    ok(await a.post('/api/platform/auth/mfa').send({ ticket: first.ticket, code: totp.codeAt(first.secret) }));
    ok(await a.get('/api/platform/auth/me'));
    ok(await a.post('/api/platform/auth/mfa').send({ ticket: first.ticket, code: totp.codeAt(first.secret) }), 401); // ticket used
    const again = ok(await a.post('/api/platform/auth/login').send({ email: 'platform@workfonic.com', password: PW }));
    assert.deepEqual([again.mfa, again.qr, again.secret], ['verify', undefined, undefined]);
    ok(await a.post('/api/platform/auth/mfa').send({ ticket: again.ticket, code: totp.codeAt(first.secret) }), 401); // code replay
  });
  test('a tenant Super Admin cannot reach the control plane or change entitlements', async () => {
    const body = { isEnabled: false, reason: 'x' };
    ok(await sa.put(`/api/platform/organizations/${org.id}/modules/payroll`).send(body), 403);
    ok(await at(ADMIN).put(`/api/platform/organizations/${org.id}/modules/payroll`).send(body), 401);
    assert.ok(await M.isEnabled(org._id, 'payroll'));
  });
});

describe('enforcement', () => {
  for (const [key, urls] of Object.entries(PROBES)) {
    test(`${key}: refused while off, back when on, others unaffected`, async () => {
      for (const u of urls) assert.notEqual((await sa.get(u)).body.code, 'MODULE_DISABLED', `${u} before`);
      await set(key, false);
      try {
        for (const u of urls) refused(await sa.get(u)); // same session, no new sign-in
        refused(await sa.post(urls[0].split('?')[0]).send({}));
        for (const [other, list] of Object.entries(PROBES)) if (other !== key) assert.notEqual((await sa.get(list[0])).body.code, 'MODULE_DISABLED', `${key} off broke ${other}`);
        ok(await sa.get('/api/employees'));
        assert.ok(!ok(await sa.get('/api/auth/me')).modules.includes(key));
      } finally { await set(key, true); }
      for (const u of urls) assert.notEqual((await sa.get(u)).body.code, 'MODULE_DISABLED', `${u} after`);
    });
  }

  test('writes never reach the service, data is preserved, and refusals and changes are audited', async () => {
    const [shifts, types] = await Promise.all([Shift.countDocuments(), LeaveType.countDocuments()]);
    await set('attendance', false);
    refused(await sa.post('/api/shifts').send({ name: 'Nope', code: 'NOPE', type: 'fixed', startTime: '09:00', endTime: '18:00' }));
    refused(await sa.post('/api/SHIFTS/').send({}));
    assert.equal(await Shift.countDocuments(), shifts);
    const catalog = ok(await sa.get('/api/reports')).reports;
    assert.ok(catalog.some((r) => r.id === 'leave') && !catalog.some((r) => ['daily', 'muster-roll'].includes(r.id)));
    await set('attendance', true);
    assert.equal(ok(await sa.get('/api/shifts')).length, shifts);
    assert.equal(await LeaveType.countDocuments(), types);
    assert.ok(await AuditLog.exists({ organizationId: org._id, action: 'Disabled Module Access Refused' }));
    const log = await PlatformAuditLog.findOne({ action: 'Module Disabled', moduleKey: 'attendance' }).sort({ at: -1 }).lean();
    assert.deepEqual([log.previousStatus, log.newStatus, log.reason, !!log.adminId], ['enabled', 'disabled', 'test', true]);
  });

  test('a missing entitlement row is closed; a new organization starts with all five', async () => {
    await OrganizationModule.deleteOne({ organizationId: org._id, moduleKey: 'leave' });
    refused(await sa.get('/api/leave/types'));
    await M.backfill(org._id);
    ok(await sa.get('/api/leave/types'));
    const other = await Organization.create({ name: 'New Co', code: 'NEWCO', subdomain: 'newco' });
    assert.equal((await M.enabledSet(other._id)).size, 5);
  });

  test('work already in flight cannot persist once the module is off', async () => {
    let guard;
    await scope.run({ kind: 'tenant', org: org._id }, async () => {
      await new Promise((done) => M.enforce({ path: '/shifts', method: 'POST', org: org._id, headers: {} }, {}, () => { guard = scope.current(); done(); }));
      await set('attendance', false);
      await new Promise((r) => setTimeout(r, 300));
      await assert.rejects(() => new Master({ organizationId: org._id, kind: 'department', name: 'Late write', code: 'LATE' }).save(), { code: 'MODULE_DISABLED' });
    });
    assert.ok(guard.guard);
    assert.ok(!(await Master.exists({ code: 'LATE' })));
    await set('attendance', true);
  });
});

describe('bot', () => {
  const say = async (agent, text, extra = {}) => ok(await sa.post(`/api/agents/${agent}/messages`).send({ text, ...extra }));
  const unavailable = (it) => { assert.equal(it.status, 'rejected', JSON.stringify(it)); assert.equal(it.message, M.UNAVAILABLE); };

  test('a plan previewed before disablement cannot be confirmed afterwards', async () => {
    const before = await Shift.countDocuments();
    const plan = await say('hrms', 'Create a shift called Dusk Shift from 4 PM to 11 PM');
    assert.equal(plan.status, 'awaiting_confirmation', JSON.stringify(plan));
    await set('attendance', false);
    unavailable(ok(await sa.post(`/api/agents/executions/${plan.id}/confirm`).send({})));
    unavailable(await say('hrms', 'Create a shift called Dusk Shift from 4 PM to 11 PM'));
    assert.equal(await Shift.countDocuments(), before);
    await set('attendance', true);
  });
  test('both payroll agents are unavailable with Payroll off, from any entry point; the HRMS agent keeps working', async () => {
    await set('payroll', false);
    assert.deepEqual(ok(await sa.get('/api/agents')).agents.map((a) => a.id), ['hrms']);
    unavailable(await say('config', 'Show current configuration'));
    unavailable(await say('payroll', 'Run payroll for November 2026'));
    unavailable(await say('hrms', 'Run payroll for November 2026'));
    assert.equal((await say('hrms', 'Show the departments')).status, 'executed');
    await set('payroll', true);
    assert.equal(ok(await sa.get('/api/agents')).agents.length, 3);
  });
  test('leave, recruitment and onboarding commands follow their module', async () => {
    for (const [key, text] of [['leave', 'List the leave types'], ['recruitment', 'Add two interview rounds to the recruitment pipeline'], ['onboarding', 'Add a document category called Passport']]) {
      await set(key, false);
      unavailable(await say('hrms', text));
      await set(key, true);
    }
  });
});
