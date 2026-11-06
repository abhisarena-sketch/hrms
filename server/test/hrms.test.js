// Runs against a throwaway database (hrms_test) on the same Mongo cluster; never touches the real data.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const { Employee, User, AuditLog, PreviousEmployment } = require('../models');
const { decrypt } = require('../crypto');
const { limiters, rateLimit } = require('../ratelimit');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const login = async (email, password = PW) => {
  const a = request.agent(app);
  const r = await a.post('/api/auth/login').send({ email, password });
  return { a, r };
};
const as = async (email) => (await login(email)).a;
const NEW = (o = {}) => ({ firstName: 'Tanvi', lastName: 'Saxena', officialEmail: `tanvi${Math.random().toString(36).slice(2, 8)}@roylegal.in`, dateOfJoining: '2026-09-01', ...o });
const AADHAAR = '234567890123', PAN = 'ABCDE1234F';

before(async () => {
  assert.notEqual(process.env.MONGODB_URI, undefined);
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('login', () => {
  test('valid login returns user and sets an httpOnly cookie', async () => {
    const { r } = await login('hr@demohrms.com');
    assert.equal(r.status, 200);
    assert.equal(r.body.user.role, 'hr_admin');
    assert.match(r.headers['set-cookie'][0], /HttpOnly/);
    assert.equal(r.body.org.code, 'RLC');
  });
  test('wrong password is rejected and audited', async () => {
    const { r } = await login('hr@demohrms.com', 'nope-nope1');
    assert.equal(r.status, 401);
    const entry = await AuditLog.findOne({ action: 'Failed Login' });
    assert.ok(entry);
    assert.ok(!JSON.stringify(entry).includes('nope-nope1'));
  });
  test('unknown email gives the same error', async () => {
    const { r } = await login('ghost@demohrms.com');
    assert.equal(r.status, 401);
    assert.equal(r.body.error, 'Invalid email or password');
  });
  test('passwords are stored hashed', async () => {
    const u = await User.findOne({ email: 'admin@demohrms.com' });
    assert.notEqual(u.passwordHash, PW);
    assert.match(u.passwordHash, /^\$2[aby]\$/);
  });
  test('protected routes need a session; logout ends it', async () => {
    assert.equal((await request(app).get('/api/employees/me')).status, 401);
    const a = await as('employee@demohrms.com');
    assert.equal((await a.get('/api/auth/me')).status, 200);
    await a.post('/api/auth/logout');
    assert.equal((await a.get('/api/auth/me')).status, 401);
  });
  test('inactive users cannot sign in', async () => {
    await User.updateOne({ email: 'employee@demohrms.com' }, { status: 'inactive' });
    assert.equal((await login('employee@demohrms.com')).r.status, 401);
    await User.updateOne({ email: 'employee@demohrms.com' }, { status: 'active', failedAttempts: 0, lockUntil: null });
  });
  test('forgot + reset password flow', async () => {
    const a = request(app);
    const f = await a.post('/api/auth/forgot').send({ email: 'manager@demohrms.com' });
    assert.ok(f.body.devResetToken);
    assert.equal((await a.post('/api/auth/reset').send({ token: f.body.devResetToken, password: 'short' })).status, 400);
    assert.equal((await a.post('/api/auth/reset').send({ token: f.body.devResetToken, password: 'NewPass@123' })).status, 200);
    assert.equal((await a.post('/api/auth/reset').send({ token: f.body.devResetToken, password: 'NewPass@123' })).status, 400); // single use
    assert.equal((await login('manager@demohrms.com', 'NewPass@123')).r.status, 200);
    const unknown = await a.post('/api/auth/forgot').send({ email: 'ghost@demohrms.com' });
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.devResetToken, undefined);
    await User.updateOne({ email: 'manager@demohrms.com' }, { passwordHash: (await User.findOne({ email: 'hr@demohrms.com' })).passwordHash });
  });
  test('account locks after repeated failures', async () => {
    for (let i = 0; i < 5; i++) await login('employee@demohrms.com', 'wrong-pass1');
    assert.equal((await login('employee@demohrms.com')).r.status, 423);
    await User.updateOne({ email: 'employee@demohrms.com' }, { failedAttempts: 0, lockUntil: null });
  });
});

describe('permissions (enforced on the server)', () => {
  test('employee cannot list, create or read others', async () => {
    const a = await as('employee@demohrms.com');
    assert.equal((await a.get('/api/employees')).status, 403);
    assert.equal((await a.post('/api/employees').send(NEW())).status, 403);
    assert.equal((await a.get('/api/employees/RLC0005')).status, 404);
    assert.equal((await a.get('/api/employees/RLC0004')).status, 200);
    assert.equal((await a.get('/api/audit')).status, 403);
    assert.equal((await a.get('/api/users')).status, 403);
  });
  test('manager sees only direct reports and themself', async () => {
    const a = await as('manager@demohrms.com');
    const list = await a.get('/api/employees?limit=100');
    assert.equal(list.status, 200);
    assert.ok(list.body.total > 1 && list.body.total < 20);
    assert.ok(list.body.items.every((e) => e.employeeId === 'RLC0003' || e.manager === 'Arjun Banerjee'));
    assert.equal((await a.get('/api/employees/RLC0005')).status, 404); // legal team, not theirs
    assert.equal((await a.post('/api/employees').send(NEW())).status, 403);
  });
  test('HR admin can manage employees but not users or organization settings', async () => {
    const a = await as('hr@demohrms.com');
    assert.equal((await a.get('/api/employees')).body.total, 20);
    assert.equal((await a.get('/api/users')).status, 403);
    assert.equal((await a.put('/api/org').send({ name: 'X' })).status, 403);
    assert.equal((await a.get('/api/audit')).status, 200);
  });
  test('only the Super Admin edits the organization; primary admin is protected', async () => {
    const a = await as('admin@demohrms.com');
    assert.equal((await a.put('/api/org').send({ name: 'Roy Legal Consultants' })).status, 200);
    assert.equal((await a.put('/api/org').send({ code: 'XYZ' })).status, 400); // locked: employees exist
    const admin = await User.findOne({ email: 'admin@demohrms.com' });
    assert.equal((await a.post(`/api/users/${admin.id}/status`).send({ status: 'inactive' })).status, 409);
    assert.equal((await a.post(`/api/users/${admin.id}/role`).send({ role: 'employee' })).status, 409);
    const emp = await User.findOne({ email: 'employee@demohrms.com' });
    const r = await a.post(`/api/users/${emp.id}/role`).send({ role: 'manager' });
    assert.equal(r.body.role, 'manager');
    await a.post(`/api/users/${emp.id}/role`).send({ role: 'employee' });
    assert.ok(await AuditLog.findOne({ action: 'Role Changed' }));
  });
  test('data is scoped to the organization', async () => {
    const other = new mongoose.Types.ObjectId();
    const e = await Employee.create({ organizationId: other, employeeId: 'OTH0001', firstName: 'Out', lastName: 'Sider', officialEmail: 'o@other.in', dateOfJoining: new Date() });
    const a = await as('hr@demohrms.com');
    assert.equal((await a.get(`/api/employees/${e.id}`)).status, 404);
    assert.equal((await a.get('/api/employees?q=OTH0001')).body.total, 0);
  });
});

describe('employee ids', () => {
  test('next id after 20 seeded employees is RLC0021; client-supplied ids are ignored', async () => {
    const a = await as('hr@demohrms.com');
    const r = await a.post('/api/employees').send(NEW({ employeeId: 'RLC9999' }));
    assert.equal(r.status, 201);
    assert.equal(r.body.employeeId, 'RLC0021');
    assert.equal((await a.get('/api/employees?q=rlc0021')).body.total, 1);
  });
  test('concurrent creates never produce duplicate ids', async () => {
    const a = await as('hr@demohrms.com');
    const rs = await Promise.all(Array.from({ length: 6 }, () => a.post('/api/employees').send(NEW())));
    assert.ok(rs.every((r) => r.status === 201));
    assert.equal(new Set(rs.map((r) => r.body.employeeId)).size, 6);
  });
  test('database rejects a duplicate employee id', async () => {
    const org = (await Employee.findOne({ employeeId: 'RLC0001' })).organizationId;
    await assert.rejects(Employee.create({ organizationId: org, employeeId: 'RLC0001', firstName: 'A', lastName: 'B', officialEmail: 'dup@x.in', dateOfJoining: new Date() }), (e) => e.code === 11000);
  });
  test('employee id cannot be changed', async () => {
    const a = await as('hr@demohrms.com');
    await a.put('/api/employees/RLC0021').send({ employeeId: 'RLC5555', firstName: 'Tanvi2' });
    const e = await Employee.findOne({ firstName: 'Tanvi2' });
    assert.equal(e.employeeId, 'RLC0021');
  });
  test('search spans the full database by id, name and email', async () => {
    const a = await as('hr@demohrms.com');
    assert.equal((await a.get('/api/employees?q=RLC0020')).body.items[0].fullName, 'Shreya Kapoor');
    assert.equal((await a.get('/api/employees?q=chatterjee&limit=1')).body.items[0].fullName, 'Vikram Chatterjee'); // his direct reports match too (manager search)
    assert.equal((await a.get('/api/employees?q=hr@demohrms')).body.total, 1);
    assert.equal((await a.get('/api/employees?q=.*')).body.total, 0); // regex is escaped
  });
  test('filters and status tabs narrow the list and match the stats', async () => {
    const a = await as('hr@demohrms.com');
    const n = async (qs) => { const r = await a.get('/api/employees?limit=100' + qs); assert.equal(r.status, 200, qs + ' ' + JSON.stringify(r.body)); return r.body; };
    const all = await n('');
    const dept = all.items.find((e) => e.department).department;
    const deptId = (await Employee.findOne({ officialEmail: all.items.find((e) => e.department === dept).officialEmail }).lean()).departmentId;
    const byDept = await n(`&departmentId=${deptId}`);
    assert.ok(byDept.total >= 1 && byDept.total <= all.total && byDept.items.every((e) => e.department === dept));
    const stats = (await a.get('/api/employees/stats')).body;
    assert.equal((await n('&status=active')).total, stats.active);
    assert.equal((await n('&status=exited')).total, stats.exited);
    assert.equal((await n('&status=onleave')).total, stats.onLeave);
    assert.equal((await n('&status=all')).total, stats.total);
    assert.equal((await n('&status=exited')).items.every((e) => ['resigned', 'terminated', 'inactive'].includes(e.employmentStatus)), true);
    assert.equal((await a.get('/api/employees?status=bogus')).status, 400);
  });
});

describe('aadhaar / pan', () => {
  let id;
  before(async () => {
    const a = await as('hr@demohrms.com');
    const r = await a.post('/api/employees').send(NEW({ firstName: 'Secret', aadhaar: AADHAAR, pan: PAN }));
    assert.equal(r.status, 201);
    id = r.body.employeeId;
  });

  test('stored encrypted, never as plain text', async () => {
    const e = await Employee.findOne({ employeeId: id }).lean();
    assert.ok(!JSON.stringify(e).includes(AADHAAR) && !JSON.stringify(e).includes(PAN));
    assert.equal(decrypt(e.aadhaarEnc), AADHAAR);
    assert.equal(decrypt(e.panEnc), PAN);
  });
  test('masked by default for HR; reveal works and is audited without the value', async () => {
    const a = await as('hr@demohrms.com');
    const p = await a.get(`/api/employees/${id}`);
    assert.deepEqual(p.body.sensitive, { aadhaar: 'XXXX XXXX 0123', pan: 'XXXXX1234X' });
    assert.ok(!JSON.stringify(p.body).includes(AADHAAR));
    const rv = await a.post(`/api/employees/${id}/reveal`).send({ field: 'aadhaar' });
    assert.equal(rv.body.value, '2345 6789 0123');
    assert.equal((await a.post(`/api/employees/${id}/reveal`).send({ field: 'pan' })).body.value, PAN);
    const logs = await AuditLog.find({ action: 'Aadhaar/PAN Viewed' }).lean();
    assert.ok(logs.length >= 2);
    assert.ok(!JSON.stringify(await AuditLog.find().lean()).match(/234567890123|2345 6789 0123|ABCDE1234F/));
  });
  test('managers and other employees cannot see or reveal them', async () => {
    const e = await Employee.findOne({ employeeId: id });
    const mgr = await Employee.findOne({ employeeId: 'RLC0003' });
    e.reportingManagerId = mgr._id; await e.save(); // make them a direct report so the profile is visible
    const m = await as('manager@demohrms.com');
    const p = await m.get(`/api/employees/${id}`);
    assert.equal(p.status, 200);
    assert.equal('sensitive' in p.body, false);
    assert.equal((await m.post(`/api/employees/${id}/reveal`).send({ field: 'pan' })).status, 403);
    assert.ok(!JSON.stringify((await m.get('/api/employees?limit=100')).body).match(/XXXX|sensitive/));
    const emp = await as('employee@demohrms.com');
    assert.equal((await emp.post(`/api/employees/${id}/reveal`).send({ field: 'pan' })).status, 404);
  });
  test('the employee can reveal their own', async () => {
    const a = await as('employee@demohrms.com');
    const r = await a.post('/api/employees/RLC0004/reveal').send({ field: 'pan' });
    assert.equal(r.status, 200);
    assert.match(r.body.value, /^[A-Z]{5}\d{4}[A-Z]$/);
  });
  test('invalid values are rejected', async () => {
    const a = await as('hr@demohrms.com');
    const r = await a.post('/api/employees').send(NEW({ aadhaar: '123', pan: 'bad' }));
    assert.equal(r.status, 400);
    assert.ok(r.body.fields.aadhaar && r.body.fields.pan);
  });
  test('list and search results never carry them', async () => {
    const a = await as('hr@demohrms.com');
    const body = JSON.stringify((await a.get('/api/employees?q=secret')).body);
    assert.ok(!/sensitive|aadhaar|pan|XXXX/i.test(body));
  });
});

describe('previous employment', () => {
  test('add, edit, delete, newest first', async () => {
    const a = await as('hr@demohrms.com');
    const base = '/api/employees/RLC0004/previous-employment';
    assert.equal((await a.post(base).send({ designation: 'x' })).status, 400); // employer required
    const old = await a.post(base).send({ employer: 'Old Firm', dateOfJoining: '2010-01-01', dateOfLeaving: '2012-01-01', lastDrawnSalary: 300000 });
    const recent = await a.post(base).send({ employer: 'Recent Firm', dateOfJoining: '2013-01-01', dateOfLeaving: '2020-01-01' });
    assert.equal(old.status, 201);
    assert.equal(old.body.employeeCode, 'RLC0004');
    const list = await a.get(base);
    assert.deepEqual(list.body.map((r) => r.employer), ['Recent Firm', 'Old Firm']);
    const up = await a.put(`${base}/${old.body._id}`).send({ employer: 'Old Firm LLP', reasonForLeaving: 'Growth' });
    assert.equal(up.body.employer, 'Old Firm LLP');
    assert.equal((await a.delete(`${base}/${recent.body._id}`)).status, 200);
    assert.equal((await a.get(base)).body.length, 1);
    assert.equal((await a.delete(`${base}/${recent.body._id}`)).status, 404);
    assert.equal(await PreviousEmployment.countDocuments({ _id: recent.body._id }), 0);
  });
  test('only the employee and admins can access; manager cannot', async () => {
    const base = '/api/employees/RLC0004/previous-employment';
    assert.equal((await (await as('employee@demohrms.com')).get(base)).status, 200);
    assert.equal((await (await as('manager@demohrms.com')).get(base)).status, 403);
    assert.equal((await (await as('manager@demohrms.com')).post(base).send({ employer: 'X' })).status, 403);
    assert.equal((await (await as('employee@demohrms.com')).get('/api/employees/RLC0010/previous-employment')).status, 404);
  });
});

describe('admin mode / employee mode', () => {
  test('switching changes what the server allows, not the role', async () => {
    const a = await as('admin@demohrms.com');
    assert.equal((await a.get('/api/employees')).status, 200);
    const sw = await a.put('/api/auth/mode').send({ mode: 'employee' });
    assert.equal(sw.body.user.role, 'super_admin');
    assert.equal(sw.body.user.effectiveRole, 'employee');
    assert.equal((await a.get('/api/employees')).status, 403);
    assert.equal((await a.get('/api/users')).status, 403);
    assert.equal((await a.put('/api/org').send({ name: 'Hacked' })).status, 403);
    assert.equal((await a.get('/api/employees/RLC0005')).status, 404);
    assert.equal((await a.get('/api/employees/me')).body.employeeId, 'RLC0001');
    assert.equal((await a.get('/api/dashboard')).body.kind, 'employee');
    const back = await a.put('/api/auth/mode').send({ mode: 'admin' });
    assert.equal(back.body.user.effectiveRole, 'super_admin');
    assert.equal((await a.get('/api/employees')).status, 200);
    assert.ok(await AuditLog.findOne({ action: 'Switched to Employee Mode' }));
    assert.ok(await AuditLog.findOne({ action: 'Switched to Admin Mode' }));
  });
  test('mode is per session and only the Super Admin can switch', async () => {
    assert.equal((await (await as('hr@demohrms.com')).put('/api/auth/mode').send({ mode: 'employee' })).status, 403);
    const a = await as('admin@demohrms.com');
    await a.put('/api/auth/mode').send({ mode: 'employee' });
    const fresh = await as('admin@demohrms.com');
    assert.equal((await fresh.get('/api/auth/me')).body.user.mode, 'admin');
  });
});

describe('audit + dashboard', () => {
  test('key actions are logged', async () => {
    for (const action of ['Login', 'Employee Created', 'Employee Updated', 'Failed Login', 'Aadhaar/PAN Viewed']) assert.ok(await AuditLog.findOne({ action }), action);
    const a = await as('hr@demohrms.com');
    await a.post('/api/employees/RLC0021/status').send({ status: 'inactive' });
    assert.ok(await AuditLog.findOne({ action: 'Employee Status Changed' }));
    const r = await a.get('/api/audit?limit=5');
    assert.ok(r.body.items[0].action && r.body.items[0].at);
  });
  test('admin dashboard uses real counts', async () => {
    const d = (await (await as('hr@demohrms.com')).get('/api/dashboard')).body;
    assert.equal(d.total, await Employee.countDocuments({ organizationId: (await Employee.findOne()).organizationId }));
    assert.equal(d.recentEmployees.length, 5);
  });
});

describe('aadhaar / pan uniqueness', () => {
  const A2 = '345678901234', P2 = 'PQRST5678U';
  test('a second employee cannot reuse an Aadhaar or PAN', async () => {
    const a = await as('hr@demohrms.com');
    const first = await a.post('/api/employees').send(NEW({ aadhaar: A2, pan: P2 }));
    assert.equal(first.status, 201);
    const dup = await a.post('/api/employees').send(NEW({ aadhaar: '3456 7890 1234', pan: 'pqrst5678u' })); // formatting/case don't matter
    assert.equal(dup.status, 400);
    assert.ok(dup.body.fields.aadhaar && dup.body.fields.pan);
    assert.ok(!JSON.stringify(dup.body).includes(A2));
  });
  test('updating to a different employee number is rejected; re-saving your own is fine', async () => {
    const a = await as('hr@demohrms.com');
    const mine = (await a.post('/api/employees').send(NEW({ aadhaar: '456789012345' }))).body.employeeId;
    assert.equal((await a.put(`/api/employees/${mine}`).send({ aadhaar: A2 })).status, 400);
    assert.equal((await a.put(`/api/employees/${mine}`).send({ aadhaar: '456789012345', firstName: 'Same' })).status, 200);
  });
  test('non-admins get a generic message that does not confirm who holds a number', async () => {
    const a = await as('employee@demohrms.com');
    const r = await a.put('/api/employees/RLC0004').send({ pan: P2 });
    assert.equal(r.status, 400);
    assert.ok(!/another employee/.test(r.body.fields.pan));
  });
  test('database enforces it too (blind index is unique per org)', async () => {
    const a = await Employee.findOne({ firstName: 'Tanvi', aadhaarIdx: { $type: 'string' } });
    const b = await Employee.findOne({ aadhaarIdx: { $type: 'string' }, _id: { $ne: a._id }, organizationId: a.organizationId });
    b.aadhaarIdx = a.aadhaarIdx;
    await assert.rejects(b.save(), (e) => e.code === 11000);
  });
});

describe('rate limiting', () => {
  test('login is limited per IP and recovers after the window', async () => {
    limiters.login.enabled = true; limiters.login.reset();
    const max = limiters.login.limits.max;
    let last;
    for (let i = 0; i <= max; i++) last = await request(app).post('/api/auth/login').send({ email: 'ghost@demohrms.com', password: 'nope-nope1' });
    assert.equal(last.status, 429);
    assert.ok(last.headers['retry-after']);
    limiters.login.reset(); limiters.login.enabled = false;
  });
  test('forgot-password and reveal have their own limits', async () => {
    limiters.forgot.enabled = true; limiters.forgot.reset();
    let r;
    for (let i = 0; i <= limiters.forgot.limits.max; i++) r = await request(app).post('/api/auth/forgot').send({ email: 'ghost@demohrms.com' });
    assert.equal(r.status, 429);
    limiters.forgot.reset(); limiters.forgot.enabled = false;

    limiters.reveal.enabled = true; limiters.reveal.reset();
    const a = await as('employee@demohrms.com');
    for (let i = 0; i < limiters.reveal.limits.max; i++) await a.post('/api/employees/RLC0004/reveal').send({ field: 'pan' });
    assert.equal((await a.post('/api/employees/RLC0004/reveal').send({ field: 'pan' })).status, 429);
    limiters.reveal.reset(); limiters.reveal.enabled = false;
  });
  test('window resets (unit)', async () => {
    const l = rateLimit({ name: 't', windowMs: 50, max: 2 }); l.enabled = true;
    const run = () => new Promise((res) => l({ ip: 'x', headers: {} }, { set() {} }, (e) => res(e)));
    assert.equal(await run(), undefined); assert.equal(await run(), undefined);
    assert.equal((await run()).status, 429);
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(await run(), undefined);
  });
});
