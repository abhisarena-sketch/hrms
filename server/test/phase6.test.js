// Phase 6: leave management - types, policies, balances and ledger, accrual, carry forward, applying, validation, approval, cancellation,
// calendar, adjustments, attendance integration, permissions and notifications. Runs against the throwaway hrms_test database.
// Dates are fixed (2025 for history, 2026-12 for holidays, 2030 for future leave) so results do not depend on the day the suite runs.
process.env.NODE_ENV = 'test';
require('dotenv').config({ quiet: true });
const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const request = require('supertest');
const seed = require('../seed');
const app = require('../app');
const A = require('../attendance');
const L = require('../leave');
const { Employee, User, Master, LeaveType, LeaveRequest, LeaveBalance, LeaveTransaction, LeaveRecord, LeavePolicy, AuditLog, Notification, ApprovalWorkflow, AttendanceLock } = require('../models');

const PW = process.env.SEED_PASSWORD || 'Demo@12345';
const as = async (email) => { const a = request.agent(app); assert.equal((await a.post('/api/auth/login').send({ email, password: PW })).status, 200); return a; };
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.body)); return r.body; };
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

let admin, hr, manager, employee, org;
let ana, sandeep, priya, arjun, T; // employees; leave types by code
const id = (e) => String(e._id);
const adjust = (e, code, amount, date, agent = hr) => agent.post('/api/leave/adjustments').send({ employeeId: id(e), leaveTypeId: String(T[code]._id), amount, date, reason: 'test grant' });
const give = async (e, code, amount, date) => ok(await adjust(e, code, amount, date), 201);
const apply = (agent, code, from, to, extra = {}) => agent.post('/api/leave/requests').send({ leaveTypeId: String(T[code]._id), from, to, reason: 'Family function', ...extra });
const balance = async (e, code, year) => (await hr.get(`/api/leave/balances?employeeId=${id(e)}&year=${year}`)).body.items.find((x) => x.leaveType.code === code);
const approve = (agent, rid, comment) => agent.post(`/api/leave/requests/${rid}/approve`).send({ comment });
const day = async (e, ymd, today = '2031-01-01') => (await A.daysFor({ ...(await A.loadCtx(org)), today }, [e], ymd, ymd))[0];
const notes = (email, title) => User.findOne({ email }).then((u) => Notification.find({ userId: u._id, ...(title && { title }) }).lean());
const setPolicy = (name, body) => hr.post('/api/leave/policies').send({ name, ...body });
// Gives the Permanent Employees policy these extra leave types (the policy is edited as a whole, so its other rules are repeated)
const permit = async (...extra) => hr.put(`/api/leave/policies/${(await LeavePolicy.findOne({ name: 'Permanent Employees' }))._id}`).send({ name: 'Permanent Employees', active: true,
  employeeTypeIds: [String((await Master.findOne({ kind: 'employeeType', name: 'Permanent' }))._id)], rules: ['CL', 'SL', 'EL', 'PL', 'LOP', ...extra].map((c) => ({ leaveTypeId: String(T[c]._id) })) }).then((r) => ok(r));
const R = (code, extra = {}) => ({ leaveTypeId: String(T[code]._id), ...extra });

before(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: 'hrms_test' });
  await seed({ reset: true });
  [admin, hr, manager, employee] = [await as('admin@demohrms.com'), await as('hr@demohrms.com'), await as('manager@demohrms.com'), await as('employee@demohrms.com')];
  [ana, sandeep, priya, arjun] = await Promise.all(['RLC0004', 'RLC0011', 'RLC0002', 'RLC0003'].map((c) => Employee.findOne({ employeeId: c })));
  org = ana.organizationId;
  T = Object.fromEntries((await LeaveType.find({ organizationId: org })).map((t) => [t.code, t]));
});
after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

describe('leave types and policies', () => {
  test('leave types carry min/max days, attachment and half-day rules', async () => {
    const base = { name: 'Study Leave', code: 'STUDY', paid: true, annualEntitlement: 5, accrualFrequency: 'yearly' };
    assert.equal((await hr.post('/api/leave-types').send({ ...base, minDays: 0.3 })).body.fields.minDays.length > 0, true);
    assert.equal((await hr.post('/api/leave-types').send({ ...base, minDays: 2, maxDays: 1 })).body.fields.maxDays.length > 0, true);
    const r = ok(await hr.post('/api/leave-types').send({ ...base, code: 'STUDY', minDays: 1, maxDays: 3, requiresAttachment: true, attachmentAfterDays: 1, allowHalfDay: false }), 201);
    assert.deepEqual([r.minDays, r.maxDays, r.requiresAttachment, r.attachmentAfterDays, r.allowHalfDay], [1, 3, true, 1, false]);
    assert.equal(T.CL.minDays, 0.5); // existing types get sensible defaults
    T.STUDY = await LeaveType.findOne({ code: 'STUDY' });
  });

  test('each employee gets the leave types of the policies that match them', async () => {
    const codes = async (e) => (await hr.get(`/api/leave/types?employeeId=${id(e)}`)).body.map((t) => t.code).sort();
    assert.deepEqual(await codes(ana), ['CL', 'EL', 'LOP', 'ML', 'PL', 'SL']); // permanent + female
    assert.deepEqual(await codes(sandeep), ['CL', 'LOP', 'PTL', 'SL']); // contract + male
    const contract = (await hr.get(`/api/leave/types?employeeId=${id(sandeep)}`)).body.find((t) => t.code === 'CL');
    assert.equal(contract.available, 0);
    const bal = (await hr.get(`/api/leave/balances?employeeId=${id(sandeep)}`)).body.items.find((x) => x.leaveType.code === 'CL');
    assert.equal(bal.entitlement, 6); // the Contract policy overrides the 12 days of the leave type
  });

  test('HR manages policies; validation, uniqueness and audit', async () => {
    const dept = await Master.findOne({ kind: 'department', name: 'Legal' }), type = await Master.findOne({ kind: 'employeeType', name: 'Intern' });
    const good = { employeeTypeIds: [String(type._id)], departmentIds: [String(dept._id)], gender: 'any', rules: [{ leaveTypeId: String(T.CL._id), entitlement: 4, minServiceMonths: 1 }] };
    assert.equal((await setPolicy('', good)).body.fields.name.length > 0, true);
    assert.equal((await setPolicy('x', { ...good, rules: [] })).body.fields.rules.length > 0, true);
    assert.equal((await setPolicy('x', { ...good, rules: [good.rules[0], good.rules[0]] })).status, 400);
    assert.equal((await setPolicy('x', { ...good, gender: 'robot' })).status, 400);
    assert.equal((await setPolicy('x', { ...good, departmentIds: [String(type._id)] })).status, 400); // wrong kind of master
    assert.equal((await setPolicy('x', { ...good, rules: [{ leaveTypeId: String(T.CL._id), entitlement: 999 }] })).status, 400);
    const p = ok(await setPolicy('Legal Interns', good), 201);
    assert.equal(p.applies.departments[0], 'Legal'); assert.equal(p.rules[0].leaveType.code, 'CL');
    assert.equal((await setPolicy('Legal Interns', good)).body.fields.name, 'Already exists');
    ok(await hr.put(`/api/leave/policies/${p.id}`).send({ ...good, name: 'Legal Interns', rules: [{ ...good.rules[0], entitlement: 5 }] }));
    ok(await hr.put(`/api/leave/policies/${p.id}`).send({ ...good, name: 'Legal Interns', active: false, rules: [{ ...good.rules[0], entitlement: 5 }] }));
    for (const a of ['Leave Policy Created', 'Leave Policy Updated', 'Leave Policy Deactivated']) assert.ok(await AuditLog.findOne({ action: a }), a);
    assert.equal((await hr.get('/api/leave/policies')).body.length, 5);
  });

  test('the most specific matching policy wins for a leave type', async () => {
    const dept = await Master.findOne({ kind: 'department', name: 'Administration' }), loc = await Master.findOne({ kind: 'location', name: 'Kolkata (HQ)' });
    const p = ok(await setPolicy('Admin Kolkata', { departmentIds: [String(dept._id)], locationIds: [String(loc._id)], rules: [{ leaveTypeId: String(T.CL._id), entitlement: 20, allowNegative: true, countHolidays: true }] }), 201);
    const rule = (await L.loadRules(org, ana)).get(String(T.CL._id));
    assert.equal(rule.entitlement, 20); assert.equal(rule.allowNegative, true); assert.equal(rule.policy, 'Admin Kolkata');
    assert.equal((await L.loadRules(org, ana)).get(String(T.SL._id)).policy, 'Permanent Employees'); // other types still come from the broader policy
    await hr.put(`/api/leave/policies/${p.id}`).send({ name: 'Admin Kolkata', active: false, departmentIds: [String(dept._id)], locationIds: [String(loc._id)], rules: [{ leaveTypeId: String(T.CL._id), entitlement: 20, allowNegative: true, countHolidays: true }] });
    assert.equal((await L.loadRules(org, ana)).get(String(T.CL._id)).policy, 'Permanent Employees');
    T.specialPolicyId = p.id;
  });
});

describe('accrual', () => {
  test('monthly, yearly accrual; a repeat run adds nothing', async () => {
    const run = (b) => hr.post('/api/leave/accrual/run').send({ employeeId: id(ana), ...b });
    const r1 = ok(await run({ asOf: '2025-03-31' }));
    assert.ok(r1.credited > 0);
    let cl = await balance(ana, 'CL', 2025), sl = await balance(ana, 'SL', 2025);
    assert.equal(cl.accrued, 3); assert.equal(cl.available, 3); // 12/yr monthly: Jan, Feb, Mar
    assert.equal(sl.accrued, 12); // yearly: credited at the start of the year
    const r2 = ok(await run({ asOf: '2025-03-31' }));
    assert.equal(r2.credited, 0); assert.ok(r2.skipped > 0);
    ok(await run({ asOf: '2025-12-31' }));
    ok(await run({ asOf: '2025-12-31' }));
    cl = await balance(ana, 'CL', 2025);
    assert.equal(cl.accrued, 12);
    assert.equal(await LeaveTransaction.countDocuments({ employee: ana._id, leaveType: T.CL._id, year: 2025, type: 'accrual' }), 12);
    assert.ok(await AuditLog.findOne({ action: 'Leave Accrual' }));
  });

  test('quarterly and half-yearly accrual follow the period starts; the last period settles the total', async () => {
    const Q = ok(await hr.post('/api/leave-types').send({ name: 'Quarterly Test', code: 'QTR', paid: true, annualEntitlement: 10, accrualFrequency: 'quarterly' }), 201);
    const H = ok(await hr.post('/api/leave-types').send({ name: 'Half Test', code: 'HYR', paid: true, annualEntitlement: 7, accrualFrequency: 'half_yearly' }), 201);
    T.QTR = await LeaveType.findById(Q.id); T.HYR = await LeaveType.findById(H.id);
    const ctype = await Master.findOne({ kind: 'employeeType', name: 'Contract' });
    ok(await setPolicy('Contract Extras', { employeeTypeIds: [String(ctype._id)], rules: [{ leaveTypeId: Q.id }, { leaveTypeId: H.id }] }), 201);
    ok(await hr.post('/api/leave/accrual/run').send({ employeeId: id(sandeep), asOf: '2025-09-30' }));
    assert.equal((await balance(sandeep, 'QTR', 2025)).accrued, 7.5); // 2.5 x 3 quarters started (Jan, Apr, Jul)
    assert.equal((await balance(sandeep, 'HYR', 2025)).accrued, 7); // 3.5 + 3.5: both halves have started
    ok(await hr.post('/api/leave/accrual/run').send({ employeeId: id(sandeep), asOf: '2025-12-31' }));
    assert.equal((await balance(sandeep, 'QTR', 2025)).accrued, 10);
  });

  test('a mid-year joiner is not credited for periods before joining; accrual cannot run for the future', async () => {
    const neha = await Employee.findOne({ employeeId: 'RLC0014' }); // joined 2026-03-02
    ok(await hr.post('/api/leave/accrual/run').send({ employeeId: id(neha), asOf: '2026-06-30' }));
    assert.equal((await balance(neha, 'CL', 2026)).accrued, 4); // March, April, May, June
    assert.equal((await hr.post('/api/leave/accrual/run').send({ asOf: '2999-01-01' })).status, 400);
    assert.equal((await hr.post('/api/leave/accrual/run').send({ asOf: 'nope' })).status, 400);
  });

  test('scheduled accrual is the same idempotent run', async () => {
    const before_ = await LeaveTransaction.countDocuments({ type: 'accrual', year: 2025 });
    const out = await L.runAccrual(org, { asOf: '2025-12-31', employeeId: ana._id, quietIfEmpty: true });
    assert.equal(out.credited, 0);
    assert.equal(await LeaveTransaction.countDocuments({ type: 'accrual', year: 2025 }), before_);
  });
});

describe('balances, adjustments and the ledger', () => {
  test('available = opening + accrued + adjusted + carried forward - used - pending', async () => {
    const o = ok(await hr.post('/api/leave/opening-balances').send({ employeeId: id(ana), leaveTypeId: String(T.PL._id), year: 2027, days: 4 }), 201);
    assert.ok(o.id);
    assert.equal((await hr.post('/api/leave/opening-balances').send({ employeeId: id(ana), leaveTypeId: String(T.PL._id), year: 2027, days: 9 })).status, 409); // once only
    await give(ana, 'PL', 3, '2027-01-02');
    await give(ana, 'PL', -1, '2027-01-03');
    const b = await balance(ana, 'PL', 2027);
    assert.deepEqual([b.opening, b.adjusted, b.available], [4, 2, 6]);
    assert.equal(b.available, b.opening + b.accrued + b.adjusted + b.carriedForward - b.used - b.pending);
  });

  test('adjustments: validation, reason, permissions, ledger entry and audit', async () => {
    await give(ana, 'CL', 1, '2027-01-01');
    const bad = (extra) => hr.post('/api/leave/adjustments').send({ employeeId: id(ana), leaveTypeId: String(T.CL._id), amount: 1, date: '2027-01-01', reason: 'x', ...extra });
    assert.equal((await bad({ amount: 0 })).status, 400);
    assert.equal((await bad({ amount: 'abc' })).status, 400);
    assert.equal((await bad({ reason: '' })).body.fields.reason.length > 0, true);
    assert.equal((await bad({ date: '2027-13-40' })).status, 400);
    assert.equal((await bad({ leaveTypeId: String(T.LOP._id) })).body.fields.leaveTypeId.includes('unpaid'), true);
    assert.equal((await bad({ employeeId: 'zzz' })).status, 400);
    assert.equal((await adjust(ana, 'CL', 1, '2027-01-01', employee)).status, 403);
    assert.equal((await adjust(ana, 'CL', 1, '2027-01-01', manager)).status, 403);
    const before = (await balance(ana, 'CL', 2027)).available;
    const r = ok(await adjust(ana, 'CL', -1, '2027-01-05'), 201);
    assert.equal(r.balance, before - 1);
    const t = await LeaveTransaction.findById(r.id);
    assert.deepEqual([t.type, t.amount, t.balanceAfter, t.createdByName, t.reason], ['adjustment', -1, before - 1, 'Priya Menon', 'test grant']);
    assert.ok(await AuditLog.findOne({ action: 'Leave Balance Adjusted', employeeCode: 'RLC0004' }));
  });

  test('a balance cannot go negative unless the policy allows it', async () => {
    const r = await adjust(ana, 'SL', -50, '2027-02-01');
    assert.equal(r.status, 400); assert.match(r.body.error, /Insufficient/);
    assert.equal((await balance(ana, 'SL', 2027)).available, 0);
    assert.equal(await LeaveTransaction.countDocuments({ employee: ana._id, year: 2027, leaveType: T.SL._id }), 0); // the refused entry left no trace
  });

  test('balance and transaction views respect who is asking', async () => {
    const mine = ok(await employee.get('/api/leave/balances?year=2025')).items;
    assert.ok(mine.find((x) => x.leaveType.code === 'CL'));
    assert.equal(mine.find((x) => x.leaveType.code === 'LOP'), undefined); // unpaid leave has no balance
    assert.equal((await employee.get(`/api/leave/balances?employeeId=${id(priya)}`)).status, 404);
    ok(await manager.get(`/api/leave/balances?employeeId=${id(ana)}`)); // team
    assert.equal((await manager.get(`/api/leave/balances?employeeId=${id(priya)}`)).status, 404);
    ok(await hr.get(`/api/leave/balances?employeeId=${id(sandeep)}`));
    const tx = ok(await employee.get(`/api/leave/transactions?year=2025&leaveTypeId=${T.CL._id}`));
    assert.equal(tx.total, 12);
    assert.deepEqual(Object.keys(tx.items[0]).sort(), ['amount', 'balance', 'createdAt', 'createdBy', 'date', 'id', 'leaveType', 'reason', 'type', 'typeLabel']);
    assert.equal(tx.items[0].typeLabel, 'Accrual');
  });

  test('encashment only where the leave type allows it, and only from the available balance', async () => {
    await give(ana, 'EL', 10, '2027-01-01');
    assert.equal((await hr.post('/api/leave/encashments').send({ employeeId: id(ana), leaveTypeId: String(T.CL._id), days: 1, date: '2027-03-01' })).status, 400); // CL: not encashable
    assert.equal((await hr.post('/api/leave/encashments').send({ employeeId: id(ana), leaveTypeId: String(T.EL._id), days: 99, date: '2027-03-01' })).status, 400);
    const r = ok(await hr.post('/api/leave/encashments').send({ employeeId: id(ana), leaveTypeId: String(T.EL._id), days: 4, date: '2027-03-01' }), 201);
    assert.equal(r.balance, 6);
    const b = await balance(ana, 'EL', 2027);
    assert.deepEqual([b.encashed, b.available], [4, 6]);
    assert.equal((await employee.post('/api/leave/encashments').send({ employeeId: id(ana), leaveTypeId: String(T.EL._id), days: 1 })).status, 403);
    assert.ok(await AuditLog.findOne({ action: 'Leave Encashment' }));
  });
});

describe('days, holidays, weekly offs and half days', () => {
  const preview = (agent, code, from, to, extra = '') => agent.get(`/api/leave/preview?leaveTypeId=${T[code]._id}&from=${from}&to=${to}${extra}`);
  before(async () => { await give(ana, 'CL', 10, '2026-01-01'); await give(ana, 'CL', 30, '2030-01-01'); });

  test('holidays and weekly offs inside the period are shown and not counted', async () => {
    const p = ok(await preview(employee, 'CL', '2026-12-24', '2026-12-28')); // Thu, Fri (Christmas), Sat, Sun, Mon
    assert.equal(p.days, 2);
    assert.deepEqual(p.holidays, [{ date: '2026-12-25', name: 'Christmas' }]);
    assert.deepEqual(p.weeklyOffs, ['2026-12-26', '2026-12-27']);
    assert.equal(p.available, 10);
    assert.deepEqual(p.dates, ['2026-12-24', '2026-12-28']);
  });

  test("the employee's own holiday calendar and weekly-off override are used", async () => {
    // Poila Boishakh (15 Apr 2026, Wed) is only in the Kolkata calendar: Ananya is in Kolkata, Rohit (New Delhi) is not
    const rohit = await Employee.findOne({ employeeId: 'RLC0007' });
    assert.equal(ok(await preview(employee, 'CL', '2026-04-15', '2026-04-15')).error, 'The selected dates are all holidays or weekly offs, so there is no leave to take');
    const r = ok(await hr.get(`/api/leave/preview?employeeId=${id(rohit)}&leaveTypeId=${T.CL._id}&from=2026-04-15&to=2026-04-15`));
    assert.equal(r.days, 1); assert.equal(r.holidays.length, 0);
    // weekly off override: Ananya works Sat/Sun, is off Wed/Thu
    await Employee.updateOne({ _id: ana._id }, { weeklyOffOverride: [3, 4] });
    const w = ok(await preview(employee, 'CL', '2030-01-07', '2030-01-13')); // Mon..Sun
    assert.equal(w.days, 5); assert.deepEqual(w.weeklyOffs, ['2030-01-09', '2030-01-10']);
    await Employee.updateOne({ _id: ana._id }, { $unset: { weeklyOffOverride: 1 } });
  });

  test('a policy can count holidays and weekly offs', async () => {
    await hr.put(`/api/leave/policies/${T.specialPolicyId}`).send({ name: 'Admin Kolkata', active: true, departmentIds: [String((await Master.findOne({ kind: 'department', name: 'Administration' }))._id)], locationIds: [String((await Master.findOne({ kind: 'location', name: 'Kolkata (HQ)' }))._id)],
      rules: [{ leaveTypeId: String(T.CL._id), entitlement: 20, allowNegative: true, countHolidays: true, countWeeklyOffs: false }] });
    const p = ok(await preview(employee, 'CL', '2026-12-24', '2026-12-28'));
    assert.equal(p.days, 3); // Thu, Fri (holiday counted), Mon - weekly offs still skipped
    await hr.put(`/api/leave/policies/${T.specialPolicyId}`).send({ name: 'Admin Kolkata', active: true, departmentIds: [String((await Master.findOne({ kind: 'department', name: 'Administration' }))._id)], locationIds: [String((await Master.findOne({ kind: 'location', name: 'Kolkata (HQ)' }))._id)],
      rules: [{ leaveTypeId: String(T.CL._id), entitlement: 20, allowNegative: true, countHolidays: true, countWeeklyOffs: true }] });
    assert.equal(ok(await preview(employee, 'CL', '2026-12-24', '2026-12-28')).days, 5);
    await hr.put(`/api/leave/policies/${T.specialPolicyId}`).send({ name: 'Admin Kolkata', active: false, rules: [{ leaveTypeId: String(T.CL._id) }] });
    assert.equal(ok(await preview(employee, 'CL', '2026-12-24', '2026-12-28')).days, 2);
  });

  test('half days: 0.5 day, one date only, only where allowed, morning and afternoon can coexist', async () => {
    assert.equal(ok(await preview(employee, 'CL', '2030-01-07', '2030-01-07', '&halfDay=true')).days, 0.5);
    assert.match(ok(await preview(employee, 'CL', '2030-01-07', '2030-01-08', '&halfDay=true')).error, /single date/);
    await permit('STUDY');
    assert.match(ok(await preview(employee, 'STUDY', '2030-01-07', '2030-01-07', '&halfDay=true')).error, /cannot be taken as a half day/);
    const am = ok(await apply(employee, 'CL', '2030-01-07', '2030-01-07', { halfDay: true, halfDaySession: 'first' }), 201);
    assert.equal(am.days, 0.5); assert.equal(am.halfDay, true);
    ok(await apply(employee, 'CL', '2030-01-07', '2030-01-07', { halfDay: true, halfDaySession: 'second' }), 201);
    const clash = await apply(employee, 'CL', '2030-01-07', '2030-01-07', { halfDay: true, halfDaySession: 'second' });
    assert.equal(clash.status, 400); assert.match(clash.body.error, /overlaps/);
    assert.match((await apply(employee, 'CL', '2030-01-07', '2030-01-07')).body.error, /overlaps/); // a full day over a half day
    const b = await balance(ana, 'CL', 2030);
    assert.equal(b.pending, 1); assert.equal(b.available, 29);
    for (const rq of await LeaveRequest.find({ employee: ana._id, fromDate: new Date('2030-01-07') })) ok(await employee.post(`/api/leave/requests/${rq._id}/cancel`).send({}));
    assert.equal((await balance(ana, 'CL', 2030)).available, 30);
  });
});

describe('applying and validation', () => {
  test('clear errors for bad dates, types, limits and attachments', async () => {
    const e = async (r, re, field) => { assert.equal(r.status, 400, JSON.stringify(r.body)); assert.match(r.body.error, re); if (field) assert.ok(r.body.fields[field]); };
    await e(await apply(employee, 'CL', '2030-01-10', '2030-01-09'), /cannot be before/, 'to');
    await e(await apply(employee, 'CL', 'x', '2030-01-09'), /valid from date/, 'from');
    await e(await apply(employee, 'CL', '2030-01-10', '2030-01-10', { leaveTypeId: 'bad' }), /Choose a leave type/);
    await e(await apply(employee, 'PTL', '2030-01-10', '2030-01-10'), /not available/); // male-only leave for a woman
    await e(await apply(employee, 'CL', '2015-01-05', '2015-01-05'), /before the joining date/, 'from');
    await e(await apply(employee, 'CL', '2030-12-30', '2031-01-02'), /two leave years/, 'to');
    await e(await apply(employee, 'CL', '2030-01-12', '2030-01-13'), /holidays or weekly offs/, 'from'); // a weekend
    await e(await apply(employee, 'CL', '2030-01-10', '2030-01-10', { reason: '  ' }), /reason is required/, 'reason');
    await e(await apply(employee, 'CL', '2030-01-10', '2030-01-10', { attachment: { name: 'x.png', data: Buffer.from('not an image').toString('base64') } }), /Only PDF/, 'attachment');
    await e(await apply(employee, 'SL', '2030-01-14', '2030-01-14'), /Insufficient Sick Leave balance: 0 day\(s\) available for 2030, 1 requested/, 'days');
    assert.equal((await LeaveRequest.countDocuments({ employee: ana._id, fromDate: { $in: ['2030-01-10', '2030-01-14'].map((d) => new Date(d)) } })), 0); // nothing was created
  });

  test('minimum and maximum days, and a required attachment', async () => {
    await give(ana, 'STUDY', 10, '2030-01-01');
    await hr.put(`/api/leave-types/${T.STUDY._id}`).send({ name: 'Study Leave', code: 'STUDY', paid: true, annualEntitlement: 5, accrualFrequency: 'yearly', minDays: 2, maxDays: 3, requiresAttachment: true, attachmentAfterDays: 2, allowHalfDay: true });
    const e = async (r, re) => { assert.equal(r.status, 400, JSON.stringify(r.body)); assert.match(r.body.error, re); };
    await e(await apply(employee, 'STUDY', '2030-01-15', '2030-01-15'), /at least 2 day/);
    await e(await apply(employee, 'STUDY', '2030-01-15', '2030-01-18'), /cannot exceed 3 day/); // Tue..Fri = 4
    await e(await apply(employee, 'STUDY', '2030-01-15', '2030-01-17'), /attachment is required.*longer than 2/); // 3 days > 2
    const r = ok(await apply(employee, 'STUDY', '2030-01-15', '2030-01-16'), 201); // 2 days: no attachment needed
    ok(await employee.post(`/api/leave/requests/${r.id}/cancel`).send({}));
    const withFile = ok(await apply(employee, 'STUDY', '2030-01-15', '2030-01-17', { attachment: { name: 'note.png', data: PNG } }), 201);
    assert.equal(withFile.attachment.mime, 'image/png');
    assert.equal((await employee.get(`/api/leave/requests/${withFile.id}/attachment`)).status, 200);
    assert.equal((await manager.get(`/api/leave/requests/${withFile.id}/attachment`)).status, 200); // the approver can open it
    assert.equal((await (await as('hr@demohrms.com')).get(`/api/leave/requests/${withFile.id}/attachment`)).status, 200);
    ok(await employee.post(`/api/leave/requests/${withFile.id}/cancel`).send({}));
  });

  test('only active employees can apply', async () => {
    const rohit = await Employee.findOne({ employeeId: 'RLC0007' });
    await give(rohit, 'CL', 3, '2030-01-01');
    await Employee.updateOne({ _id: rohit._id }, { employmentStatus: 'resigned' });
    const r = await hr.post('/api/leave/requests').send({ employeeId: id(rohit), leaveTypeId: String(T.CL._id), from: '2030-01-14', to: '2030-01-14', reason: 'x' });
    assert.equal(r.status, 400); assert.match(r.body.error, /not active/);
    await Employee.updateOne({ _id: rohit._id }, { employmentStatus: 'active' });
    ok(await hr.post('/api/leave/requests').send({ employeeId: id(rohit), leaveTypeId: String(T.CL._id), from: '2030-01-14', to: '2030-01-14', reason: 'HR applied on behalf' }), 201);
    // only HR/Admin can apply on someone's behalf: a manager's employeeId is ignored, so this is the manager's own (empty) balance
    assert.match((await manager.post('/api/leave/requests').send({ employeeId: id(rohit), leaveTypeId: String(T.CL._id), from: '2030-01-15', to: '2030-01-15', reason: 'x' })).body.error, /Insufficient/);
  });

  test('eligibility: service months and probation', async () => {
    const kavita = await Employee.findOne({ employeeId: 'RLC0016' }); // probation, joined 2026-01-12, Female, Legal, Permanent
    const rules = await L.loadRules(org, kavita);
    assert.equal(L.ineligible(kavita, rules.get(String(T.ML._id)), '2026-04-01'), 'Maternity Leave needs 6 month(s) of service'); // 2.5 months
    assert.equal(L.ineligible(kavita, rules.get(String(T.ML._id)), '2026-08-01'), undefined);
    const nr = { ...rules.get(String(T.CL._id)), allowedInProbation: false };
    assert.match(L.ineligible(kavita, nr, '2026-08-01'), /not available during probation/);
  });

  test('overlapping approved, pending and recorded leave are refused', async () => {
    const first = ok(await apply(employee, 'CL', '2030-02-04', '2030-02-06'), 201); // Mon-Wed, pending
    assert.match((await apply(employee, 'CL', '2030-02-06', '2030-02-08')).body.error, /pending request \(LV-\d+\) that overlaps/);
    ok(await approve(manager, first.id)); ok(await approve(hr, first.id));
    assert.match((await apply(employee, 'SL', '2030-02-05', '2030-02-05')).body.error, /approved leave \(LV-\d+\) that overlaps/);
    await LeaveRecord.create({ organizationId: org, employee: ana._id, date: new Date('2030-03-05'), leaveTypeId: T.CL._id });
    assert.match((await apply(employee, 'CL', '2030-03-04', '2030-03-06')).body.error, /already been recorded/);
    ok(await apply(employee, 'CL', '2030-02-07', '2030-02-07'), 201); // the next day is free
  });

  test('a submitted request holds the balance, is recorded, audited and notified', async () => {
    const before = await balance(ana, 'CL', 2030);
    const r = ok(await apply(employee, 'CL', '2030-04-01', '2030-04-03'), 201);
    assert.equal(r.status, 'pending'); assert.equal(r.days, 3); assert.match(r.requestNo, /^LV-\d{6}$/);
    assert.equal(r.currentApprover, 'Arjun Banerjee');
    const after = await balance(ana, 'CL', 2030);
    assert.equal(after.pending, before.pending + 3); assert.equal(after.available, before.available - 3);
    const t = await LeaveTransaction.findOne({ request: r.id, type: 'leave_pending' });
    assert.equal(t.amount, -3); assert.equal(t.balanceAfter, after.available);
    assert.ok(await AuditLog.findOne({ action: 'Leave Applied', detail: new RegExp(r.requestNo) }));
    assert.equal((await notes('employee@demohrms.com', 'Leave submitted')).length > 0, true);
    assert.equal((await notes('manager@demohrms.com', 'Leave approval pending')).length > 0, true);
    ok(await employee.post(`/api/leave/requests/${r.id}/cancel`).send({}));
  });

  test('draft requests hold nothing until submitted', async () => {
    const before = await balance(ana, 'CL', 2030);
    const d = ok(await apply(employee, 'CL', '2030-05-06', '2030-05-07', { draft: true, reason: '' }), 201);
    assert.equal(d.status, 'draft');
    assert.deepEqual((await balance(ana, 'CL', 2030)).pending, before.pending);
    assert.equal((await employee.get('/api/leave/requests?status=draft')).body.items.length, 1);
    assert.equal((await manager.get('/api/leave/approvals')).body.items.some((i) => i.id === d.id), false); // approvers never see drafts
    assert.match((await employee.post(`/api/leave/requests/${d.id}/submit`).send({})).body.error, /reason is required/);
    ok(await employee.put(`/api/leave/requests/${d.id}`).send({ ...R('CL', { from: '2030-05-06', to: '2030-05-08' }), reason: 'Trip' }));
    const s = ok(await employee.post(`/api/leave/requests/${d.id}/submit`).send({}));
    assert.equal(s.status, 'pending'); assert.equal(s.days, 3);
    assert.equal((await balance(ana, 'CL', 2030)).pending, before.pending + 3);
    assert.equal((await employee.post(`/api/leave/requests/${d.id}/submit`).send({})).status, 409);
    assert.equal((await employee.put(`/api/leave/requests/${d.id}`).send(R('CL', { from: '2030-05-06', to: '2030-05-08' }))).status, 409); // only drafts can be edited
    ok(await employee.post(`/api/leave/requests/${d.id}/cancel`).send({}));
  });

  test('unpaid leave needs no balance and never touches one; no-approval types approve at once', async () => {
    const r = ok(await apply(employee, 'LOP', '2030-06-03', '2030-06-04'), 201);
    assert.equal(r.status, 'pending');
    ok(await approve(hr, r.id));
    assert.equal(await LeaveBalance.countDocuments({ employee: ana._id, leaveType: T.LOP._id }), 0);
    const auto = ok(await hr.post('/api/leave-types').send({ name: 'Auto Leave', code: 'AUTO', paid: true, annualEntitlement: 3, accrualFrequency: 'yearly', requiresApproval: false }), 201);
    T.AUTO = await LeaveType.findById(auto.id);
    await permit('STUDY', 'AUTO');
    await give(ana, 'AUTO', 3, '2030-01-01');
    const a = ok(await apply(employee, 'AUTO', '2030-06-10', '2030-06-10'), 201);
    assert.equal(a.status, 'approved');
    const b = await balance(ana, 'AUTO', 2030);
    assert.deepEqual([b.used, b.pending, b.available], [1, 0, 2]);
  });

  test('a policy that allows negative balances lets leave go below zero', async () => {
    await hr.put(`/api/leave/policies/${T.specialPolicyId}`).send({ name: 'Admin Kolkata', active: true, departmentIds: [String((await Master.findOne({ kind: 'department', name: 'Administration' }))._id)], locationIds: [String((await Master.findOne({ kind: 'location', name: 'Kolkata (HQ)' }))._id)],
      rules: [{ leaveTypeId: String(T.SL._id), allowNegative: true }] });
    const r = ok(await apply(employee, 'SL', '2030-07-01', '2030-07-02'), 201);
    assert.equal((await balance(ana, 'SL', 2030)).available, -2);
    ok(await employee.post(`/api/leave/requests/${r.id}/cancel`).send({}));
    assert.equal((await balance(ana, 'SL', 2030)).available, 0);
    await hr.put(`/api/leave/policies/${T.specialPolicyId}`).send({ name: 'Admin Kolkata', active: false, rules: [{ leaveTypeId: String(T.SL._id) }] });
  });

  test('double submission cannot overlap itself or overspend', async () => {
    await give(ana, 'PL', 2, '2030-01-01');
    const [x, y] = await Promise.all([apply(employee, 'PL', '2030-08-05', '2030-08-06'), apply(employee, 'PL', '2030-08-05', '2030-08-06')]);
    assert.deepEqual([x.status, y.status].sort(), [201, 400]);
    const [p, q] = await Promise.all([apply(employee, 'PL', '2030-08-12', '2030-08-12'), apply(employee, 'PL', '2030-08-13', '2030-08-13')]);
    assert.deepEqual([p.status, q.status].sort(), [400, 400]); // the 2 PL days are already held
    assert.equal((await balance(ana, 'PL', 2030)).pending, 2);
  });
});

describe('approval, rejection and cancellation', () => {
  let req1;
  test('approvers see the request with its current approver; employees have no approvals page', async () => {
    req1 = ok(await apply(employee, 'CL', '2030-09-02', '2030-09-04'), 201); // Mon-Wed
    assert.equal((await employee.get('/api/leave/approvals')).status, 403);
    const list = ok(await manager.get('/api/leave/approvals?status=pending')).items;
    const row = list.find((i) => i.id === req1.id);
    assert.deepEqual([row.employee.code, row.employee.name, row.leaveType.code, row.from, row.to, row.days, row.reason, row.currentApprover, row.status, row.canDecide],
      ['RLC0004', 'Ananya Sharma', 'CL', '2030-09-02', '2030-09-04', 3, 'Family function', 'Arjun Banerjee', 'pending', true]);
    const hrRow = ok(await hr.get('/api/leave/approvals?status=pending')).items.find((i) => i.id === req1.id);
    assert.equal(hrRow.canDecide, true); // HR/Admin may decide at any level
    assert.equal((await employee.post(`/api/leave/requests/${req1.id}/approve`).send({})).status, 403); // nobody approves their own
  });

  test('two levels: the manager approves level 1, HR level 2; balance moves from pending to used', async () => {
    const before = await balance(ana, 'CL', 2030);
    const l1 = ok(await approve(manager, req1.id, 'ok'));
    assert.equal(l1.status, 'pending'); assert.equal(l1.currentApprover, 'Priya Menon'); assert.equal(l1.levels[0].status, 'approved');
    assert.equal((await approve(manager, req1.id)).status, 403); // level 2 belongs to HR now
    assert.equal((await notes('hr@demohrms.com', 'Leave approval pending')).length > 0, true);
    assert.equal((await balance(ana, 'CL', 2030)).pending, before.pending); // not final yet
    const done = ok(await approve(hr, req1.id));
    assert.equal(done.status, 'approved');
    const after = await balance(ana, 'CL', 2030);
    assert.deepEqual([after.pending, after.used, after.available], [before.pending - 3, before.used + 3, before.available]);
    const t = await LeaveTransaction.findOne({ request: req1.id, type: 'leave_used' });
    assert.equal(t.amount, 0);
    assert.equal((await notes('employee@demohrms.com', 'Leave approved')).some((n) => n.message.includes(req1.requestNo)), true);
    assert.equal(await AuditLog.countDocuments({ action: 'Leave Approved', detail: new RegExp(req1.requestNo) }) >= 1, true);
    assert.equal((await approve(hr, req1.id)).status, 409);
  });

  test('HR can approve every remaining level at once', async () => {
    const r = ok(await apply(employee, 'CL', '2030-09-10', '2030-09-10'), 201);
    assert.equal(ok(await approve(hr, r.id)).status, 'approved');
  });

  test('rejection needs a reason, releases the days and tells the employee', async () => {
    const r = ok(await apply(employee, 'CL', '2030-09-17', '2030-09-18'), 201);
    const before = await balance(ana, 'CL', 2030);
    const noReason = await manager.post(`/api/leave/requests/${r.id}/reject`).send({});
    assert.equal(noReason.status, 400); assert.ok(noReason.body.fields.comment);
    const rej = ok(await manager.post(`/api/leave/requests/${r.id}/reject`).send({ comment: 'Deadline week' }));
    assert.equal(rej.status, 'rejected'); assert.equal(rej.rejectionReason, 'Deadline week');
    const after = await balance(ana, 'CL', 2030);
    assert.deepEqual([after.pending, after.available], [before.pending - 2, before.available + 2]);
    assert.ok(await LeaveTransaction.findOne({ request: r.id, type: 'leave_released' }));
    assert.equal((await notes('employee@demohrms.com', 'Leave rejected')).some((n) => n.message.includes(r.requestNo) && /Deadline week/.test(n.message)), true);
    assert.ok(await AuditLog.findOne({ action: 'Leave Rejected' }));
    assert.equal((await manager.post(`/api/leave/requests/${r.id}/reject`).send({ comment: 'again' })).status, 409);
    assert.equal((await employee.post(`/api/leave/requests/${r.id}/cancel`).send({})).status, 409); // a rejected request stays as it is
  });

  test('an employee cancels a pending request: days released, request kept', async () => {
    const r = ok(await apply(employee, 'CL', '2030-10-07', '2030-10-08'), 201);
    const before = await balance(ana, 'CL', 2030);
    const c = ok(await employee.post(`/api/leave/requests/${r.id}/cancel`).send({ reason: 'plans changed' }));
    assert.equal(c.status, 'cancelled'); assert.equal(c.cancelReason, 'plans changed');
    assert.equal((await balance(ana, 'CL', 2030)).available, before.available + 2);
    assert.ok(await LeaveRequest.findById(r.id)); // never deleted
    assert.equal((await employee.get('/api/leave/requests?status=cancelled')).body.items.some((i) => i.id === r.id), true);
    assert.ok(await AuditLog.findOne({ action: 'Leave Cancelled' }));
    assert.equal((await manager.post(`/api/leave/requests/${r.id}/cancel`).send({ reason: 'x' })).status, 404); // a manager cannot cancel it
  });

  test('cancelling approved leave restores the balance and attendance recalculates', async () => {
    const r = ok(await apply(employee, 'CL', '2030-10-14', '2030-10-18'), 201); // Mon-Fri
    ok(await approve(hr, r.id));
    const used = await balance(ana, 'CL', 2030);
    assert.equal((await day(ana, '2030-10-15')).status, 'leave'); // attendance shows Leave, not Absent
    assert.equal((await day(ana, '2030-10-12')).status, 'weekly_off'); // untouched weekends
    const c = ok(await employee.post(`/api/leave/requests/${r.id}/cancel`).send({}));
    assert.equal(c.status, 'cancelled');
    const after = await balance(ana, 'CL', 2030);
    assert.deepEqual([after.used, after.available], [used.used - 5, used.available + 5]);
    const t = await LeaveTransaction.findOne({ request: r.id, type: 'leave_cancelled' });
    assert.equal(t.amount, 5);
    assert.equal((await day(ana, '2030-10-15')).status, 'absent'); // recalculated
    assert.equal((await notes('manager@demohrms.com', 'Leave cancelled')).length > 0, true);
  });

  test('HR cancels with a reason; the employee is told', async () => {
    const r = ok(await apply(employee, 'CL', '2030-11-04', '2030-11-04'), 201);
    ok(await approve(hr, r.id));
    assert.equal((await hr.post(`/api/leave/requests/${r.id}/cancel`).send({})).status, 400); // reason required for someone else's leave
    const c = ok(await hr.post(`/api/leave/requests/${r.id}/cancel`).send({ reason: 'Client deadline' }));
    assert.equal(c.cancelledBy, 'Priya Menon');
    assert.equal((await notes('employee@demohrms.com', 'Leave cancelled')).some((n) => /cancelled by Priya Menon/.test(n.message)), true);
  });

  test('leave that has started or finished cannot be cancelled, and history is kept', async () => {
    const past = ok(await apply(employee, 'CL', '2025-02-04', '2025-02-04'), 201);
    ok(await approve(hr, past.id));
    assert.equal((await employee.post(`/api/leave/requests/${past.id}/cancel`).send({})).status, 400);
    assert.match((await hr.post(`/api/leave/requests/${past.id}/cancel`).send({ reason: 'x' })).body.error, /already over/);
    assert.equal((await LeaveRequest.findById(past.id)).status, 'approved');
    // attendance integration on a real past day: approved leave shows as Leave (not Absent), a day with a punch keeps its status
    const ctx = await A.loadCtx(org);
    assert.equal((await A.daysFor(ctx, [ana], '2025-02-04', '2025-02-04'))[0].status, 'leave');
    assert.equal((await A.daysFor(ctx, [ana], '2025-02-05', '2025-02-05'))[0].status, 'absent');
  });

  test('half-day leave: no punches is Leave; half a day worked on a half-day leave is Present', async () => {
    const h = ok(await apply(employee, 'CL', '2025-02-11', '2025-02-11', { halfDay: true }), 201);
    ok(await approve(hr, h.id));
    const d = await day(ana, '2025-02-11', '2025-12-31');
    assert.equal(d.status, 'leave'); assert.equal(d.note, 'Half-day leave');
    const ctx = await A.loadCtx(org);
    const punch = (hm, action) => A.punch(ctx, ana, action, { now: A.zonedToUtc('2025-02-11', hm, 'Asia/Kolkata'), userId: new mongoose.Types.ObjectId() });
    await punch('09:30', 'check_in'); await punch('14:00', 'check_out'); // 4.5h: a half day on its own
    const worked = await day(ana, '2025-02-11', '2025-12-31');
    assert.equal(worked.status, 'present');
  });

  test('locked attendance blocks leave on those days', async () => {
    await AttendanceLock.create({ organizationId: org, scope: 'month', key: '2025-03', reason: 'payroll', lockedBy: new mongoose.Types.ObjectId(), lockedByName: 'x' });
    const r = await apply(employee, 'CL', '2025-03-04', '2025-03-04');
    assert.equal(r.status, 423);
  });

  test('a manager cannot see or decide leave outside their team', async () => {
    await give(priya, 'CL', 5, '2030-01-01');
    const r = ok(await apply(hr, 'CL', '2030-12-02', '2030-12-02'), 201);
    assert.equal(r.employee.code, 'RLC0002');
    assert.equal((await manager.get(`/api/leave/requests/${r.id}`)).status, 404);
    assert.equal((await manager.post(`/api/leave/requests/${r.id}/approve`).send({})).status, 404);
    assert.equal(ok(await manager.get('/api/leave/approvals')).items.some((i) => i.id === r.id), false);
    assert.equal((await hr.post(`/api/leave/requests/${r.id}/approve`).send({})).status, 403); // HR cannot approve their own leave
    assert.equal(ok(await admin.post(`/api/leave/requests/${r.id}/approve`).send({})).status, 'approved'); // the Super Admin can
  });
});

describe('calendar', () => {
  test('shows leave by role with holidays and weekly offs', async () => {
    const pending = ok(await apply(employee, 'CL', '2026-12-24', '2026-12-28'), 201); // Christmas week, pending
    const own = ok(await employee.get('/api/leave/calendar?month=2026-12'));
    assert.equal(own.days.length, 31);
    assert.equal(own.days.find((d) => d.date === '2026-12-25').holiday, 'Christmas');
    assert.equal(own.days.find((d) => d.date === '2026-12-26').weeklyOff, true);
    const mine = own.leaves.find((l) => l.id === pending.id);
    assert.deepEqual([mine.status, mine.dates.join()], ['pending', '2026-12-24,2026-12-28']);
    assert.equal(own.leaves.every((l) => l.employee.code === 'RLC0004'), true); // only their own
    ok(await approve(hr, pending.id));
    assert.equal(ok(await manager.get('/api/leave/calendar?month=2026-12')).leaves.find((l) => l.id === pending.id).status, 'approved'); // the manager sees the team
    const all = ok(await hr.get('/api/leave/calendar?month=2026-12')).leaves;
    assert.ok(all.some((l) => l.id === pending.id));
    assert.equal(ok(await hr.get(`/api/leave/calendar?month=2026-12&employeeId=${id(sandeep)}`)).leaves.length, 0);
    assert.equal((await employee.get(`/api/leave/calendar?month=2026-12&employeeId=${id(priya)}`)).status, 404);
    assert.equal((await hr.get('/api/leave/calendar?month=2026-13')).status, 400);
    const other = ok(await manager.get('/api/leave/calendar?month=2030-12')).leaves;
    assert.equal(other.every((l) => ['RLC0004', 'RLC0003'].includes(l.employee.code)), true); // team + self, not HR's leave
  });
});

describe('carry forward', () => {
  test('unused balance moves up to the limit, the rest lapses, history is untouched, and it only happens once', async () => {
    await give(ana, 'EL', 20, '2025-06-01'); // 18 accrued + 20 = 38 unused; limit 30
    const reqBefore = JSON.stringify(await LeaveRequest.find({ employee: ana._id, year: 2025 }).sort({ _id: 1 }).lean());
    const cl25 = await balance(ana, 'CL', 2025), pl25 = await balance(ana, 'PL', 2025);
    assert.equal((await hr.post('/api/leave/carry-forward/run').send({ fromYear: 2999 })).status, 400);
    assert.equal((await hr.post('/api/leave/carry-forward/run').send({ fromYear: new Date().getUTCFullYear() })).status, 400); // the year has not ended
    const r = ok(await hr.post('/api/leave/carry-forward/run').send({ fromYear: 2025, employeeId: id(ana) }));
    assert.equal(r.toYear, 2026); assert.ok(r.carried > 0);
    const el25 = await balance(ana, 'EL', 2025), el26 = await balance(ana, 'EL', 2026);
    assert.equal(el26.carriedForward, 30); assert.equal(el25.carriedOut, 30); assert.equal(el25.expired, 8); assert.equal(el25.available, 0);
    assert.equal((await balance(ana, 'CL', 2026)).carriedForward, 0); // CL does not carry forward
    assert.equal((await balance(ana, 'CL', 2025)).expired, cl25.available); // what was unused lapsed
    assert.equal((await balance(ana, 'PL', 2026)).carriedForward, Math.min(15, pl25.available)); // PL limit 15
    assert.ok(await LeaveTransaction.findOne({ employee: ana._id, year: 2026, type: 'carry_forward', leaveType: T.EL._id }));
    assert.ok(await LeaveTransaction.findOne({ employee: ana._id, year: 2025, type: 'expiry', leaveType: T.EL._id }));
    assert.equal(JSON.stringify(await LeaveRequest.find({ employee: ana._id, year: 2025 }).sort({ _id: 1 }).lean()), reqBefore); // leave records unchanged
    const again = ok(await hr.post('/api/leave/carry-forward/run').send({ fromYear: 2025, employeeId: id(ana) }));
    assert.equal(again.carried, 0); assert.equal(again.expired, 0);
    assert.equal((await balance(ana, 'EL', 2026)).carriedForward, 30);
    assert.ok(await AuditLog.findOne({ action: 'Leave Carry Forward' }));
    assert.equal((await manager.post('/api/leave/carry-forward/run').send({ fromYear: 2025 })).status, 403);
  });

  test('carried-forward leave is available in the new year', async () => {
    const b = await balance(ana, 'EL', 2026);
    assert.equal(b.available, b.carriedForward + b.opening + b.accrued + b.adjusted - b.used - b.pending);
  });
});

describe('permissions', () => {
  test('who may do what', async () => {
    const policy = { name: 'P', rules: [{ leaveTypeId: String(T.CL._id) }] };
    for (const who of [employee, manager]) {
      assert.equal((await who.get('/api/leave/policies')).status, 403);
      assert.equal((await who.post('/api/leave/policies').send(policy)).status, 403);
      assert.equal((await who.post('/api/leave/accrual/run').send({})).status, 403);
      assert.equal((await who.post('/api/leave/opening-balances').send({})).status, 403);
    }
    ok(await hr.get('/api/leave/policies')); ok(await admin.get('/api/leave/policies'));
    ok(await hr.post('/api/leave/accrual/run').send({ employeeId: id(ana), asOf: '2025-12-31' }));
    ok(await manager.get('/api/leave/approvals')); ok(await hr.get('/api/leave/approvals')); ok(await admin.get('/api/leave/approvals'));
    assert.equal((await request(app).get('/api/leave/requests')).status, 401);
    // a Super Admin in Employee Mode has an employee's rights only
    const emode = await as('admin@demohrms.com');
    ok(await emode.put('/api/auth/mode').send({ mode: 'employee' }));
    assert.equal((await emode.get('/api/leave/policies')).status, 403);
    assert.equal((await emode.get('/api/leave/approvals')).status, 403);
    ok(await emode.get('/api/leave/requests'));
  });

  test('every request, balance and ledger row stays in its own organization', async () => {
    const other = await mongoose.model('Organization').create({ name: 'Other Org', code: 'OTH', country: 'India', currency: 'INR', timezone: 'Asia/Kolkata' });
    const foreign = await LeaveRequest.create({ organizationId: other._id, requestNo: 'LV-999999', employee: ana._id, leaveType: T.CL._id, fromDate: new Date('2030-01-01'), toDate: new Date('2030-01-01'), days: 1, reason: 'x', status: 'pending' });
    assert.equal((await hr.get(`/api/leave/requests/${foreign._id}`)).status, 404);
    assert.equal((await hr.post(`/api/leave/requests/${foreign._id}/approve`).send({})).status, 404);
    assert.equal(ok(await hr.get('/api/leave/approvals')).items.some((i) => i.id === String(foreign._id)), false);
    await foreign.deleteOne(); await other.deleteOne();
  });
});

describe('ledger integrity', () => {
  test('every balance equals the sum of its transactions', async () => {
    const bals = await LeaveBalance.find({ organizationId: org }).lean();
    assert.ok(bals.length > 5);
    for (const b of bals) {
      const sum = (await LeaveTransaction.find({ organizationId: org, employee: b.employee, leaveType: b.leaveType, year: b.year }).lean()).reduce((n, t) => n + t.amount, 0);
      assert.equal(L.round(sum), L.availableOf(b), `${b.employee} ${b.leaveType} ${b.year}`);
    }
    assert.equal(await LeaveTransaction.countDocuments({ organizationId: org, balanceAfter: { $exists: false } }), 0);
  });

  test('the ledger and requests have no delete route', async () => {
    for (const m of ['delete']) for (const path of ['/api/leave/transactions/x', '/api/leave/requests/x', '/api/leave/balances/x']) assert.notEqual((await hr[m](path)).status, 200);
  });

  test('the approval workflow plumbing still serves regularization', async () => {
    assert.equal((await ApprovalWorkflow.countDocuments({ organizationId: org, requestType: 'attendance_regularization', active: true })), 1);
  });
});
